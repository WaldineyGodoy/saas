import { describe, it, expect } from 'vitest'
import { lerFaq } from '../supabase/functions/deskcomm-base/montar'
import { FAQ_PARCEIROS } from '../supabase/functions/deskcomm-base/bases/parceiros-faq'

describe('FAQ da Paula (Parceiros)', () => {
    const pares = lerFaq(FAQ_PARCEIROS)
    it('toda pergunta tem resposta', () => {
        expect(pares.length).toBe(20)
        for (const p of pares) {
            expect(p.question.length).toBeGreaterThan(10)
            expect(p.answer.length).toBeGreaterThan(30)
        }
    })
    it('nenhum número de dinheiro ou percentual: eles vêm das ferramentas', () => {
        expect(FAQ_PARCEIROS).not.toMatch(/R\$|\d+\s*%|\d+\s*por cento/)
    })
})
