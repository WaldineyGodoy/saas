import { describe, it, expect } from 'vitest'
import { dentroDaJanela, decidirFalha, erroPermanente, MAX_TENTATIVAS, conversaLivreParaAgente, expirado, jaEnviado, telefoneParaEnvio, partesDoAviso, chaveDaParte, respondeuDepois, impedimentoNoDocumenso } from '../supabase/functions/aviso-assinante/logica'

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
        expect(erroPermanente('Invalid phone number')).toBe(true)
        expect(erroPermanente('bad phone_number field')).toBe(false)
        expect(erroPermanente('telefone inválido')).toBe(true)
        expect(erroPermanente('mcp_http_500')).toBe(false)
    })
})

describe('conversaLivreParaAgente', () => {
    const agora = new Date('2026-12-11T13:00:00Z')
    const livre = { assigned_to_user_id: null, assignee_kind: null, contato_trava_humano: null, bot_silenced_until: null }
    it('livre', () => expect(conversaLivreParaAgente(livre, agora)).toBe(true))
    it('atribuída a usuário', () => expect(conversaLivreParaAgente({ ...livre, assigned_to_user_id: 'u1' }, agora)).toBe(false))
    it('assignee_kind user', () => expect(conversaLivreParaAgente({ ...livre, assignee_kind: 'user' }, agora)).toBe(false))
    it('contato trava humano', () => expect(conversaLivreParaAgente({ ...livre, contato_trava_humano: true }, agora)).toBe(false))
    it('silenciada para sempre', () => expect(conversaLivreParaAgente({ ...livre, bot_silenced_until: 'infinity' }, agora)).toBe(false))
    it('silenciada até o futuro', () => expect(conversaLivreParaAgente({ ...livre, bot_silenced_until: '2026-12-11T14:00:00Z' }, agora)).toBe(false))
    it('silêncio vencido', () => expect(conversaLivreParaAgente({ ...livre, bot_silenced_until: '2026-12-11T12:00:00Z' }, agora)).toBe(true))
})

describe('expirado', () => {
    const agora = new Date('2026-12-11T13:00:00Z')
    it('47 h não expirou', () => expect(expirado('2026-12-09T14:00:00Z', agora)).toBe(false))
    it('49 h expirou', () => expect(expirado('2026-12-09T12:00:00Z', agora)).toBe(true))
})

describe('jaEnviado', () => {
    it('409 e conflito de idempotência', () => {
        expect(jaEnviado('mcp_http_409')).toBe(true)
        expect(jaEnviado('tool: idempotency_conflict')).toBe(true)
        expect(jaEnviado('mcp_http_500')).toBe(false)
    })
})

describe('telefoneParaEnvio', () => {
    it('acrescenta 55', () => {
        expect(telefoneParaEnvio('84999990000')).toBe('5584999990000')
        expect(telefoneParaEnvio('8433330000')).toBe('558433330000')
    })
    it('mantém quando já tem 55', () => expect(telefoneParaEnvio('5584999990000')).toBe('5584999990000'))
    it('limpa máscara', () => expect(telefoneParaEnvio('+55 (84) 99999-0000')).toBe('5584999990000'))
    it('inválido vira null', () => {
        expect(telefoneParaEnvio('123')).toBeNull()
        expect(telefoneParaEnvio(null)).toBeNull()
    })
})

describe('sequência de mensagens', () => {
    it('sem partes, sai o corpo inteiro com a chave de sempre', () => {
        expect(partesDoAviso('texto', {})).toEqual(['texto'])
        expect(partesDoAviso('texto', { partes: [] })).toEqual(['texto'])
        expect(chaveDaParte('abc', 0, 1)).toBe('aviso:abc')
    })
    it('com partes, mantém a ordem, ignora vazias e usa uma chave por mensagem', () => {
        expect(partesDoAviso('x', { partes: ['um', ' ', 'dois', 3] })).toEqual(['um', 'dois'])
        expect([0, 1].map((i) => chaveDaParte('abc', i, 2))).toEqual(['aviso:abc:1', 'aviso:abc:2'])
    })
    it('para só quando a resposta chegou depois do início', () => {
        const inicio = '2026-12-23T12:30:00.000Z'
        expect(respondeuDepois(null, inicio)).toBe(false)
        expect(respondeuDepois('2026-12-23T12:29:00+00:00', inicio)).toBe(false)
        expect(respondeuDepois('2026-12-23T12:30:05+00:00', inicio)).toBe(true)
    })
    it('Documenso: assinado ou recusado impede; pendente segue', () => {
        expect(impedimentoNoDocumenso('COMPLETED')).toBe('ja_assinou')
        expect(impedimentoNoDocumenso('REJECTED')).toBe('documento_recusado_ou_cancelado')
        expect(impedimentoNoDocumenso('PENDING')).toBeNull()
    })
})
