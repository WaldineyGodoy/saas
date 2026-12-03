import { describe, it, expect } from 'vitest';
import { etapaAtivacao } from '../src/lib/etapaAtivacao';

const agora = new Date('2026-11-30T12:00:00Z');

describe('etapaAtivacao: o que o cartao em Ativacao esta esperando', () => {
  it('assinatura pendente = aguardando assinatura', () => {
    const r = etapaAtivacao(
      { id: 'a', status: 'ativacao', created_at: '2026-11-30T09:00:00Z' },
      { pendentes: new Set(['a']), agora }
    );
    expect(r.etapa).toBe('aguardando_assinatura');
    expect(r.rotulo).toBe('Aguardando assinatura');
  });

  it('sem assinatura pendente = preparando, com os dias parados', () => {
    const r = etapaAtivacao(
      { id: 'b', status: 'ativacao', created_at: '2026-10-07T12:00:00Z' },
      { pendentes: new Set(), agora }
    );
    expect(r.etapa).toBe('preparando');
    expect(r.rotulo).toBe('Preparando');
    expect(r.dias).toBe(54);
  });

  it('criado hoje: 0 dias, nunca negativo', () => {
    const r = etapaAtivacao(
      { id: 'c', status: 'ativacao', created_at: '2026-11-30T15:00:00Z' },
      { pendentes: new Set(), agora }
    );
    expect(r.dias).toBe(0);
  });

  it('fora da Ativacao nao tem etapa', () => {
    expect(etapaAtivacao({ id: 'd', status: 'ativo', created_at: '2026-10-01T00:00:00Z' }, { pendentes: new Set(['d']), agora })).toBeNull();
    expect(etapaAtivacao({ id: 'e', status: 'contrato_assinado', created_at: '2026-10-01T00:00:00Z' }, { pendentes: new Set(), agora })).toBeNull();
  });

  it('aceita pendentes ausente (ainda carregando)', () => {
    const r = etapaAtivacao({ id: 'f', status: 'ativacao', created_at: '2026-11-29T12:00:00Z' }, { agora });
    expect(r.etapa).toBe('preparando');
    expect(r.dias).toBe(1);
  });
});
