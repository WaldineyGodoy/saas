import { describe, it, expect, vi } from 'vitest'
import { responder, FERRAMENTAS, type Dependencias } from '../supabase/functions/b2w-mcp/logica'
import { validarPedido, soDigitos } from '../supabase/functions/b2w-mcp/assinante'

const UC = '11111111-1111-4111-8111-111111111111'
const FAT = '22222222-2222-4222-8222-222222222222'

const base = (over: Partial<Dependencias> = {}): Dependencias => ({
    concessionaria: vi.fn(), identificar: vi.fn(), simular: vi.fn(), statusAdesao: vi.fn(),
    assinante: {
        assinante: vi.fn(async () => ({ assinante: true, primeiro_nome: 'Fulana', titulares: [] })),
        segundaVia: vi.fn(async () => ({ ok: true, faturas: [] })),
        registrarPedido: vi.fn(async () => ({ ok: true, protocolo: 'ABCDEF12', prazo_dias_uteis: 2 })),
    },
    ...over,
} as unknown as Dependencias)
const chamar = (name: string, args: unknown, d: Dependencias, telefone: string | null = '5599900000001') =>
    responder({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { telefone }, d) as Promise<any>

describe('Clara: ferramentas anunciadas', () => {
    it('as três ferramentas estão no tools/list; só registrar_pedido escreve', () => {
        const nomes = FERRAMENTAS.map((f) => f.name)
        expect(nomes).toEqual(expect.arrayContaining(['b2w_assinante', 'b2w_segunda_via', 'b2w_registrar_pedido']))
        const porNome = Object.fromEntries(FERRAMENTAS.map((f) => [f.name, f])) as any
        expect(porNome.b2w_assinante.annotations.readOnlyHint).toBe(true)
        expect(porNome.b2w_segunda_via.annotations.readOnlyHint).toBe(true)
        expect(porNome.b2w_registrar_pedido.annotations.readOnlyHint).toBe(false)
    })
})

describe('b2w_assinante', () => {
    it('usa o telefone do cabeçalho, normalizado', async () => {
        const d = base()
        await chamar('b2w_assinante', {}, d, '(99) 90000-0001')
        expect((d as any).assinante.assinante).toHaveBeenCalledWith('5599900000001')
    })
    it('sem telefone: assinante=false sem consultar o banco', async () => {
        const d = base()
        const r = await chamar('b2w_assinante', {}, d, null)
        expect(r.result.structuredContent).toEqual({ assinante: false })
        expect((d as any).assinante.assinante).not.toHaveBeenCalled()
    })
})

describe('b2w_segunda_via', () => {
    it('com fatura_id passa só a fatura', async () => {
        const d = base()
        await chamar('b2w_segunda_via', { fatura_id: FAT }, d)
        expect((d as any).assinante.segundaVia).toHaveBeenCalledWith('5599900000001',
            { fatura_id: FAT, cpf_cnpj: null, numero_uc: null })
    })
    it('sem fatura_id exige CPF/CNPJ e número da UC; limpa a pontuação', async () => {
        const d = base()
        await chamar('b2w_segunda_via', { cpf_cnpj: '000.000.001-91', numero_uc: '9999-0001' }, d)
        expect((d as any).assinante.segundaVia).toHaveBeenCalledWith('5599900000001',
            { fatura_id: null, cpf_cnpj: '00000000191', numero_uc: '99990001' })
    })
    it('sem nada: erro de ferramenta, sem consultar o banco', async () => {
        const d = base()
        const r = await chamar('b2w_segunda_via', {}, d)
        expect(r.result.isError).toBe(true)
        expect((d as any).assinante.segundaVia).not.toHaveBeenCalled()
    })
    it('fatura_id que não é uuid é recusado', async () => {
        const d = base()
        const r = await chamar('b2w_segunda_via', { fatura_id: 'abc' }, d)
        expect(r.result.isError).toBe(true)
    })
})

describe('b2w_registrar_pedido', () => {
    it('valida e repassa o pedido', async () => {
        const d = base()
        const r = await chamar('b2w_registrar_pedido',
            { tipo: 'parcelamento', uc_id: UC, fatura_id: FAT, resumo: '  quer 3 parcelas  ' }, d)
        expect(r.result.structuredContent.protocolo).toBe('ABCDEF12')
        expect((d as any).assinante.registrarPedido).toHaveBeenCalledWith('5599900000001', {
            tipo: 'parcelamento', uc_id: UC, fatura_id: FAT, resumo: 'quer 3 parcelas', prioridade: 'normal', conta: null,
        })
    })
    it('sem telefone não registra', async () => {
        const d = base()
        const r = await chamar('b2w_registrar_pedido', { tipo: 'outro', uc_id: UC, resumo: 'x' }, d, null)
        expect(r.result.isError).toBe(true)
        expect((d as any).assinante.registrarPedido).not.toHaveBeenCalled()
    })
})

describe('validarPedido', () => {
    it('recusa tipo desconhecido, uc inválida e resumo vazio', () => {
        expect(validarPedido({ tipo: 'brinde', uc_id: UC, resumo: 'x' }).ok).toBe(false)
        expect(validarPedido({ tipo: 'outro', uc_id: '123', resumo: 'x' }).ok).toBe(false)
        expect(validarPedido({ tipo: 'outro', uc_id: UC, resumo: '   ' }).ok).toBe(false)
    })
    it('contestação exige a conta (b2w ou concessionaria)', () => {
        expect(validarPedido({ tipo: 'contestacao', uc_id: UC, resumo: 'valor alto' }).ok).toBe(false)
        const v = validarPedido({ tipo: 'contestacao', uc_id: UC, resumo: 'valor alto', conta: 'concessionaria' })
        expect(v.ok && v.valor.conta).toBe('concessionaria')
    })
    it('prioridade só aceita alta; o resto vira normal', () => {
        const v = validarPedido({ tipo: 'outro', uc_id: UC, resumo: 'x', prioridade: 'urgentíssima' })
        expect(v.ok && v.valor.prioridade).toBe('normal')
        const a = validarPedido({ tipo: 'outro', uc_id: UC, resumo: 'x', prioridade: 'alta' })
        expect(a.ok && a.valor.prioridade).toBe('alta')
    })
    it('soDigitos', () => {
        expect(soDigitos('12.345-6')).toBe('123456')
        expect(soDigitos(42)).toBe('42')
        expect(soDigitos(undefined)).toBeNull()
    })
})
