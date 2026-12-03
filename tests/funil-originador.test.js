import { describe, expect, it } from 'vitest';
import {
    casaBuscaFunil, casaLiderFunil, casaPeriodoFunil, colunaDoConvite, colunaDoOriginador,
    foneFunil, montarCardsFunil, whatsappConvite,
} from '../src/lib/funilOriginador';

const AGORA = new Date('2026-12-02T12:00:00Z');
const completo = { cpf_cnpj: '123.456.789-09', pix_key: 'x@exemplo.invalid' };

describe('coluna do originador', () => {
    it('inativo encerra, incompleto vence licença, licença decide o resto', () => {
        expect(colunaDoOriginador({ ...completo, ativo: false, licenca_status: 'ativa' })).toBe('encerrado');
        expect(colunaDoOriginador({ cpf_cnpj: '', pix_key: 'x', licenca_status: 'pendente' })).toBe('incompleto');
        expect(colunaDoOriginador({ cpf_cnpj: '12345678909', pix_key: ' ', licenca_status: 'ativa' })).toBe('incompleto');
        expect(colunaDoOriginador({ ...completo, licenca_status: 'pendente' })).toBe('licenca');
        expect(colunaDoOriginador({ ...completo, licenca_status: 'vencida' })).toBe('licenca');
        expect(colunaDoOriginador({ ...completo, licenca_status: 'ativa' })).toBe('ativo');
        expect(colunaDoOriginador({ ...completo })).toBe('ativo');
    });
    it('convite: pendente, cancelado e aceito (some)', () => {
        expect(colunaDoConvite({ status: 'pendente' })).toBe('convidado');
        expect(colunaDoConvite({ status: 'cancelado' })).toBe('encerrado');
        expect(colunaDoConvite({ status: 'aceito' })).toBeNull();
    });
});

describe('cards do funil', () => {
    const lider = { id: 'L', name: 'Lider Teste', ...completo, licenca_status: 'ativa' };
    const parceiro = { id: 'P', name: 'Parceiro Novo', lider_id: 'L', cpf_cnpj: '', pix_key: '' };
    const convites = [
        { id: 'c1', lider_id: 'L', nome: 'Convidada', email: 'c@exemplo.invalid', telefone: '84988881111', status: 'pendente', created_at: '2026-10-01T12:00:00Z' },
        { id: 'c2', lider_id: 'L', nome: 'Aceita', status: 'aceito', parceiro_id: 'P', created_at: '2026-11-30T12:00:00Z' },
        { id: 'c3', lider_id: 'L', nome: 'Cancelada', status: 'cancelado', created_at: '2026-12-01T12:00:00Z' },
    ];
    const cards = montarCardsFunil([lider, parceiro], convites, AGORA);

    it('um card por parceiro e por convite não aceito', () => {
        expect(cards.map((c) => c.id).sort()).toEqual(['L', 'P', 'convite-c1', 'convite-c3']);
    });
    it('nome do Líder, selo de convite e convite parado', () => {
        const p = cards.find((c) => c.id === 'P');
        expect(p.lider).toBe('Lider Teste');
        expect(p.convite).toBe(true);
        expect(p.coluna).toBe('incompleto');
        const c1 = cards.find((c) => c.id === 'convite-c1');
        expect(c1.coluna).toBe('convidado');
        expect(c1.dias).toBe(62);
        expect(c1.parado).toBe(true);
        expect(cards.find((c) => c.id === 'L').convite).toBe(false);
    });
    it('filtros de busca, Líder e período', () => {
        const c1 = cards.find((c) => c.id === 'convite-c1');
        expect(casaBuscaFunil(c1, '(84) 98888')).toBe(true);
        expect(casaBuscaFunil(c1, 'CONVIDADA')).toBe(true);
        expect(casaBuscaFunil(c1, 'exemplo.invalid')).toBe(true);
        expect(casaBuscaFunil(c1, 'outra')).toBe(false);
        expect(casaLiderFunil(c1, 'L')).toBe(true);
        expect(casaLiderFunil(c1, 'sem')).toBe(false);
        expect(casaLiderFunil(cards.find((c) => c.id === 'L'), 'sem')).toBe(true);
        expect(casaPeriodoFunil(c1, 30, AGORA)).toBe(false);
        expect(casaPeriodoFunil(c1, 0, AGORA)).toBe(true);
    });
});

describe('formatos', () => {
    it('telefone e WhatsApp', () => {
        expect(foneFunil('84988881111')).toBe('(84) 98888-1111');
        expect(foneFunil('5584988881111')).toBe('(84) 98888-1111');
        expect(whatsappConvite('84988881111', 'oi')).toBe('https://wa.me/5584988881111?text=oi');
        expect(whatsappConvite('123', 'oi')).toBe('');
    });
});
