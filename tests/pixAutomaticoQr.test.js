import { describe, it, expect } from 'vitest';
import { cancelarQrs } from '../supabase/functions/_shared/pix-automatico-qr.js';

const lista = [{ id: 'a', asaas_authorization_id: 'aut', conciliacao_id: 'q' }];
async function rodar({ pagamentos = [], status = 'CREATED', cai } = {}) {
    const chamadas = [];
    const asaas = async (metodo, caminho) => {
        chamadas.push(metodo);
        if (cai === metodo) throw new Error('caiu');
        return caminho.startsWith('/payments') ? { data: pagamentos } : { status };
    };
    const gravados = [];
    const r = await cancelarQrs({ asaas, lista, rpc: async (_, a) => gravados.push(a.p_status) });
    return { situacao: r[0].situacao, chamadas, gravados };
}

describe('cancelarQrs', () => {
    it('QR não pago é cancelado', async () => {
        expect(await rodar()).toEqual({ situacao: 'cancelado', chamadas: ['GET', 'GET', 'DELETE'], gravados: ['CANCELLED'] });
    });
    it('QR pago com aviso atrasado nunca é cancelado', async () => {
        expect(await rodar({ pagamentos: [{ pixQrCodeId: 'q' }] })).toEqual({ situacao: 'qr_pago', chamadas: ['GET'], gravados: [] });
    });
    it('pagamento de outro QR não conta', async () => {
        expect((await rodar({ pagamentos: [{ pixQrCodeId: 'z' }] })).situacao).toBe('cancelado');
    });
    it('já ativa: só atualiza o estado', async () => {
        const r = await rodar({ status: 'ACTIVE' });
        expect(r.chamadas).not.toContain('DELETE');
        expect(r.gravados).toEqual(['ACTIVE']);
    });
    it('se a Asaas falha, não grava cancelamento', async () => {
        expect((await rodar({ cai: 'DELETE' })).gravados).toEqual([]);
    });
});
