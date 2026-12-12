import { describe, it, expect } from 'vitest'
import { lerFaq } from '../supabase/functions/deskcomm-base/montar'
import { FAQ_ASSINANTES } from '../supabase/functions/deskcomm-base/bases/assinantes-faq'

describe('FAQ da Clara (Assinantes)', () => {
    const pares = lerFaq(FAQ_ASSINANTES)
    it('toda pergunta tem resposta', () => {
        expect(pares.length).toBe(16)
        for (const p of pares) {
            expect(p.question.length).toBeGreaterThan(10)
            expect(p.answer.length).toBeGreaterThan(30)
        }
    })
    it('nenhum valor em dinheiro ou percentual: eles vêm das ferramentas', () => {
        expect(FAQ_ASSINANTES).not.toMatch(/R\$|\d+\s*%|\d+\s*por cento/)
    })
})
