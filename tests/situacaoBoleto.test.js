import { describe, it, expect } from 'vitest';
import { situacaoBoleto, hojeEmBrasilia, ordenarBoletos } from '../src/lib/situacaoBoleto';

const HOJE = '2026-12-23';
const id = (b) => situacaoBoleto(b, HOJE).id;

describe('situacaoBoleto', () => {
    it('vencido e sem pagamento é atrasado', () => expect(id({ vencimento: '2026-12-10' })).toBe('atrasado'));
    it('vencimento futuro é a vencer', () => expect(id({ vencimento: '2027-01-10' })).toBe('a_vencer'));
    it('no dia do vencimento ainda não é atraso', () => expect(id({ vencimento: HOJE })).toBe('a_vencer'));
    it('pago vence a data', () => expect(id({ status: 'pago', vencimento: '2026-12-10' })).toBe('pago'));
    it('enviado ao Asaas não aparece como atrasado', () => expect(id({ status: 'enfileirado', vencimento: '2026-12-10' })).toBe('enviado'));
    it('falha volta a contar pelo vencimento', () => expect(id({ status: 'falhou', vencimento: '2026-12-10' })).toBe('atrasado'));
    it('às 22h de Brasília ainda é o mesmo dia', () =>
        expect(hojeEmBrasilia(new Date('2026-12-11T01:00:00Z'))).toBe('2026-12-10'));
});

it('ordena em aberto pelo vencimento mais próximo e deixa os pagos no fim', () => {
    const pago = { status: 'pago' };
    const lista = [
        { id: 'pago-velho', vencimento: '2026-09-10', repasse: pago }, { id: 'jan', vencimento: '2027-01-10' },
        { id: 'pago-novo', vencimento: '2026-11-10', repasse: pago }, { id: 'atrasado', vencimento: '2026-12-10' }
    ];
    expect(ordenarBoletos(lista).map(b => b.id)).toEqual(['atrasado', 'jan', 'pago-novo', 'pago-velho']);
});
