/**
 * Plano da UC saldo da lista de rateio (pedido do dono, 29/12/2026).
 *
 * No rateio por prioridade, a sobra de energia do mês (o que passa do consumo de
 * todas as UCs da lista) vira crédito na UC marcada como "saldo remanescente"
 * (REN 1.000, art. 655-H, II, b). Esse crédito só é usado pela própria UC, quando
 * a energia do mês não basta para ela, e não se transfere depois para outra UC
 * (art. 655-M: só no encerramento contratual ou na troca de titularidade).
 *
 * Então a UC saldo certa é a que vai ficar descoberta nos meses seguintes. Uma UC
 * do começo da lista nunca fica descoberta e guarda o crédito sem usar.
 *
 * Este módulo lê a previsão do gráfico de capacidade (mesma regra de
 * capacidade.js e capacidadeDispersao.js) e monta, para cada mês de sobra dos
 * próximos 12, a UC saldo indicada e a data-limite para mandar a lista:
 *   - a regra da ANEEL (art. 655-H, § 1º) aplica a alteração no ciclo de
 *     faturamento seguinte ao do pedido: o pedido tem de sair até a leitura da UG
 *     do mês anterior ao da sobra;
 *   - a Cosern tem levado ~30 dias para concluir a lista (dono, 29/12/2026);
 *   - a lista sai nos cortes da quinzena (dia 16 e último dia do mês).
 * Vale a data mais cedo das três.
 *
 * Fase 1: só sugere. Quem troca a marca é a pessoa, na UC ("Utilizar Saldo
 * Remanescente"), e gera o card em "Processar lista agora" no modal da usina. O
 * corte da quinzena não serve para isso: ele só cria card de usina com UC
 * esperando conexão (fn_rateio_usinas_em_espera), e trocar a marca não cria espera.
 */
import { capacidadeMensal, ocupaFranquia, MESES, ROTULOS_MES } from './capacidade.js';
import { pontosDispersao, ordenarPorPrioridade } from './capacidadeDispersao.js';

export const DIAS_COSERN_PADRAO = 30;
export const SOBRA_MINIMA_PADRAO = 200;

/** Usinas ativas: só elas têm geração a direcionar. */
export const STATUS_USINA_COM_PLANO = ['gerando', 'manutencao'];

const numero = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

const soData = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const ultimoDia = (ano, mesIdx) => new Date(ano, mesIdx + 1, 0).getDate();
const DIA_MS = 24 * 60 * 60 * 1000;

/** Data da leitura da UG no mês (índice 0..11), limitada ao último dia do mês. */
export function dataLeitura(ano, mesIdx, dia) {
    const d = Math.min(Math.max(1, Math.round(numero(dia)) || 1), ultimoDia(ano, mesIdx));
    return new Date(ano, mesIdx, d);
}

/** Último corte da quinzena (dia 16 ou último dia do mês) até `data`, inclusive. */
export function ultimoCorteAte(data) {
    const d = soData(data);
    const ano = d.getFullYear();
    const mes = d.getMonth();
    const fim = ultimoDia(ano, mes);
    if (d.getDate() >= fim) return new Date(ano, mes, fim);
    if (d.getDate() >= 16) return new Date(ano, mes, 16);
    return new Date(ano, mes, 0); // último dia do mês anterior
}

/**
 * Prazo para a troca valer na sobra do mês `mesIdx`/`ano`.
 * @returns {{ leitura: Date, prazoNorma: Date, prazoCosern: Date, envioAte: Date }}
 */
export function prazoDaTroca(ano, mesIdx, diaLeituraUG, diasCosern = DIAS_COSERN_PADRAO) {
    const leitura = dataLeitura(ano, mesIdx, diaLeituraUG);
    const anterior = mesIdx === 0 ? { ano: ano - 1, mes: 11 } : { ano, mes: mesIdx - 1 };
    const prazoNorma = dataLeitura(anterior.ano, anterior.mes, diaLeituraUG);
    const prazoCosern = new Date(leitura.getTime() - diasCosern * DIA_MS);
    const prazo = soData(prazoNorma < prazoCosern ? prazoNorma : prazoCosern);
    return { leitura, prazoNorma, prazoCosern: soData(prazoCosern), envioAte: ultimoCorteAte(prazo) };
}

const infoUc = (uc) => uc && ({
    id: uc.id,
    numero: String(uc.numero_uc ?? ''),
    prioridade: Number(uc.prioridade) > 0 ? Number(uc.prioridade) : null,
    nome: uc.titular_conta || uc.nome || uc.apelido || '',
});

/**
 * @param {{
 *   usina: { geracao_estimada_kwh?: number, rateio_type?: string, status?: string },
 *   ucs: Array,                 // UCs que ocupam a usina (inclui a geradora)
 *   geracaoMensal?: Object|null,
 *   saldos?: Object<string, number>,   // crédito acumulado por UC (kWh), da última conta
 *   hoje?: Date, diasCosern?: number, sobraMinima?: number,
 * }} p
 */
export function planoSaldo({
    usina, ucs = [], geracaoMensal = null, saldos = {}, hoje = new Date(),
    diasCosern = DIAS_COSERN_PADRAO, sobraMinima = SOBRA_MINIMA_PADRAO,
} = {}) {
    if (usina?.rateio_type && usina.rateio_type !== 'prioridade') {
        return { disponivel: false, motivo: 'porcentagem' };
    }
    if (usina?.status && !STATUS_USINA_COM_PLANO.includes(usina.status)) {
        return { disponivel: false, motivo: 'usina_inativa' };
    }
    const linhas = capacidadeMensal(usina, ucs, geracaoMensal);
    if (!linhas.some((l) => l.livre !== null)) return { disponivel: false, motivo: 'sem_geracao' };

    const ativas = (ucs || []).filter(ocupaFranquia);
    const ug = ativas.find((uc) => uc.tipo_unidade === 'geradora') || null;
    const benef = ordenarPorPrioridade(ativas.filter((uc) => uc.tipo_unidade !== 'geradora'));
    if (!benef.length) return { disponivel: false, motivo: 'sem_beneficiarias' };

    const diaUG = Number(ug?.dia_leitura) > 0 ? Number(ug.dia_leitura) : null;
    const marcada = (ucs || []).find((uc) => uc.saldo_remanescente) || null;

    // kWh descoberto de cada UC em cada mês do calendário (perfil que se repete todo ano).
    const deficit = new Map(benef.map((uc) => [uc.id, MESES.map(() => 0)]));
    pontosDispersao(usina, ucs, geracaoMensal).forEach((p) => {
        if (p.descoberto > 0 && deficit.has(p.ucId)) deficit.get(p.ucId)[p.x - 1] = numero(p.descoberto);
    });
    const livre = linhas.map((l) => numero(l.livre));
    const temSobra = (i) => livre[i] > 0;

    // Os próximos 12 meses cuja leitura da UG ainda não passou.
    const h = soData(hoje);
    let ano = h.getFullYear();
    let mesIdx = h.getMonth();
    if (dataLeitura(ano, mesIdx, diaUG || ultimoDia(ano, mesIdx)) < h) {
        mesIdx += 1;
        if (mesIdx > 11) { mesIdx = 0; ano += 1; }
    }
    const meses = [];
    for (let t = 0; t < 12; t += 1) {
        const i = (mesIdx + t) % 12;
        meses.push({ i, ano: ano + Math.floor((mesIdx + t) / 12) });
    }

    // Necessidade da UC a partir do mês do calendário `i`: descoberto nos 12 meses
    // seguintes e só até a próxima sobra (janela curta), menos o crédito que ela já tem.
    const necessidade = (ucId, i, credito) => {
        const d = deficit.get(ucId);
        let ano12 = 0;
        let janela = 0;
        let naJanela = true;
        for (let k = 1; k <= 12; k += 1) {
            const j = (i + k) % 12;
            if (temSobra(j)) naJanela = false;
            ano12 += d[j];
            if (naJanela) janela += d[j];
        }
        return { ano12: Math.max(0, ano12 - credito), janela: Math.max(0, janela - credito) };
    };

    const escolher = (i, sobra, credito) => {
        const ranking = benef.map((uc) => {
            const n = necessidade(uc.id, i, credito.get(uc.id) || 0);
            return {
                uc, cobre: Math.min(sobra, n.ano12), cobreLogo: Math.min(sobra, n.janela),
                folga: Math.abs(n.janela - sobra), prioridade: Number(uc.prioridade) || 0,
            };
        }).sort((a, b) => (b.cobre - a.cobre) || (b.cobreLogo - a.cobreLogo)
            || (a.folga - b.folga) || (b.prioridade - a.prioridade));
        return ranking[0];
    };

    // Simula os 12 meses: sobra vai para a UC saldo em vigor; no overbook, cada UC
    // descoberta gasta o próprio crédito antes de ficar sem compensar.
    const simular = (comRodizio) => {
        const credito = new Map(benef.map((uc) => [uc.id, Math.max(0, numero(saldos?.[uc.id]))]));
        let emVigor = marcada?.id ?? null;
        let descoberto = 0;
        const eventos = [];
        let ultimaTroca = null;
        meses.forEach(({ i, ano: a }) => {
            if (temSobra(i)) {
                const sobra = livre[i];
                const prazo = prazoDaTroca(a, i, diaUG || 1, diasCosern);
                const base = { mes: MESES[i], rotulo: ROTULOS_MES[i], ano: a, sobra, ...prazo };
                let situacao = 'manter';
                let receptor = emVigor;
                let cobre = 0;
                if (comRodizio) {
                    const melhor = escolher(i, sobra, credito);
                    if (sobra < sobraMinima) situacao = 'pequena';
                    else if (prazo.envioAte < h) situacao = 'perdido';
                    else if (melhor.cobre <= 0) situacao = 'manter';
                    else if (melhor.uc.id === emVigor) { situacao = 'manter'; cobre = melhor.cobre; }
                    else { situacao = 'trocar'; receptor = melhor.uc.id; cobre = melhor.cobre; }
                    if (situacao !== 'trocar' && receptor) {
                        cobre = Math.min(sobra, necessidade(receptor, i, credito.get(receptor) || 0).ano12);
                    }
                    const dependeAnterior = situacao === 'trocar' && ultimaTroca
                        && (prazo.envioAte - ultimaTroca) < diasCosern * DIA_MS;
                    if (situacao === 'trocar') ultimaTroca = prazo.envioAte;
                    eventos.push({
                        ...base, situacao, cobre,
                        uc: infoUc(benef.find((uc) => uc.id === receptor) || (ucs || []).find((uc) => uc.id === receptor)),
                        ucAnterior: infoUc((ucs || []).find((uc) => uc.id === emVigor)),
                        dependeAnterior: !!dependeAnterior,
                    });
                }
                emVigor = receptor;
                if (receptor && credito.has(receptor)) credito.set(receptor, credito.get(receptor) + sobra);
            } else {
                benef.forEach((uc) => {
                    const d = deficit.get(uc.id)[i];
                    if (!d) return;
                    const usa = Math.min(d, credito.get(uc.id));
                    credito.set(uc.id, credito.get(uc.id) - usa);
                    descoberto += d - usa;
                });
            }
        });
        return { eventos, descoberto, credito };
    };

    const sem = simular(false);
    const com = simular(true);

    // Crédito que o plano deixa guardado para os meses depois do horizonte (ex.: a
    // sobra de setembro que cobre o inverno do ano seguinte). Só conta o que a UC
    // ainda vai usar; o saldo parado de hoje fica fora.
    const iFim = meses[11].i;
    const guardado = (credito) => benef.reduce((acc, uc) => {
        const n = necessidade(uc.id, iFim, 0).ano12;
        const inicial = marcada?.id === uc.id ? Math.max(0, numero(saldos?.[uc.id])) : 0;
        return acc + Math.min(Math.max(0, credito.get(uc.id) - inicial), n);
    }, 0);

    // Crédito parado: a UC saldo de hoje não fica descoberta nos próximos 12 meses.
    const iHoje = meses[0].i === 0 ? 11 : meses[0].i - 1;
    let saldoParado = null;
    if (marcada && deficit.has(marcada.id)) {
        const n = necessidade(marcada.id, iHoje, 0);
        if (n.ano12 === 0) saldoParado = { uc: infoUc(marcada), kwh: Math.max(0, numero(saldos?.[marcada.id])) };
    }

    // Saída de UC do grupo (encerramento ou troca de titularidade de volta ao assinante):
    // o saldo dela vai para a UC indicada (art. 655-M). Indicar quem mais vai precisar.
    const creditoHoje = new Map(benef.map((uc) => [uc.id, Math.max(0, numero(saldos?.[uc.id]))]));
    const receptoresSaida = benef
        .map((uc) => ({ uc, falta: necessidade(uc.id, iHoje, creditoHoje.get(uc.id)).ano12 }))
        .filter((r) => r.falta > 0)
        .sort((a, b) => (b.falta - a.falta) || ((Number(b.uc.prioridade) || 0) - (Number(a.uc.prioridade) || 0)))
        .map((r) => ({ ...infoUc(r.uc), falta: r.falta }));

    return {
        disponivel: true,
        diaLeituraUG: diaUG,
        semDiaLeitura: diaUG === null,
        diasCosern,
        emVigor: infoUc(marcada),
        saldoParado,
        eventos: com.eventos,
        proximaTroca: com.eventos.find((e) => e.situacao === 'trocar') || null,
        descobertoSem: sem.descoberto,
        descobertoCom: com.descoberto,
        guardadoSem: guardado(sem.credito),
        guardadoCom: guardado(com.credito),
        receptoresSaida,
    };
}

/**
 * Trocas que pedem ação: envio até `janelaDias` daqui (ou já no prazo final).
 * Para o aviso da tela Lista de Rateio.
 */
export function trocasAFazer(plano, hoje = new Date(), janelaDias = 45) {
    if (!plano?.disponivel) return [];
    const h = soData(hoje);
    const limite = new Date(h.getTime() + janelaDias * DIA_MS);
    return plano.eventos.filter((e) => e.situacao === 'trocar' && e.envioAte >= h && e.envioAte <= limite);
}
