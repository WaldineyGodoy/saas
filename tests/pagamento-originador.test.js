import { describe, expect, it } from 'vitest';
import { valorPagamentoValido } from '../src/lib/pagamentoOriginador';

describe('valor do PIX ao originador', () => {
    it('aceita até o disponível', () => {
        expect(valorPagamentoValido(4145.52, 4145.52)).toBeNull();
        expect(valorPagamentoValido(100, 4145.52)).toBeNull();
    });
    it('recusa zero, negativo, acima do saldo e mais de 2 casas', () => {
        expect(valorPagamentoValido(0, 10)).toMatch(/maior que zero/);
        expect(valorPagamentoValido(-5, 10)).toMatch(/maior que zero/);
        expect(valorPagamentoValido(10.01, 10)).toMatch(/maior que o disponível/);
        expect(valorPagamentoValido(1.234, 10)).toMatch(/duas casas/);
    });
});
