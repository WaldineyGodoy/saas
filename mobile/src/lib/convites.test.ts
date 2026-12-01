import { describe, expect, it } from 'vitest';
import { casaConvite, foneConvite } from './convites';

const c = { nome: 'Ângela Souza', email: 'angela@exemplo.com', telefone: '84988881111' };

describe('busca nos convites do Líder', () => {
  it('acha por nome sem acento, e-mail e telefone com máscara', () => {
    expect(casaConvite(c, 'angela')).toBe(true);
    expect(casaConvite(c, 'EXEMPLO.COM')).toBe(true);
    expect(casaConvite(c, '(84) 98888-1111')).toBe(true);
    expect(casaConvite(c, '1111')).toBe(true);
    expect(casaConvite(c, 'maria')).toBe(false);
    expect(casaConvite(c, '  ')).toBe(true);
  });

  it('formata o telefone do banco', () => {
    expect(foneConvite('84988881111')).toBe('(84) 98888-1111');
    expect(foneConvite('8433331111')).toBe('(84) 3333-1111');
  });
});
