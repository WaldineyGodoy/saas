import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

vi.mock('../src/lib/supabase', () => ({ supabase: {} }));
const { LinhasContaCadastro } = await import('../src/components/ContaDoCadastro');

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');
const conta = { id: 'c1', storage_path: 'x/conta.pdf', mime: 'application/pdf', criado_em: '2026-12-18T23:06:17Z' };

describe('LinhasContaCadastro (Histórico de consumo da UC)', () => {
  it('sem conta anexada, não ocupa espaço', () => {
    expect(render(<LinhasContaCadastro contas={[]} />)).toBe('');
  });

  it('mostra a conta do cadastro com o botão Abrir conta', () => {
    const html = render(<LinhasContaCadastro contas={[conta]} onAbrir={() => {}} />);
    expect(html).toContain('Conta enviada no cadastro');
    expect(html).toContain('PDF');
    expect(html).toContain('Abrir conta');
    expect(html).toContain('<button');
  });

  it('enquanto abre, o botão trava e diz Abrindo', () => {
    const html = render(<LinhasContaCadastro contas={[conta]} abrindo="c1" />);
    expect(html).toContain('Abrindo...');
    expect(html).toContain('disabled');
  });

  it('pop-up bloqueado vira link visível; erro aparece com o motivo', () => {
    const html = render(<LinhasContaCadastro contas={[conta]} links={{ c1: 'https://exemplo/assinada' }} erro="expirou" />);
    expect(html).toContain('href="https://exemplo/assinada"');
    expect(html).toContain('Não foi possível abrir a conta: expirou');
  });
});
