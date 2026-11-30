import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import BuscaOriginador from '../src/components/subscriber/BuscaOriginador';

// React 19 SSR emite <!-- --> entre textos adjacentes.
const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');

const lista = [
  { id: 'a', name: 'Maria da Silva', email: 'maria@exemplo.com', phone: '84999112233', cpf_cnpj: '529.982.247-25', cargo: 'ppf' },
  { id: 'b', name: 'João Pereira', email: null, phone: null, cpf_cnpj: null, cargo: 'lider' },
];

describe('BuscaOriginador: campo de busca no lugar da lista de originadores', () => {
  it('sem originador: e um campo de texto com a dica das quatro formas de buscar, e NAO lista ninguem', () => {
    const html = render(<BuscaOriginador originadores={lista} value="" onChange={() => {}} />);
    expect(html).toContain('<input');
    expect(html).not.toContain('<select');
    expect(html).toContain('Buscar por nome, e-mail, telefone ou CPF');
    expect(html).not.toContain('Maria da Silva');
    expect(html).not.toContain('João Pereira');
  });

  it('com originador escolhido: mostra o nome com o cargo e o botao de remover', () => {
    const html = render(<BuscaOriginador originadores={lista} value="a" onChange={() => {}} />);
    expect(html).toContain('Maria da Silva');
    expect(html).toContain('PPF');
    expect(html).toContain('aria-label="Remover originador"');
    expect(html).not.toContain('<input');
  });

  it('originador gravado que nao esta na lista: volta ao campo de busca sem quebrar', () => {
    const html = render(<BuscaOriginador originadores={lista} value="sumiu" onChange={() => {}} />);
    expect(html).toContain('<input');
    expect(html).toContain('Originador não encontrado na lista');
  });

  it('lista ainda vazia (carregando) nao quebra', () => {
    expect(() => render(<BuscaOriginador value="" onChange={() => {}} />)).not.toThrow();
  });
});
