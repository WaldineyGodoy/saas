/**
 * Regras puras da aviso-assinante (spec 2026-12-11-clara-assinantes-design.md §6, §7 e §10).
 * Sem Deno nem Supabase: roda no vitest.
 */

export interface Janela {
    start_time: string | null
    end_time: string | null
    allowed_days: number[] | null
}

/** 36 tentativas = 6 h de janela com a varredura a cada 10 min. */
export const MAX_TENTATIVAS = 36

const minutos = (hhmm: string | null, padrao: number): number => {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
    return m ? Number(m[1]) * 60 + Number(m[2]) : padrao
}

/** Dentro do horário e dos dias do gatilho, no horário de Brasília (UTC-3, sem horário de verão). */
export function dentroDaJanela(g: Janela, agora: Date): boolean {
    const br = new Date(agora.getTime() - 3 * 3600_000)
    const dia = br.getUTCDay() // 0 = domingo
    const dias = g.allowed_days && g.allowed_days.length ? g.allowed_days : [1, 2, 3, 4, 5, 6]
    if (!dias.includes(dia)) return false
    const agoraMin = br.getUTCHours() * 60 + br.getUTCMinutes()
    return agoraMin >= minutos(g.start_time, 9 * 60) && agoraMin < minutos(g.end_time, 18 * 60)
}

export function erroPermanente(erro: string): boolean {
    return /invalid\s*phone|phone_number|telefone inv[aá]lido|n[aã]o tem whatsapp|not.*whatsapp|not_on_whatsapp/i.test(erro)
}

export function decidirFalha(tentativas: number, erro: string): 'retry' | 'failed' {
    if (erroPermanente(erro)) return 'failed'
    return tentativas >= MAX_TENTATIVAS ? 'failed' : 'retry'
}
