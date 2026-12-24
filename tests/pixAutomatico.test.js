import { describe, it, expect } from 'vitest';
import { inicioDaVigencia, idDoContrato, lerConfig, disponivelPara } from '../supabase/functions/_shared/pix-automatico.js';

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
});
