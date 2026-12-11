import { describe, it, expect } from 'vitest'
import { podeEnviarPeloNumeroPrincipal, enviarPorParaSalvar } from '../src/lib/enviarPor'

describe('enviar por', () => {
    it('só gatilho de assinante com o próprio assinante como destinatário', () => {
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('consumer_unit', ['self', 'originator'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('subscriber', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('supplier', ['self'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['originator'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', undefined)).toBe(false)
    })
    it('ao salvar, volta para evolution quando o gatilho não pode usar o número principal', () => {
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('deskcomm')
        expect(enviarPorParaSalvar({ entity_type: 'supplier', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('evolution')
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'] })).toBe('evolution')
    })
})
