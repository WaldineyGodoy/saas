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

import { faseContratoAssinado, etapaDoAssinante, UC_STATUS_LABEL } from '../src/lib/etapaAtivacao';

describe('faseContratoAssinado: em que fase esta a UC de quem ja assinou', () => {
  const assinou = { id: 'x', status: 'contrato_assinado', created_at: '2026-11-01T00:00:00Z' };

  it('os nomes dos status de UC seguem a jornada definida pelo dono', () => {
    expect(UC_STATUS_LABEL.em_ativacao).toBe('Aguardando Conexão');
    expect(UC_STATUS_LABEL.vinculado).toBe('Vinculado a Usina');
    expect(UC_STATUS_LABEL.em_transf_titularidade).toBe('Transf. de Titularidade');
    expect(UC_STATUS_LABEL.aguardando_conexao).toBe('Lista de Rateio');
  });

  it('uma UC em troca de titularidade mostra essa fase', () => {
    const r = faseContratoAssinado(assinou, [{ status: 'em_transf_titularidade' }]);
    expect(r.etapa).toBe('fase_uc');
    expect(r.rotulo).toBe('Transf. de Titularidade');
  });

  it('UC nova, ainda sem usina: Aguardando Conexão', () => {
    expect(faseContratoAssinado(assinou, [{ status: 'em_ativacao' }]).rotulo).toBe('Aguardando Conexão');
  });

  it('aguardando_conexao no banco e a Lista de Rateio na tela', () => {
    expect(faseContratoAssinado(assinou, [{ status: 'aguardando_conexao' }]).rotulo).toBe('Lista de Rateio');
  });

  it('varias UCs: mostra a menos avançada e quantas ainda faltam', () => {
    const r = faseContratoAssinado(assinou, [
      { status: 'aguardando_conexao' }, { status: 'em_ativacao' }, { status: 'ativo' },
    ]);
    expect(r.rotulo).toBe('Aguardando Conexão · 2 UCs');
  });

  it('ignora UC cancelada ou desligada', () => {
    const r = faseContratoAssinado(assinou, [{ status: 'cancelado' }, { status: 'desligado_por_tt' }, { status: 'vinculado' }]);
    expect(r.rotulo).toBe('Vinculado a Usina');
  });

  it('sem nenhuma UC cadastrada avisa', () => {
    expect(faseContratoAssinado(assinou, []).rotulo).toBe('Sem UC cadastrada');
    expect(faseContratoAssinado(assinou, undefined).rotulo).toBe('Sem UC cadastrada');
  });

  it('todas as UCs ja ativas ou encerradas: nada a mostrar', () => {
    expect(faseContratoAssinado(assinou, [{ status: 'ativo' }])).toBeNull();
    expect(faseContratoAssinado(assinou, [{ status: 'cancelado' }])).toBeNull();
  });

  it('so vale para Contrato Assinado', () => {
    expect(faseContratoAssinado({ id: 'y', status: 'ativacao' }, [{ status: 'em_ativacao' }])).toBeNull();
  });

  it('etapaDoAssinante escolhe pela coluna do kanban', () => {
    const agora = new Date('2026-11-30T12:00:00Z');
    const ctx = { pendentes: new Set(), ucs: [{ status: 'vinculado' }], agora };
    expect(etapaDoAssinante({ id: 'a', status: 'ativacao', created_at: '2026-11-29T12:00:00Z' }, ctx).etapa).toBe('preparando');
    expect(etapaDoAssinante(assinou, ctx).etapa).toBe('fase_uc');
    expect(etapaDoAssinante({ id: 'z', status: 'ativo' }, ctx)).toBeNull();
  });
});
