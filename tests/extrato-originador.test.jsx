import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import {
    creditosForaDasIndicacoes, lerAjuste, montarCreditos, montarFaturasIndicacao, resumoRazao, mesAno,
} from '../src/lib/extratoOriginador';
import ResumoGanhos from '../src/components/ResumoGanhos';
import FaturasIndicacao from '../src/components/FaturasIndicacao';
import ListaIndicacoes from '../src/components/ListaIndicacoes';

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');
const ID = 'orig-1';
const ucs = new Map([['u1', '1001'], ['u2', '1002'], ['u3', '1003']]);

const lancamentos = [
    // ajuste manual cobrindo jul-ago da UC 1001
    { id: 'a1', transaction_id: 't1', amount: '-200', created_at: '2026-12-11T10:00:00Z', description: 'Bônus Start PPF (nível 1) - UC 1001, 07-08/2026: 100 kWh' },
    // lançamento do motor ligado à fatura f5
    { id: 'a2', transaction_id: 't2', amount: '-50.5', created_at: '2026-12-02T10:00:00Z', description: 'Recompensa PPF (nível 1)' },
    // ganho de fatura de fora das indicações
    { id: 'a3', transaction_id: 't3', amount: '-10', created_at: '2026-12-03T10:00:00Z', description: 'Recompensa Líder (nível 2)' },
    // pagamento
    { id: 'p1', transaction_id: 't4', amount: '100', created_at: '2026-11-10T22:47:00Z', description: 'Pagamento PIX' },
];
const creditos = montarCreditos(lancamentos, new Map([['t2', 'f5'], ['t3', 'fx']]));

const faturas = [
    { id: 'f1', uc_id: 'u1', mes_referencia: '2026-07-01', consumo_compensado: 3450, recompensas_aplicadas: null },
    { id: 'f2', uc_id: 'u1', mes_referencia: '2026-08-01', consumo_compensado: 4948, recompensas_aplicadas: null },
    { id: 'f3', uc_id: 'u1', mes_referencia: '2026-11-01', consumo_compensado: 5819,
        recompensas_aplicadas: { participantes: [{ id: ID }], resultado: { beneficiarios: [{ id: ID, papel: 'ppf', regra: 'nenhuma', valor: 0 }] },
            plano_originador: { ppf: { motivo_start: 'start_esgotado' } } } },
    { id: 'f4', uc_id: 'u2', mes_referencia: '2026-11-01', consumo_compensado: 0, recompensas_aplicadas: { participantes: [{ id: ID }], motivo: 'sem_compensacao' } },
    { id: 'f5', uc_id: 'u3', mes_referencia: '2026-12-01', consumo_compensado: 800,
        recompensas_aplicadas: { participantes: [{ id: ID }], resultado: { beneficiarios: [{ id: ID, papel: 'ppf', regra: 'start', valor: 50.5, kwh_start: 98 }] } } },
];

describe('ajuste manual', () => {
    it('lê UC e meses da descrição', () => {
        expect(lerAjuste('Bônus Start - UC 1001, 07-08/2026: x')).toEqual({ uc: '1001', meses: ['2026-07', '2026-08'] });
        expect(lerAjuste('Bônus Start - UC 2237, 11/2026')).toEqual({ uc: '2237', meses: ['2026-11'] });
        expect(lerAjuste('Recompensa PPF (nível 1)')).toBeNull();
    });
});

describe('faturas da indicação', () => {
    const linhas = montarFaturasIndicacao(faturas, ucs, creditos, ID);
    const por = Object.fromEntries(linhas.map((l) => [l.id, l]));
    it('mostra as faturas antigas que geraram o ajuste', () => {
        expect(por.f2.valor).toBe(200);
        expect(por.f2.lancamento).toMatch(/Ajuste lançado em .*R\$\s?200,00/);
        expect(por.f2.motivo).toMatch(/^Fatura anterior ao cálculo automático/);
        expect(por.f1.valor).toBeNull();
        expect(por.f1.lancamento).toMatch(/Incluída no ajuste lançado na fatura de 08\/2026/);
    });
    it('liga o lançamento do motor à fatura e explica os zeros', () => {
        expect(por.f5.valor).toBe(50.5);
        expect(por.f5.motivo).toMatch(/Bônus Start sobre 98 kWh/);
        expect(por.f3.valor).toBe(0);
        expect(por.f3.motivo).toMatch(/Start já esgotado/);
        expect(por.f3.lancamento).toBe('Nenhum lançamento no razão');
        expect(por.f4.motivo).toMatch(/Sem energia compensada/);
        expect(linhas[0].id).toBe('f5');
    });
    it('separa ganhos de fora das indicações', () => {
        const fora = creditosForaDasIndicacoes(creditos, new Set(['1001', '1002', '1003']), new Set(faturas.map((f) => f.id)));
        expect(fora.map((c) => c.id)).toEqual(['a3']);
    });
});

describe('telas', () => {
    it('três cartões com o botão de pagar', () => {
        const r = resumoRazao(lancamentos);
        expect(r).toMatchObject({ creditado: 260.5, pago: 100, saldo: 160.5 });
        const html = render(<ResumoGanhos resumo={r} qtdCreditos={3} onPagar={() => {}} />);
        expect(html).toContain('Ganhos');
        expect(html).toContain('Pagos');
        expect(html).toContain('A receber');
        expect(html).toContain('Pagar via PIX');
        expect(html).toContain('160,50');
    });
    it('motivo em duas linhas e indicação com ganhos', () => {
        const html = render(<FaturasIndicacao linhas={montarFaturasIndicacao(faturas, ucs, creditos, ID)} />);
        expect(html).toContain('Start já esgotado');
        expect(html).toContain('Ajuste lançado em');
        expect(html).toContain('Mostrar 1 fatura sem energia compensada');
        const lista = render(<ListaIndicacoes itens={[{ id: 's-1', tipo: 'Assinante', nome: 'Cliente', status: 'ativo' }]} detalhe={() => null} ganho={() => 200} />);
        expect(lista).toContain('aria-expanded="false"');
        expect(lista).toContain('200,00');
        expect(mesAno('2026-11-01')).toBe('11/2026');
    });
});
