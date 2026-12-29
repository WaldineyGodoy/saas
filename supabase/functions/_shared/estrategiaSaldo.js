/**
 * Estratégia da UC saldo contra o overbook (aprovada pelo dono em 29/12/2026).
 *
 * Uma UC de consumo alto fica no FIM da fila do rateio e com a marca de saldo
 * remanescente. As duas coisas valem ao mesmo tempo, na mesma lista:
 *   - mês de sobra: todas são atendidas e a sobra vira crédito nela;
 *   - mês de overbook: só ela fica sem a energia do mês, e gasta o próprio crédito.
 * O crédito não passa de uma UC para outra, e a UC só usa o próprio saldo no que a
 * energia do mês não cobre. Por isso a UC saldo no começo da fila acumula sem usar.
 *
 * Depois dela só fica a conta saldo sem franquia contratada (franquia <= 1), que é
 * depósito antigo de crédito e deve continuar gastando o que tem. A mesma ordem está
 * no banco, em fn_ordem_rateio_usina (migração 20261229e).
 *
 * UC saldo antiga (consumer_units.saldo_anterior): quando outra UC assume (a antiga ficou
 * em atraso ou o consumo dela não cobre mais o overbook), a antiga continua no fim da
 * fila, sem a marca, até gastar o que guardou. Só o robô liga e desliga esse sinal.
 *
 * Prazo de envio: para valer na leitura da UG do mês M, a data mais cedo entre
 *   - REN 1.000, art. 655-H, § 1º: a alteração vale no ciclo de faturamento seguinte
 *     ao do pedido (pedido até a leitura do mês anterior);
 *   - os ~30 dias que a Cosern tem levado para concluir a lista (dono, 29/12/2026).
 *
 * Só leitura e cálculo: não grava nada.
 */
import { capacidadeMensal, franquiaDoMes, ocupaFranquia, semFranquiaContratada, MESES, ROTULOS_MES } from './capacidade.js';
import { ordenarPorPrioridade, pontosDispersao } from './capacidadeDispersao.js';

export const DIAS_COSERN_PADRAO = 30;
/** Abaixo disso (kWh) uma diferença não justifica uma lista nova. */
export const GANHO_MINIMO_PADRAO = 200;
/** Perda (kWh) aceita por esperar mais um mês para enviar. É medida mês a mês: somada
 *  desde hoje, a folga andaria junto com a data e o prazo nunca venceria. */
const PERDA_POR_ESPERA = 50;

/** Usinas ativas: só elas têm geração a direcionar. */
export const STATUS_USINA_COM_ESTRATEGIA = ['gerando', 'manutencao'];
/** Listas de rateio que contam; canceladas e reprovadas não. */
export const STATUS_LISTA_VALIDA = ['criada', 'processando', 'concluida'];

/** Status de UC que entram na lista de rateio (fn_gerar_lista_rateio_interno). */
const STATUS_UC_NA_LISTA = ['ativo', 'em_atraso', 'aguardando_conexao'];

const HORIZONTE = 24;

const numero = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

const soData = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const somaDias = (d, dias) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + dias);
const ultimoDia = (ano, mesIdx) => new Date(ano, mesIdx + 1, 0).getDate();

/** Data da leitura da UG no mês (índice 0..11), limitada ao último dia do mês. */
export function dataLeitura(ano, mesIdx, dia) {
    const d = Math.min(Math.max(1, Math.round(numero(dia)) || 1), ultimoDia(ano, mesIdx));
    return new Date(ano, mesIdx, d);
}

/**
 * Até quando enviar a lista para ela valer na leitura do mês `mesIdx`/`ano`.
 * @returns {{ leitura: Date, prazoNorma: Date, prazoCosern: Date, envioAte: Date }}
 */
export function prazoDaLista(ano, mesIdx, diaLeituraUG, diasCosern = DIAS_COSERN_PADRAO) {
    const leitura = dataLeitura(ano, mesIdx, diaLeituraUG);
    const prazoNorma = mesIdx === 0
        ? dataLeitura(ano - 1, 11, diaLeituraUG)
        : dataLeitura(ano, mesIdx - 1, diaLeituraUG);
    const prazoCosern = somaDias(leitura, -diasCosern);
    return { leitura, prazoNorma, prazoCosern, envioAte: prazoNorma < prazoCosern ? prazoNorma : prazoCosern };
}

const ehBeneficiaria = (uc) => uc?.tipo_unidade !== 'geradora';

const infoUc = (uc) => (uc ? {
    id: uc.id,
    numero: String(uc.numero_uc ?? ''),
    prioridade: numero(uc.prioridade) > 0 ? numero(uc.prioridade) : null,
    nome: uc.titular_conta || uc.nome || uc.apelido || '',
} : null);

/** Beneficiárias na ordem da estratégia: a UC saldo no fim, seguida das antigas que ainda
 *  têm crédito (`anteriores`, ids) e das contas sem franquia. */
export function ordemDaEstrategia(benef = [], saldoId = null, anteriores = []) {
    const grupo = (uc) => (semFranquiaContratada(uc) ? 3 : uc.id === saldoId ? 1 : anteriores.includes(uc.id) ? 2 : 0);
    const ordenadas = ordenarPorPrioridade(benef);
    return [0, 1, 2, 3].flatMap((g) => ordenadas.filter((uc) => grupo(uc) === g));
}

/** O retrato da lista já traz `saldoId` com a marca e no fim da fila? */
export function listaSegueEstrategia(snapshot, saldoId, anteriores = []) {
    const itens = ordenarPorPrioridade((Array.isArray(snapshot) ? snapshot : []).filter(ehBeneficiaria));
    const alvo = itens.findIndex((uc) => uc.id === saldoId);
    if (alvo < 0 || !itens[alvo].saldo_remanescente) return false;
    const depois = itens.slice(alvo + 1).filter((uc) => !semFranquiaContratada(uc)).map((uc) => uc.id);
    return depois.length === anteriores.length && depois.every((id) => anteriores.includes(id));
}

/**
 * Beneficiárias como estão na lista em vigor na distribuidora (ordem e UC saldo). O
 * cadastro pode já ter mudado, com a lista nova ainda por enviar ou concluir. UC fora
 * dessa lista vai para o fim. Sem lista registrada, vale o cadastro.
 */
function comoNaLista(benef, snapshot) {
    const itens = new Map((Array.isArray(snapshot) ? snapshot : []).map((uc) => [uc.id, uc]));
    if (!benef.some((uc) => itens.has(uc.id))) return benef;
    const naLista = ordenarPorPrioridade(benef.filter((uc) => itens.has(uc.id)).map((uc) => ({
        ...uc, prioridade: itens.get(uc.id).prioridade, saldo_remanescente: !!itens.get(uc.id).saldo_remanescente,
    })));
    const fora = benef.filter((uc) => !itens.has(uc.id)).map((uc) => ({ ...uc, saldo_remanescente: false }));
    return [...naLista, ...fora];
}

/**
 * @param {{
 *   usina: { geracao_estimada_kwh?: number, rateio_type?: string, status?: string },
 *   ucs: Array,                        // UCs que ocupam a usina (inclui a geradora)
 *   geracaoMensal?: Object|null,
 *   saldos?: Object<string, number>,   // crédito acumulado por UC (kWh), da última conta
 *   listas?: Array<{ status: string, protocolo?: string, created_at?: string,
 *     status_dates?: Object, ucs_snapshot?: Array }>,
 *   hoje?: Date, diasCosern?: number, ganhoMinimo?: number,
 *   usarAnteriores?: boolean,          // o robô pode pôr a UC saldo de hoje como antiga;
 *                                      // sem isso, valem só as que já têm o sinal
 * }} p
 * situacao: 'ajustar' | 'andamento' | 'em_vigor' | 'sem_overbook' | 'sem_candidata' | 'sem_ganho'
 */
export function estrategiaSaldo({
    usina, ucs = [], geracaoMensal = null, saldos = {}, listas = [], hoje = new Date(),
    diasCosern = DIAS_COSERN_PADRAO, ganhoMinimo = GANHO_MINIMO_PADRAO, usarAnteriores = false,
} = {}) {
    if (usina?.rateio_type && usina.rateio_type !== 'prioridade') return { disponivel: false, motivo: 'porcentagem' };
    if (usina?.status && !STATUS_USINA_COM_ESTRATEGIA.includes(usina.status)) return { disponivel: false, motivo: 'usina_inativa' };
    const linhas = capacidadeMensal(usina, ucs, geracaoMensal);
    if (!linhas.some((l) => l.livre !== null)) return { disponivel: false, motivo: 'sem_geracao' };

    const ativas = (ucs || []).filter(ocupaFranquia);
    const ug = ativas.find((uc) => !ehBeneficiaria(uc)) || null;
    const benef = ordenarPorPrioridade(ativas.filter(ehBeneficiaria));
    if (!benef.length) return { disponivel: false, motivo: 'sem_beneficiarias' };

    const livre = linhas.map((l) => numero(l.livre));
    const marcada = benef.find((uc) => uc.saldo_remanescente) || null;

    // O que vale hoje é a última lista enviada. Se ela já é a da estratégia e ainda está em
    // processamento, vale a anterior.
    const validas = (listas || []).filter((l) => STATUS_LISTA_VALIDA.includes(l.status))
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const enviadas = validas.filter((l) => l.status !== 'criada');
    const sinalizadas = benef.filter((uc) => uc.saldo_anterior && !uc.saldo_remanescente && !semFranquiaContratada(uc)).map((uc) => uc.id);
    const vigente = (alvoId) => {
        const emCurso = enviadas[0]?.status === 'processando' && listaSegueEstrategia(enviadas[0].ucs_snapshot, alvoId, sinalizadas);
        return comoNaLista(benef, (emCurso ? enviadas[1] : enviadas[0])?.ucs_snapshot);
    };
    const filaHoje = vigente(marcada?.id);
    const marcadaHoje = filaHoje.find((uc) => uc.saldo_remanescente) || null;
    const diaUG = numero(ug?.dia_leitura) > 0 ? numero(ug.dia_leitura) : null;
    const h = soData(hoje);

    // Meses a partir do próximo cuja leitura da UG ainda não passou.
    const inicio = dataLeitura(h.getFullYear(), h.getMonth(), diaUG || 31) < h ? 1 : 0;
    const meses = Array.from({ length: HORIZONTE }, (_, t) => {
        const d = new Date(h.getFullYear(), h.getMonth() + inicio + t, 1);
        return { i: d.getMonth(), ano: d.getFullYear(), ...prazoDaLista(d.getFullYear(), d.getMonth(), diaUG || 1, diasCosern) };
    });

    // kWh sem energia do mês, por UC e mês do calendário, com a fila na ordem dada.
    const faltas = (fila) => {
        const mapa = new Map(fila.map((uc) => [uc.id, MESES.map(() => 0)]));
        const renumeradas = [...ativas.filter((uc) => !ehBeneficiaria(uc)), ...fila.map((uc, k) => ({ ...uc, prioridade: k + 2 }))];
        pontosDispersao(usina, renumeradas, geracaoMensal).forEach((p) => { if (p.descoberto > 0) mapa.get(p.ucId)[p.x - 1] = p.descoberto; });
        return mapa;
    };
    const faltaHoje = faltas(filaHoje);

    // Simula os meses: `alvo` no fim da fila e com o saldo a partir da posição `vigencia`.
    const simular = (alvo = null, vigencia = HORIZONTE, anteriores = []) => {
        const faltaNova = alvo ? faltas(ordemDaEstrategia(benef, alvo.id, anteriores)) : null;
        const credito = new Map(benef.map((uc) => [uc.id, Math.max(0, numero(saldos?.[uc.id]))]));
        const porUc12 = new Map(benef.map((uc) => [uc.id, 0]));
        const anos = [0, 0];
        const passos = meses.map(({ i, ano }, t) => {
            const listaNova = !!alvo && t >= vigencia;
            const saldoId = listaNova ? alvo.id : marcadaHoje?.id;
            const falta = listaNova ? faltaNova : faltaHoje;
            let usado = 0;
            let descoberto = 0;
            if (livre[i] > 0) {
                if (credito.has(saldoId)) credito.set(saldoId, credito.get(saldoId) + livre[i]);
            } else {
                benef.forEach((uc) => {
                    const f = falta.get(uc.id)[i];
                    const usa = Math.min(f, credito.get(uc.id));
                    credito.set(uc.id, credito.get(uc.id) - usa);
                    usado += usa;
                    descoberto += f - usa;
                    if (t < 12) porUc12.set(uc.id, porUc12.get(uc.id) + f - usa);
                });
            }
            anos[Math.floor(t / 12)] += descoberto;
            return {
                mes: MESES[i], rotulo: ROTULOS_MES[i], ano, listaNova, usado, descoberto,
                sobra: Math.max(0, livre[i]),
                guardadoNaUc: livre[i] > 0 && !!alvo && saldoId === alvo.id,
                saldoFim: alvo ? credito.get(alvo.id) : null,
            };
        });
        return { anos, total: anos[0] + anos[1], porUc12, passos };
    };

    const atual = simular();
    const base = {
        disponivel: true, diasCosern, diaLeituraUG: diaUG, semDiaLeitura: diaUG === null,
        marcada: infoUc(marcada), hojeAno: atual.anos[0],
        porUc: Object.fromEntries(benef.map((uc) => [uc.id, {
            hoje: atual.porUc12.get(uc.id), posicaoHoje: filaHoje.findIndex((x) => x.id === uc.id) + 2, novo: null, posicao: null,
        }])),
    };
    if (!livre.some((v) => v < 0)) return { ...base, situacao: 'sem_overbook' };

    // Escolha da UC saldo: conectada, em dia, sem desligamento marcado e com franquia contratada. Vence a que deixa menos
    // kWh sem compensar em 24 meses; em empate, a que tem mais folga entre o consumo e o
    // overbook do mês. A UC já marcada fica, se a diferença não justifica trocar.
    const primeira = meses.findIndex((m) => m.envioAte >= h);
    const folga = (uc) => Math.min(...livre.map((v, i) => (v < 0 ? franquiaDoMes(uc, MESES[i]) + v : Infinity)));
    // A antiga fica no fim da fila se isso reduz a falta; depois de sinalizada, só sai
    // quando sair for melhor.
    const comAnteriores = (uc) => {
        const possiveis = benef.filter((x) => x.id !== uc.id && !semFranquiaContratada(x)
            && (sinalizadas.includes(x.id) || (usarAnteriores && numero(saldos?.[x.id]) >= ganhoMinimo
                && (x.id === marcada?.id || x.id === marcadaHoje?.id)))).map((x) => x.id);
        const sem = simular(uc, primeira).total;
        if (!possiveis.length) return { total: sem, anteriores: [] };
        const com = simular(uc, primeira, possiveis).total;
        const fica = sinalizadas.length ? com - sem < ganhoMinimo : sem - com >= ganhoMinimo;
        return fica ? { total: com, anteriores: possiveis } : { total: sem, anteriores: [] };
    };
    const ranking = benef
        .filter((uc) => uc.status === 'ativo' && !semFranquiaContratada(uc) && !uc.data_desligamento)
        .map((uc) => ({ uc, ...comAnteriores(uc), folga: folga(uc) }))
        .sort((a, b) => (Math.abs(a.total - b.total) > 1 ? a.total - b.total : b.folga - a.folga));
    if (!ranking.length) return { ...base, situacao: 'sem_candidata' };
    const daMarcada = ranking.find((r) => r.uc.id === marcada?.id);
    const { uc: alvo, anteriores } = daMarcada && daMarcada.total - ranking[0].total < ganhoMinimo ? daMarcada : ranking[0];

    // A lista mais recente já traz a estratégia?
    const ultima = validas[0] || null;
    const segue = !!ultima && listaSegueEstrategia(ultima.ucs_snapshot, alvo.id, anteriores);
    const etapa = segue ? ultima.status : null;

    // Quando passa a valer. Sem lista enviada, dá para esperar enquanto o mês a mais quase
    // não custar energia: é o prazo final do envio.
    let vigencia = primeira;
    if (etapa === 'concluida') vigencia = 0;
    else if (etapa === 'processando') {
        const envio = new Date(ultima.status_dates?.processando_at || ultima.created_at || h);
        const pronta = somaDias(Number.isNaN(envio.getTime()) ? h : envio, diasCosern);
        vigencia = Math.max(0, meses.findIndex((m) => m.leitura >= pronta && m.leitura >= h));
    } else {
        const perda = (t) => simular(alvo, t + 1, anteriores).total - simular(alvo, t, anteriores).total;
        while (vigencia + 1 < 12 && perda(vigencia) <= PERDA_POR_ESPERA) vigencia += 1;
    }
    const nova = simular(alvo, vigencia, anteriores);

    const cadastroOk = marcada?.id === alvo.id;
    let situacao = 'ajustar';
    if (etapa === 'concluida' && cadastroOk) situacao = 'em_vigor';
    else if (etapa === 'processando') situacao = 'andamento';
    else if (atual.total - nova.total < ganhoMinimo) situacao = 'sem_ganho';

    ordemDaEstrategia(benef, alvo.id, anteriores).forEach((uc, k) => {
        base.porUc[uc.id] = { ...base.porUc[uc.id], novo: nova.porUc12.get(uc.id), posicao: k + 2 };
    });
    const reserva = ranking.find((r) => r.uc.id !== alvo.id);
    return {
        ...base,
        situacao,
        ucSaldo: infoUc(alvo),
        saldoHoje: Math.max(0, numero(saldos?.[alvo.id])),
        ucReserva: infoUc(reserva?.uc),
        anteriores: anteriores.map((id) => infoUc(benef.find((uc) => uc.id === id))),
        // Lista concluída, e o cadastro ainda com a ordem de antes. Só contam as UCs que
        // entram na lista (as demais ficam depois de todas, no banco).
        cadastroForaDaLista: situacao === 'em_vigor' && !listaSegueEstrategia(
            benef.filter((uc) => STATUS_UC_NA_LISTA.includes(uc.status)).map((uc, k) => ({ ...uc, prioridade: k + 2 })), alvo.id, anteriores),
        // Lista da estratégia já criada, mas presa ao corte da quinzena.
        listaPresa: etapa === 'criada' && !!ultima.data_corte && !ultima.liberada_em,
        ano1: nova.anos[0],
        ano2: nova.anos[1],
        // Falta que nenhuma ordem resolve: a energia da usina não alcança o consumo.
        faltaEnergia: nova.anos[1] >= ganhoMinimo,
        meses: nova.passos.slice(0, 12),
        envioAte: situacao === 'ajustar' ? meses[vigencia].envioAte : null,
        valeEm: { rotulo: ROTULOS_MES[meses[vigencia].i], ano: meses[vigencia].ano, leitura: meses[vigencia].leitura },
        passos: {
            marcar: cadastroOk,
            gerar: segue,
            enviar: etapa === 'processando' || etapa === 'concluida',
            concluir: etapa === 'concluida',
        },
        protocolo: segue ? ultima.protocolo || null : null,
        // Lista anterior ainda aberta na distribuidora: a nova só sai depois dela.
        listaAnterior: !segue && ultima?.status === 'processando' ? { protocolo: ultima.protocolo || null } : null,
    };
}

/** A estratégia pede ação da equipe nos próximos `janelaDias`? Para o aviso da Lista de Rateio. */
export function pedeAcao(estrategia, hoje = new Date(), janelaDias = 45) {
    return !!estrategia?.disponivel && estrategia.situacao === 'ajustar'
        && estrategia.envioAte <= somaDias(soData(hoje), janelaDias);
}
