import { describe, it, expect } from 'vitest';
import { ehStatusCancelado, statusCancelaAssinante, avisoListasAtualizadas } from '../src/lib/cancelamentoAssinante.js';

describe('cancelamento de assinante', () => {
    it('reconhece os dois status de cancelado', () => {
        expect(ehStatusCancelado('cancelado')).toBe(true);
        expect(ehStatusCancelado('cancelado_inadimplente')).toBe(true);
        expect(ehStatusCancelado('ativo')).toBe(false);
    });

    it('só pergunta pelas UCs quando o cancelamento é novo', () => {
        expect(statusCancelaAssinante('ativacao', 'cancelado')).toBe(true);
        expect(statusCancelaAssinante('ativo', 'cancelado_inadimplente')).toBe(true);
        expect(statusCancelaAssinante('cancelado', 'cancelado')).toBe(false);
        expect(statusCancelaAssinante('cancelado', 'cancelado_inadimplente')).toBe(false);
        expect(statusCancelaAssinante('ativo', 'ativo_inadimplente')).toBe(false);
    });

    it('avisa que a concessionária só retira a UC com a lista nova', () => {
        expect(avisoListasAtualizadas({ listas: [] })).toBeNull();
        expect(avisoListasAtualizadas(undefined)).toBeNull();
        expect(avisoListasAtualizadas({ listas: [{ usina: 'UFV X', situacao: 'card', corte: '2026-12-31' }] }))
            .toContain('UFV X: lista "Criada" atualizada sem a UC, segue no corte de 31/12');
        expect(avisoListasAtualizadas({ listas: [{ usina: 'UFV Y', situacao: 'pendente', corte: null }] }))
            .toContain('lista em processamento');
    });
});
