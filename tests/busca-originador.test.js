import { describe, it, expect } from 'vitest';
import { filtrarOriginadores, detalheDoOriginador } from '../src/lib/buscaOriginador';

const lista = [
  { id: '1', name: 'Maria da Silva', email: 'maria@exemplo.com', phone: '84999112233', cpf_cnpj: '529.982.247-25', cargo: 'ppf' },
  { id: '2', name: 'João Pereira', email: 'joao.pereira@teste.com.br', phone: '(84) 98888-7766', cpf_cnpj: '11144477735', cargo: 'ppe' },
  { id: '3', name: 'Ana Maria Souza', email: null, phone: null, cpf_cnpj: null, cargo: null },
  { id: '4', name: 'Marcos Silva Lima', email: 'marcos@x.com', phone: '5584977665544', cpf_cnpj: '12.345.678/0001-95', cargo: 'lider' },
];
const ids = (r) => r.itens.map((o) => o.id);

describe('filtrarOriginadores: busca por nome, e-mail, telefone ou CPF', () => {
  it('termo vazio ou curto demais nao lista ninguem (lista inteira era o problema)', () => {
    expect(ids(filtrarOriginadores(lista, ''))).toEqual([]);
    expect(ids(filtrarOriginadores(lista, ' '))).toEqual([]);
    expect(ids(filtrarOriginadores(lista, 'm'))).toEqual([]);
  });

  it('nome: sem diferenciar acento nem caixa', () => {
    expect(ids(filtrarOriginadores(lista, 'joao'))).toEqual(['2']);
    expect(ids(filtrarOriginadores(lista, 'JOÃO PER'))).toEqual(['2']);
  });

  it('varias palavras: todas precisam aparecer, em qualquer ordem', () => {
    expect(ids(filtrarOriginadores(lista, 'silva maria'))).toEqual(['1']);
    expect(ids(filtrarOriginadores(lista, 'silva'))).toEqual(['1', '4']);
  });

  it('quem COMECA com o termo vem antes de quem so contem', () => {
    // "Ana Maria Souza" contem "maria"; "Maria da Silva" comeca com ele.
    expect(ids(filtrarOriginadores(lista, 'maria'))).toEqual(['1', '3']);
  });

  it('e-mail', () => {
    expect(ids(filtrarOriginadores(lista, 'teste.com'))).toEqual(['2']);
    expect(ids(filtrarOriginadores(lista, 'marcos@x'))).toEqual(['4']);
  });

  it('telefone: ignora mascara, parenteses e o 55 gravado na frente', () => {
    expect(ids(filtrarOriginadores(lista, '99112233'))).toEqual(['1']);
    expect(ids(filtrarOriginadores(lista, '(84) 98888'))).toEqual(['2']);
    expect(ids(filtrarOriginadores(lista, '77665544'))).toEqual(['4']);
  });

  it('CPF com ou sem pontuacao, gravado com ou sem mascara', () => {
    expect(ids(filtrarOriginadores(lista, '529.982.247-25'))).toEqual(['1']);
    expect(ids(filtrarOriginadores(lista, '52998224725'))).toEqual(['1']);
    expect(ids(filtrarOriginadores(lista, '111.444.777'))).toEqual(['2']);
  });

  it('CNPJ de originador tambem e achado pelo documento', () => {
    expect(ids(filtrarOriginadores(lista, '12.345.678'))).toEqual(['4']);
  });

  it('numero curto demais (1-2 digitos) nao busca em telefone/CPF: evitaria listar todo mundo', () => {
    expect(ids(filtrarOriginadores(lista, '84'))).toEqual([]);
  });

  it('cadastro sem e-mail, telefone ou CPF nao quebra a busca', () => {
    expect(ids(filtrarOriginadores(lista, 'souza'))).toEqual(['3']);
    expect(() => filtrarOriginadores([{ id: 'x', name: null }, null], 'maria')).not.toThrow();
  });

  it('limita o resultado e informa quantos ficaram de fora', () => {
    const muitos = Array.from({ length: 20 }, (_, i) => ({ id: String(i), name: `Carlos ${String(i).padStart(2, '0')}` }));
    const r = filtrarOriginadores(muitos, 'carlos', 8);
    expect(r.itens).toHaveLength(8);
    expect(r.total).toBe(20);
    expect(r.restantes).toBe(12);
  });

  it('lista nula ou invalida devolve vazio', () => {
    expect(filtrarOriginadores(null, 'maria')).toEqual({ itens: [], total: 0, restantes: 0 });
  });
});

describe('detalheDoOriginador: segunda linha de cada sugestao', () => {
  it('mostra e-mail e telefone', () => {
    expect(detalheDoOriginador(lista[0], 'maria')).toBe('maria@exemplo.com · 84999112233');
  });

  it('mostra o CPF so quando a pessoa buscou por numero (nao expoe CPF a toa)', () => {
    expect(detalheDoOriginador(lista[0], '529.982')).toContain('529.982.247-25');
    expect(detalheDoOriginador(lista[0], 'maria')).not.toContain('529');
  });

  it('cadastro sem contato devolve texto vazio', () => {
    expect(detalheDoOriginador(lista[2], 'ana')).toBe('');
  });
});
