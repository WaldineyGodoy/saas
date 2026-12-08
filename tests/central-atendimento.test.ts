import { describe, it, expect, vi } from 'vitest'
import { responder, type Dependencias } from '../supabase/functions/b2w-mcp/logica'
import { lerPrazo, type DependenciasCentral } from '../supabase/functions/b2w-mcp/central'
import { localDoArquivo } from '../supabase/functions/b2w-mcp/central-io'
import {
    decidirVigia, dentroDoHorario, horaDeBrasilia, MIN, type EstadoDaConversa,
} from '../supabase/functions/central-coordenador/logica'

const TEL_CENTRAL = '5584000000001'

const central = (over: Partial<DependenciasCentral> = {}): DependenciasCentral => ({
    tarefaDoTelefone: vi.fn(async (t) => (t === TEL_CENTRAL ? 'tarefa-1' : null)),
    contexto: vi.fn(async () => ({ tipo: 'consulta', pedido: 'Saber o débito', falar_como: 'b2w_procuradora' })),
    registrarProtocolo: vi.fn(async (_t, numero, prazo) => ({ ok: true, protocolo: numero, prazo_dias: prazo })),
    enviarDocumento: vi.fn(async (_t, tipo) => ({ ok: true, enviado: tipo })),
    pedirAjuda: vi.fn(async () => ({ ok: true })),
    concluir: vi.fn(async () => ({ ok: true, status: 'encerrado' })),
    ...over,
})

const deps = (c: DependenciasCentral | undefined = central()): Dependencias => ({
    central: c,
    concessionaria: vi.fn(),
    identificar: vi.fn(),
    simular: vi.fn(),
    statusAdesao: vi.fn(),
} as unknown as Dependencias)

const chamar = (name: string, args: unknown, telefone: string | null, d = deps()) =>
    responder({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { telefone }, d) as Promise<any>

describe('ferramentas central_* (b2w-mcp)', () => {
    it('em conversa de cliente respondem erro e não fazem nada', async () => {
        const c = central()
        const r = await chamar('central_registrar_protocolo', { numero: '123' }, '5584999990000', deps(c))
        expect(r.result.isError).toBe(true)
        expect(c.registrarProtocolo).not.toHaveBeenCalled()
    })
    it('sem telefone também recusam', async () => {
        const r = await chamar('central_ler_tarefa', {}, null)
        expect(r.result.isError).toBe(true)
    })
    it('lê a tarefa pelo telefone da central (aceita sem o 55)', async () => {
        const c = central()
        const r = await chamar('central_ler_tarefa', {}, '84000000001', deps(c))
        expect(r.result.isError).toBeUndefined()
        expect(r.result.structuredContent.pedido).toBe('Saber o débito')
        expect(c.contexto).toHaveBeenCalledWith('tarefa-1')
    })
    it('registra protocolo com prazo lido de texto', async () => {
        const c = central()
        await chamar('central_registrar_protocolo', { numero: ' 2026.11.0001 ', prazo_dias: '15 dias' }, TEL_CENTRAL, deps(c))
        expect(c.registrarProtocolo).toHaveBeenCalledWith('tarefa-1', '2026.11.0001', 15, null)
    })
    it('protocolo vazio é recusado', async () => {
        const r = await chamar('central_registrar_protocolo', { numero: '  ' }, TEL_CENTRAL)
        expect(r.result.isError).toBe(true)
    })
    it('documento só dos tipos conhecidos', async () => {
        const c = central()
        const ruim = await chamar('central_enviar_documento', { tipo: 'senha' }, TEL_CENTRAL, deps(c))
        expect(ruim.result.isError).toBe(true)
        const bom = await chamar('central_enviar_documento', { tipo: 'procuracao' }, TEL_CENTRAL, deps(c))
        expect(bom.result.structuredContent).toEqual({ ok: true, enviado: 'procuracao' })
    })
    it('erro do banco volta como erro da ferramenta', async () => {
        const c = central({ enviarDocumento: vi.fn(async () => ({ erro: 'Não há procuracao no CRM' })) })
        const r = await chamar('central_enviar_documento', { tipo: 'procuracao' }, TEL_CENTRAL, deps(c))
        expect(r.result.isError).toBe(true)
    })
    it('concluir exige resumo e repassa resolvido só quando booleano', async () => {
        const c = central()
        const curto = await chamar('central_concluir', { resumo: 'ok' }, TEL_CENTRAL, deps(c))
        expect(curto.result.isError).toBe(true)
        await chamar('central_concluir', { resumo: 'Débito em aberto de duas contas.', resolvido: true }, TEL_CENTRAL, deps(c))
        expect(c.concluir).toHaveBeenCalledWith('tarefa-1', 'Débito em aberto de duas contas.', true)
        await chamar('central_concluir', { resumo: 'Reclamação aberta, aguardar prazo.', resolvido: 'sim' }, TEL_CENTRAL, deps(c))
        expect(c.concluir).toHaveBeenLastCalledWith('tarefa-1', 'Reclamação aberta, aguardar prazo.', null)
    })
    it('pedir ajuda exige motivo', async () => {
        const r = await chamar('central_pedir_ajuda', { motivo: '' }, TEL_CENTRAL)
        expect(r.result.isError).toBe(true)
    })
    it('sem dependências da central: indisponível', async () => {
        const semCentral = { ...deps(), central: undefined } as Dependencias
        const r = await chamar('central_ler_tarefa', {}, TEL_CENTRAL, semCentral)
        expect(r.result.isError).toBe(true)
    })
})

describe('prazo e arquivo', () => {
    it('lerPrazo', () => {
        expect(lerPrazo(15)).toBe(15)
        expect(lerPrazo('30 dias úteis')).toBe(30)
        expect(lerPrazo(0)).toBeNull()
        expect(lerPrazo('sem prazo')).toBeNull()
        expect(lerPrazo(999)).toBeNull()
    })
    it('localDoArquivo aceita URL do Storage ou caminho', () => {
        expect(localDoArquivo('https://x.supabase.co/storage/v1/object/public/energy-bills/invoices/1/a.pdf', 'b'))
            .toEqual({ bucket: 'energy-bills', caminho: 'invoices/1/a.pdf' })
        expect(localDoArquivo('invoices/1/a.pdf', 'energy-bills')).toEqual({ bucket: 'energy-bills', caminho: 'invoices/1/a.pdf' })
        expect(localDoArquivo('https://outro.site/a.pdf', 'b')).toBeNull()
        expect(localDoArquivo('', 'b')).toBeNull()
    })
})

describe('coordenador: horário', () => {
    const r = { dias_semana: [1, 2, 3, 4, 5], hora_inicio: '08:00', hora_fim: '17:30' }
    it('segunda 10h de Brasília = 13h UTC: dentro', () => {
        expect(dentroDoHorario(r, new Date('2026-11-30T13:00:00Z'))).toBe(true)
    })
    it('segunda 7h59 de Brasília: fora; 17h30: fora', () => {
        expect(dentroDoHorario(r, new Date('2026-11-30T10:59:00Z'))).toBe(false)
        expect(dentroDoHorario(r, new Date('2026-11-30T20:30:00Z'))).toBe(false)
    })
    it('sábado: fora', () => {
        expect(dentroDoHorario(r, new Date('2026-11-28T13:00:00Z'))).toBe(false)
    })
    it('meia-noite UTC ainda é o dia anterior em Brasília', () => {
        expect(horaDeBrasilia(new Date('2026-12-01T01:00:00Z')).data).toBe('2026-11-30')
    })
})

describe('coordenador: vigia', () => {
    const agora = new Date('2026-11-30T14:00:00Z')
    const antes = (min: number) => new Date(agora.getTime() - min * MIN)
    const base = (over: Partial<EstadoDaConversa> = {}): EstadoDaConversa => ({
        iniciadaEm: antes(20), recomecos: 0, lembretes: 0,
        ultimaDaB2W: antes(5), ultimaDaCentral: antes(60), textoUltimaDaCentral: 'Digite 1 para...', ...over,
    })
    it('distribuidora falou por último: vez do agente', () => {
        expect(decidirVigia(base({ ultimaDaCentral: antes(1) }), agora).tipo).toBe('nada')
    })
    it('B2W falou há 5 min: espera', () => {
        expect(decidirVigia(base(), agora)).toEqual({ tipo: 'nada', motivo: 'aguardando_resposta' })
    })
    it('silêncio de 10 min: um lembrete só', () => {
        expect(decidirVigia(base({ ultimaDaB2W: antes(11) }), agora).tipo).toBe('lembrete')
        expect(decidirVigia(base({ ultimaDaB2W: antes(11), lembretes: 1 }), agora).tipo).toBe('nada')
    })
    it('silêncio de 30 min: recomeça; depois de 2 recomeços, equipe', () => {
        expect(decidirVigia(base({ ultimaDaB2W: antes(31), lembretes: 1 }), agora).tipo).toBe('recomecar')
        expect(decidirVigia(base({ ultimaDaB2W: antes(31), recomecos: 2 }), agora).tipo).toBe('equipe')
    })
    it('fila humana da distribuidora: espera sem lembrete', () => {
        const e = base({ ultimaDaB2W: antes(40), ultimaDaCentral: antes(39), textoUltimaDaCentral: 'Você é o 12º na fila, aguarde.' })
        expect(decidirVigia(e, agora).tipo).toBe('aguardando_fila')
    })
    it('passou de 2 horas: equipe, mesmo na fila', () => {
        const e = base({ iniciadaEm: antes(121), textoUltimaDaCentral: 'aguarde' })
        expect(decidirVigia(e, agora).tipo).toBe('equipe')
    })
})
