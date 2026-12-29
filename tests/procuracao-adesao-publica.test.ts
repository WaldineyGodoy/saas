import { describe, test, expect } from 'vitest';
import { textoWhatsappContrato, keywordProcuracao } from '../supabase/functions/_shared/onboarding-regras';
import { htmlEmailContrato } from '../supabase/functions/_shared/email-contrato';
import * as P from '../supabase/functions/_shared/procuracao-texto.js';
import * as L from '../src/lib/procuracaoAssinante.js';

describe('adesão pública: contrato e procuração separados', () => {
  test('WhatsApp com procuração leva os dois links, cada um rotulado', () => {
    const t = textoWhatsappContrato('Ana', 'https://l/termos', 'https://l/proc');
    expect(t).toContain('Olá, Ana!');
    expect(t).toContain('Contrato de Adesão');
    expect(t).toContain('https://l/termos');
    expect(t).toContain('Procuração');
    expect(t).toContain('https://l/proc');
    expect(t.indexOf('https://l/termos')).toBeLessThan(t.indexOf('https://l/proc'));
  });

  test('WhatsApp sem procuração mantém a mensagem de um link só', () => {
    const t = textoWhatsappContrato('Ana', 'https://l/termos');
    expect(t).toContain('https://l/termos');
    expect(t).not.toContain('Procuração');
    expect(textoWhatsappContrato('Ana', 'https://l/termos', null)).toBe(t);
  });

  test('e-mail com procuração tem o segundo botão, escapado', () => {
    const h = htmlEmailContrato({ nome: 'Ana', link: 'https://l/termos', desconto: 15, concessionaria: 'COSERN', procuracaoLink: 'https://l/proc?a=1&b=2' });
    expect(h).toContain('Visualizar e assinar o termo');
    expect(h).toContain('Assinar procuração');
    expect(h).toContain('https://l/proc?a=1&amp;b=2');
  });

  test('e-mail sem procuração não mostra o botão', () => {
    const h = htmlEmailContrato({ nome: 'Ana', link: 'https://l/termos', desconto: 15, concessionaria: 'COSERN' });
    expect(h).not.toContain('procuração');
  });

  test('keyword da procuração tem prefixo próprio', () => {
    expect(keywordProcuracao('12345678-aaaa-bbbb', new Date())).toMatch(/^procuracao-12345678-[0-9a-z]{4}$/);
  });

  test('CRM e servidor usam o mesmo texto (re-export)', () => {
    expect(L.poderesProcuracao).toBe(P.poderesProcuracao);
    expect(L.folhasProcuracao).toBe(P.folhasProcuracao);
    expect(L.ASSINATURA_Y_PROCURACAO).toBe(85);
    expect(typeof L.gerarPdfProcuracaoBase64).toBe('function');
  });

  test('UCs encerradas ficam fora da procuração no servidor', () => {
    expect(P.STATUS_UC_FORA_DA_PROCURACAO).toEqual(expect.arrayContaining(['cancelado', 'desconectado']));
    expect(P.STATUS_UC_FORA_DA_PROCURACAO).not.toContain('ativo');
  });
});
