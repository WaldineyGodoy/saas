import { describe, expect, it } from 'vitest';
import { assinaturaConcluida, assinaturaRecusada, ehDocumenso, lerDocumentos, paramDocumentos } from './assinatura';

const URL_SIGN = 'https://docs.b2wenergia.com.br/sign/abc123';

describe('assinatura dentro do app', () => {
  it('só o Documenso da B2W abre no app', () => {
    expect(ehDocumenso(URL_SIGN)).toBe(true);
    expect(ehDocumenso('https://autentique.com.br/xyz')).toBe(false);
    expect(ehDocumenso('https://docs.b2wenergia.com.br.evil.com/sign/x')).toBe(false);
    expect(ehDocumenso('lixo')).toBe(false);
    expect(ehDocumenso(null)).toBe(false);
  });

  it('reconhece o fim e a recusa da assinatura', () => {
    expect(assinaturaConcluida(`${URL_SIGN}/complete`)).toBe(true);
    expect(assinaturaConcluida(URL_SIGN)).toBe(false);
    expect(assinaturaConcluida('https://outro.com/sign/abc/complete')).toBe(false);
    expect(assinaturaRecusada(`${URL_SIGN}/rejected`)).toBe(true);
    expect(assinaturaRecusada(`${URL_SIGN}/complete`)).toBe(false);
  });

  it('parâmetro da rota: ida e volta, descartando o que não é Documenso', () => {
    const docs = [
      { tipo: 'adesao', titulo: 'Contrato de Adesão', url: URL_SIGN },
      { tipo: 'procuracao', titulo: 'Procuração', url: 'https://autentique.com.br/p' },
    ];
    expect(lerDocumentos(paramDocumentos(docs))).toEqual([docs[0]]);
    expect(lerDocumentos('{quebrado')).toEqual([]);
    expect(lerDocumentos(undefined)).toEqual([]);
  });
});
