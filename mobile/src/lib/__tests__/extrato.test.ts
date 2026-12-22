import { describe, expect, it } from 'vitest';
import {
  creditosForaDasIndicacoes, ganhoDoAssinante, lerAjuste, montarCreditos, montarExtrato, montarFaturasIndicacao, resumoRazao,
  type FaturaExtrato, type LancamentoExtrato,
} from '../extrato';

const ID = 'orig-1';

const lancamentos: LancamentoExtrato[] = [
  // ajuste manual cobrindo jul-ago da UC 1001
  { id: 'a1', transaction_id: 't1', amount: '-200', created_at: '2026-12-11T10:00:00Z', description: 'Bônus Start PPF (nível 1) - UC 1001, 07-08/2026: 100 kWh', fatura_id: null },
  // lançamento do motor ligado à fatura f5
  { id: 'a2', transaction_id: 't2', amount: '-50.5', created_at: '2026-12-02T10:00:00Z', description: 'Recompensa PPF (nível 1)', fatura_id: 'f5' },
  // ganho de fatura de fora das indicações
  { id: 'a3', transaction_id: 't3', amount: '-10', created_at: '2026-12-03T10:00:00Z', description: 'Recompensa Líder (nível 2)', fatura_id: 'fx' },
  // pagamento
  { id: 'p1', transaction_id: 't4', amount: '100', created_at: '2026-11-10T22:47:00Z', description: 'Pagamento PIX', fatura_id: null },
];

const f = (o: Partial<FaturaExtrato> & { id: string }): FaturaExtrato => ({
  mes_referencia: null, uc_id: 'u', numero_uc: null, subscriber_id: 's1', consumo_compensado: 0, recompensas_aplicadas: null, ...o,
});

const faturas: FaturaExtrato[] = [
  f({ id: 'f1', numero_uc: '1001', mes_referencia: '2026-07-01', consumo_compensado: 3450 }),
  f({ id: 'f2', numero_uc: '1001', mes_referencia: '2026-08-01', consumo_compensado: 4948 }),
  f({ id: 'f3', numero_uc: '1001', mes_referencia: '2026-11-01', consumo_compensado: 5819,
    recompensas_aplicadas: { participantes: [{ id: ID }], resultado: { beneficiarios: [{ id: ID, papel: 'ppf', regra: 'nenhuma', valor: 0 }] },
      plano_originador: { ppf: { motivo_start: 'start_esgotado' } } } }),
  f({ id: 'f4', numero_uc: '1002', subscriber_id: 's2', mes_referencia: '2026-11-01', consumo_compensado: 0,
    recompensas_aplicadas: { participantes: [{ id: ID }], motivo: 'sem_compensacao' } }),
  f({ id: 'f5', numero_uc: '1003', subscriber_id: 's2', mes_referencia: '2026-12-01', consumo_compensado: 800,
    recompensas_aplicadas: { participantes: [{ id: ID }], resultado: { beneficiarios: [{ id: ID, papel: 'ppf', regra: 'start', valor: 50.5, kwh_start: 98 }] } } }),
];

const creditos = montarCreditos(lancamentos);

describe('extrato do parceiro', () => {
  it('totais do razão', () => {
    expect(resumoRazao(lancamentos)).toMatchObject({ creditado: 260.5, pago: 100, saldo: 160.5, ultimoPagamento: '2026-11-10T22:47:00Z' });
  });

  it('lê UC e meses do ajuste manual', () => {
    expect(lerAjuste('Bônus Start - UC 1001, 07-08/2026: x')).toEqual({ uc: '1001', meses: ['2026-07', '2026-08'] });
    expect(lerAjuste('Bônus Start - UC 2237, 11/2026')).toEqual({ uc: '2237', meses: ['2026-11'] });
    expect(lerAjuste('Recompensa PPF (nível 1)')).toBeNull();
  });

  it('o ajuste fica na fatura mais recente do intervalo; as outras dizem que estão incluídas', () => {
    const linhas = montarFaturasIndicacao(faturas, creditos, ID);
    const por = Object.fromEntries(linhas.map((l) => [l.id, l]));
    expect(por.f2.valor).toBe(200);
    expect(por.f2.lancamento).toMatch(/Ajuste lançado em 11\/12\/2026: R\$\s?200,00/);
    expect(por.f2.motivo).toMatch(/^Fatura anterior ao cálculo automático/);
    expect(por.f1.valor).toBeNull();
    expect(por.f1.lancamento).toMatch(/Incluída no ajuste lançado na fatura de 08\/2026/);
  });

  it('liga o lançamento do motor à fatura e explica os zeros', () => {
    const linhas = montarFaturasIndicacao(faturas, creditos, ID);
    const por = Object.fromEntries(linhas.map((l) => [l.id, l]));
    expect(por.f5.valor).toBe(50.5);
    expect(por.f5.motivo).toMatch(/Bônus Start sobre 98 kWh/);
    expect(por.f3.valor).toBe(0);
    expect(por.f3.motivo).toMatch(/Start já esgotado/);
    expect(por.f3.lancamento).toBe('Nenhum lançamento no razão');
    expect(por.f4.motivo).toMatch(/Sem energia compensada/);
    expect(por.f4.semCompensacao).toBe(true);
    expect(linhas[0].id).toBe('f5');
  });

  it('separa os ganhos de fora das indicações', () => {
    expect(creditosForaDasIndicacoes(creditos, faturas).map((c) => c.id)).toEqual(['a3']);
  });

  it('agrupa por assinante indicado', () => {
    const e = montarExtrato({ lancamentos, faturas }, ID);
    expect(ganhoDoAssinante(e.porAssinante.get('s1'))).toBe(200);
    expect(ganhoDoAssinante(e.porAssinante.get('s2'))).toBe(50.5);
    expect(e.outros).toHaveLength(1);
    expect(e.resumo.saldo).toBe(160.5);
    expect(montarExtrato(null, ID).resumo).toMatchObject({ creditado: 0, pago: 0, saldo: 0 });
  });
});
