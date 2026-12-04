/**
 * Cliente mínimo do MCP do DeskcommCRM (`/api/mcp`, JSON-RPC stateless; a resposta
 * pode vir em JSON ou SSE). Mesmo contrato de deskcomm-ponte.
 *
 * Configuração: Secrets DESKCOMM_MCP_TOKEN (dsk_..., scope mcp:write) e
 * DESKCOMM_URL (opcional; padrão https://chat.b2wenergia.com.br).
 */

export interface ConfigDeskcomm {
    base: string
    token: string
}

export function configDeskcomm(): ConfigDeskcomm | null {
    // deno-lint-ignore no-explicit-any
    const env = (globalThis as any).Deno?.env
    const token = env?.get('DESKCOMM_MCP_TOKEN')
    if (!token) return null
    const base = (env?.get('DESKCOMM_URL') || 'https://chat.b2wenergia.com.br').replace(/\/+$/, '')
    return { base, token }
}

/** tools/call no MCP do Deskcomm. Lança em erro HTTP, erro JSON-RPC ou isError. */
export async function chamarFerramentaDeskcomm(
    cfg: ConfigDeskcomm,
    nome: string,
    args: Record<string, unknown>,
    // deno-lint-ignore no-explicit-any
): Promise<any> {
    const res = await fetch(`${cfg.base}/api/mcp`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${cfg.token}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: crypto.randomUUID(),
            method: 'tools/call',
            params: { name: nome, arguments: args },
        }),
    })
    const texto = await res.text()
    if (!res.ok) throw new Error(`mcp_http_${res.status}`)
    // deno-lint-ignore no-explicit-any
    let corpo: any = null
    const linhas = texto.split('\n').filter((l) => l.startsWith('data:'))
    try {
        corpo = linhas.length ? JSON.parse(linhas[linhas.length - 1].slice(5).trim()) : JSON.parse(texto)
    } catch {
        throw new Error('mcp_resposta_ilegivel')
    }
    if (corpo?.error) throw new Error(`mcp_${corpo.error.code ?? 'erro'}: ${corpo.error.message ?? ''}`.slice(0, 300))
    if (corpo?.result?.isError) {
        // deno-lint-ignore no-explicit-any
        const msg = corpo.result.content?.map((c: any) => c.text).join(' ') ?? 'erro da ferramenta'
        throw new Error(`tool: ${msg}`.slice(0, 300))
    }
    const r = corpo?.result
    if (r?.structuredContent) return r.structuredContent
    // deno-lint-ignore no-explicit-any
    const txt = r?.content?.find((c: any) => c.type === 'text')?.text
    try {
        return txt ? JSON.parse(txt) : r
    } catch {
        return r
    }
}
