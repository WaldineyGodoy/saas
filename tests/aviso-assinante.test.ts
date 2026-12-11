import { describe, it, expect } from 'vitest'
import { dentroDaJanela, decidirFalha, erroPermanente, MAX_TENTATIVAS } from '../supabase/functions/aviso-assinante/logica'

// 2026-12-11 é sexta-feira. 13:00 UTC = 10:00 em Brasília.
const sextaDezBrasilia = new Date('2026-12-11T13:00:00Z')
const janela = { start_time: '09:00', end_time: '18:00', allowed_days: [1, 2, 3, 4, 5, 6] }

describe('dentroDaJanela (horário de Brasília)', () => {
    it('sexta 10:00 dentro de 09:00-18:00 seg-sáb', () => {
        expect(dentroDaJanela(janela, sextaDezBrasilia)).toBe(true)
    })
    it('08:59 em Brasília está fora', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-11T11:59:00Z'))).toBe(false)
    })
    it('18:00 em Brasília já está fora', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-11T21:00:00Z'))).toBe(false)
    })
    it('domingo está fora (0 não está em allowed_days)', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-13T13:00:00Z'))).toBe(false)
    })
    it('virada do dia: 23:30 UTC de sábado ainda é sábado 20:30 em Brasília (fora do horário)', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-12T23:30:00Z'))).toBe(false)
    })
    it('sem configuração: 09:00-18:00 seg-sáb', () => {
        expect(dentroDaJanela({ start_time: null, end_time: null, allowed_days: null }, sextaDezBrasilia)).toBe(true)
    })
})

describe('decidirFalha', () => {
    it('erro passageiro antes do limite: retry', () => {
        expect(decidirFalha(1, 'mcp_http_502')).toBe('retry')
    })
    it('no limite de tentativas: failed', () => {
        expect(decidirFalha(MAX_TENTATIVAS, 'mcp_http_502')).toBe('failed')
    })
    it('telefone inválido ou sem WhatsApp: failed na hora', () => {
        expect(decidirFalha(1, 'tool: invalid phone number')).toBe('failed')
        expect(decidirFalha(1, 'tool: número não tem WhatsApp')).toBe('failed')
    })
})

describe('erroPermanente', () => {
    it('reconhece telefone inválido', () => {
        expect(erroPermanente('Invalid phone_number')).toBe(true)
        expect(erroPermanente('telefone inválido')).toBe(true)
        expect(erroPermanente('mcp_http_500')).toBe(false)
    })
})
