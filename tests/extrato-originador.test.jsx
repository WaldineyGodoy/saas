import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { montarApuracao, resumoRazao, mesAno } from '../src/lib/extratoOriginador';
import ExtratoOriginadorView from '../src/components/ExtratoOriginadorView';

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');
const ID = 'orig-1';
const part = [{ id: ID, nivel: 1, papel: 'ppf' }];
const ben = (extra) => ({ resultado: { beneficiarios: [{ id: ID, nivel: 1, papel: 'ppf', ...extra }] } });

const faturas = [
    { id: 'f1', mes_referencia: '2026-11-01', recompensas_aplicadas: { participantes: part, lancado: true, ...ben({ regra: 'nenhuma', valor: 0 }), tipo_recompensa: 'start',
        plano_originador: { ppf: { motivo_start: 'start_esgotado' } } } },
    { id: 'f2', mes_referencia: '2026-11-01', recompensas_aplicadas: { participantes: part, lancado: true, ...ben({ regra: 'start', valor: 0, kwh_start: 2097 }),
        plano_originador: { ppf: { motivo_start: 'start_em_andamento', regras_start: { niveis: { L1: '0' } } } } } },
    { id: 'f3', mes_referencia: '2026-10-01', recompensas_aplicadas: { participantes: part, lancado: true, motivo: 'start_sem_recorrencia' } },
    { id: 'f4', mes_referencia: '2026-11-01', recompensas_aplicadas: { participantes: part, motivo: 'sem_compensacao', ...ben({ regra: 'nenhuma', valor: 0 }) } },
    { id: 'f5', mes_referencia: '2026-12-01', recompensas_aplicadas: { participantes: part, ...ben({ regra: 'start', valor: 123.456, kwh_start: 500 }) } },
];

describe('apuração por fatura', () => {
    const ap = montarApuracao(faturas, ID);
    const por = Object.fromEntries(ap.map((a) => [a.id, a]));
    it('explica cada zero', () => {
        expect(por.f1.explicacao).toMatch(/Start já esgotado/);
        expect(por.f2.explicacao).toMatch(/percentual do cargo no plano é 0%/);
        expect(por.f3.explicacao).toMatch(/versão antiga/);
        expect(por.f4.explicacao).toMatch(/sem energia compensada/);
        expect(por.f5.explicacao).toMatch(/Bônus Start sobre 500 kWh/);
        expect(por.f5.valor).toBe(123.46);
        expect(ap[0].id).toBe('f5');
    });
});

describe('razão 2.1.2', () => {
    it('crédito, pagamento e saldo', () => {
        const r = resumoRazao([
            { id: 'a', amount: '-100.10', created_at: '2026-11-02' },
            { id: 'b', amount: '-50', created_at: '2026-12-02' },
            { id: 'c', amount: '60', created_at: '2026-12-10', description: 'PIX' },
        ]);
        expect(r.creditado).toBe(150.1);
        expect(r.pago).toBe(60);
        expect(r.saldo).toBe(90.1);
        expect(r.linhas[0].id).toBe('c');
    });
    it('tela mostra totais, aviso de vazio e motivos', () => {
        const html = render(<ExtratoOriginadorView razao={resumoRazao([])} apuracao={montarApuracao(faturas, ID)} />);
        expect(html).toContain('Ganhos creditados');
        expect(html).toContain('Nenhum ganho lançado');
        expect(html).toContain('Start já esgotado');
        expect(html).toContain('4 sem valor');
        expect(mesAno('2026-11-01')).toBe('11/2026');
    });
});
