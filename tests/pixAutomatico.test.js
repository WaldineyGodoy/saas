import { describe, it, expect } from 'vitest';
import { inicioDaVigencia, idDoContrato, lerConfig, disponivelPara, montarDebitos, PRODUCAO_LIBERADA } from '../supabase/functions/_shared/pix-automatico.js';

describe('Pix Automático', () => {
    it('a recorrência começa no mês seguinte à cobrança do QR', () => {
        expect(inicioDaVigencia('2027-01-05', '2026-12-24')).toBe('2027-02-01');
        expect(inicioDaVigencia('2026-12-28', '2026-12-24')).toBe('2027-01-01');
    });
    it('cobrança vencida ou ausente usa o mês de hoje', () => {
        expect(inicioDaVigencia('2026-10-05', '2026-11-24')).toBe('2026-12-01');
        expect(inicioDaVigencia(null, '2026-12-24')).toBe('2027-01-01');
    });
    it('contrato cabe no limite da Asaas', () => {
        expect(idDoContrato('7fb8471d-f68e-481d-ab42-1f3865729c11').length).toBeLessThanOrEqual(35);
    });
    it('sem configuração válida vale o sandbox', () => {
        expect(lerConfig(null).ambiente).toBe('sandbox');
        expect(lerConfig({ pix_automatico: { ambiente: 'prod' } }).ambiente).toBe('sandbox');
        expect(lerConfig({ pix_automatico: { ambiente: 'production' } }).ambiente).toBe('production');
    });
    it('no sandbox o assinante comum não vê o recurso', () => {
        const c = { ambiente: 'sandbox', testadores: ['a'] };
        expect(disponivelPara({ ...c, interno: false }, 'b')).toBe(false);
        expect(disponivelPara({ ...c, interno: false }, 'a')).toBe(true);
        expect(disponivelPara({ ...c, interno: true }, 'b')).toBe(true);
    });

    it('a produção segue travada', () => {
        expect(PRODUCAO_LIBERADA).toBe(false);
    });

    describe('débitos por fatura', () => {
        const troca = (status) => ({
            payment_novo: 'pix', pix_automatico_autorizacoes: { status },
            consolidated_invoices: { id: 'con', due_date: '2027-02-10', total_value: '100.50' },
        });
        const faturas = [{ id: 'f1', consolidated_invoice_id: 'con' }, { id: 'f2', consolidated_invoice_id: 'con' }, { id: 'x', consolidated_invoice_id: 'outra' }];
        it('traz as faturas de todas as UCs da consolidada', () => {
            expect(montarDebitos([troca('ACTIVE')], [], faturas)).toEqual([{
                consolidated_invoice_id: 'con', invoice_ids: ['f1', 'f2'], vencimento: '2027-02-10', valor: 100.5, situacao: 'agendado',
            }]);
        });
        it.each([
            ['ordem recusada', 'ACTIVE', 'REFUSED'], ['ordem cancelada', 'ACTIVE', 'CANCELLED'],
            ['autorização cancelada sem aviso da ordem', 'CANCELLED', 'SCHEDULED'],
        ])('%s: o assinante precisa pagar de outro jeito', (_, aut, ordem) => {
            expect(montarDebitos([troca(aut)], [{ asaas_payment_id: 'pix', status: ordem }], faturas)[0].situacao).toBe('recusado');
        });
    });
});
