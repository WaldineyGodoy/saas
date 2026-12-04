/**
 * Regras do coordenador da central de atendimento (fila, horário e vigia), puras
 * para rodar no vitest. Spec: docs/superpowers/specs/2026-11-30-central-atendimento-distribuidora-design.md
 */

export const MIN = 60_000
export const LEMBRETE_APOS_MS = 10 * MIN
export const RECOMECO_APOS_MS = 30 * MIN
export const MAX_RECOMECOS = 2
export const TEMPO_MAXIMO_MS = 120 * MIN
/** Fila humana da distribuidora: espera sem lembrete, até o tempo máximo. */
export const PADRAO_FILA = /(na fila|posi[cç][aã]o|aguarde|em breve (um|uma|nosso|nossa)|ser[aá] atendid|transferi|aguardando atendimento)/i

export interface Roteiro {
    dias_semana: number[]
    hora_inicio: string // "08:00" ou "08:00:00"
    hora_fim: string
}

/** Hora de Brasília (UTC-3, sem horário de verão desde 2019). */
export function horaDeBrasilia(agora: Date): { dia: number; minutos: number; data: string } {
    const b = new Date(agora.getTime() - 3 * 60 * MIN)
    return {
        dia: b.getUTCDay(),
        minutos: b.getUTCHours() * 60 + b.getUTCMinutes(),
        data: b.toISOString().slice(0, 10),
    }
}

function minutosDe(hora: string): number {
    const [h, m] = hora.split(':').map((x) => Number(x))
    return (h || 0) * 60 + (m || 0)
}

export function dentroDoHorario(r: Roteiro, agora: Date): boolean {
    const { dia, minutos } = horaDeBrasilia(agora)
    if (!r.dias_semana?.includes(dia)) return false
    return minutos >= minutosDe(r.hora_inicio) && minutos < minutosDe(r.hora_fim)
}

export interface EstadoDaConversa {
    iniciadaEm: Date | null
    recomecos: number
    lembretes: number
    /** Última mensagem que a B2W (agente ou coordenador) mandou. */
    ultimaDaB2W: Date | null
    /** Última mensagem da distribuidora, e o texto dela. */
    ultimaDaCentral: Date | null
    textoUltimaDaCentral: string | null
}

export type Acao =
    | { tipo: 'nada'; motivo: string }
    | { tipo: 'aguardando_fila' }
    | { tipo: 'lembrete' }
    | { tipo: 'recomecar' }
    | { tipo: 'equipe'; motivo: string }

/** O que fazer com a tarefa em curso, a cada passada do vigia. */
export function decidirVigia(e: EstadoDaConversa, agora: Date): Acao {
    const t = agora.getTime()
    if (e.iniciadaEm && t - e.iniciadaEm.getTime() >= TEMPO_MAXIMO_MS) {
        return { tipo: 'equipe', motivo: 'O atendimento passou de 2 horas sem terminar.' }
    }
    if (!e.ultimaDaB2W) return { tipo: 'nada', motivo: 'sem_mensagem_da_b2w' }
    // A distribuidora falou por último: é a vez do agente (o Deskcomm cuida).
    if (e.ultimaDaCentral && e.ultimaDaCentral.getTime() >= e.ultimaDaB2W.getTime()) {
        if (e.textoUltimaDaCentral && PADRAO_FILA.test(e.textoUltimaDaCentral)) return { tipo: 'aguardando_fila' }
        return { tipo: 'nada', motivo: 'vez_do_agente' }
    }
    // A B2W falou por último. Se a última da central foi "aguarde na fila", espera.
    if (e.textoUltimaDaCentral && PADRAO_FILA.test(e.textoUltimaDaCentral)) return { tipo: 'aguardando_fila' }

    const silencio = t - e.ultimaDaB2W.getTime()
    if (silencio >= RECOMECO_APOS_MS) {
        if (e.recomecos >= MAX_RECOMECOS) {
            return { tipo: 'equipe', motivo: 'A distribuidora parou de responder (2 recomeços sem resposta).' }
        }
        return { tipo: 'recomecar' }
    }
    if (silencio >= LEMBRETE_APOS_MS && e.lembretes < 1) return { tipo: 'lembrete' }
    return { tipo: 'nada', motivo: 'aguardando_resposta' }
}

export const TEXTO_INICIO = 'Olá'
export const TEXTO_LEMBRETE = 'Olá, continua aí?'
export const TEXTO_RECOMECO = 'Olá'
