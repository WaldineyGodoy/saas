import { describe, it, expect } from 'vitest';
import { ehStatusCancelado, statusCancelaAssinante, avisoListasEnviadas } from '../src/lib/cancelamentoAssinante.js';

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

    it('avisa quando a UC estava em lista já enviada à concessionária', () => {
        expect(avisoListasEnviadas({ listas_ja_enviadas: [] })).toBeNull();
        expect(avisoListasEnviadas(undefined)).toBeNull();
        expect(avisoListasEnviadas({ listas_ja_enviadas: [{ uc: '123', usina: 'UFV X' }] })).toContain('123 (UFV X)');
    });
});
