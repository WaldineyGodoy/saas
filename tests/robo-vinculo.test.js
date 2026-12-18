import { describe, it, expect } from 'vitest';
import { resumoRoboVinculo } from '../src/lib/roboVinculo.js';

describe('resumo do robô de vínculo para o modal da UC', () => {
    it('sem registro: nada a mostrar', () => {
        expect(resumoRoboVinculo(null)).toBeNull();
    });

    it('pendente mostra o motivo e as usinas puladas', () => {
        const r = resumoRoboVinculo({
            situacao: 'pendente',
            motivo: 'Nenhuma usina da fila de prioridade tem vaga para a UC.',
            tentativas: 2,
            atualizado_em: '2026-12-18T14:00:00Z',
            detalhe: { escolha: { usina_id: null, descartes: [
                { usina: 'UFV - JOSÉ VIANA', motivo: 'TT barrada por débito do titular da UG' },
                { usina: 'UFV - Wealth Energy 2', motivo: '2 conta(s) de energia em atraso no CRM' },
            ] } },
        });
        expect(r.tom).toBe('alerta');
        expect(r.titulo).toBe('Robô de vínculo: aguardando');
        expect(r.motivo).toMatch(/Nenhuma usina/);
        expect(r.descartes).toEqual([
            'UFV - JOSÉ VIANA: TT barrada por débito do titular da UG',
            'UFV - Wealth Energy 2: 2 conta(s) de energia em atraso no CRM',
        ]);
        expect(r.tentativas).toBe(2);
    });

    it('TT iniciada avisa quando o titular foi assumido', () => {
        const r = resumoRoboVinculo({
            situacao: 'tt_iniciada',
            motivo: 'TT iniciada para a UFV - Wealth Energy 2 (prioridade 2).',
            detalhe: { titular_assumido: true, escolha: { usina: 'UFV - Wealth Energy 2', descartes: [] } },
        });
        expect(r.tom).toBe('ok');
        expect(r.titulo).toBe('Robô de vínculo: TT iniciada');
        expect(r.avisos).toContain('Titular da conta assumido como o próprio assinante (a UC estava sem titular).');
        expect(r.descartes).toEqual([]);
    });

    it('vinculada direto', () => {
        const r = resumoRoboVinculo({ situacao: 'vinculada', motivo: 'Vinculada à X.', detalhe: {} });
        expect(r.titulo).toBe('Robô de vínculo: vinculada');
        expect(r.avisos).toEqual([]);
    });
});
