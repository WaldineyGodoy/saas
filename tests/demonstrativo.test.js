import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const { montarHtml, textoWhatsapp, emailSemBoleto } = createRequire(import.meta.url)('../scraper/demonstrativo.js');
const uc = { numero_uc: '7', titular_conta: 'A & <B>', compensado_kwh: 10, compensada_bruta: 10, desconto: 2, percentual_desconto: 20, total: 8 };
const pdf = (modo) => montarHtml({ demonstrativos: [uc], assinante: 'A & <B>', referencia: '12/2026', vencimento: '2027-01-11', total: 8, modo, link: 'https://asaas/i/1' });
const zap = (modo) => textoWhatsapp({ empresa: 'B2W Energia', assinante: 'Ana', vencimento: '2027-01-11', valor: 8, modo, link: 'https://asaas/i/1' });

describe('fatura do assinante', () => {
    it('leva a logo embutida e escapa o que veio do banco', () => {
        expect(pdf()).toContain('data:image/png;base64,');
        expect(pdf()).toContain('A &amp; &lt;B&gt;');
        expect(pdf()).not.toMatch(/https?:\/\/(?!apps\.|wa\.me|www\.instagram\.|b2wenergia\.com\.br)/);
    });
    it('sem débito, continua falando de boleto', () => {
        expect(pdf()).toContain('Boleto e conta da concessionária');
        expect(pdf()).not.toContain('Débito automático');
        expect(zap()).toContain('demonstrativo, boleto e a conta');
    });
    it('no débito, ninguém é mandado pagar', () => {
        expect(pdf('debito')).toContain('Débito automático em 11/01/2027');
        expect(pdf('debito')).not.toContain('Total a pagar');
        expect(zap('debito')).toContain('Não há boleto para pagar');
        expect(emailSemBoleto({ assinante: 'Ana', vencimento: '2027-01-11', valor: 8, modo: 'debito' })).toContain('11/01/2027');
    });
    it('débito que não vai acontecer leva o link', () => {
        for (const t of [pdf('link'), zap('link')]) expect(t).toContain('https://asaas/i/1');
    });
});
