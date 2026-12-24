import { describe, it, expect } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';

/** Roda o asaas-webhook de verdade, com banco e Asaas de mentira, e devolve tudo o que ele escreveu. */
async function carregar(arquivo) {
    const r = await build({
        entryPoints: [path.resolve(arquivo)], bundle: true, write: false, format: 'iife', logLevel: 'error',
        plugins: [{
            name: 'falsos', setup(b) {
                b.onResolve({ filter: /^(npm:|https:)/ }, (a) => ({ path: a.path, namespace: 'falso' }));
                b.onLoad({ filter: /.*/, namespace: 'falso' }, () => ({
                    contents: 'export const serve = (h) => globalThis.__serve(h); export const createClient = () => globalThis.__cliente();',
                }));
            },
        }],
    });
    return r.outputFiles[0].text;
}

const CONFIG = { service_name: 'financial_api', environment: 'production', secret_key: 'REAL', sandbox_secret_key: 'TESTE', api_key: 'k', endpoint_url: 'https://asaas', variables: {} };

async function rodar(codigo, evento, token, { tabelas = {}, rpcs = {}, erroRpc, respostas = {} } = {}) {
    const escritas = [];
    const dados = { integrations_config: [CONFIG], ...structuredClone(tabelas) };
    const cliente = () => ({
        rpc: async (nome, args) => {
            escritas.push(['rpc', nome, args]);
            if (erroRpc) return { data: null, error: { message: erroRpc } };
            return { data: rpcs[nome]?.(args, dados) ?? null, error: null };
        },
        from: (tabela) => {
            const filtros = []; let unico = false;
            const q = {
                select: () => q, single: () => { unico = true; return q; }, maybeSingle: () => { unico = true; return q; },
                eq: (c, v) => { filtros.push([c, v]); return q; }, in: (c, v) => { filtros.push([c, v]); return q; },
                insert: (v) => { if (tabela !== 'webhook_logs') escritas.push(['insert', tabela, v]); return q; },
                update: (v) => { escritas.push(['update', tabela, v, filtros]); return q; },
                then: (ok, err) => {
                    const linhas = (dados[tabela] || []).filter((l) => filtros.every(([c, v]) => (Array.isArray(v) ? v.includes(l[c]) : l[c] === v)));
                    return Promise.resolve({ data: unico ? linhas[0] ?? null : linhas, error: null }).then(ok, err);
                },
            };
            return q;
        },
    });
    let handler;
    const fetchFalso = async (url, o) => { escritas.push(['fetch', o?.method, url]); return new Response(JSON.stringify(respostas[url] || {})); };
    const mudo = { log() {}, warn() {}, error() {} };
    new Function('globalThis', 'Deno', 'fetch', 'console', codigo)(
        { __serve: (h) => { handler = h; }, __cliente: cliente }, { env: { get: () => 'x' } }, fetchFalso, mudo);
    const res = await handler(new Request('https://x', { method: 'POST', headers: token ? { 'asaas-access-token': token } : {}, body: JSON.stringify(evento) }));
    return { status: res.status, corpo: await res.json(), escritas };
}

const uc = { numero_uc: '1', modalidade: 'geracao_compartilhada' };
const tabelas = {
    consolidated_invoices: [{ id: 'con', asaas_payment_id: 'bol', status: 'pending' }],
    invoices: [
        { id: 'f1', consolidated_invoice_id: 'con', asaas_payment_id: 'bolx', consumer_units: uc },
        { id: 'f3', asaas_payment_id: 'ind', consumer_units: uc },
    ],
    token_transactions: [{ id: 't', asaas_payment_id: 'tok', status: 'pending', amount: 5, profile_id: 'p' }],
    profiles: [{ id: 'p', tokens: 1 }],
    originador_licenca_cobrancas: [{ id: 'l', asaas_payment_id: 'lic', status: 'pendente' }],
};
const novo = await carregar('supabase/functions/asaas-webhook/index.ts');

describe('asaas-webhook', () => {
    it('boleto real pago baixa a consolidada e as faturas, e só pergunta se sobrou QR', async () => {
        const r = await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'bol', value: 10, pixQrCodeId: 'q' } }, 'REAL', { tabelas });
        expect(r.status).toBe(200);
        expect(r.escritas.map((e) => e.slice(0, 2).join(':'))).toEqual(['update:consolidated_invoices', 'update:invoices', 'rpc:register_consolidated_fee', 'rpc:fn_pix_automatico_qrs_quitados']);
    });

    it('fatura paga pelo boleto cancela o QR que sobrou, depois da baixa', async () => {
        const r = await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'bol', value: 10 } }, 'REAL', {
            tabelas, rpcs: { fn_pix_automatico_qrs_quitados: () => [{ id: 'a', asaas_authorization_id: 'aut', conciliacao_id: 'q' }] },
            respostas: { 'https://asaas/pix/automatic/authorizations/aut': { status: 'CREATED' } },
        });
        expect(r.status).toBe(200);
        const passos = r.escritas.map((e) => e.slice(0, 3).filter((x) => typeof x === 'string').join(' '));
        expect(passos.indexOf('fetch DELETE https://asaas/pix/automatic/authorizations/aut')).toBeGreaterThan(passos.indexOf('update invoices'));
    });

    it('falha ao procurar QR não derruba a baixa do boleto', async () => {
        const r = await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'bol', value: 10 } }, 'REAL', { tabelas, erroRpc: 'caiu' });
        expect(r.status).toBe(200);
        expect(r.escritas).toContainEqual(['update', 'consolidated_invoices', { status: 'paid' }, [['id', 'con']]]);
    });

    it.each(['PAYMENT_RECEIVED', 'PAYMENT_DELETED', 'PAYMENT_OVERDUE', 'TRANSFER_FAILED', 'BILL_PAID'])(
        'sandbox %s não encosta em nada real', async (event) => {
            const r = await rodar(novo, { event, payment: { id: 'bol' }, transfer: { id: 'x' }, bill: { id: 'b' } }, 'TESTE', { tabelas });
            expect(r).toMatchObject({ status: 200, corpo: { status: 'sandbox_ignored' }, escritas: [] });
        });

    it('primeiro QR no sandbox só marca a autorização de teste', async () => {
        const r = await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'p', value: 10, pixQrCodeId: 'q' } }, 'TESTE', { tabelas });
        expect(r.escritas).toHaveLength(1);
        expect(r.escritas[0][2].p_sandbox).toBe(true);
    });

    it('falha no Pix Automático responde 200, para a Asaas não pausar a fila real', async () => {
        for (const evento of [{ event: 'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED', authorization: { id: 'a' } },
            { event: 'PAYMENT_RECEIVED', payment: { id: 'novo', pixQrCodeId: 'q' } }]) {
            expect((await rodar(novo, evento, 'REAL', { tabelas, erroRpc: 'caiu' })).status).toBe(200);
        }
    });

    it('primeiro QR em produção assume a fatura, dá baixa e cancela o boleto', async () => {
        const r = await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'qr', value: 10, pixQrCodeId: 'q' } }, 'REAL', {
            tabelas, rpcs: { fn_pix_automatico_primeira_paga: (_, d) => { d.consolidated_invoices[0].asaas_payment_id = 'qr'; return { resultado: 'trocada', payment_anterior: 'bol' }; } },
        });
        expect(r.escritas).toContainEqual(['fetch', 'DELETE', 'https://asaas/payments/bol']);
        expect(r.escritas).toContainEqual(['update', 'invoices', { status: 'pago', asaas_status: 'RECEIVED' }, [['id', ['f1']]]]);
    });

    it('token errado continua recusado', async () => {
        expect((await rodar(novo, { event: 'PAYMENT_RECEIVED', payment: { id: 'bol' } }, 'OUTRO', { tabelas })).status).toBe(401);
    });
});

