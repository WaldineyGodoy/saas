import { describe, it, expect } from 'vitest';
import { trocarBoletoPorPix } from '../supabase/functions/_shared/pix-automatico-troca.js';

const item = {
    autorizacao_id: 'aut', asaas_authorization_id: 'AUT', asaas_customer_id: 'cus', consolidated_invoice_id: 'con',
    payment_atual: 'bol', valor: 100, vencimento: '2027-02-10',
};

/** Asaas e banco de mentira. `falhas` liga um defeito por vez. */
function mundo(falhas = {}) {
    const pagamentos = { bol: { id: 'bol', status: 'PENDING', value: 100, dueDate: '2027-02-10', deleted: false, ...falhas.boleto } };
    if (falhas.orfa) pagamentos.orfa = { id: 'orfa', status: 'PENDING', value: 100, dueDate: '2027-02-10', deleted: false, ref: true, ...falhas.orfa };
    const banco = { atual: 'bol' };
    let criadas = 0;
    const asaas = async (metodo, caminho) => {
        if (caminho.startsWith('/payments?')) return { data: Object.values(pagamentos).filter((p) => p.ref) };
        if (metodo === 'POST') {
            if (falhas.criar) throw new Error('recusou');
            criadas++;
            pagamentos.pix = { id: 'pix', status: 'PENDING', value: 100, dueDate: '2027-02-10', deleted: false, ref: true, invoiceUrl: 'u' };
            return pagamentos.pix;
        }
        const p = pagamentos[caminho.split('/').pop()];
        if (metodo === 'DELETE') {
            if (p.id === 'bol' && falhas.boletoPago) { p.status = 'RECEIVED'; throw new Error('já recebida'); }
            if (p.id === 'bol' && falhas.excluirBoleto) throw new Error('fora do ar');
            if (p.id === 'bol' && falhas.respostaPerdida) { p.deleted = true; throw new Error('timeout'); }
            if (p.id === 'pix' && falhas.excluirPix) throw new Error('agendada');
            p.deleted = true;
        }
        return p;
    };
    const rpc = async (nome, args) => {
        if (nome === 'fn_pix_automatico_trocar') {
            if (falhas.recusar) return { trocada: false, motivo: 'x' };
            banco.atual = args.p_payment_novo;
            if (falhas.gravar) throw new Error('timeout');
            return { trocada: true };
        }
        const era = banco.atual !== 'bol';
        banco.atual = 'bol';
        return era;
    };
    const vivas = () => Object.values(pagamentos).filter((p) => !p.deleted).map((p) => p.id);
    return { asaas, rpc, item, vivas, banco, criadas: () => criadas };
}

describe('troca do boleto pelo Pix Automático', () => {
    it('caminho feliz: sobra só o Pix, e a fatura aponta para ele', async () => {
        const m = mundo();
        expect(await trocarBoletoPorPix(m)).toEqual({ ok: true, payment: 'pix' });
        expect(m.vivas()).toEqual(['pix']);
        expect(m.banco.atual).toBe('pix');
    });

    it.each([
        ['banco recusa a troca', { recusar: true }],
        ['gravação sem resposta', { gravar: true }],
        ['boleto não cancela', { excluirBoleto: true }],
    ])('%s: sobra só o boleto', async (_, falhas) => {
        const m = mundo(falhas);
        const r = await trocarBoletoPorPix(m);
        expect(r.ok).toBe(false);
        expect(r.grave).toBeUndefined();
        expect(m.vivas()).toEqual(['bol']);
        expect(m.banco.atual).toBe('bol');
    });

    it('Asaas recusa a cobrança: nada muda', async () => {
        const m = mundo({ criar: true });
        await expect(trocarBoletoPorPix(m)).rejects.toThrow('recusou');
        expect(m.vivas()).toEqual(['bol']);
        expect(m.banco.atual).toBe('bol');
    });

    it('boleto pago no meio: volta para o boleto e avisa', async () => {
        const m = mundo({ boletoPago: true });
        const r = await trocarBoletoPorPix(m);
        expect(r).toMatchObject({ ok: false, grave: true, boletoStatus: 'RECEIVED' });
        expect(m.vivas()).toEqual(['bol']);
        expect(m.banco.atual).toBe('bol');
    });

    it('exclusão do boleto sem resposta, mas feita: a troca vale', async () => {
        const m = mundo({ respostaPerdida: true });
        expect((await trocarBoletoPorPix(m)).ok).toBe(true);
        expect(m.vivas()).toEqual(['pix']);
    });

    it('Pix que não se deixa cancelar vira alerta grave', async () => {
        const r = await trocarBoletoPorPix(mundo({ recusar: true, excluirPix: true }));
        expect(r).toMatchObject({ ok: false, grave: true, pix: 'pix' });
    });

    it('execução anterior interrompida: reaproveita a cobrança, não cria outra', async () => {
        const m = mundo({ orfa: {} });
        expect(await trocarBoletoPorPix(m)).toEqual({ ok: true, payment: 'orfa' });
        expect(m.criadas()).toBe(0);
    });

    it.each([
        ['pago', { status: 'RECEIVED' }], ['excluído', { deleted: true }],
        ['de outro valor', { value: 90 }], ['de outra data', { dueDate: '2027-02-11' }],
    ])('boleto %s: não troca nem cria cobrança', async (_, boleto) => {
        const m = mundo({ boleto });
        expect((await trocarBoletoPorPix(m)).ok).toBe(false);
        expect(m.criadas()).toBe(0);
    });
});
