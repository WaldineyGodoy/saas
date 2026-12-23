/**
 * Driver: Neoenergia — Agência Virtual (https://agenciavirtual.neoenergia.com)
 *
 * Concentra TUDO que é específico deste portal: URL, rotas da SPA (Angular),
 * seletores, fluxo de download e as peculiaridades descobertas em campo.
 * O scraper.js é o orquestrador e não deve conhecer nada disso.
 *
 * Contrato de um driver (ver drivers/index.js):
 *   id, nome, matchConcessionaria, loginUrl, rotuloEscopo
 *   launchOptions(), contextOptions()
 *   resolverEscopo({ uf, concessionaria })   -> string | null
 *   login(page, creds, ctx)                  -> lança em caso de falha
 *   selecionarEscopo(page, escopo, ctx)
 *   capturarFatura(page, uc, mesRefAlvo, ctx)-> { resultado, ... }
 *   encerrarSessao(page, context)
 *   parseMesRef(texto)
 *
 * "Escopo" é a abstração do passo de seleção de ESTADO: a Neoenergia opera 5
 * distribuidoras sob um portal único, então é preciso escolher o estado antes
 * de buscar a UC. Portais de concessionária única implementam isso como no-op.
 */


const LOGIN_URL = 'https://agenciavirtual.neoenergia.com/#/login';

// Rotas internas da SPA. Navegação é sempre por location.hash — nunca page.goto():
// goto recarrega a aplicação Angular e derruba a sessão autenticada.
const ROTAS = {
    selecionarEstado: '#/home/selecionar-estado',
    meusImoveis:      '#/home/meus-imoveis',
    consultarDebitos: '#/home/servicos/consultar-debitos',
    historicoConsumo: '#/home/servicos/historico-de-consumo',
};

// Status do CRM em que a UC ja saiu da concessionaria: e o card DESLIGADA do
// portal que tem a conta final. Mesma lista de STATUS_ENCERRADOS do scraper.js.
const STATUS_UC_ENCERRADA = ['cancelado', 'cancelado_inadimplente', 'desconectado', 'desligado_por_tt'];

const UF_TO_ESTADO = {
    RN: 'Rio Grande do Norte',
    BA: 'Bahia',
    PE: 'Pernambuco',
    SP: 'São Paulo',
    MS: 'Mato Grosso do Sul',
};

const CONCESSIONARIA_TO_ESTADO = {
    'neoenergia cosern':     'Rio Grande do Norte',
    'neoenergia coelba':     'Bahia',
    'neoenergia pernambuco': 'Pernambuco',
    'neoenergia celpe':      'Pernambuco',
    'neoenergia elektro':    null,
};

/** Navega dentro da SPA sem recarregar (preserva a sessão). */
async function irPara(page, rota) {
    await page.evaluate((r) => { location.hash = r; }, rota);
    await page.waitForTimeout(3000);
}

/**
 * O spinner de carregamento do portal às vezes não some mais e cobre a tela
 * inteira: em 25/11/2026 ele travou depois da 3ª UC e as 14 buscas seguintes
 * morreram em "locator.click: Timeout" no botão Pesquisar, a sessão toda
 * perdida. Espera ele sumir; se não sumir, recarrega a página e espera de
 * novo. Se nem assim, falha só esta UC com uma mensagem clara.
 */
async function esperarSpinner(page, log, tentativas = 2) {
    const spinner = page.locator('app-spinner .loading-spinner');
    for (let t = 0; t <= tentativas; t++) {
        const sumiu = await spinner.first().waitFor({ state: 'hidden', timeout: 20000 })
            .then(() => true).catch(() => false);
        if (sumiu) return;
        if (t === tentativas) break;
        log(`   [Faturista] Spinner do portal travado. Recarregando a página (${t + 1}/${tentativas})...`);
        await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(5000);
    }
    throw new Error('Portal travado: o carregamento não terminou nem após recarregar a página.');
}

/**
 * Abre "Unidades Consumidoras" com a lista carregada. O portal às vezes a
 * devolve vazia ("Ainda não possui Unidade Consumidora?") para titular que tem
 * UCs: em 23/12/2026 a busca feita nela deu "não encontrada no painel" para a
 * 228989503269 e a 215756303289, ambas do login da Bennaya. Pedir a mesma rota
 * de novo não faz nada (o hash não muda), então sai para a home e volta. É o
 * mesmo remédio do robô de TT (tt_filler.js, 18/12/2026).
 *
 * Só a mensagem de lista vazia aciona a repetição, e ANTES de pesquisar: depois
 * da pesquisa ela também pode querer dizer que a UC não é deste titular.
 */
async function abrirListaDeUCs(page, log, tentativas = 3) {
    for (let t = 1; t <= tentativas; t++) {
        await irPara(page, ROTAS.meusImoveis);
        await page.waitForTimeout(3000);
        await esperarSpinner(page, log);
        const texto = await page.evaluate(() => document.body.innerText || '');
        if (!/Ainda não possui Unidade Consumidora/i.test(texto)) return;
        if (t === tentativas) break;
        log(`   [Faturista] Portal devolveu a lista de UCs vazia. Saindo e voltando (${t}/${tentativas - 1})...`);
        await irPara(page, '#/home');
    }
    throw new Error('Portal não abriu a lista de unidades consumidoras (veio vazia). Não é UC ausente nem conta ausente.');
}

/** "1.234,56" | "1234.56" | "1234,56" -> Number */
function parseValor(raw) {
    if (!raw) return 0;
    const cleaned = String(raw).trim();
    if (cleaned.includes(',') && cleaned.includes('.')) return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
    if (cleaned.includes(',')) return parseFloat(cleaned.replace(',', '.'));
    return parseFloat(cleaned);
}

/** Extrai "R$ x" do texto da linha da fatura. */
function valorDaLinha(rowText) {
    const m = rowText.match(/R\$\s*([\d,.]+)/);
    return m && m[1] ? parseValor(m[1]) : 0;
}

/** Aplica máscara de CPF (11 dígitos) ou CNPJ (14) — o portal autentica por documento. */
function formatDoc(v) {
    const d = (v || '').replace(/\D/g, '');
    if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    return v;
}

/**
 * Marca de conta parcelada na linha do portal.
 *
 * A Neoenergia parcela de forma UNILATERAL: quando não consegue faturar a
 * conta no prazo, emite a fatura e já a parcela, para cumprir o prazo de
 * emissão da ANEEL. Não é acordo pedido pelo cliente e não é sinal de
 * inadimplência — e, principalmente, a fatura EXISTE (é dela que saem consumo
 * e energia compensada, necessários para faturar o assinante da B2W).
 */
const PADRAO_PARCELADA = /PARCELAD|PARCELAMENTO|ACORDO/i;

function parseMesRef(texto) {
    const months = {
        'JAN': '01', 'FEV': '02', 'MAR': '03', 'ABR': '04', 'MAI': '05', 'JUN': '06',
        'JUL': '07', 'AGO': '08', 'SET': '09', 'OUT': '10', 'NOV': '11', 'DEZ': '12'
    };
    if (!texto) return null;
    const t = String(texto).toUpperCase();

    // ATENÇÃO: o portal renderiza SEM espaços -> "REFERÊNCIAJULHO/2026VENCIMENTO26/08/26".
    // Por isso não dá para capturar "[A-Z]+/ANO" (pegaria "REFERÊNCIAJULHO").
    // Busca-se o nome do mês explicitamente, seguido de /ANO.
    const MESES_EXTENSO = {
        'JANEIRO': '01', 'FEVEREIRO': '02', 'MARÇO': '03', 'MARCO': '03',
        'ABRIL': '04', 'MAIO': '05', 'JUNHO': '06', 'JULHO': '07',
        'AGOSTO': '08', 'SETEMBRO': '09', 'OUTUBRO': '10',
        'NOVEMBRO': '11', 'DEZEMBRO': '12'
    };
    for (const [nome, num] of Object.entries(MESES_EXTENSO)) {
        const m = t.match(new RegExp(nome + '\\/(\\d{4})'));
        if (m) return `${num}/${m[1]}`;
    }

    // Abreviações (JUL/2026)
    const porAbrev = t.match(/\b(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/(\d{4})/);
    if (porAbrev) return `${months[porAbrev[1]]}/${porAbrev[2]}`;

    // Formato numérico: 07/2026. NUNCA o pedaço final de uma data: em
    // "10/09/2026" (vencimento de parcela) o "09/2026" é o mês do vencimento,
    // não a referência da conta. Ler isso como referência gravou contas
    // fantasmas 09/2026 com o valor da parcela do acordo de 07/2026.
    const porNumero = t.match(/(?<!\d\/)\b(\d{1,2})\/(\d{4})\b/);
    if (porNumero) return `${porNumero[1].padStart(2, '0')}/${porNumero[2]}`;

    return null;
}

/**
 * Mensagens de falha de login, uma por causa. Vão para
 * consumer_units.last_scraping_error e são lidas por gente e pelos bots do
 * Hermes: até 18/09/2026 as três causas saíam como "Falha na autenticação ou
 * timeout do portal." e o relatório tratava tudo como senha errada — no Green
 * Park a senha estava certa e o portal é que estava instável.
 */
const FALHA_LOGIN = {
    credencial: 'Portal recusou a credencial (usuário ou senha inválidos). Conferir a credencial do titular no CRM.',
    documento: 'Portal recusou a credencial: o CPF/CNPJ de login foi digitado corretamente e o portal o considera inválido. Conferir o login do titular no CRM.',
    instavel: (n) => `Portal instável: "Aconteceu um erro inesperado" persistiu em ${n} tentativas de login. Não é senha errada; tentar de novo mais tarde.`,
    modalNaoAbriu: 'Timeout: o formulário de login do portal não abriu. Não é senha errada.',
    semResposta: 'Timeout: login enviado, mas o portal não respondeu nem mostrou erro. Não é senha errada.',
};

// "Aconteceu um erro inesperado em nosso sistema. Por favor, tente novamente
// mais tarde!" com botão FECHAR — visto em 18/09/2026 logo após submeter.
const PADRAO_ERRO_INESPERADO = /aconteceu um erro inesperado/i;

// Recusa de credencial. O texto exato do portal ainda não foi capturado num
// caso real; o padrão cobre as formulações usuais. Se aparecer uma recusa que
// não casa aqui, ela cai em "semResposta", que ao menos não afirma que a senha
// está certa.
const PADRAO_CREDENCIAL_RECUSADA = /(usu[aá]rio|login|cpf|cnpj|senha|credenciais?|dados)[^.\n]{0,60}(inv[aá]lid|incorret|n[aã]o confere|n[aã]o encontrad)|senha (inv[aá]lida|incorreta)/i;

// "CPF/CNPJ Inválido! Por favor, verifique e tente novamente" é validação de
// FORMATO do campo, não recusa de senha. Visto em 19/09/2026: ao refazer o
// login depois do "erro inesperado", o CPF foi digitado por cima do valor que
// sobrou no campo e virou "83.731.830/6083-73". Só conta como credencial se o
// documento foi conferido no campo e o portal ainda o rejeita.
const PADRAO_DOC_INVALIDO = /cpf\s*\/\s*cnpj\s+inv[aá]lido/i;

const digitos = (v) => String(v || '').replace(/\D/g, '');

// Sem cortar esperas (preferência do dono: lento e completo).
const MAX_ERRO_INESPERADO = 3;
// Teto de envios da senha num mesmo login. Sem ele, um portal mudo recebia a
// senha a cada volta do loop — e reenvio em série pode bloquear o titular.
const MAX_ENVIOS = MAX_ERRO_INESPERADO + 2;
const ESPERA_APOS_ERRO_MS = 30000; // multiplicada pelo nº da tentativa: 30 s, 60 s, 90 s

/** Texto de diálogos, avisos e erros de formulário visíveis — onde o portal fala. */
async function textoDeAvisos(page) {
    return page.evaluate(() => {
        const sel = 'mat-dialog-container, .swal2-popup, .swal2-container, mat-snack-bar-container, mat-error, .mat-error, [role="alert"], [role="dialog"], .toast, .alert';
        return Array.from(document.querySelectorAll(sel))
            .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
            .map((el) => el.innerText || '')
            .join(' \n ');
    }).catch(() => '');
}

/**
 * Classifica o que o portal está dizendo agora:
 * null | 'erro_inesperado' | 'documento_invalido' | 'credencial'.
 */
async function erroDoPortal(page) {
    const avisos = await textoDeAvisos(page);
    const corpo = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    if (PADRAO_ERRO_INESPERADO.test(avisos) || PADRAO_ERRO_INESPERADO.test(corpo)) return 'erro_inesperado';
    if (PADRAO_DOC_INVALIDO.test(avisos) || PADRAO_DOC_INVALIDO.test(corpo)) return 'documento_invalido';
    if (PADRAO_CREDENCIAL_RECUSADA.test(avisos)) return 'credencial';
    return null;
}

/** Esvazia um campo de verdade: Ctrl+A/Backspace sozinho deixou sobra em 19/09. */
async function limparCampo(page, campo) {
    await campo.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await campo.fill('').catch(() => {});
}

/**
 * Digita o CPF/CNPJ e confere o que ficou no campo. Até 3 tentativas.
 * Retorna true se o campo terminou com exatamente os dígitos do documento.
 */
async function digitarDocumento(page, campo, documento, log) {
    const esperado = digitos(documento);
    for (let t = 1; t <= 3; t++) {
        await limparCampo(page, campo);
        await campo.pressSequentially(formatDoc(documento), { delay: 100 });
        const lido = digitos(await campo.inputValue().catch(() => ''));
        if (lido === esperado) return true;
        log(`   [Faturista] Campo CPF/CNPJ ficou com ${lido.length} dígitos em vez de ${esperado.length}; redigitando (${t}/3)...`);
        await page.waitForTimeout(1500);
    }
    return false;
}

/** Digita a senha e confere só o TAMANHO do que ficou (nunca o conteúdo). */
async function digitarSenha(page, campo, senha) {
    for (let t = 1; t <= 2; t++) {
        await limparCampo(page, campo);
        await campo.pressSequentially(senha, { delay: 100 });
        const tamanho = (await campo.inputValue().catch(() => '')).length;
        if (tamanho === senha.length) return true;
        await page.waitForTimeout(1500);
    }
    return false;
}

/** Fecha o modal de erro pelo botão FECHAR (via JS: o modal pode exceder a viewport). */
async function fecharModalDeErro(page) {
    const fechou = await page.evaluate(() => {
        const alvo = Array.from(document.querySelectorAll('button, a, [role="button"]'))
            .find((b) => /^\s*(fechar|ok|entendi)\s*$/i.test(b.innerText || ''));
        if (alvo) { alvo.click(); return true; }
        return false;
    }).catch(() => false);
    if (!fechou) await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(2000);
    return fechou;
}

function erroDeLogin(causa, mensagem) {
    const e = new Error(mensagem);
    e.causa = causa;
    return e;
}

module.exports = {
    id: 'neoenergia',
    nome: 'Neoenergia',

    // Filtro aplicado à coluna consumer_units.concessionaria (ilike).
    matchConcessionaria: 'Neoenergia%',

    loginUrl: LOGIN_URL,
    rotuloEscopo: 'Estado',

    /**
     * Exigências do portal, descobertas na marra:
     * - headless:false é OBRIGATÓRIO — em headless o Akamai devolve Access Denied.
     *   No CI isso funciona porque o processo roda dentro de um display virtual (xvfb-run).
     * - AutomationControlled remove navigator.webdriver; sem a flag o portal
     *   carrega a página mas RECUSA autenticar (fica preso em #/login).
     */
    launchOptions() {
        return {
            headless: process.env.HEADLESS === 'true',
            slowMo: Number(process.env.SLOW_MO || 0),
            args: [
                '--disable-blink-features=AutomationControlled',
                '--no-sandbox',
                '--disable-dev-shm-usage'
            ]
        };
    },

    contextOptions() {
        return {
            viewport: { width: 1280, height: 720 },
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            locale: 'pt-BR',
            timezoneId: 'America/Fortaleza',
            acceptDownloads: true
        };
    },

    /** Resolve o estado a selecionar no portal. Prioriza a UF do endereço. */
    resolverEscopo({ uf, concessionaria }) {
        const ufUpper = (uf || '').toUpperCase();
        const conc = (concessionaria || '').toLowerCase();
        return UF_TO_ESTADO[ufUpper] || CONCESSIONARIA_TO_ESTADO[conc];
    },

    /**
     * Fase 1 — Autenticação.
     * O portal alterna entre home institucional, modal de login e telas logadas
     * sem transição previsível, por isso o loop de tentativas em vez de uma
     * sequência linear. Sucesso = chegou em selecionar-estado ou meus-imoveis.
     *
     * Falha lança Error com `causa` = 'credencial' | 'portal_instavel' |
     * 'modal_nao_abriu' | 'sem_resposta' e mensagem própria de cada uma.
     */
    async login(page, creds, ctx) {
        const { log, screenshot } = ctx;

        log('Acessando portal Neoenergia...');
        await page.goto(LOGIN_URL, { waitUntil: 'load', timeout: 60000 });

        let loggedIn = false;
        let formularioApareceu = false;
        let errosInesperados = 0;
        let envios = 0;
        let docConferido = false;
        let docRecusado = 0;
        // 15 voltas cobriam o caminho feliz; cada "erro inesperado" consome até 3
        // (fechar, reabrir o modal, preencher), então o teto sobe junto.
        const maxVoltas = 15 + 3 * MAX_ERRO_INESPERADO;
        for (let i = 0; i < maxVoltas; i++) {
            await page.waitForTimeout(3000);

            // Sucesso?
            if (page.url().includes('/selecionar-estado') || page.url().includes('/meus-imoveis') || await page.locator('input[placeholder*="Unidade Consumidora"]').isVisible()) {
                log('ACESSO REALIZADO COM SUCESSO!');
                loggedIn = true;
                break;
            }

            // O portal respondeu com erro?
            const erro = await erroDoPortal(page);
            if (erro === 'credencial') {
                // Não insistir: repetir senha recusada pode bloquear o acesso do titular.
                log('   [Faturista] Portal recusou a credencial.');
                await screenshot(`login_credencial_recusada`, { fullPage: true });
                throw erroDeLogin('credencial', FALHA_LOGIN.credencial);
            }
            if (erro === 'documento_invalido' && envios > 0) {
                // Só vale depois de um envio com o documento conferido no campo:
                // aí é o login cadastrado que está errado. Antes disso é sobra no
                // campo, e a volta seguinte redigita.
                if (docConferido && ++docRecusado >= 2) {
                    log('   [Faturista] Portal rejeita o CPF/CNPJ mesmo digitado corretamente.');
                    await screenshot(`login_documento_recusado`, { fullPage: true });
                    throw erroDeLogin('credencial', FALHA_LOGIN.documento);
                }
                log('   [Faturista] Portal marcou "CPF/CNPJ Inválido"; limpando o campo e redigitando.');
            }
            if (erro === 'erro_inesperado') {
                errosInesperados++;
                log(`   [Faturista] Portal exibiu "Aconteceu um erro inesperado" (${errosInesperados}/${MAX_ERRO_INESPERADO}).`);
                await screenshot(`login_erro_inesperado_${errosInesperados}`, { fullPage: true });
                await fecharModalDeErro(page);
                if (errosInesperados >= MAX_ERRO_INESPERADO) {
                    throw erroDeLogin('portal_instavel', FALHA_LOGIN.instavel(errosInesperados));
                }
                const espera = ESPERA_APOS_ERRO_MS * errosInesperados;
                log(`   [Faturista] Aguardando ${espera / 1000}s antes de tentar o login de novo...`);
                await page.waitForTimeout(espera);
                continue;
            }

            // Modal Aberto?
            const userField = page.locator('input#userId, input[name="username"], input[name="j_username"], input[name="cpfCnpj"], mat-form-field:has-text("CPF") input, mat-form-field:has-text("CNPJ") input, input[formcontrolname="login"], input[formcontrolname="usuario"]').first();
            if (await userField.isVisible()) {
                formularioApareceu = true;
                if (envios >= MAX_ENVIOS) {
                    log(`   [Faturista] ${envios} envios sem resposta do portal. Parando para não bloquear o titular.`);
                    break;
                }
                envios++;
                log(`   [Faturista] Preenchendo credenciais para ${creds.login} (envio ${envios}/${MAX_ENVIOS})...`);

                // Documento e senha são digitados e CONFERIDOS no campo antes de
                // enviar. Em 19/09 o CPF entrou por cima de sobra da tentativa
                // anterior e o portal respondeu "CPF/CNPJ Inválido".
                docConferido = await digitarDocumento(page, userField, creds.login, log);
                if (!docConferido) {
                    log('   [Faturista] Não consegui deixar o CPF/CNPJ correto no campo. Reabrindo o login...');
                    await screenshot(`login_campo_documento`, { fullPage: true });
                    envios--; // nada foi enviado
                    await page.goto(LOGIN_URL, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
                    continue;
                }

                const passField = page.locator('input#password, input[name="password"], input[name="j_password"], mat-form-field:has-text("Senha") input, input[type="password"]').first();
                if (!await digitarSenha(page, passField, creds.password)) {
                    log('   [Faturista] Campo de senha não ficou com o tamanho esperado. Reabrindo o login...');
                    envios--;
                    await page.goto(LOGIN_URL, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
                    continue;
                }

                await page.waitForTimeout(2000);
                const enterBtn = page.locator('button:has-text("ENTRAR"), button[type="submit"]').filter({ hasNotText: 'Visitar' }).first();
                if (await enterBtn.isEnabled()) {
                    await enterBtn.click({ noWaitAfter: true });
                } else {
                    await enterBtn.click({ force: true, noWaitAfter: true });
                }
                log('   [Faturista] Submeteu form de login. Aguardando redirecionamento autônomo...');

                // Aguarda o portal decidir para onde jogar (não força nav aqui de primeira).
                // Um modal de erro também encerra a espera: a volta seguinte o trata,
                // em vez de navegar por cima dele como antes.
                try {
                    await page.waitForFunction(() =>
                        location.hash.includes('selecionar-estado') ||
                        location.hash.includes('meus-imoveis') ||
                        !!document.querySelector('input[placeholder*="Unidade Consumidora"]') ||
                        /aconteceu um erro inesperado/i.test(document.body ? document.body.innerText : '') ||
                        !!document.querySelector('mat-error, .mat-error, [role="alert"], mat-snack-bar-container'),
                        { timeout: 15000 });
                    if (await erroDoPortal(page)) continue;
                } catch (e) {
                    if (await erroDoPortal(page)) continue;
                    log('   [Faturista] Sem redirect automático pós-login. Indo para selecionar-estado...');
                    await irPara(page, ROTAS.selecionarEstado);
                    await page.waitForTimeout(3000);
                }

                try {
                    await page.waitForFunction(() =>
                        !!document.querySelector('a.link-page') ||
                        !!document.querySelector('input[placeholder*="Unidade Consumidora"]'),
                        { timeout: 20000 });
                } catch (e) {
                    log('   [Faturista] Timeout aguardando tela de estados/imóveis após fallback. Tirando dump...');
                    await screenshot(`pos_login_fallback_fail`, { fullPage: true });
                    const hashLog = await page.evaluate(() => location.hash);
                    const est = await page.evaluate(() => ({
                        hash: location.hash,
                        bodyLen: document.body.innerText.trim().length,
                        temLinkPage: document.querySelectorAll('a.link-page').length,
                        temRouterOutlet: !!document.querySelector('router-outlet'),
                        ua: navigator.userAgent,
                        webdriver: navigator.webdriver
                    }));
                    log('[DEBUG ESTADO] ' + JSON.stringify(est));
                    log(`   [Faturista] Location hash atual: ${hashLog}`);
                }
                continue;
            }

            // Botão de Abrir Modal Visível?
            const abrirModalBtn = page.locator('button[aria-label="Conectar-se a agência virtual"], button:has-text("LOGIN")').filter({ hasNotText: 'CADASTRE' }).first();
            if (await abrirModalBtn.count() > 0) {
                log(`   [Faturista] Clicando para abrir modal de login...`);
                await abrirModalBtn.click({ force: true }).catch(() => {});
                await page.waitForTimeout(2500);
                continue;
            }
        }

        if (!loggedIn) {
            await screenshot(`login_fail`, { fullPage: true });
            if (errosInesperados > 0) {
                throw erroDeLogin('portal_instavel', FALHA_LOGIN.instavel(errosInesperados));
            }
            throw formularioApareceu
                ? erroDeLogin('sem_resposta', FALHA_LOGIN.semResposta)
                : erroDeLogin('modal_nao_abriu', FALHA_LOGIN.modalNaoAbriu);
        }
    },

    /** Fase 2 — Seleção de estado (a Neoenergia serve 5 distribuidoras no mesmo portal). */
    async selecionarEscopo(page, escopo, ctx) {
        const { log } = ctx;

        log(`   [Faturista] Navegando para ${ROTAS.selecionarEstado}...`);
        await irPara(page, ROTAS.selecionarEstado);
        await page.waitForTimeout(3000);

        const estadoLink = page.locator('a.link-page', { hasText: escopo }).first();
        if (await estadoLink.count() > 0) {
            log(`   [Faturista] Selecionando estado: ${escopo}`);
            await estadoLink.click({ force: true });
            try {
                await page.waitForFunction(() => location.hash.includes('meus-imoveis'), { timeout: 20000 });
                log(`   [Faturista] Roteado para meus-imoveis com sucesso.`);
            } catch (e) {
                console.error('   [Faturista] Timeout aguardando redirecionamento pós-estado.');
            }
        } else {
            console.error(`   [Faturista] Botão do estado ${escopo} não encontrado. Risco de falha na UC.`);
        }
    },

    /**
     * Fases 3 a 5 — abre a UC, procura a fatura do mês-alvo e baixa o PDF.
     *
     * Retorna (nunca grava no banco — isso é responsabilidade do orquestrador):
     *   { resultado: 'baixada',        ref, valor, parcelada, vencimentoPortal, localPath, extras[] }
     *   { resultado: 'conta_minima',   ref, valor }
     *   { resultado: 'parcelada',      ref, valor }   // existe, sem download aqui
     *   { resultado: 'falha_download', ref, erro }
     *   { resultado: 'nao_disponivel', refsVistas[] }  // referências que estavam na tela
     * Lança em erro estrutural (UC não encontrada, botão ausente).
     */
    async capturarFatura(page, uc, mesRefAlvo, ctx) {
        const { log, downloadDir } = ctx;
        // O cadastro guarda o numero em formatos diferentes: uns so com
        // digitos ("7030003955"), outros formatados ("2.236.346.032-16"), e ha
        // ate um com espaco na frente. O portal sempre exibe 12 digitos, sem
        // pontuacao. Normalizar antes de buscar e antes de casar o card.
        //
        // A Cosern renumerou parte das UCs (formato "1.979.118.032-02" e o
        // "70xxxxxxxx"). O card do portal pode trazer qualquer um dos dois,
        // entao o numero anterior entra como segunda tentativa -- o
        // orquestrador so o repassa quando e o mesmo imovel.
        const candidatos = [uc.numero_uc, uc.numero_uc_anterior]
            .map(n => String(n || '').replace(/\D/g, ''))
            .filter((d, i, todos) => d && todos.findIndex(o => o.padStart(12, '0') === d.padStart(12, '0')) === i);

        let ucCardRow = null;
        let paddedUC = null;
        let totalItens = 0;
        const tentados = [];

        for (const digitosUC of candidatos) {
            paddedUC = digitosUC.padStart(12, '0');
            tentados.push(paddedUC);

            // Fase 3: Busca de UC em meus-imoveis (Reset explícito para cada UC)
            await abrirListaDeUCs(page, log);

            const ucSearchInput = page.locator('input[placeholder*="Unidade Consumidora"]').first();
            await ucSearchInput.waitFor({ state: 'visible', timeout: 15000 });
            await ucSearchInput.fill(digitosUC);

            // Clica em Pesquisar
            const pesquisarBtn = page.locator('button', { hasText: 'Pesquisar' }).first();
            if (await pesquisarBtn.isVisible()) {
                await pesquisarBtn.click();
            } else {
                await page.click('button[aria-label="Pesquisar"]');
            }
            await page.waitForTimeout(4000);

            // Casa por DIGITO, nao por substring literal. O hasText comparava o
            // texto do cadastro com o do portal: numero formatado nunca casava, e a
            // UC caia em "card nao visivel" mesmo existindo na concessionaria.
            const itens = page.locator('li');
            totalItens = await itens.count();

            // Depois de uma TT no padrao novo o numero NAO muda: o portal lista
            // dois cards com o mesmo codigo, o contrato encerrado (DESLIGADA) e o
            // novo (LIGADA). Parar no primeiro abria o desligado, e a tela de
            // debitos vinha vazia para a UC ativa -- "fatura nao postada" todo dia
            // (2.157.563.032-89 e 2.100.615.032-02, 10/2026). Juntar todos e
            // escolher pela situacao que o CRM espera.
            const achados = [];
            for (let i = 0; i < totalItens; i++) {
                const item = itens.nth(i);
                const digitosDoItem = (await item.innerText().catch(() => '')).replace(/\D/g, '');
                // Compara com e sem zeros a esquerda: o numero novo da Anatel
                // tem 11 digitos ("497.653.032-53") e o card o exibe assim; o
                // preenchimento ate 12 ("049765303253") nunca casava, embora o
                // portal tivesse achado a UC (03/10/2026, 6 UCs da Guanabara).
                if (digitosDoItem.includes(paddedUC) || digitosDoItem.includes(digitosUC)) {
                    // A situacao vem colada ao CEP no texto; ler pela classe.
                    const situacoes = await item.locator('span.btn-status-imovel').allInnerTexts().catch(() => []);
                    // Um <li> com mais de um card e o conteiner da lista, nao um card.
                    if (situacoes.length > 1) continue;
                    achados.push({ item, situacao: (situacoes[0] || '').trim().toUpperCase() });
                }
            }
            if (achados.length > 0) {
                const querDesligada = STATUS_UC_ENCERRADA.includes(uc.status);
                const escolhido = achados.find(a => (a.situacao === 'DESLIGADA') === querDesligada) || achados[0];
                // O conteiner de um card so tambem casa (mesma situacao): log so
                // quando ha situacoes diferentes, que e o caso da TT.
                if (new Set(achados.map(a => a.situacao)).size > 1) {
                    log(`   [Faturista] ${achados.length} cards com ${paddedUC} (${achados.map(a => a.situacao || '?').join(', ')}). UC ${uc.status} no CRM -> abrindo o ${escolhido.situacao || 'primeiro'}.`);
                }
                ucCardRow = escolhido.item.locator('div.row').first();
            }
            if (ucCardRow && await ucCardRow.count() > 0) break;
            ucCardRow = null;
            if (tentados.length < candidatos.length) {
                log(`   [Faturista] Nenhum card com ${paddedUC}. Tentando o número anterior da UC...`);
            }
        }

        if (ucCardRow) {
            await ucCardRow.click({ force: true });
            const pelo = tentados.length > 1 ? ' (pelo número anterior)' : '';
            log(`   [Faturista] Card UC ${paddedUC} clicado${pelo}. Portal deve redirecionar...`);
            await page.waitForTimeout(4000); // Aguarda o redirect autônomo do portal
        } else {
            throw new Error(`Unidade ${tentados.join(' / ')} não encontrada no painel da concessionária (nenhum card com esse número entre os ${totalItens} listados).`);
        }

        // Fase 4: Lista de Faturas (consultar-debitos)
        log('   [Faturista] Forçando rota para consultar-debitos...');
        await irPara(page, ROTAS.consultarDebitos);
        await page.waitForTimeout(5000);

        // Às vezes o portal devolve para #/home (a página da UC) em vez de
        // abrir a lista de débitos, e o robô lia a home como "nenhuma conta na
        // tela". Visto em 02/12/2026 na 2.157.563.032-89: card certo (Ligada),
        // conta 11/2026 postada, e a URL voltando para #/home. Nesse caso entra
        // pelo caminho de quem usa o site: o atalho "Faturas e 2ª via".
        for (let t = 1; t <= 2 && !page.url().includes('consultar-debitos'); t++) {
            log(`   [Faturista] Portal voltou para ${page.url().split('#')[1] || '/'}; entrando por "Faturas e 2ª via" (${t}/2)...`);
            const atalho = page.locator('text=/Faturas e 2. via/i').first();
            if (await atalho.count() > 0) {
                await atalho.click({ force: true }).catch(() => {});
            } else {
                await irPara(page, ROTAS.consultarDebitos);
            }
            await page.waitForFunction(() => location.hash.includes('consultar-debitos'), { timeout: 15000 }).catch(() => {});
            await page.waitForTimeout(4000);
            log(`   [DIAG] depois do atalho: ${page.url()}`);
            if (ctx.screenshot) await ctx.screenshot(`atalho_faturas_${uc.numero_uc}_${t}`, { fullPage: true }).catch(() => {});
        }
        // Caminho alternativo, visto com o titular em 02/12/2026 na mesma UC:
        // "Histórico de Consumo" tem a sua própria LISTA DE FATURAS, com os
        // mesmos checkboxes (checkItem-N) e o mesmo botão "Download". O fluxo
        // de download abaixo serve para as duas telas.
        if (!page.url().includes('consultar-debitos')) {
            log('   [Faturista] Lista de débitos não abriu; usando a lista de faturas do Histórico de Consumo...');
            await irPara(page, ROTAS.historicoConsumo);
            await page.waitForFunction(() => location.hash.includes('historico-de-consumo'), { timeout: 15000 }).catch(() => {});
            await page.waitForSelector('mat-checkbox[id^="checkItem-"]', { timeout: 20000 }).catch(() => {});
            await page.waitForTimeout(2000);
            log(`   [DIAG] histórico: ${page.url()}`);
        }
        if (!page.url().includes('consultar-debitos') && !page.url().includes('historico-de-consumo')) {
            throw new Error(`Portal não abriu a lista de débitos nem o histórico (ficou em ${page.url().split('#')[1] || '/'}). Não é conta ausente.`);
        }

        const checkboxes = await page.locator('mat-checkbox[id^="checkItem-"]').all();
        let falhaDownload = null;
        // A concessionaria emite mais de uma conta com a MESMA referencia quando
        // o ciclo e partido -- troca de titularidade, religacao, refaturamento.
        // Verificado em 31/08/2026 na UC 7030765391: 08/2026 com dois periodos,
        // 09/07-10/08 (R$ 1.700,90) e 10/08-21/08 (R$ 509,06, a conta final da
        // TT). Parar na primeira tornava a segunda invisivel para o robo.
        const capturas = [];
        // Diagnóstico: quando o alvo não é encontrado, saber o que ESTAVA na tela
        // vale mais que o palpite. Sem isso, "não disponível" some sem rastro.
        const refsVistas = [];

        for (const cb of checkboxes) {
            // Sobe na árvore até achar o bloco que contém a REFERÊNCIA (padrão MES/ANO).
            // Validado no portal: o texto só aparece ~6 níveis acima do mat-checkbox.
            const rowText = await cb.evaluate((el) => {
                let h = el;
                for (let k = 0; k < 8 && h; k++) {
                    const t = (h.textContent || '').replace(/\s+/g, ' ').trim();
                    if (/\/20\d\d/.test(t)) return t;
                    h = h.parentElement;
                }
                return '';
            }).catch((e) => { log('   [DIAG] erro no evaluate: ' + e.message); return ''; });

            const parsedRef = parseMesRef(rowText);
            if (parsedRef) refsVistas.push(parsedRef);
            if (parsedRef !== mesRefAlvo) continue;

            log(`   [Faturista] Fatura [${parsedRef}] localizada na tabela!`);

            // A Neoenergia parcela de forma UNILATERAL: quando não consegue
            // faturar no prazo, emite a conta e já a parcela para cumprir o
            // prazo da ANEEL. Ou seja, parcelada NÃO quer dizer acordo do
            // cliente e NÃO quer dizer ausência de fatura — o PDF existe e é
            // dele que saem consumo e energia compensada. Por isso o download
            // segue normalmente; 'parcelada' é só uma etiqueta a mais.
            const ehParcelada = PADRAO_PARCELADA.test(rowText);
            if (ehParcelada) {
                log(`   [Faturista] Fatura [${parsedRef}] está PARCELADA. Baixando mesmo assim.`);
            }

            // CONTA MÍNIMA não gera PDF nem boleto — a concessionária acumula o
            // valor para o mês seguinte. Insistir no download é perda de tempo.
            if (rowText.toUpperCase().includes('CONTA MÍNIMA')) {
                log(`   [Faturista] Fatura identificada como CONTA MÍNIMA. Pulando download.`);
                return { resultado: 'conta_minima', ref: parsedRef, valor: valorDaLinha(rowText) };
            }

            // Fase 5: Fluxo de Download

            // 1. Marca o checkbox via JS (o <input> do Material é invisível;
            //    click({force:true}) do Playwright não registra no Angular).
            //    Desmarca os demais antes: com mais de uma conta na mesma
            //    referencia, a marca da volta anterior continuaria ativa e o
            //    portal geraria um PDF com as duas juntas.
            await page.evaluate(() => {
                document.querySelectorAll('mat-checkbox input').forEach((i) => {
                    if (i.checked) i.click();
                });
            });
            await page.waitForTimeout(800);
            await cb.evaluate((el) => {
                const i = el.querySelector('input');
                if (i && !i.checked) i.click();
            });
            await page.waitForTimeout(1200);

            // 2. Clica no botão "Download" da tela (texto vem com espaços/ícone)
            const clicouDownload = await page.evaluate(() => {
                const b = [...document.querySelectorAll('button')]
                    .find(x => x.offsetParent !== null && /^\s*Download\s*$/i.test(x.textContent.trim()));
                if (!b) return false;
                b.click();
                return true;
            });
            if (!clicouDownload) {
                // Confirmado no portal em 31/08/2026: há conta parcelada que o
                // portal lista sem oferecer download (UC 7030004455, 07/2026),
                // e outra que baixa normalmente (UC 7030004579). Nesse primeiro
                // caso a fatura existe e o valor está na linha — devolver isso
                // vale muito mais que estourar e gravar zero.
                if (ehParcelada) {
                    log(`   [Faturista] Fatura [${parsedRef}] parcelada e sem botão Download nesta tela. Registrando pelo valor da lista.`);
                    return { resultado: 'parcelada', ref: parsedRef, valor: valorDaLinha(rowText) };
                }
                throw new Error('Botão Download não encontrado na tela.');
            }

            // 3. Modal de motivo
            log(`   [Faturista] Modal de motivo de download. Escolhendo opção...`);
            await page.waitForSelector('mat-dialog-container', { timeout: 10000 });

            // Seleciona "Não Estou Com Fatura Em Mãos" via JS.
            // O modal é maior que a viewport -> locator.click() dá "outside of the viewport".
            // Além disso o id do radio MUDA a cada abertura (mat-radio-5, mat-radio-10...),
            // por isso a busca é pelo TEXTO.
            // Espera os RADIOS renderizarem (o container aparece antes do conteúdo)
            await page.waitForFunction(() => {
                const d = document.querySelector('mat-dialog-container,[role=dialog]');
                return !!d && [...d.querySelectorAll('mat-radio-button')]
                    .some(x => /Não Estou Com Fatura/i.test(x.textContent));
            }, { timeout: 20000 }).catch(() => {});

            const motivoOk = await page.evaluate(() => {
                const dlg = document.querySelector('mat-dialog-container,[role=dialog]');
                if (!dlg) return false;
                const rb = [...dlg.querySelectorAll('mat-radio-button')]
                    .find(x => /Não Estou Com Fatura/i.test(x.textContent));
                if (!rb) return false;
                const i = rb.querySelector('input');
                if (i && !i.checked) i.click();
                return true;
            });
            if (!motivoOk) throw new Error('Motivo "Não Estou Com Fatura Em Mãos" não encontrado no modal.');
            await page.waitForTimeout(1200);

            // 4. Clica em BAIXAR no modal (via JS) e intercepta o download
            try {
                const [dl] = await Promise.all([
                    page.waitForEvent('download', { timeout: 60000 }),
                    page.evaluate(() => {
                        const dlg = document.querySelector('mat-dialog-container,[role=dialog]');
                        const b = [...dlg.querySelectorAll('button')]
                            .find(x => /^\s*BAIXAR\s*$/i.test(x.textContent.trim()));
                        if (b) b.click();
                    })
                ]);

                const fileName = `${uc.numero_uc}_${parsedRef.replace('/', '-')}_${Date.now()}.pdf`;
                const localPath = `${downloadDir}/${fileName}`;
                await dl.saveAs(localPath);

                // Fecha o diálogo de sucesso ("Download realizado com sucesso").
                // O portal exibe um overlay SweetAlert ("Carregando") que intercepta
                // pointer events -> locator.click() fica em retry infinito.
                // Solução: aguardar o overlay sumir e fechar via JS.
                await page.waitForFunction(() => {
                    const c = document.querySelector('.swal2-container');
                    return !c || !/Carregando/i.test(c.textContent);
                }, { timeout: 30000 }).catch(() => {});

                await page.evaluate(() => {
                    [...document.querySelectorAll('button')]
                        .filter(b => b.offsetParent !== null && /^\s*(OK|FECHAR)\s*$/i.test(b.textContent.trim()))
                        .forEach(b => b.click());
                }).catch(() => {});
                await page.waitForTimeout(1500);

                // Acumula em vez de retornar: pode haver outra conta com a
                // mesma referencia mais abaixo na lista.
                capturas.push({
                    ref: parsedRef,
                    valor: valorDaLinha(rowText),
                    parcelada: ehParcelada,
                    // O vencimento e o que distingue duas contas da mesma
                    // referencia -- e o que o orquestrador usa para saber se ja
                    // tem esta conta no banco.
                    vencimentoPortal: (rowText.match(/VENCIMENTO(\d{2}\/\d{2}\/\d{2})/) || [])[1] || null,
                    localPath,
                    fileName
                });
            } catch (downloadErr) {
                console.error(`   [Faturista] Falha ao baixar o PDF:`, downloadErr.message);

                // Tenta fechar qualquer modal pendente se falhou
                const closeBtn = page.locator('mat-dialog-container button[aria-label="Fechar"], mat-dialog-container button:has-text("OK")').first();
                if (await closeBtn.count() > 0) await closeBtn.click({ force: true }).catch(() => {});

                // Não interrompe o loop: comportamento preservado do código original.
                falhaDownload = { resultado: 'falha_download', ref: parsedRef, erro: downloadErr.message };
            }
        }

        // Baixou pelo menos uma: a primeira e o resultado principal (comportamento
        // de sempre) e as demais vao em `extras`, para o orquestrador registrar.
        if (capturas.length > 0) {
            if (capturas.length > 1) {
                const resumo = capturas.map(c => `venc ${c.vencimentoPortal || '?'} R$ ${c.valor}`).join(' | ');
                log(`   [Faturista] ATENCAO: ${capturas.length} contas na referencia ${mesRefAlvo} -> ${resumo}`);
            }
            return { resultado: 'baixada', ...capturas[0], extras: capturas.slice(1) };
        }

        if (falhaDownload) return falhaDownload;

        // Nenhum checkbox casou com o mês-alvo. Antes de dizer "não disponível",
        // procurar a referência no texto da tela: a lista do portal ordena
        // vencidas -> a vencer -> parceladas -> pagas, e nem toda linha
        // oferece checkbox de 2ª via. Se a conta existe mas não é baixável,
        // registrar o valor é muito melhor que gravar zero.
        //
        // O bloco tem de TER a referência alvo, lida pelo mesmo parser das
        // linhas com checkbox -- não basta conter o texto "09/2026". Antes
        // bastava, e a parcela do acordo de 07/2026 com vencimento 10/09/2026
        // virava "conta 09/2026 parcelada" (UCs 1.155.950.032-50 e
        // 998.080.032-84 em 29/09, 1.301.793.032-70 em 03/10/2026). Entre os
        // blocos que casam fica o menor: um contêiner maior junta várias
        // linhas e o valor lido seria o da primeira.
        const blocosDaTela = await page.evaluate(() => [...document.querySelectorAll('div,li,tr')]
            .map(el => (el.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(t => t.length > 20 && t.length < 600)
        ).catch(() => []);

        const achadoNoTexto = (blocosDaTela || [])
            .filter(t => PADRAO_PARCELADA.test(t) && parseMesRef(t) === mesRefAlvo)
            .sort((a, b) => a.length - b.length)[0] || null;

        if (achadoNoTexto) {
            log(`   [Faturista] Fatura [${mesRefAlvo}] existe como PARCELADA, sem opção de download nesta tela. Linha: "${achadoNoTexto.slice(0, 160)}"`);
            return {
                resultado: 'parcelada',
                ref: mesRefAlvo,
                valor: valorDaLinha(achadoNoTexto),
            };
        }

        log(`   [Faturista] Referência ${mesRefAlvo} não encontrada. Disponíveis na tela: ${refsVistas.length ? refsVistas.join(', ') : '(nenhuma)'}`);

        // Tela de débitos sem NENHUMA conta: guardar a foto e o cabeçalho. A UC
        // 215.756.303-289 (TT 19/10/2026, titular Bennaya) vem assim desde
        // novembro com conta postada no portal; sem ver a tela, não dá para
        // saber se é outra UC selecionada, outra aba ou carregamento lento.
        if (refsVistas.length === 0) {
            const topo = await page.evaluate(() => (document.body.innerText || '')
                .replace(/\s+/g, ' ').trim().slice(0, 600)).catch(() => '');
            log(`   [DIAG] URL: ${page.url()} | texto da tela: ${topo}`);
            if (ctx.screenshot) await ctx.screenshot(`debitos_vazio_${uc.numero_uc}`).catch(() => {});
        }
        return { resultado: 'nao_disponivel', refsVistas: [...new Set(refsVistas)] };
    },

    /** Derruba a sessão do titular antes de logar com o próximo. */
    async encerrarSessao(page, context) {
        await page.goto(LOGIN_URL).catch(() => {});
        await context.clearCookies();
    },

    parseMesRef,
};
