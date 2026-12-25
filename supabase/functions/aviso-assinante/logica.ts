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
    return /invalid\s*phone|telefone inv[aá]lido|n[aã]o tem whatsapp|not.*whatsapp|not_on_whatsapp/i.test(erro)
}

export function decidirFalha(tentativas: number, erro: string): 'retry' | 'failed' {
    if (erroPermanente(erro)) return 'failed'
    return tentativas >= MAX_TENTATIVAS ? 'failed' : 'retry'
}

export interface ConversaEstado {
    assigned_to_user_id: string | null
    assignee_kind: string | null
    contato_trava_humano: boolean | null
    bot_silenced_until: string | null
}

/** Falso se há atendimento humano ou o bot está silenciado: aí a Clara não assume a conversa. */
export function conversaLivreParaAgente(c: ConversaEstado, agora: Date): boolean {
    if (c.assigned_to_user_id != null) return false
    if (c.assignee_kind === 'user') return false
    if (c.contato_trava_humano === true) return false
    const s = c.bot_silenced_until
    if (s != null) {
        if (s === 'infinity') return false
        const t = new Date(s).getTime()
        if (Number.isNaN(t) || t > agora.getTime()) return false
    }
    return true
}

/** Aviso com mais de 48 h não é mais enviado. */
export function expirado(criadoEm: string, agora: Date): boolean {
    return agora.getTime() - new Date(criadoEm).getTime() > 48 * 3600_000
}

/** O Deskcomm já tem essa chave de idempotência: a mensagem saiu antes. */
export function jaEnviado(erro: string): boolean {
    return /mcp_http_409|idempotency_conflict/i.test(erro)
}

/** Só dígitos, com 55 na frente quando faltar; null se não parecer celular/fixo brasileiro. */
export function telefoneParaEnvio(bruto: unknown): string | null {
    let d = String(bruto ?? '').replace(/\D/g, '')
    if (d.length === 10 || d.length === 11) d = '55' + d
    if ((d.length !== 12 && d.length !== 13) || !d.startsWith('55')) return null
    return d
}

/** Mensagens do aviso, na ordem: metadata.partes quando houver, senão o corpo inteiro. */
export function partesDoAviso(body: unknown, metadata: unknown): string[] {
    const p = (metadata as { partes?: unknown } | null)?.partes
    const partes = Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []
    return partes.length ? partes : [String(body ?? '')]
}

/** Aviso de uma mensagem mantém a chave de sempre; em sequência, uma chave por mensagem. */
export function chaveDaParte(logId: string, indice: number, total: number): string {
    return total > 1 ? `aviso:${logId}:${indice + 1}` : `aviso:${logId}`
}

/** A pessoa respondeu no meio da sequência: o resto não sai, a Clara segue a conversa. */
export function respondeuDepois(ultimaEntrada: string | null | undefined, inicio: string): boolean {
    return !!ultimaEntrada && new Date(ultimaEntrada).getTime() > new Date(inicio).getTime()
}

/** Situação do documento no Documenso que impede o lembrete; null = continua pendente. */
export function impedimentoNoDocumenso(status: unknown): string | null {
    const s = String(status ?? '').toUpperCase()
    if (s === 'COMPLETED') return 'ja_assinou'
    if (s === 'REJECTED' || s === 'CANCELLED') return 'documento_recusado_ou_cancelado'
    return null
}
