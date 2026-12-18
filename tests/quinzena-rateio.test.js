import { describe, it, expect } from 'vitest';
import { proximoCorte, ehDiaDeCorte, textoProximoCorte } from '../src/lib/quinzenaRateio.js';

const d = (s) => new Date(`${s}T12:00:00`);
const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

describe('quinzena da lista de rateio (corte dia 16 e último dia do mês)', () => {
    it('antes do dia 16 o corte é o dia 16', () => {
        expect(iso(proximoCorte(d('2026-12-01')))).toBe('2026-12-16');
        expect(iso(proximoCorte(d('2026-12-15')))).toBe('2026-12-16');
    });

    it('no próprio dia de corte, o corte é hoje', () => {
        expect(iso(proximoCorte(d('2026-12-16')))).toBe('2026-12-16');
        expect(iso(proximoCorte(d('2026-12-31')))).toBe('2026-12-31');
    });

    it('depois do 16 o corte é o último dia do mês (30, 31 ou fevereiro)', () => {
        expect(iso(proximoCorte(d('2026-12-18')))).toBe('2026-12-31');
        expect(iso(proximoCorte(d('2026-11-20')))).toBe('2026-11-30');
        expect(iso(proximoCorte(d('2027-02-17')))).toBe('2027-02-28');
        expect(iso(proximoCorte(d('2028-02-17')))).toBe('2028-02-29');
    });

    it('ehDiaDeCorte reconhece 16 e o último dia', () => {
        expect(ehDiaDeCorte(d('2026-12-16'))).toBe(true);
        expect(ehDiaDeCorte(d('2026-12-31'))).toBe(true);
        expect(ehDiaDeCorte(d('2026-11-30'))).toBe(true);
        expect(ehDiaDeCorte(d('2026-12-30'))).toBe(false);
        expect(ehDiaDeCorte(d('2026-12-17'))).toBe(false);
    });

    it('texto curto para as telas', () => {
        expect(textoProximoCorte(d('2026-12-18'))).toBe('Entra na lista de 31/12');
        expect(textoProximoCorte(d('2026-12-16'))).toBe('Entra na lista de hoje (16/12)');
    });
});
