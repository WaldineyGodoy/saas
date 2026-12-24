import { describe, it, expect } from 'vitest';
import { franquiaTotalKwh, liderDoAssinante, proximaLeitura, formatarDiaMes, corConcessionaria } from '../src/lib/cardAssinante.js';

describe('cards de assinante', () => {
    it('soma a franquia só das UCs consumidoras vigentes', () => {
        expect(franquiaTotalKwh([
            { franquia: 1400, status: 'ativo' },
            { franquia: '600', status: 'em_ativacao' },
            { franquia: 900, status: 'cancelado' },
            { franquia: 5000, status: 'ativo', tipo_unidade: 'geradora' },
            { franquia: null, status: 'ativo' },
        ])).toBe(2000);
        expect(franquiaTotalKwh()).toBe(0);
    });

    it('líder é o superior do originador; sem superior, o próprio originador', () => {
        const perfis = new Map([
            ['o1', { name: 'Hermes', superior_id: 's1' }],
            ['s1', { name: 'Waldiney', superior_id: null }],
            ['o2', { name: 'Tiago', superior_id: null }],
        ]);
        expect(liderDoAssinante('o1', perfis)).toBe('Waldiney');
        expect(liderDoAssinante('o2', perfis)).toBe('Tiago');
        expect(liderDoAssinante('x', perfis)).toBeNull();
        expect(liderDoAssinante(null, perfis)).toBeNull();
    });

    it('calcula a próxima leitura', () => {
        const hoje = new Date(2026, 11, 24);
        expect(formatarDiaMes(proximaLeitura(26, hoje))).toBe('26/12');
        expect(formatarDiaMes(proximaLeitura(9, hoje))).toBe('09/01');
        expect(formatarDiaMes(proximaLeitura(24, hoje))).toBe('24/12');
        expect(formatarDiaMes(proximaLeitura(31, new Date(2026, 1, 10)))).toBe('28/02');
        expect(proximaLeitura(null)).toBeNull();
        expect(formatarDiaMes(null)).toBeNull();
    });

    it('dá cor própria à concessionária', () => {
        expect(corConcessionaria('Neoenergia Cosern').fg).toBe('#0f5d8c');
        expect(corConcessionaria('Energisa PB').fg).toBe('#b45309');
        expect(corConcessionaria('Outra').fg).toBe('#475569');
    });
});
