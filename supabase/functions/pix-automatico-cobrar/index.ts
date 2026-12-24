import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireAdmin } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"
import { PRODUCAO_LIBERADA } from "../_shared/pix-automatico.js"
import { trocarBoletoPorPix } from "../_shared/pix-automatico-troca.js"

/**
 * Troca o boleto pela cobrança do Pix Automático de quem autorizou.
 *
 * O emissor e o create-asaas-charge não mudam: o boleto sai como sempre. Aqui,
 * quando o vencimento entra na janela da Asaas (2 a 10 dias úteis), o boleto do
 * aderente vira débito automático. Se der errado, o boleto continua valendo.
 *
 * Corpo: { aplicar?: boolean }. Sem aplicar, só lista o que faria.
 * Ainda não há cron: ele entra quando PRODUCAO_LIBERADA virar true.
 */
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
})

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

    try {
        const auth = await requireAdmin(req, supabase)
        if (!auth.ok) return resposta({ success: false, error: auth.error }, auth.status)
        const { aplicar } = await req.json().catch(() => ({}))

        const rpc = async (nome: string, args: Record<string, unknown> = {}) => {
            const { data, error } = await supabase.rpc(nome, args)
            if (error) throw new Error(error.message)
            return data
        }
        const fila = await rpc('fn_pix_automatico_fila') || []
        if (aplicar !== true) return resposta({ success: true, aplicado: false, fila })
        if (!PRODUCAO_LIBERADA) return resposta({ success: false, error: 'Pix Automático ainda não está liberado em produção.' }, 403)

        const { data: cfg, error } = await supabase.from('integrations_config')
            .select('api_key, endpoint_url, environment').eq('service_name', 'financial_api').single()
        if (error || cfg?.environment !== 'production' || !cfg.api_key) throw new Error('A Asaas não está em produção.')

        const asaas = async (metodo: string, caminho: string, body?: unknown) => {
            const r = await fetch(`${cfg.endpoint_url}${caminho}`, {
                method: metodo,
                headers: { 'Content-Type': 'application/json', 'User-Agent': 'crm', access_token: cfg.api_key },
                body: body ? JSON.stringify(body) : undefined,
            })
            const d = await r.json().catch(() => null)
            if (!r.ok || !d || d.errors) throw new Error(d?.errors?.[0]?.description || `Asaas respondeu ${r.status}`)
            return d
        }

        const resultados = []
        for (const item of fila) {
            // Um assinante com problema não pode parar os outros.
            const r: any = await trocarBoletoPorPix({ asaas, rpc, item })
                .catch((e: Error) => ({ ok: false, motivo: e.message }))
            resultados.push({ consolidada: item.consolidated_invoice_id, ...r })
            await supabase.from('crm_history').insert({
                entity_type: 'subscriber', entity_id: item.subscriber_id,
                content: r.ok
                    ? `Débito automático agendado para ${String(item.vencimento).split('-').reverse().join('/')}. O boleto foi cancelado.`
                    : `${r.grave ? 'ATENÇÃO, conferir na Asaas: ' : ''}Pix Automático não agendado; o boleto continua valendo. ${r.motivo}`,
                metadata: { consolidated_invoice_id: item.consolidated_invoice_id, ...r },
            })
        }
        return resposta({ success: true, aplicado: true, resultados })
    } catch (e) {
        console.error('pix-automatico-cobrar', (e as Error).message)
        return resposta({ success: false, error: (e as Error).message }, 500)
    }
})
