import { describe, it, expect } from 'vitest';
import { statusParaGravar } from '../src/lib/statusAssinanteGravacao';

describe('statusParaGravar: salvar o assinante nao pode regredir o status', () => {
  const dados = { name: 'Bem Potiguar', status: 'ativacao', phone: '84991316360' };

  it('edicao sem mexer no campo Status: o status NAO vai no UPDATE', () => {
    // O modal foi aberto em "ativacao"; o contrato foi assinado enquanto ele
    // estava aberto. Gravar o status antigo desfaria a promocao do webhook.
    const r = statusParaGravar(dados, { criacao: false, statusEditado: false });
    expect('status' in r).toBe(false);
    expect(r.name).toBe('Bem Potiguar');
    expect(r.phone).toBe('84991316360');
  });

  it('edicao em que a pessoa escolheu o status: ele vai no UPDATE', () => {
    const r = statusParaGravar({ ...dados, status: 'ativo' }, { criacao: false, statusEditado: true });
    expect(r.status).toBe('ativo');
  });

  it('cadastro novo: o status inicial sempre vai (e o valor do formulario)', () => {
    const r = statusParaGravar(dados, { criacao: true, statusEditado: false });
    expect(r.status).toBe('ativacao');
  });

  it('nao altera o objeto recebido', () => {
    const copia = { ...dados };
    statusParaGravar(dados, { criacao: false, statusEditado: false });
    expect(dados).toEqual(copia);
  });
});
