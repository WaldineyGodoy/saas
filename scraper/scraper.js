/**
 * Faturista — orquestrador de coleta de faturas de concessionária.
 *
 * Este arquivo NÃO conhece portal nenhum. Ele cuida do que é comum a todos:
 *   - regra da janela de disponibilidade (quando vale a pena procurar)
 *   - consulta e agrupamento das UCs por driver / titular / escopo
 *   - gravação de status e faturas no Supabase
 *
 * Tudo que é específico de um portal (URL, rotas, seletores, fluxo de
 * download) vive em drivers/<concessionaria>.js — ver drivers/index.js.
 */

const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
require('dotenv').config();

const { DRIVERS, resolverDriver } = require('./drivers');
const { extrairDoArquivo } = require('./extrator');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

const DOWNLOAD_DIR = './downloads';
const DEBUG_DIR = './downloads/debug';

/** "10/2026" -> "09/2026" */
function mesAnterior(mesRef) {
    const [mm, yyyy] = String(mesRef || '').split('/').map(Number);
    if (!mm || !yyyy) return null;
    const m = mm === 1 ? 12 : mm - 1;
    const a = mm === 1 ? yyyy - 1 : yyyy;
    return `${String(m).padStart(2, '0')}/${a}`;
}

const valorMes = (ref) => { const [m, a] = ref.split('/').map(Number); return a * 12 + m; };

/**
 * "Hoje é dia de leitura, mas a fatura ainda não foi postada no portal."
 * + o que estava na tela + o que dali ainda falta no CRM. O começo da frase
 * não muda: é por ele que telas e bots reconhecem a situação.
 *
 * "Fora do CRM" só olha os 2 meses anteriores ao alvo: contas antigas pagas
 * sem PDF guardado são normais e virariam ruído.
 */
async function mensagemNaoPostada(uc, refsVistas) {
    const base = `Hoje é dia de leitura, mas a fatura ainda não foi postada no portal. Procurou ${uc.mesRefAlvo}`;
    if (!refsVistas.length) return `${base}; nenhuma conta na tela.`;

    const ordenadas = [...refsVistas].sort((a, b) => valorMes(b) - valorMes(a));
    const piso = valorMes(uc.mesRefAlvo) - 2;
    const faltando = [];
    for (const ref of ordenadas) {
        if (ref === uc.mesRefAlvo || valorMes(ref) < piso || valorMes(ref) > valorMes(uc.mesRefAlvo)) continue;
        if (!(await contaJaGuardada(uc.id, ref))) faltando.push(ref);
    }
    const tela = ordenadas.slice(0, 6).join(', ') + (ordenadas.length > 6 ? ` e mais ${ordenadas.length - 6}` : '');
    return `${base}; na tela: ${tela}.`
        + (faltando.length ? ` NA TELA E FORA DO CRM: ${faltando.join(', ')}.` : '');
}

/** Mês inteiro anterior à ativação da UC: não há conta a buscar. */
function antesDaAtivacao(mesRef, dataAtivacao) {
    if (!dataAtivacao) return false;
    const [mm, yyyy] = mesRef.split('/').map(Number);
    const fimDoMes = new Date(Date.UTC(yyyy, mm, 0)).toISOString().slice(0, 10);
    return fimDoMes < String(dataAtivacao).slice(0, 10);
}

/**
 * Duas razões para não voltar ao portal: o PDF já está guardado, OU a
 * conta foi parcelada. No parcelamento a fatura some da lista de
 * débitos baixáveis, então insistir até desistir aos 60
 * só gasta sessão e pinta a UC de vermelho no Calendário.
 */
async function contaJaGuardada(ucId, mesRef) {
    const [mm, yyyy] = mesRef.split('/');
    const inicioMes = `${yyyy}-${mm}-01`;
    // Date.UTC evita depender do fuso da máquina: mes_referencia é uma coluna DATE.
    // Number(mm) já aponta para o mês seguinte (o construtor é 0-indexed).
    const fimMes = new Date(Date.UTC(Number(yyyy), Number(mm), 1)).toISOString().slice(0, 10);
    const { data } = await supabase
        .from('invoices')
        .select('id, concessionaria_pdf_url, energy_bill_status')
        .eq('uc_id', ucId)
        .gte('mes_referencia', inicioMes)
        .lt('mes_referencia', fimMes)
        .or('concessionaria_pdf_url.not.is.null,energy_bill_status.eq.parcelada')
        .limit(1);
    return data && data.length > 0 ? data[0] : null;
}

async function run() {
    console.log('Iniciando Faturista (Modo CRM/Calendário)...');

    // 1. Identifica o dia atual, mês ref, ou os dias informados via variável de ambiente
    let targetedDays = [];
    let currentMesRef = "";
    let modoJanela = false;
    let modoDias = false;
    const now = new Date();

    // ---- Regra da janela de disponibilidade (modo automático) ----
    // A leitura do dia D refere-se ao MÊS DA LEITURA (confirmado nos dados:
    // data_leitura 2026-07-09 -> mes_referencia 07/2026).
    // A concessionária publica a conta em até ~15 dias, às vezes atrasando mais.
    // Prazos encurtados pelo dono em 23/12/2026 (eram D+5 e 7 dias): a conta da
    // UC 169597503211 estava no portal dois dias depois da leitura.
    const JANELA_INICIO_DIAS = 2;   // só procura a partir de D+2
    const JANELA_RETENTATIVA  = 3;  // repete a cada 3 dias enquanto indisponível
    const JANELA_RETENTATIVA_LOGIN = 7; // senha/credencial: insistir pode bloquear o acesso
    const JANELA_DESISTIR_DIAS = 60; // depois disso é anomalia -> exige ação humana

    // Datas em UTC para não variar com o fuso do runner.
    const hojeUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    function ultimoDiaDoMes(ano, mesIdx) {
        return new Date(Date.UTC(ano, mesIdx + 1, 0)).getUTCDate();
    }

    // Descobre a última leitura que JÁ ocorreu e o mês de referência dela.
    function calcularJanelaUC(diaLeitura, ultimaTentativaISO, esperaDias = JANELA_RETENTATIVA) {
        const ano = hojeUTC.getUTCFullYear();
        const mesIdx = hojeUTC.getUTCMonth();

        // dia_leitura pode não existir no mês (ex.: 31 em fevereiro) -> usa o último dia
        const diaEsteMes = Math.min(diaLeitura, ultimoDiaDoMes(ano, mesIdx));

        let dataLeitura;
        if (hojeUTC.getUTCDate() >= diaEsteMes) {
            dataLeitura = new Date(Date.UTC(ano, mesIdx, diaEsteMes));
        } else {
            const mesAntIdx = mesIdx === 0 ? 11 : mesIdx - 1;
            const anoAnt = mesIdx === 0 ? ano - 1 : ano;
            const diaAnt = Math.min(diaLeitura, ultimoDiaDoMes(anoAnt, mesAntIdx));
            dataLeitura = new Date(Date.UTC(anoAnt, mesAntIdx, diaAnt));
        }

        const diasDesdeLeitura = Math.floor((hojeUTC - dataLeitura) / 86400000);
        const diasUltimaTentativa = ultimaTentativaISO
            // Por data, não por hora: a tentativa das 08:12 comparada com a
            // meia-noite de hoje perdia um dia e a espera saía um dia maior.
            ? Math.round((hojeUTC - new Date(new Date(ultimaTentativaISO).toISOString().slice(0, 10))) / 86400000)
            : Infinity;

        const mesRef = `${String(dataLeitura.getUTCMonth() + 1).padStart(2, '0')}/${dataLeitura.getUTCFullYear()}`;

        let motivo = null;
        let desistiu = false;
        if (diasDesdeLeitura < JANELA_INICIO_DIAS) motivo = `aguarda D+${JANELA_INICIO_DIAS} (leitura há ${diasDesdeLeitura}d)`;
        else if (diasDesdeLeitura > JANELA_DESISTIR_DIAS) { motivo = `desiste: ${diasDesdeLeitura}d sem publicar (>${JANELA_DESISTIR_DIAS}d)`; desistiu = true; }
        else if (diasUltimaTentativa < esperaDias) motivo = `retentativa em ${esperaDias - diasUltimaTentativa}d`;

        return { mesRef, dataLeitura, diasDesdeLeitura, elegivel: motivo === null, motivo, desistiu };
    }

    if (process.env.TARGET_DAYS) {
        const targetStr = process.env.TARGET_DAYS.trim();
        // Regex para YYYY-MM-DD (Modo Dia ou Semana via CRM)
        if (targetStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
            const parts = targetStr.split('-');
            const year = parts[0];
            const month = parts[1];
            const day = parseInt(parts[2], 10);

            targetedDays = [day];
            currentMesRef = `${month}/${year}`;
        }
        // Regex para YYYY-MM (Modo Mês via CRM)
        else if (targetStr.match(/^\d{4}-\d{2}$/)) {
            const parts = targetStr.split('-');
            const year = parts[0];
            const month = parts[1];

            // Fica vazio para buscar todos os dias do mês
            targetedDays = [];
            currentMesRef = `${month}/${year}`;
        }
        // Lista de dias (ex: "5, 12, 18") -- disparo manual e dos bots.
        // O mes-alvo e o da ULTIMA leitura de cada UC, nao o mes do calendario.
        // Disparado em 03/10/2026 com os dias 7,10,13,16,27, o robo procurou
        // 10/2026 (leitura que ainda nao aconteceu) e ignorou a conta 09/2026
        // que estava na tela -- Green Park SE-02 e Guanabara, entre outras.
        else {
            targetedDays = targetStr.split(',').map(d => parseInt(d.trim()));
            modoDias = true;
            currentMesRef = null; // definido POR UC
        }
    } else {
        // Disparo automático (cron diário) -> MODO JANELA.
        // Não filtra por dia de leitura: cada UC calcula seu próprio mês-alvo e
        // sua própria elegibilidade (ver calcularJanelaUC). Regra de negócio:
        // a concessionária tem até 15 dias para publicar a conta, então só faz
        // sentido procurar a partir de D+2 da leitura, repetindo a cada 3 dias.
        modoJanela = true;
        targetedDays = [];
        currentMesRef = null; // definido POR UC
    }

    console.log(`[Faturista] REF: ${currentMesRef || (modoJanela ? "por UC (modo janela)" : "por UC (mês da última leitura)")} | Dias de Leitura: ${targetedDays.length ? targetedDays.join(', ') : 'Todos no Mês'}`);

    // 2. Busca as UCs atendidas por algum driver registrado
    console.log('Pesquisando UCs aptas via código (Supabase)...');

    let query = supabase
        .from('consumer_units')
        .select(`
            id,
            numero_uc,
            numero_uc_anterior,
            data_troca_titularidade,
            subscriber_id,
            titular_fatura_id,
            tipo_unidade,
            geracao_propria,
            concessionaria,
            address,
            tipo_ligacao,
            tarifa_concessionaria,
            desconto_assinante,
            dia_leitura,
            dia_vencimento,
            status,
            data_ativacao,
            data_desligamento,
            acompanhar_conta_ate,
            last_scraping_status,
            last_scraping_at,
            subscriber:subscriber_id (
                id,
                name,
                portal_credentials
            ),
            titular_fatura:titular_fatura_id (
                id,
                name,
                portal_credentials
            )
        `);

    // Com um único driver usa-se ilike direto (idêntico ao comportamento
    // anterior); com vários, um or() de ilikes cobre todos os padrões.
    if (DRIVERS.length === 1) {
        query = query.ilike('concessionaria', DRIVERS[0].matchConcessionaria);
    } else {
        query = query.or(DRIVERS.map(d => `concessionaria.ilike.${d.matchConcessionaria}`).join(','));
    }

    // UC encerrada nao gera mais conta. Tentar todo dia gasta sessao no portal,
    // marca erro vermelho no Calendario de Leituras e -- pior -- grava
    // last_scraping_at, o que joga a UC para o fim da janela de
    // retentativa.
    //
    // As demais entram MESMO sem faturamento ativo (aguardando_conexao,
    // vinculado, sem_geracao, ativacao...): a concessionaria pode emitir conta
    // antes de a UC estar faturando, e essa conta e justamente o aviso de que
    // alguma coisa mudou. Decisao do dono em 25/08/2026.
    // UC encerrada sai da fila -- MENOS enquanto houver acompanhamento aberto.
    //
    // Depois do desligamento a concessionaria ainda emite: a conta final
    // proporcional, que e devida, e as vezes contas de periodo posterior, que
    // nao sao. Sem acompanhar, ninguem descobre. Acompanhando para sempre, o
    // robo fica consultando conta desligada imaginando erro.
    //
    // O prazo e explicito por UC em acompanhar_conta_ate (padrao 90 dias, ~3
    // ciclos, a partir do desligamento ou da descoberta). Vencido, a UC sai
    // sozinha -- se ainda vier conta, o caso e juridico e nao de robo.
    const STATUS_ENCERRADOS = ['cancelado', 'cancelado_inadimplente', 'desconectado', 'desligado_por_tt'];
    const hojeISO = hojeUTC.toISOString().slice(0, 10);
    query = query.or(
        `status.not.in.(${STATUS_ENCERRADOS.join(',')}),acompanhar_conta_ate.gte.${hojeISO}`
    );

    // Transferencia de titularidade em curso: a UC esta trocando de codigo de
    // cliente e de titular, entao nao ha login que a alcance -- o robo so
    // conseguiria gravar erro e empurrar a UC para o fim da janela de
    // retentativa. Sai da fila SEM a excecao de acompanhar_conta_ate, que
    // existe para a conta final de UC encerrada e nao se aplica aqui.
    // Decisao do dono em 31/08/2026.
    const STATUS_SEM_ACESSO = ['em_transf_titularidade'];
    query = query.not('status', 'in', `(${STATUS_SEM_ACESSO.join(',')})`);

    if (targetedDays.length > 0) {
        query = query.in('dia_leitura', targetedDays);
    }

    const { data: allUcs, error: ucError } = await query;

    if (ucError) {
        console.error('Erro ao buscar UCs:', ucError.message);
        return;
    }

    // Numero anterior so serve de reserva na busca do card quando e o MESMO
    // imovel renumerado pela concessionaria (o portal pode exibir qualquer um
    // dos dois formatos). Se o numero anterior e cadastro proprio no CRM, ou
    // houve troca de titularidade, ele e outra conta -- usar baixaria a fatura
    // de outro titular para esta UC.
    const soDigitos12 = (n) => String(n || '').replace(/\D/g, '').padStart(12, '0');
    const { data: todosNumeros } = await supabase.from('consumer_units').select('numero_uc');
    const numerosCadastrados = new Set((todosNumeros || []).map(u => soDigitos12(u.numero_uc)));

    // 2.1 Refinamento Híbrido: Verifica se a fatura já existe no banco (via código)
    const ucsToScrape = [];
    for (const uc of (allUcs || [])) {
        if (uc.numero_uc) {
            uc.numero_uc = String(uc.numero_uc).trim();
        }
        if (uc.numero_uc_anterior) {
            const anterior = String(uc.numero_uc_anterior).trim();
            uc.numero_uc_anterior = (uc.data_troca_titularidade || numerosCadastrados.has(soDigitos12(anterior)))
                ? null
                : anterior;
        }

        // Sem titular não há login de portal: o agrupamento é por titular das
        // credenciais, então uma UC sem `titular_fatura` nem `subscriber` cria
        // um grupo com titular nulo e derruba o lote inteiro. Barrar aqui, antes
        // da fila, deixa a UC visível no CRM com o motivo em vez de matar as
        // outras 24.
        if (!uc.titular_fatura && !uc.subscriber) {
            console.error(`[Faturista] ERRO: UC ${uc.numero_uc} não tem titular da fatura nem assinante. Pulando.`);
            await updateUCStatus(uc.id, 'error', 'UC sem titular da fatura e sem assinante: não há credenciais de portal para acessá-la.');
            continue;
        }

        uc.driver = resolverDriver(uc.concessionaria);
        if (!uc.driver) {
            console.error(`[Faturista] ERRO: Nenhum driver para a concessionária "${uc.concessionaria}" (UC ${uc.numero_uc}). Pulando.`);
            await supabase
                .from('consumer_units')
                .update({
                    last_scraping_status: 'error',
                    last_scraping_at: new Date().toISOString(),
                    last_scraping_error: 'concessionaria sem driver de automacao'
                })
                .eq('id', uc.id);
            continue;
        }

        const uf = uc.address?.uf?.toUpperCase();
        uc.escopoAlvo = uc.driver.resolverEscopo({ uf, concessionaria: uc.concessionaria });

        if (!uc.escopoAlvo) {
            console.error(`[Faturista] ERRO: ${uc.driver.rotuloEscopo} não resolvido para UC ${uc.numero_uc} (UF: ${uf}, Conc: ${uc.concessionaria}). Pulando.`);
            await supabase
                .from('consumer_units')
                .update({
                    last_scraping_status: 'error',
                    last_scraping_at: new Date().toISOString(),
                    last_scraping_error: 'estado nao resolvido'
                })
                .eq('id', uc.id);
            continue;
        }
        // MODO JANELA: cada UC tem seu próprio mês-alvo (derivado da data da leitura)
        // e sua própria elegibilidade. No modo manual (TARGET_DAYS) segue o mês global.
        //
        // CONTA ATRASADA DO MÊS ANTERIOR: o alvo é sempre a ÚLTIMA leitura, então
        // quando a concessionária publica uma conta depois da leitura seguinte, ela
        // nunca mais era procurada. Em 25/11/2026 dez UCs (Guanabara e Brigitte,
        // contas parceladas pela Cosern) tinham 10/2026 postada no portal e o robô
        // procurava 11/2026. Agora o mês anterior vai junto quando falta no CRM.
        // No modo janela o anterior só pega carona quando o atual está elegível:
        // procurá-lo sozinho gravaria last_scraping_at e empurraria a busca do
        // mês atual para a próxima retentativa.
        if (modoJanela) {
            if (!uc.dia_leitura) {
                console.log(`[Janela] UC ${uc.numero_uc}: sem dia_leitura cadastrado. Pulando.`);
                continue;
            }
            // Tentativa que morreu no portal não conta: a conta nem chegou a ser
            // procurada, então a UC volta à fila na rodada seguinte.
            const portalFalhou = falhaPassageiraDoPortal(uc);
            const j = calcularJanelaUC(
                uc.dia_leitura,
                portalFalhou ? null : uc.last_scraping_at,
                falhaDeCredencial(uc) ? JANELA_RETENTATIVA_LOGIN : JANELA_RETENTATIVA,
            );
            uc.mesRefAlvo = j.mesRef;
            if (!j.elegivel) {
                console.log(`[Janela] UC ${uc.numero_uc} (leitura dia ${uc.dia_leitura}, ref ${j.mesRef}): ${j.motivo}`);

                // SINALIZAÇÃO NO CRM: quando a automação DESISTE (>60d sem a conta
                // ser publicada), a UC não pode sumir em silêncio da fila — precisa
                // ficar visível no Calendário de Leituras para ação humana.
                if (j.desistiu) {
                    await sinalizarDesistencia(uc, j);
                }
                continue;
            }
            console.log(`[Janela] UC ${uc.numero_uc}: elegível — leitura há ${j.diasDesdeLeitura}d, buscando ${j.mesRef}`);
        } else if (modoDias) {
            uc.mesRefAlvo = calcularJanelaUC(uc.dia_leitura, null).mesRef;
        } else {
            uc.mesRefAlvo = currentMesRef;
        }

        // Anterior primeiro: a última passada é a que fica no status da UC.
        const anterior = mesAnterior(uc.mesRefAlvo);
        const refs = [];
        if (anterior && !antesDaAtivacao(anterior, uc.data_ativacao)) {
            refs.push({ ref: anterior, atrasada: true });
        }
        refs.push({ ref: uc.mesRefAlvo, atrasada: false });

        for (const { ref, atrasada } of refs) {
            const existente = await contaJaGuardada(uc.id, ref);
            if (existente) {
                if (atrasada) continue; // o normal: a conta anterior já está no CRM
                const motivo = existente.concessionaria_pdf_url ? 'já existe' : 'parcelada pela concessionária';
                console.log(`[Código] UC ${uc.numero_uc}: Fatura [${ref}] ${motivo}. Pulando scrape.`);
                if (existente.concessionaria_pdf_url && uc.last_scraping_status !== 'success') {
                    await updateUCStatus(uc.id, 'success', 'Fatura detectada via consulta de banco de dados.');
                }
            } else {
                console.log(`[Código] UC ${uc.numero_uc}: Fatura [${ref}] pendente${atrasada ? ' (mês anterior, ainda não está no CRM)' : ''}. Adicionando à fila do Agente.`);
                ucsToScrape.push({ ...uc, mesRefAlvo: ref, contaAtrasada: atrasada });
            }
        }
    }

    if (ucsToScrape.length === 0) {
        console.log('Nenhuma UC necessita de intervenção do Agente Playwright no momento.');
        return;
    }

    console.log(`\nMarcando ${ucsToScrape.length} UCs como PROCESSING no banco de dados...`);
    for (const uc of ucsToScrape) {
        const { error } = await supabase
            .from('consumer_units')
            .update({
                last_scraping_status: 'processing',
                last_scraping_error: null
            })
            .eq('id', uc.id);
        if (error) console.error(`[Faturista] Erro RLS ao marcar processing em UC ${uc.id}:`, error.message);
    }

    console.log(`\nAgente Playwright Iniciado para ${ucsToScrape.length} UCs.`);

    // 3. Agrupa: driver -> titular das credenciais -> escopo (estado, no caso da Neoenergia).
    //    O driver vem primeiro porque cada portal exige seu próprio navegador.
    const porDriver = ucsToScrape.reduce((acc, uc) => {
        const driverId = uc.driver.id;
        if (!acc[driverId]) acc[driverId] = { driver: uc.driver, titulares: {} };

        const effectiveSub = uc.titular_fatura || uc.subscriber;
        const subId = effectiveSub?.id || uc.subscriber_id;
        const titulares = acc[driverId].titulares;

        if (!titulares[subId]) {
            titulares[subId] = {
                subscriber: effectiveSub,
                subscriberId: subId,
                credenciaisDaLinha: effectiveSub?.portal_credentials,
                escopos: {}
            };
        }

        const escopo = uc.escopoAlvo;
        if (!titulares[subId].escopos[escopo]) {
            titulares[subId].escopos[escopo] = [];
        }

        titulares[subId].escopos[escopo].push(uc);
        return acc;
    }, {});

    const totalTitulares = Object.values(porDriver)
        .reduce((n, g) => n + Object.keys(g.titulares).length, 0);
    // ucsToScrape, não allUcs: o log anterior anunciava as 25 UCs consultadas
    // enquanto o agente ia processar 3, o que fazia a saída parecer travada.
    console.log(`[Faturista] Iniciando processamento de ${ucsToScrape.length} UCs em ${totalTitulares} contas de titular.`);

    // 4. Um navegador por driver — as exigências de anti-bot são do portal,
    //    não do orquestrador (ver launchOptions/contextOptions do driver).
    //
    //    Mas um CONTEXTO por titular. Até 18/09/2026 o contexto e a página eram
    //    únicos por driver e o titular seguinte herdava o estado do anterior: em
    //    14/09 os grupos depois do primeiro ficaram presos em "Clicando para abrir
    //    modal de login..." e em 18/09 o modal "Aconteceu um erro inesperado" da
    //    Bennaya ficou aberto e derrubou o grupo do Waldiney, que nem chegou a
    //    digitar. Falha de um titular não pode contaminar o próximo.
    for (const driverId in porDriver) {
        const { driver, titulares } = porDriver[driverId];

        const browser = await chromium.launch(driver.launchOptions());

        // Processa cada grupo (Titular)
        for (const subId in titulares) {
            const group = titulares[subId];
            const { subscriber, escopos } = group;
            const escoposList = Object.keys(escopos);

            if (escoposList.length === 0) continue;

            const allUcsCount = Object.values(escopos).reduce((acc, curr) => acc + curr.length, 0);
            // Defesa em profundidade: a UC sem titular já foi barrada antes da
            // fila, mas o nome não pode ser o que derruba um lote de 25.
            const nomeTitular = subscriber?.name || `(titular ${subId} sem cadastro)`;
            console.log(`\n=== Processando Assinante: ${nomeTitular} (${allUcsCount} UCs em ${escoposList.length} ${driver.rotuloEscopo.toLowerCase()}(s)) ===`);

            const creds = await carregarCredenciais(group.subscriberId, group.credenciaisDaLinha);

            if (!creds?.login || !creds?.password) {
                console.error(`Status: ERRO - Credenciais não encontradas para o assinante ${nomeTitular}`);
                for (const escopo in escopos) {
                    for (const uc of escopos[escopo]) {
                        await updateUCStatus(uc.id, 'error', 'Credenciais de acesso não configuradas.');
                    }
                }
                continue;
            }

            // Sessão limpa deste titular: nada de cookies, modal ou rota do anterior.
            const context = await browser.newContext(driver.contextOptions());
            const page = await context.newPage();

            // Os helpers apontam para a página DESTE grupo, não para uma página
            // compartilhada capturada fora do loop.
            async function takeScreenshot(name, opts = {}) {
                if (!fs.existsSync(DEBUG_DIR)) fs.mkdirSync(DEBUG_DIR, { recursive: true });
                await page.screenshot({ path: `${DEBUG_DIR}/${name}_${Date.now()}.png`, ...opts })
                    .catch((e) => console.error(`   [Faturista] Screenshot ${name} falhou: ${e.message}`));
            }

            const ctx = {
                log: (msg) => console.log(msg),
                screenshot: takeScreenshot,
                downloadDir: DOWNLOAD_DIR,
            };

            try {
                await driver.login(page, creds, ctx);

                for (const escopoAlvo of escoposList) {
                    const ucsDoEscopo = escopos[escopoAlvo];
                    console.log(`\n--- Processando ${driver.rotuloEscopo}: ${escopoAlvo} (${ucsDoEscopo.length} UCs) ---`);

                    await driver.selecionarEscopo(page, escopoAlvo, ctx);

                    for (const uc of ucsDoEscopo) {
                        try {
                            console.log(`-> UC: ${uc.numero_uc}`);

                            const r = await driver.capturarFatura(page, uc, uc.mesRefAlvo, ctx);

                            if (r.resultado === 'conta_minima') {
                                // A concessionária não emite PDF/boleto — o saldo acumula
                                // para o mês seguinte. Registrar evita reprocessar todo dia.
                                await upsertInvoice(uc, r.ref, {
                                    reading_status: 'processing',
                                    reading_error: '[INFO] Conta minima - concessionaria nao emite PDF/boleto; saldo acumula para o mes seguinte. Nao reprocessar.',
                                    status: 'sem_faturamento',
                                    valor_concessionaria: r.valor,
                                    is_placeholder: false,
                                });
                                await updateUCStatus(uc.id, 'success');

                            } else if (r.resultado === 'baixada') {
                                // Upload e gravação ficam no orquestrador; se falharem, a
                                // fatura é marcada com erro igual a uma falha de download.
                                try {
                                    const storagePath = await uploadToSupabase(r.localPath, uc.numero_uc, r.fileName);

                                    // Estágio 2: lê o PDF e completa a fatura. A leitura pode
                                    // falhar sem que o download se perca — nesse caso a fatura
                                    // fica gravada com o PDF e o motivo, para revisão.
                                    let extraidos = { reading_status: 'processing', reading_error: null };
                                    try {
                                        const ex = await extrairDoArquivo(r.localPath, {
                                            supabaseUrl: process.env.SUPABASE_URL,
                                            supabaseKey: process.env.SUPABASE_KEY,
                                            valorPortal: r.valor,
                                            refAlvo: r.ref,
                                            tipoUnidade: uc.tipo_unidade,
                                            geracaoPropria: uc.geracao_propria,
                                        });
                                        extraidos = ex.colunas;
                                        if (ex.veredito.ok) {
                                            console.log(`   [Extração] ${ex.colunas.consumo_kwh} kWh | compensado ${ex.colunas.consumo_compensado} | venc ${ex.colunas.vencimento_concessionaria} | R$ ${ex.veredito.totalPdf.toFixed(2)} confere com portal e código de barras`);
                                        } else {
                                            console.warn(`   [Extração] CONFERIR: ${ex.veredito.problemas.join('; ')}`);
                                        }
                                    } catch (exErr) {
                                        console.error(`   [Extração] falhou:`, exErr.message);
                                        extraidos = {
                                            reading_status: 'error',
                                            reading_error: `Falha na leitura do PDF: ${exErr.message}`.substring(0, 500),
                                        };
                                    }

                                    const { data: gravada } = await upsertInvoice(uc, r.ref, {
                                        concessionaria_pdf_url: storagePath,
                                        status: 'sem_faturamento',
                                        valor_concessionaria: r.valor,
                                        is_placeholder: false,
                                        // A conta baixou normalmente; parcelada é
                                        // etiqueta da forma de pagamento imposta pela
                                        // concessionária, não impedimento de leitura.
                                        //
                                        // Sem parcelamento, a conta é a pagar: 'a_vencer'.
                                        // O robô nunca gravava nada aqui, a linha ficava
                                        // 'pendente' e a tela INVENTAVA o rótulo ("Baixada")
                                        // ao ver PDF e valor -- a Santa Maria ficou 14 dias
                                        // vencida exibida como resolvida. Vencida é derivado
                                        // da data pela tela; 'pago' e 'contestada' só mudam
                                        // por decisão de gente, e esta gravação só ocorre na
                                        // primeira baixa (conta com PDF é pulada depois).
                                        energy_bill_status: r.parcelada ? 'parcelada' : await statusInicialDaConta(uc, r.ref),
                                        ...extraidos,
                                    });
                                    await updateUCStatus(uc.id, 'success');
                                    await calcularValorDoAssinante(uc, gravada?.id);
                                    await registrarSuspeitaDesligamento(uc, gravada?.id);
                                    await guardarContasExtras(uc, r, gravada?.id);
                                } catch (upErr) {
                                    console.error(`   [Faturista] Falha ao guardar o PDF:`, upErr.message);
                                    await upsertInvoice(uc, r.ref, {
                                        reading_status: 'error',
                                        reading_error: `Falha no download: ${upErr.message}`,
                                        status: 'sem_faturamento',
                                        is_placeholder: true,
                                    });
                                    await updateUCStatus(uc.id, 'not_available', 'Hoje é dia de leitura, mas a fatura ainda não foi postada no portal.');
                                }

                            } else if (r.resultado === 'falha_download') {
                                await upsertInvoice(uc, r.ref, {
                                    reading_status: 'error',
                                    reading_error: `Falha no download: ${r.erro}`,
                                    status: 'sem_faturamento',
                                    is_placeholder: true,
                                });
                                await updateUCStatus(uc.id, 'not_available', 'Hoje é dia de leitura, mas a fatura ainda não foi postada no portal.');

                            } else if (r.resultado === 'parcelada') {
                                // A conta existe e o valor é conhecido, mas não há PDF
                                // para baixar nesta tela. Gravar zero seria pior que
                                // gravar o valor: some a obrigação com a concessionária.
                                console.log(`   Fatura [${r.ref}] parcelada pela concessionária — registrada sem PDF (R$ ${r.valor}).`);
                                await upsertInvoice(uc, r.ref, {
                                    status: 'sem_faturamento',
                                    energy_bill_status: 'parcelada',
                                    valor_concessionaria: r.valor,
                                    reading_status: 'error',
                                    reading_error: '[ATENCAO] Conta parcelada pela concessionaria e sem PDF nesta tela. Valor lido da lista de debitos. Lancar as parcelas e anexar a fatura manualmente para liberar a leitura de energia compensada.',
                                    is_placeholder: true,
                                });
                                await updateUCStatus(uc.id, 'not_available', 'Conta parcelada pela concessionária: sem PDF para download nesta tela.');

                            } else {
                                console.log('   Fatura não disponível no portal ainda.');
                                // O que estava na tela vai junto para o CRM. Até 25/11/2026 só
                                // "não postada" chegava ao banco, e o bot Leiturista não tinha
                                // como saber que a 10/2026 estava no portal enquanto o robô
                                // procurava 11/2026. Só leitura: nada aqui grava em invoices.
                                const msg = await mensagemNaoPostada(uc, r.refsVistas || []);
                                await updateUCStatus(uc.id, 'not_available', msg);
                            }
                        } catch (ucErr) {
                            console.error(`   Erro UC ${uc.numero_uc}: ${ucErr.message}`);
                            await updateUCStatus(uc.id, 'error', ucErr.message.substring(0, 255));
                            await takeScreenshot(`erro_uc_${uc.numero_uc}`);
                        }
                    } // end ucs loop
                } // end escopos loop
            } catch (groupErr) {
                console.error(`Erro Crítico no Grupo ${nomeTitular}:`, groupErr.message);
                for (const escopo in escopos) {
                    for (const uc of escopos[escopo]) {
                        await updateUCStatus(uc.id, 'error', `Erro de login/portal: ${groupErr.message}`);
                    }
                }
                await takeScreenshot(`erro_grupo_${subId}`);
            } finally {
                console.log('Finalizando sessão do assinante...');
                await driver.encerrarSessao(page, context).catch(() => {});
                await context.close().catch(() => {});
            }
        }

        await browser.close();
    }

    console.log('\nProcesso Calendário Neoenergia Finalizado.');

    try {
        console.log('Executando verificação de lembretes/gatilhos de vencimento...');
        const { error: rpcError } = await supabase.rpc('fn_check_invoice_due_reminders');
        if (rpcError) {
            console.error('Erro ao processar lembretes de vencimento (RPC):', rpcError.message);
        } else {
            console.log('Verificação de lembretes concluída com sucesso.');
        }
    } catch (rpcErr) {
        console.error('Falha ao chamar RPC de lembretes:', rpcErr.message);
    }
}

/**
 * Credenciais do portal para um titular de fatura.
 *
 * A senha não vive mais na linha do assinante: fica cifrada no Vault, e a
 * única forma de lê-la é a RPC abaixo, com EXECUTE concedido só ao
 * service_role. Qualquer usuário logado no CRM enxerga a linha inteira do
 * assinante — era por ali que a senha vazava.
 *
 * O fallback no jsonb cobre o intervalo entre esta versão e a migração dos
 * segredos; depois dela o campo `password` já não existe.
 */
async function carregarCredenciais(subscriberId, credenciaisDaLinha) {
    if (!subscriberId) return credenciaisDaLinha || null;

    const { data, error } = await supabase.rpc('fn_get_portal_credentials', {
        p_entidade: 'subscribers',
        p_id: subscriberId,
    });

    if (error) {
        console.warn(`[Faturista] RPC de credenciais falhou (${error.message}); usando o campo antigo.`);
    } else if (data && data.length > 0 && data[0].senha) {
        return { login: data[0].login, password: data[0].senha };
    }

    return credenciaisDaLinha || null;
}

/** Grava a fatura do mês-alvo da UC. `ref` no formato MM/AAAA. */
/**
 * Guarda as contas ADICIONAIS que o portal trouxe na mesma referencia.
 *
 * A concessionaria emite mais de uma conta com o mesmo mes de referencia
 * quando o ciclo e partido -- troca de titularidade, religacao, refaturamento.
 * Verificado em 31/08/2026 na UC 7030765391: 08/2026 com dois periodos,
 * 09/07-10/08 (R$ 1.700,90) e 10/08-21/08 (R$ 509,06, a conta final da TT).
 *
 * `invoices` tem UNIQUE (uc_id, mes_referencia): so cabe uma por mes. Gravar a
 * segunda por upsert SOBRESCREVERIA a primeira em silencio -- pior que nao
 * baixar. Entao aqui o PDF vai para o Storage (nada se perde) e a fatura
 * gravada recebe um aviso legivel, para o auditor lancar a outra a mao.
 *
 * A chave de `invoices` precisa incluir o periodo para isso deixar de ser
 * manual; enquanto nao inclui, o minimo e nao perder o documento nem o aviso.
 */
async function guardarContasExtras(uc, r, invoiceId) {
    const extras = r.extras || [];
    if (extras.length === 0) return;

    const descricoes = [];
    for (const extra of extras) {
        let caminho = null;
        try {
            caminho = await uploadToSupabase(extra.localPath, uc.numero_uc, extra.fileName);
        } catch (e) {
            console.error(`   [Faturista] Falha ao guardar PDF da conta extra: ${e.message}`);
        }
        const venc = extra.vencimentoPortal || 'sem vencimento';
        descricoes.push(`R$ ${extra.valor} venc ${venc}${caminho ? ' -> ' + caminho : ' (PDF nao salvo)'}`);
        console.log(`   [Faturista] Conta extra em ${r.ref}: R$ ${extra.valor} venc ${venc}`);
    }

    const aviso = `[ATENCAO] A concessionaria emitiu ${extras.length + 1} contas na referencia ${r.ref}. `
        + `Esta linha e a primeira (R$ ${r.valor} venc ${r.vencimentoPortal || '?'}). `
        + `Nao cabe mais de uma conta por mes na mesma UC, entao a(s) outra(s) NAO foram lancadas: `
        + descricoes.join(' ; ')
        + `. Conferir e lancar manualmente.`;

    if (!invoiceId) return;
    const { error } = await supabase
        .from('invoices')
        .update({ reading_status: 'error', reading_error: aviso.substring(0, 1000) })
        .eq('id', invoiceId);
    if (error) console.error(`   [Faturista] Falha ao registrar aviso de conta extra: ${error.message}`);
}

/**
 * Status da conta de energia na primeira baixa: 'a_vencer', a menos que alguém
 * já tenha decidido outra coisa na mão (pago, contestada, inconsistente).
 * Reler o valor evita que uma nova baixa desfaça um "pago" e leve a uma
 * segunda quitação.
 */
async function statusInicialDaConta(uc, ref) {
    const [month, year] = ref.split('/').map(Number);
    const { data } = await supabase
        .from('invoices')
        .select('energy_bill_status')
        .eq('uc_id', uc.id)
        .eq('mes_referencia', `${year}-${String(month).padStart(2, '0')}-01`)
        .maybeSingle();
    const atual = data?.energy_bill_status;
    // Inclui os status "pago + divergencia" (17/10/2026): uma nova baixa nao pode
    // transformar uma conta ja paga em 'a_vencer' e convidar a pagar de novo.
    return ['pago', 'contestada', 'inconsistente', 'parcelada', 'inconsistente_pago', 'contestada_pago'].includes(atual)
        ? atual
        : 'a_vencer';
}

async function upsertInvoice(uc, ref, campos) {
    const [month, year] = ref.split('/').map(Number);
    return supabase.from('invoices').upsert({
        uc_id: uc.id,
        mes_referencia: `${year}-${String(month).padStart(2, '0')}-01`,
        reading_checked_at: new Date().toISOString(),
        ...campos
    }, { onConflict: 'uc_id,mes_referencia' }).select('id').single();
}

/**
 * Fecha o valor que o assinante deve.
 *
 * O robô traz quantidades — kWh, compensado, CIP, outras despesas — e nada
 * disso vira dinheiro sozinho. Sem esta chamada a fatura fica com os
 * quantitativos certos e valor zerado, e a tela oferece ao assinante apenas o
 * repasse fixo: a UC 7030004455 saiu por R$ 38,12 (IP 36,94 + outros 1,18)
 * quando o devido eram R$ 303,75. Esse tipo de erro nao parece defeito, parece
 * uma conta baixa -- e por isso passa.
 *
 * A conta e a mesma que a tela faz, mas mora no banco: uma formula so, usada
 * pelo robo e pelo formulario. Ela tambem congela na fatura a tarifa e o
 * desconto usados, para o faturamento historico continuar reproduzivel quando
 * o cadastro mudar.
 */
async function calcularValorDoAssinante(uc, invoiceId) {
    if (!invoiceId) return;

    const { data, error } = await supabase.rpc('fn_calcular_fatura', {
        p_invoice_id: invoiceId,
        p_gravar: true,
    });

    if (error) {
        console.error(`   [Faturista] Falha ao calcular o valor do assinante: ${error.message}`);
        return;
    }

    const r = data?.[0];
    if (!r) return;

    const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    console.log(`   [Faturamento] assinante paga ${brl(r.valor_a_pagar)} | economia ${brl(r.economia_reais)}`);
}

/**
 * Desligamento de UC na concessionária.
 *
 * O assinante pede o desligamento direto na concessionária e a B2W só descobre
 * depois — foi o que aconteceu com a UC 7029990055, cujo medidor parou em
 * 29/04/2026 e a Cosern seguiu emitindo conta de períodos posteriores.
 *
 * O sinal está nos dados que o robô já traz: ciclo de leitura curto encerrando
 * a série da UC é assinatura de leitura de encerramento. Quando a suspeita
 * dispara, fica registrada no histórico da UC para alguém conferir no portal e
 * gravar a data — a partir daí a auditoria barra conta de período posterior.
 *
 * Não é prova: ciclo curto também acontece quando a concessionária remaneja o
 * calendário. Por isso registra e avisa, em vez de gravar a data sozinho.
 */
async function registrarSuspeitaDesligamento(uc, invoiceId) {
    if (!invoiceId || uc.data_desligamento) return;

    const { data, error } = await supabase.rpc('fn_suspeita_desligamento', { p_invoice_id: invoiceId });
    if (error) {
        console.warn(`   [Faturista] Não foi possível checar desligamento: ${error.message}`);
        return;
    }

    const s = data?.[0];
    if (!s?.suspeita) return;

    const aviso = `UC ${uc.numero_uc}: última conta com ciclo de ${s.dias_ciclo} dias contra mediana de ${s.mediana} em ${s.ciclos} faturas. Possível desligamento na concessionária — conferir no portal e registrar data_desligamento.`;
    console.warn(`   [ATENÇÃO] ${aviso}`);

    // Idempotente: não repete o mesmo aviso todo dia para a mesma fatura.
    const { data: jaAvisado } = await supabase
        .from('crm_history')
        .select('id')
        .eq('entity_id', uc.id)
        .eq('metadata->>evento', 'suspeita_desligamento')
        .eq('metadata->>invoice_id', invoiceId)
        .limit(1);

    if (jaAvisado && jaAvisado.length > 0) return;

    await supabase.from('crm_history').insert({
        entity_type: 'consumer_unit',
        entity_id: uc.id,
        content: aviso,
        metadata: {
            evento: 'suspeita_desligamento',
            invoice_id: invoiceId,
            dias_ciclo: s.dias_ciclo,
            mediana: s.mediana,
            ciclos: s.ciclos,
        },
    });
}

/**
 * A última tentativa falhou por instabilidade do PORTAL (e não por falta da conta)?
 *
 * Em 18/12/2026 o login da Neoenergia deu "Aconteceu um erro inesperado" para
 * todos os titulares; a falha foi gravada como tentativa e sete UCs ficaram
 * esperando a retentativa (na época, 7 dias) com a conta já postada no portal.
 *
 * Só entram as mensagens de instabilidade conhecidas. O resto espera a
 * retentativa normal; ver falhaDeCredencial para as de senha.
 */
function falhaPassageiraDoPortal(uc) {
    return uc.last_scraping_status === 'error'
        && /Portal instável|Portal travado|Portal não abriu/i.test(uc.last_scraping_error || '');
}

/**
 * Senha recusada, credencial ausente ou login sem resposta (recusa com texto
 * desconhecido cai aqui): repetir login errado a toda hora pode bloquear o
 * acesso do titular, então estas esperam JANELA_RETENTATIVA_LOGIN.
 */
function falhaDeCredencial(uc) {
    return uc.last_scraping_status === 'error'
        && /recusou a credencial|Credenciais de acesso não configuradas|login enviado, mas o portal não respondeu/i.test(uc.last_scraping_error || '');
}

async function updateUCStatus(ucId, status, errorMsg = null) {
    const { error } = await supabase
        .from('consumer_units')
        .update({
            last_scraping_status: status,
            last_scraping_at: new Date().toISOString(),
            last_scraping_error: errorMsg
        })
        .eq('id', ucId);
    if (error) {
        console.error(`[Faturista] Erro ao atualizar UC ${ucId} para '${status}':`, error.message);
    }
}

/**
 * Sinaliza no CRM que a automação DESISTIU de buscar a conta desta UC/mês.
 *
 * Sem isso a UC simplesmente pararia de ser tentada e sumiria da fila em
 * silêncio — ninguém saberia que existe uma conta que nunca foi publicada.
 *
 * A marcação é feita na INVOICE do mês (não só na UC) porque é dela que o
 * Calendário de Leituras lê a cor. Resultado: card VERMELHO (Indisponível)
 * no mês correspondente, com o motivo em reading_error.
 *
 * É idempotente: se já estiver sinalizada, não regrava (evita ruído diário).
 */
async function sinalizarDesistencia(uc, janela) {
    const [mm, yyyy] = janela.mesRef.split('/');
    const mesReferencia = `${yyyy}-${mm}-01`;
    const nota = `[ATENCAO] Automacao desistiu apos ${janela.diasDesdeLeitura} dias sem a concessionaria publicar a conta (leitura em ${janela.dataLeitura.toISOString().slice(0, 10)}). Verificar manualmente no portal ou abrir chamado na concessionaria.`;

    try {
        const { data: existente } = await supabase
            .from('invoices')
            .select('id, reading_error')
            .eq('uc_id', uc.id)
            .eq('mes_referencia', mesReferencia)
            .limit(1);

        // Já sinalizada -> não repete a gravação todo dia
        if (existente && existente.length > 0 && (existente[0].reading_error || '').includes('Automacao desistiu')) {
            return;
        }

        await supabase.from('invoices').upsert({
            uc_id: uc.id,
            mes_referencia: mesReferencia,
            status: 'sem_faturamento',
            reading_status: 'error',
            reading_error: nota,
            reading_checked_at: new Date().toISOString(),
            is_placeholder: true
        }, { onConflict: 'uc_id,mes_referencia' });

        await supabase
            .from('consumer_units')
            .update({
                last_scraping_status: 'error',
                last_scraping_error: nota,
                last_scraping_at: new Date().toISOString()
            })
            .eq('id', uc.id);

        console.log(`   [ATENÇÃO] UC ${uc.numero_uc} sinalizada no CRM: conta de ${janela.mesRef} não publicada em ${janela.diasDesdeLeitura} dias.`);
    } catch (e) {
        console.error(`   Falha ao sinalizar desistência da UC ${uc.numero_uc}:`, e.message);
    }
}

async function uploadToSupabase(localPath, ucNumber, fileName) {
    const fileBuffer = fs.readFileSync(localPath);
    const storagePath = `invoices/${ucNumber}/${fileName}`;

    const { data, error } = await supabase.storage
        .from('energy-bills')
        .upload(storagePath, fileBuffer, {
            contentType: 'application/pdf',
            upsert: true
        });

    if (error) throw error;

    return storagePath;
}

if (!fs.existsSync(DOWNLOAD_DIR)) fs.mkdirSync(DOWNLOAD_DIR);

// ---------------------------------------------------------------------------
// Registro da execução, no mesmo formato do emissor e do enviador.
//
// `last_scraping_status` responde por UC e só guarda o ÚLTIMO valor — foi por
// isso que, em 04/09/2026, não deu para saber se o faturista tinha rodado nos
// dias anteriores: as rodadas recentes sobrescreveram o histórico e o resto era
// suposição. Aqui fica uma linha por execução, com origem e erro.
//
// A linha abre ANTES do `run()`, então morte precoce também deixa rastro.
// ---------------------------------------------------------------------------
const origemDaExecucao = () =>
    process.env.GITHUB_ACTIONS === 'true' ? (process.env.GITHUB_EVENT_NAME || 'ci') : 'local';

(async () => {
    let execId = null;
    try {
        const { data } = await supabase
            .from('robo_execucoes')
            .insert({ robo: 'faturista', aplicou: true, detalhe: { origem: origemDaExecucao() } })
            .select('id')
            .single();
        execId = data?.id ?? null;
    } catch (e) {
        console.log(`[aviso] não consegui registrar a execução: ${e.message}`);
    }

    const fechar = (campos) =>
        execId
            ? supabase.rpc('fn_fechar_execucao_robo', {
                  p_id: execId,
                  p_processados: campos.processados ?? 0,
                  p_sucesso: campos.sucesso ?? 0,
                  p_falha: campos.falha ?? 0,
                  p_bloqueados: 0,
                  p_erro: campos.erro ?? null,
                  p_detalhe: campos.detalhe ?? null,
              }).then(() => {}, () => {})
            : Promise.resolve();

    const inicio = new Date().toISOString();

    try {
        await run();

        // Conta pelo que ficou gravado nas UCs nesta janela — o próprio dado que
        // o faturista existe para produzir, em vez de um contador paralelo.
        const { data: ucs } = await supabase
            .from('consumer_units')
            .select('last_scraping_status')
            .gte('last_scraping_at', inicio);

        const total = (ucs || []).length;
        const ok = (ucs || []).filter((u) => u.last_scraping_status === 'success').length;
        await fechar({
            processados: total,
            sucesso: ok,
            falha: total - ok,
            detalhe: { origem: origemDaExecucao() },
        });
    } catch (e) {
        console.error('Erro fatal no faturista:', e.message);
        await fechar({ erro: String(e.message).slice(0, 1000), detalhe: { origem: origemDaExecucao() } });
        process.exitCode = 1;
    }
})();
