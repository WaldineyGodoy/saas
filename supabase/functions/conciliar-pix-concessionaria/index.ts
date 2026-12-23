import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireAdmin } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"

/**
 * Concilia os Pix pagos à concessionária por pagar-conta-pix.
 *
 * O Pix nasce em AWAITING_CRITICAL_ACTION_AUTHORIZATION: só sai depois de
 * autorizado no app da Asaas. Esta função pergunta à Asaas o andamento de
 * cada Pix pendente (GET /pix/transactions/{id}) e entrega o resultado à RPC
 * fn_conciliar_pix_concessionaria, que marca a conta paga e lança a baixa no
 * razão quando o Pix conclui, ou libera a conta quando ele é recusado.
 *
 * Faz o mesmo com o boleto da conta enviado por pay-asaas-bill (GET /bill/{id}
 * e fn_conciliar_boleto_concessionaria). O normal é o webhook BILL_* dar a
 * baixa; aqui é a rede de segurança.
 *
 * Quem chama:
 *   - o cron (fn_disparar_conciliador_pix), com x-conciliador-token;
 *   - um admin pela tela (botão "Atualizar status do Pix"), com { invoiceId }.
 */

function resposta(corpo: unknown, status = 200) {
    return new Response(JSON.stringify(corpo), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
}

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

    const supabase = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // ---- portão -----------------------------------------------------------
    const token = req.headers.get('x-conciliador-token')
    if (token) {
        const { data, error } = await supabase.rpc('fn_validar_token_conciliador_pix', { p_token: token })
        if (error || data !== true) return resposta({ success: false, error: 'Token do conciliador inválido.' }, 401)
    } else {
        const auth = await requireAdmin(req, supabase)
        if (!auth.ok) return resposta({ success: false, error: auth.error }, auth.status)
    }

    let corpo: any = {}
    try { corpo = await req.json() } catch (_) { corpo = {} }

    try {
        let q = supabase
            .from('invoices')
            .select('id, valor_concessionaria, pix_concessionaria_status, pix_concessionaria_transacao_id')
            .not('pix_concessionaria_transacao_id', 'is', null)
        q = corpo.invoiceId
            ? q.eq('id', corpo.invoiceId)
            : q.or('pix_concessionaria_status.is.null,pix_concessionaria_status.not.in.(DONE,falhou)')
        const { data: pendentes, error } = await q.limit(50)
        if (error) throw new Error(`Falha ao ler as contas: ${error.message}`)

        let qb = supabase
            .from('invoices')
            .select('id, linha_digitavel, boleto_concessionaria_id, boleto_concessionaria_enviado_em')
            .not('boleto_concessionaria_status', 'is', null)
            .not('boleto_concessionaria_status', 'in', '(PAID,falhou)')
        if (corpo.invoiceId) qb = qb.eq('id', corpo.invoiceId)
        const { data: boletos, error: bolErr } = await qb.limit(50)
        if (bolErr) throw new Error(`Falha ao ler os boletos: ${bolErr.message}`)
        if (!pendentes?.length && !boletos?.length) return resposta({ success: true, resultados: [] })

        const { data: cfg, error: cfgErr } = await supabase
            .from('integrations_config')
            .select('api_key, endpoint_url, sandbox_api_key, sandbox_endpoint_url, environment')
            .eq('service_name', 'financial_api')
            .single()
        if (cfgErr || !cfg) throw new Error('Integração Asaas não configurada no painel.')
        const sandbox = cfg.environment === 'sandbox'
        const asaasKey = sandbox ? cfg.sandbox_api_key : cfg.api_key
        const asaasUrl = sandbox ? cfg.sandbox_endpoint_url : cfg.endpoint_url
        if (!asaasKey || !asaasUrl) throw new Error('Configurações da Asaas incompletas.')

        const resultados = []
        for (const inv of pendentes ?? []) {
            const id = inv.pix_concessionaria_transacao_id
            try {
                const r = await fetch(`${asaasUrl}/pix/transactions/${encodeURIComponent(id)}`, {
                    headers: { 'access_token': asaasKey },
                })
                const txt = await r.text()
                let t: any = null
                try { t = txt ? JSON.parse(txt) : null } catch { /* abaixo */ }
                if (!r.ok || !t || t.errors) {
                    resultados.push({ invoiceId: inv.id, erro: `Asaas respondeu ${r.status}` })
                    continue
                }
                if (t.id !== id) {
                    resultados.push({ invoiceId: inv.id, erro: 'Transação devolvida não confere.' })
                    continue
                }
                const valor = Number(t.value ?? t.totalValue)
                const { data: res, error: rpcErr } = await supabase.rpc('fn_conciliar_pix_concessionaria', {
                    p_invoice_id: inv.id,
                    p_transacao_id: id,
                    p_status: String(t.status || ''),
                    p_valor: Number.isFinite(valor) ? valor : null,
                })
                if (rpcErr) {
                    resultados.push({ invoiceId: inv.id, status: t.status, erro: rpcErr.message })
                } else {
                    resultados.push({ invoiceId: inv.id, status: t.status, resultado: res })
                }
            } catch (e) {
                resultados.push({ invoiceId: inv.id, erro: (e as Error).message })
            }
        }

        const consultar = async (caminho: string) => {
            const r = await fetch(`${asaasUrl}${caminho}`, { headers: { 'access_token': asaasKey } })
            const c = await r.json().catch(() => null)
            if (!r.ok || !c || c.errors) throw new Error(`Asaas respondeu ${r.status}`)
            return c
        }
        const digitos = (s: unknown) => String(s ?? '').replace(/\D/g, '')
        for (const inv of boletos ?? []) {
            try {
                let bill: any
                if (inv.boleto_concessionaria_id) {
                    bill = await consultar(`/bill/${encodeURIComponent(inv.boleto_concessionaria_id)}`)
                } else {
                    // Envio que ficou sem resposta: procura pela linha digitável.
                    const lista = (await consultar('/bill?limit=100')).data ?? []
                    bill = lista.find((b: any) => digitos(b.identificationField) === digitos(inv.linha_digitavel)
                        && !['FAILED', 'CANCELLED', 'REFUNDED'].includes(b.status))
                }
                if (!bill) {
                    resultados.push({ invoiceId: inv.id, erro: 'Envio sem resposta e boleto não encontrado na Asaas. Confira o extrato antes de pagar de novo.' })
                    continue
                }
                const { data: res, error: rpcErr } = await supabase.rpc('fn_conciliar_boleto_concessionaria', { p_bill: bill })
                if (rpcErr) throw new Error(rpcErr.message)
                resultados.push({ invoiceId: inv.id, status: bill.status, resultado: res?.resultado })
            } catch (e) {
                resultados.push({ invoiceId: inv.id, erro: (e as Error).message })
            }
        }

        console.log('conciliar-pix-concessionaria', JSON.stringify(resultados))
        return resposta({ success: true, resultados })
    } catch (e) {
        return resposta({ success: false, error: (e as Error).message }, 500)
    }
})
