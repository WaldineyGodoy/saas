import { describe, test, expect } from 'vitest';
import * as R from '../supabase/functions/_shared/onboarding-regras';
import { htmlEmailAdesaoIniciada, htmlEmailContrato } from '../supabase/functions/_shared/email-contrato';

describe('regras do onboarding', () => {
  test('aceita pdf de 1 MB', () => expect(R.validarArquivo({ mime: 'application/pdf', tamanho: 1_000_000 })).toBeNull());
  test('recusa doc', () => expect(R.validarArquivo({ mime: 'application/msword', tamanho: 10 })).toMatch(/PDF, JPG ou PNG/));
  test('recusa > 10 MB', () => expect(R.validarArquivo({ mime: 'image/png', tamanho: 10 * 1024 * 1024 + 1 })).toMatch(/10 MB/));
  test('caminho', () => expect(R.caminhoDocumento('s1', 'identidade', 'd1', 'image/jpeg')).toBe('s1/identidade/d1.jpg'));
  test('faltantes legíveis', () => expect(R.descreverFaltantes([{ tipo: 'identidade', numero_uc: null }, { tipo: 'conta_energia', numero_uc: '123' }]))
    .toBe('documento de identidade (CNH ou RG), conta de energia da UC 123'));
  test('link sem assinatura é recusado', () => expect(R.escolherLink({ signingLinkFound: false, url: 'https://autentique.com.br/v2/documentos/x' }).ok).toBe(false));
  test('link bom passa', () => expect(R.escolherLink({ signingLinkFound: true, url: 'https://assina.ae/abc' })).toEqual({ ok: true, url: 'https://assina.ae/abc' }));
  test('keyword única por instante', () => {
    const a = R.keywordAdesao('12345678-aaaa', new Date(1_000_000)); const b = R.keywordAdesao('12345678-aaaa', new Date(2_000_000));
    expect(a).toMatch(/^adesao-[0-9a-f]{8}-[0-9a-z]{4}$/); expect(a).not.toBe(b);
  });
  test('keyword aleatória evita colisão no mesmo segundo', () => {
    const agora = new Date(1_000_000);
    const keywords = Array.from({ length: 50 }, () => R.keywordAdesao('12345678-aaaa', agora));
    const unique = new Set(keywords);
    keywords.forEach(kw => expect(kw).toMatch(/^adesao-[0-9a-f]{8}-[0-9a-z]{4}$/));
    expect(unique.size).toBeGreaterThanOrEqual(49);
  });
  test('keyword da pagina de termos: prefixo contrato, 8 hex + 4 aleatorios', () => {
    const agora = new Date(1_000_000);
    const a = R.keywordTermos('12345678-aaaa-bbbb', agora); const b = R.keywordTermos('12345678-aaaa-bbbb', agora);
    expect(a).toMatch(/^contrato-12345678-[0-9a-z]{4}$/); expect(b).toMatch(/^contrato-12345678-[0-9a-z]{4}$/);
    expect(R.keywordAdesao('12345678-aaaa-bbbb', agora)).toMatch(/^adesao-12345678-[0-9a-z]{4}$/);
  });
  test('termos sem cpf', () => {
    const u = R.urlTermos('https://www.b2wenergia.com.br/contrato/', { link: 'https://l/x', nome: 'Ana', concessionaria: 'COSERN', desconto: 15 });
    expect(u).toContain('Linkdocontrato=https%3A%2F%2Fl%2Fx'); expect(u).toContain('desconto=15'); expect(u).not.toMatch(/cpf|endereco/);
  });
  test('whatsapp com acento e link', () => expect(R.textoWhatsappContrato('Ana', 'https://l/x')).toContain('Olá, Ana!'));
  test('email tem botão com link', () => {
    const h = htmlEmailContrato({ nome: 'Ana <x>', link: 'https://l/x', desconto: 15, concessionaria: 'COSERN' });
    expect(h).toContain('href="https://l/x"'); expect(h).toContain('Ana &lt;x&gt;'); expect(h).toContain('15%');
  });
  test('metadados do objeto: pdf valido devolve os valores reais', () => {
    expect(R.metadadosDoObjeto({ mimetype: 'application/pdf', size: 12345 })).toEqual({ mime: 'application/pdf', tamanho: 12345 });
  });
  test('metadados do objeto: ausentes -> erro', () => {
    expect(R.metadadosDoObjeto(null)).toHaveProperty('erro');
    expect(R.metadadosDoObjeto(undefined)).toHaveProperty('erro');
    expect(R.metadadosDoObjeto({})).toHaveProperty('erro');
  });
  test('metadados do objeto: png de 11 MB -> erro de tamanho', () => {
    const r = R.metadadosDoObjeto({ mimetype: 'image/png', size: 11 * 1024 * 1024 });
    expect(r).toHaveProperty('erro'); expect((r as { erro: string }).erro).toMatch(/10 MB/);
  });
  test('metadados do objeto: msword -> erro de tipo', () => {
    const r = R.metadadosDoObjeto({ mimetype: 'application/msword', size: 10 });
    expect(r).toHaveProperty('erro'); expect((r as { erro: string }).erro).toMatch(/PDF, JPG ou PNG/);
  });
});

describe('decidirPerfil: adesao nunca sobrescreve perfil existente', () => {
  test('perfil admin existente -> preservar', () =>
    expect(R.decidirPerfil({ perfilExistente: { role: 'admin' } })).toEqual({ acao: 'preservar' }));
  test('perfil originador existente -> preservar', () =>
    expect(R.decidirPerfil({ perfilExistente: { role: 'originator' } })).toEqual({ acao: 'preservar' }));
  test('perfil subscriber existente -> preservar (nem os dados dele sao reescritos)', () =>
    expect(R.decidirPerfil({ perfilExistente: { role: 'subscriber' } })).toEqual({ acao: 'preservar' }));
  test('perfil existente sem role -> preservar', () =>
    expect(R.decidirPerfil({ perfilExistente: { role: null } })).toEqual({ acao: 'preservar' }));
  test('sem perfil (null) -> criar', () =>
    expect(R.decidirPerfil({ perfilExistente: null })).toEqual({ acao: 'criar' }));
  test('sem perfil (undefined) -> criar', () =>
    expect(R.decidirPerfil({ perfilExistente: undefined })).toEqual({ acao: 'criar' }));
});

describe('aviso da adesão iniciada pelo parceiro', () => {
  test('e-mail: texto do dono, com "este e-mail"', () => expect(R.textoAdesaoIniciada('Carla Mendes')).toBe(
    'Sua adesão para receber desconto na sua conta de energia foi iniciada por Carla Mendes. Continue no app B2W com este e-mail, para aceitar o benefício.'));
  test('WhatsApp: e-mail escrito e link do app', () => {
    const t = R.textoWhatsappAdesaoIniciada('Carla Mendes', 'cliente@example.com');
    expect(t).toContain('com o e-mail cliente@example.com');
    expect(t).toContain('https://apps.b2wenergia.com.br/');
  });
  test('sem nome do parceiro', () => expect(R.textoAdesaoIniciada(null)).toContain('iniciada por um parceiro B2W.'));
  test('e-mail escapa o nome', () => expect(htmlEmailAdesaoIniciada({ nome: '<b>x</b>', texto: 't', link: R.APP_URL })).not.toContain('<b>'));
});
