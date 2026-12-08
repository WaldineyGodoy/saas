import { describe, expect, it } from 'vitest';
import { emAndamento, filtraEquipe, resumoEquipe, totalClientes, type ParceiroEquipe } from './equipe';

const k = (o: Partial<ParceiroEquipe['clientes']> = {}) => ({ interessado: 0, adesao: 0, assinatura: 0, ativacao: 0, ativo: 0, ...o });
const p = (o: Partial<ParceiroEquipe>): ParceiroEquipe => ({
  id: 'x', nome: 'Fulano', cargo: 'ppf', entrou_em: '2026-12-01T12:00:00Z', ativo: true,
  licenca_status: 'ativa', origem: 'convite', clientes: k(), comissao: 0, ...o,
});

describe('Minha equipe do Líder', () => {
  it('soma clientes por etapa', () => {
    const c = k({ interessado: 2, adesao: 1, assinatura: 1, ativacao: 1, ativo: 3 });
    expect(emAndamento(c)).toBe(3);
    expect(totalClientes(c)).toBe(8);
  });

  it('resume a equipe', () => {
    const r = resumoEquipe([
      p({ clientes: k({ ativo: 2 }), comissao: 10.5 }),
      p({ ativo: false, clientes: k({ ativo: 1 }), comissao: 4 }),
    ]);
    expect(r).toEqual({ parceiros: 2, ativos: 1, clientesAtivos: 3, comissao: 14.5 });
  });

  it('filtra por situação e por nome sem acento', () => {
    const lista = [p({ id: 'a', nome: 'Ângela' }), p({ id: 'b', nome: 'Bruno', ativo: false })];
    expect(filtraEquipe(lista, 'ativos', '').map((x) => x.id)).toEqual(['a']);
    expect(filtraEquipe(lista, 'inativos', '').map((x) => x.id)).toEqual(['b']);
    expect(filtraEquipe(lista, 'todos', 'angela').map((x) => x.id)).toEqual(['a']);
  });
});
