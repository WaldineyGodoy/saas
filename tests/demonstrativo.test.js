import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { formatarLinha, larguras, linhaParaCodigo, valorDoCodigo } from '../supabase/functions/fatura-pdf/boleto.js';
import { avisoDaFatura, linhasDaUC } from '../supabase/functions/fatura-pdf/desenho.js';

const { textoWhatsapp, emailSemBoleto } = createRequire(import.meta.url)('../scraper/demonstrativo.js');
const zap = (modo) => textoWhatsapp({ empresa: 'B2W Energia', assinante: 'Ana', vencimento: '2027-01-11', valor: 8, modo, link: 'https://asaas/i/1' });

describe('código de barras do boleto', () => {
    // Exemplo público do Banco do Brasil, usado na documentação do padrão.
    const linha = '00190.50095 40144.816069 06809.350314 3 37370000000100';
    it('converte a linha digitável nos 44 dígitos', () => {
        const codigo = linhaParaCodigo(linha);
        expect(codigo).toBe('00193373700000001000500940144816060680935031');
        expect(valorDoCodigo(codigo)).toBe(1);
        expect(formatarLinha(linha.replace(/\D/g, ''))).toBe(linha);
    });
    it('recusa linha com dígito trocado e a da concessionária (48 dígitos)', () => {
        expect(linhaParaCodigo(linha.replace('40144', '40145'))).toBeNull();
        expect(linhaParaCodigo('8'.repeat(48))).toBeNull();
        expect(linhaParaCodigo(null)).toBeNull();
    });
    it('desenha barra em toda a sequência 2 de 5', () => {
        const l = larguras('0'.repeat(44));
        expect(l).toHaveLength(4 + 22 * 10 + 3);
        expect(l.length % 2).toBe(1); // começa e termina em barra
    });
});

describe('fatura do assinante', () => {
    const uc = { compensado_kwh: 10, compensada_bruta: 10, desconto: 2, percentual_desconto: 20, parcelamento: 5 };
    it('parcela que fica com a B2W não aparece', () => {
        expect(linhasDaUC(uc).map((l) => l[0])).toEqual(['Energia compensada', 'Desconto B2W (20%)', 'Parcelamento']);
        expect(linhasDaUC({ ...uc, parcelamento_repassado: false })).toHaveLength(2);
    });
    it('só mostra códigos quando há o que pagar', () => {
        const f = { vencimento: '2027-01-11', total: 8, link: 'https://asaas/i/1' };
        expect(avisoDaFatura({ ...f, modo: null })).toBeNull();
        expect(avisoDaFatura({ ...f, modo: 'pago' }).titulo).toBe('Fatura paga');
        expect(avisoDaFatura({ ...f, modo: 'debito' }).texto).toContain('Não há boleto para pagar');
        expect(avisoDaFatura({ ...f, modo: 'link' }).link).toBe('https://asaas/i/1');
    });
    it('WhatsApp: códigos no PDF, débito ou link', () => {
        expect(zap()).toContain('pagar por Pix ou boleto');
        expect(zap('debito')).toContain('Não há boleto para pagar');
        expect(zap('link')).toContain('https://asaas/i/1');
        expect(emailSemBoleto({ assinante: 'Ana', vencimento: '2027-01-11', valor: 8, modo: 'debito' })).toContain('11/01/2027');
    });
});
