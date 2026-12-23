import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireAdmin } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"

/**
 * Pergunta à Asaas o andamento dos boletos de arrendamento enviados e aplica a
 * baixa. O normal é o webhook BILL_* fazer isso sozinho; esta função é o botão
 * "Conferir no Asaas", para quando o aviso não chegou.
 */
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
})
const digitos = (s: unknown) => String(s ?? '').replace(/\D/g, '')

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
    const auth = await requireAdmin(req, supabase)
    if (!auth.ok) return resposta({ error: auth.error }, auth.status)

    try {
        const { data: enviados, error } = await supabase.from('arrendamento_pagamentos')
            .select('id, asaas_bill_id, linha_digitavel')
            .eq('status', 'enfileirado').eq('forma_pagamento', 'boleto').limit(50)
        if (error) throw new Error(`Falha ao ler os boletos: ${error.message}`)
        if (!enviados?.length) return resposta({ success: true, resultados: [] })

        const { data: cfg } = await supabase.from('integrations_config')
            .select('api_key, endpoint_url, sandbox_api_key, sandbox_endpoint_url, environment')
            .eq('service_name', 'financial_api').single()
        const sandbox = cfg?.environment === 'sandbox'
        const chave = sandbox ? cfg?.sandbox_api_key : cfg?.api_key
        const url = sandbox ? cfg?.sandbox_endpoint_url : cfg?.endpoint_url
        if (!chave || !url) throw new Error('Integração Asaas não configurada no painel.')

        const consultar = async (caminho: string) => {
            const r = await fetch(`${url}${caminho}`, { headers: { access_token: chave } })
            const corpo = await r.json().catch(() => null)
            if (!r.ok || !corpo) throw new Error(`Asaas respondeu ${r.status}`)
            return corpo
        }

        // Envio antigo não guardava o identificador: acha pela linha digitável.
        const recentes = enviados.some((e) => !e.asaas_bill_id) ? (await consultar('/bill?limit=100')).data ?? [] : []

        const resultados = []
        for (const e of enviados) {
            try {
                const bill = e.asaas_bill_id
                    ? await consultar(`/bill/${encodeURIComponent(e.asaas_bill_id)}`)
                    // deno-lint-ignore no-explicit-any
                    : recentes.find((b: any) => digitos(b.identificationField) === digitos(e.linha_digitavel))
                if (!bill) { resultados.push({ repasse: e.id, resultado: 'nao_encontrado' }); continue }
                const { data, error: err } = await supabase.rpc('fn_conciliar_boleto_arrendamento', { p_bill: bill })
                if (err) throw new Error(err.message)
                resultados.push(data)
            } catch (err) {
                resultados.push({ repasse: e.id, resultado: 'erro', erro: (err as Error).message })
            }
        }
        console.log('conciliar-boletos-asaas', JSON.stringify(resultados))
        return resposta({ success: true, resultados })
    } catch (e) {
        return resposta({ error: (e as Error).message }, 500)
    }
})
