/**
 * Verifica débitos em aberto na Neoenergia Cosern (Agência Virtual) para as UCs
 * da WEALTH ENERGY LTDA, usando a credencial do titular guardada no CRM (Vault).
 *
 * Só LÊ o portal: não paga, não clica em nada além de busca/navegação.
 *
 * Saída: resultados/AAAA-MM-DD.json + capturas de tela, e um resumo no console.
 * Código de saída: 0 = nenhuma UC com conta vencida; 2 = há conta vencida;
 *                  1 = falha (login, UC não achada etc.) -> verificação inconclusiva.
 *
 * Roda no GitHub Actions (.github/workflows/debitos-wealth.yml), disparado
 * pelo pg_cron `wealth-debitos-diario` às 08:00 de Fortaleza. Pedido do dono
 * em 18/12/2026: avisar quando as UCs da Wealth não tiverem conta em atraso
 * e então parar. Nada é gravado no CRM.
 *
 * Local: node verificar_debitos_wealth.js (com o .env do scraper).
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config();
const { chromium } = require('playwright');
const { createClient } = require('@supabase/supabase-js');
const neoenergia = require('./drivers/neoenergia');

const TITULAR_ID = 'c8910502-b8f8-40b6-a2e7-a48626e05833'; // WEALTH ENERGY LTDA
// Números das UCs vêm de um segredo do repositório (público): DEBITOS_WEALTH_UCS="uc1,uc2,uc3".
const UCS = (process.env.DEBITOS_WEALTH_UCS || '').split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
if (!UCS.length) { console.error('DEBITOS_WEALTH_UCS vazio.'); process.exit(1); }
const ESTADO = 'Rio Grande do Norte';

const hoje = new Date();
const dataISO = hoje.toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
const DIR = path.join(__dirname, 'downloads', 'debitos-wealth', dataISO);
fs.mkdirSync(DIR, { recursive: true });

const log = (m) => console.log(m);
const espera = (page, ms) => page.waitForTimeout(ms);

function dataDoTexto(dd, mm, aa) {
    const ano = aa.length === 2 ? 2000 + Number(aa) : Number(aa);
    return new Date(ano, Number(mm) - 1, Number(dd));
}

/** Procura, em cada bloco da tela, contas vencidas e não pagas. */
function analisarBlocos(blocos) {
    const hojeZero = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    const achados = [];
    for (const t of blocos) {
        const up = t.toUpperCase();
        if (/\bPAG[AO]\b|PAGAMENTO EFETUADO|QUITAD/.test(up)) continue;
        const palavra = /VENCID|EM ATRASO|ATRASAD|EM ABERTO.*VENC/.test(up);
        const m = up.match(/VENCIMENTO\s*:?\s*(\d{2})\/(\d{2})\/(\d{2,4})/);
        const vencida = m ? dataDoTexto(m[1], m[2], m[3]) < hojeZero : false;
        if (palavra || vencida) achados.push(t.slice(0, 300));
    }
    // Fica só com os blocos mais internos (um contêiner repete o texto dos filhos).
    const internos = achados.filter((a, i) => !achados.some((b, j) => j !== i && b.length < a.length && a.includes(b)));
    return [...new Set(internos)];
}

async function abrirUC(page, digitos) {
    const padded = digitos.padStart(12, '0');
    await page.evaluate(() => { location.hash = '#/home/meus-imoveis'; });
    await espera(page, 5000);
    const busca = page.locator('input[placeholder*="Unidade Consumidora"]').first();
    await busca.waitFor({ state: 'visible', timeout: 20000 });
    await busca.fill(digitos);
    const pesquisar = page.locator('button', { hasText: 'Pesquisar' }).first();
    if (await pesquisar.isVisible().catch(() => false)) await pesquisar.click();
    else await page.click('button[aria-label="Pesquisar"]');
    await espera(page, 5000);

    const itens = page.locator('li');
    const n = await itens.count();
    const achados = [];
    for (let i = 0; i < n; i++) {
        const item = itens.nth(i);
        const d = (await item.innerText().catch(() => '')).replace(/\D/g, '');
        if (!d.includes(padded) && !d.includes(digitos)) continue;
        const sit = await item.locator('span.btn-status-imovel').allInnerTexts().catch(() => []);
        if (sit.length > 1) continue;
        achados.push({ item, situacao: (sit[0] || '').trim().toUpperCase() });
    }
    if (!achados.length) return { ok: false, motivo: `UC ${digitos} não aparece na lista do login da Wealth (${n} itens).` };
    const escolhido = achados.find(a => a.situacao !== 'DESLIGADA') || achados[0];
    await escolhido.item.locator('div.row').first().click({ force: true });
    await espera(page, 5000);

    await page.evaluate(() => { location.hash = '#/home/servicos/consultar-debitos'; });
    await espera(page, 6000);
    for (let t = 1; t <= 2 && !page.url().includes('consultar-debitos'); t++) {
        const atalho = page.locator('text=/Faturas e 2. via/i').first();
        if (await atalho.count()) await atalho.click({ force: true }).catch(() => {});
        else await page.evaluate(() => { location.hash = '#/home/servicos/consultar-debitos'; });
        await page.waitForFunction(() => location.hash.includes('consultar-debitos'), { timeout: 15000 }).catch(() => {});
        await espera(page, 5000);
    }
    if (!page.url().includes('consultar-debitos')) {
        return { ok: false, situacao: escolhido.situacao, motivo: `Tela de débitos não abriu (ficou em ${page.url().split('#')[1]}).` };
    }
    await page.locator('app-spinner .loading-spinner').first().waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
    await espera(page, 4000);
    return { ok: true, situacao: escolhido.situacao };
}

(async () => {
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
    const { data, error } = await supabase.rpc('fn_get_portal_credentials', { p_entidade: 'subscribers', p_id: TITULAR_ID });
    if (error || !data?.length || !data[0].senha) {
        console.error('Credencial da Wealth não encontrada no CRM:', error?.message || 'vazia');
        process.exit(1);
    }
    const creds = { login: data[0].login, password: data[0].senha };

    const browser = await chromium.launch(neoenergia.launchOptions());
    const context = await browser.newContext(neoenergia.contextOptions());
    const page = await context.newPage();
    const shot = (nome, opts = {}) => page.screenshot({ path: path.join(DIR, `${nome}.png`), fullPage: true, ...opts }).catch(() => {});
    const ctx = { log, screenshot: shot, downloadDir: DIR };

    const resultado = { data: dataISO, executado_em: new Date().toISOString(), titular: 'WEALTH ENERGY LTDA', ucs: [] };
    let falhou = false;
    try {
        await neoenergia.login(page, creds, ctx);
        await neoenergia.selecionarEscopo(page, ESTADO, ctx);
        for (const uc of UCS) {
            log(`\n== UC ${uc} ==`);
            const r = { uc };
            try {
                const ab = await abrirUC(page, uc);
                Object.assign(r, ab);
                if (ab.ok) {
                    const textoTela = await page.evaluate(() => (document.querySelector('main, app-root') || document.body).innerText);
                    const blocos = await page.evaluate(() => [...document.querySelectorAll('div,li,tr')]
                        .map(el => (el.textContent || '').replace(/\s+/g, ' ').trim())
                        .filter(t => t.length > 20 && t.length < 600));
                    r.contas_vencidas = analisarBlocos(blocos);
                    r.texto_tela = textoTela.replace(/\n{3,}/g, '\n\n').slice(0, 6000);
                } else {
                    falhou = true;
                }
            } catch (e) {
                r.ok = false; r.motivo = e.message; falhou = true;
            }
            r.captura = path.join(DIR, `uc_${uc}.png`);
            await shot(`uc_${uc}`);
            resultado.ucs.push(r);
            log(r.ok ? `   contas vencidas detectadas: ${r.contas_vencidas.length}` : `   FALHA: ${r.motivo}`);
        }
    } catch (e) {
        falhou = true;
        resultado.erro_geral = e.message;
        console.error('Falha geral:', e.message);
        await shot('falha_geral');
    } finally {
        await neoenergia.encerrarSessao?.(page, context).catch(() => {});
        await browser.close().catch(() => {});
    }

    const comAtraso = resultado.ucs.filter(u => u.ok && u.contas_vencidas.length);
    resultado.resumo = falhou ? 'inconclusivo' : (comAtraso.length ? 'ha_contas_vencidas' : 'sem_contas_vencidas');
    const arq = path.join(DIR, 'resultado.json');
    fs.writeFileSync(arq, JSON.stringify(resultado, null, 2));
    log(`\nRESUMO: ${resultado.resumo}`);
    for (const u of resultado.ucs) {
        log(` - ${u.uc}: ${u.ok ? (u.contas_vencidas.length ? `${u.contas_vencidas.length} conta(s) vencida(s)` : 'sem conta vencida') : 'FALHA: ' + u.motivo}`);
        for (const c of u.contas_vencidas || []) log(`     · ${c}`);
    }
    log(`Arquivo: ${arq}`);

    // Aviso ao dono pelo Telegram, via fila dos bots Hermes: só o Coordenador
    // fala com o Waldiney (desde 21/09/2026), então o evento vai para ele, que
    // repassa. A chave evita aviso duplicado no mesmo dia. Se o aviso falhar,
    // sai com 3: o workflow falha e NÃO se desativa, para tentar de novo amanhã.
    if (resultado.resumo === 'sem_contas_vencidas' && process.env.AVISAR_COORDENADOR === '1') {
        const ultima = (u) => {
            const t = (u.texto_tela || '').replace(/\s+/g, ' ');
            const m = t.match(/Total a pagar R\$\s*([\d.,]+) Vencimento: (\d{2}\/\d{2}\/\d{4}) Situação: (.+?) (PIX|MAIS)/);
            return m ? `última conta R$ ${m[1]}, vence ${m[2]} (${m[3].trim()})` : 'última conta não lida';
        };
        const linhas = resultado.ucs.map(u => `UC ${u.uc}: sem conta vencida, ${ultima(u)}`);
        const { error: erroAviso } = await supabase.from('bot_eventos').upsert({
            de_bot: 'coletor_cosern',
            para_bot: 'coordenador',
            tipo: 'alerta',
            prioridade: 'imediata',
            titulo: 'Wealth Energy: sem contas em atraso na Cosern',
            detalhe: `Repassar ao Waldiney pelo Telegram. Verificação diária (só leitura do portal) de ${dataISO}: `
                + `nenhuma UC da WEALTH ENERGY LTDA tem conta vencida na Cosern. ${linhas.join('; ')}. `
                + 'A verificação diária foi encerrada (o workflow debitos-wealth se desativou).',
            chave: `alerta:debitos_wealth_zerado:${dataISO}`,
        }, { onConflict: 'chave', ignoreDuplicates: true });
        if (erroAviso) {
            console.error('Falha ao avisar o Coordenador:', erroAviso.message);
            process.exit(3);
        }
        log('Aviso enviado ao Coordenador do Hermes (Telegram).');
    }

    process.exit(falhou ? 1 : (comAtraso.length ? 2 : 0));
})();
