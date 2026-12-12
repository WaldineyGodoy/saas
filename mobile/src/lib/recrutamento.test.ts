import { describe, expect, it, vi } from 'vitest';
import { liderValidoNoLink, linkRecrutamento, linkRecrutamentoSite, textoRecrutamento } from './recrutamento';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() } }));

const ID = '6a48a802-35cf-4d1d-972d-36af9af9632c';

describe('link de recrutamento do Líder', () => {
  it('monta o link do app e o do site com o id do Líder', () => {
    expect(linkRecrutamento({ id: ID })).toBe(`https://apps.b2wenergia.com.br/p/${ID}`);
    expect(linkRecrutamento(null)).toBe('');
    expect(linkRecrutamentoSite(ID)).toBe(`https://crm.b2wenergia.com.br/cadastro-parceiro?lider=${ID}`);
  });

  it('aceita só UUID no código do link', () => {
    expect(liderValidoNoLink(ID.toUpperCase())).toBe(ID);
    expect(liderValidoNoLink('nao-e-uuid')).toBeNull();
    expect(liderValidoNoLink(undefined)).toBeNull();
  });

  it('mensagem de convite usa o primeiro nome e leva o link', () => {
    const t = textoRecrutamento('  Daniel  Antonio ', 'https://x/p/1');
    expect(t).toMatch(/^Oi! Aqui é Daniel, Líder/);
    expect(t).toContain('https://x/p/1');
    // O endereço precisa terminar no fim da linha, sem texto colado.
    expect(t).toMatch(/https:\/\/x\/p\/1\n\nUse no cadastro o mesmo WhatsApp ou e-mail/);
    expect(textoRecrutamento('Daniel', '')).toBe('');
  });
});
