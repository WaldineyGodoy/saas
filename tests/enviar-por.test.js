import { describe, it, expect } from 'vitest'
import { podeEnviarPeloNumeroPrincipal, enviarPorParaSalvar, camposEnviarPor } from '../src/lib/enviarPor'

describe('enviar por', () => {
    it('só gatilho de assinante com o próprio assinante como destinatário', () => {
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('consumer_unit', ['self', 'originator'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('subscriber', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('supplier', ['self'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['originator'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', undefined)).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['supplier', 'self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['supplier'])).toBe(false)
    })
    it('ao salvar, volta para evolution quando o gatilho não pode usar o número principal', () => {
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('deskcomm')
        expect(enviarPorParaSalvar({ entity_type: 'supplier', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('evolution')
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'] })).toBe('evolution')
    })
})

describe('campos enviar_por do payload', () => {
    it('gatilho novo em evolution não manda a coluna', () => {
        expect(camposEnviarPor({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'evolution' }, null)).toEqual({})
    })
    it('gatilho novo elegível em deskcomm manda a coluna', () => {
        expect(camposEnviarPor({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'deskcomm' }, null)).toEqual({ enviar_por: 'deskcomm' })
    })
    it('gatilho editado que já tinha a coluna sempre a manda', () => {
        expect(camposEnviarPor({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'evolution' }, { id: 1, enviar_por: 'deskcomm' })).toEqual({ enviar_por: 'evolution' })
    })
    it('deskcomm inelegível em gatilho que tinha a coluna volta para evolution', () => {
        expect(camposEnviarPor({ entity_type: 'supplier', recipient_types: ['self'], enviar_por: 'deskcomm' }, { id: 1, enviar_por: 'deskcomm' })).toEqual({ enviar_por: 'evolution' })
    })
    it('gatilho editado sem a coluna e em evolution não manda nada', () => {
        expect(camposEnviarPor({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'evolution' }, { id: 1 })).toEqual({})
    })
})
