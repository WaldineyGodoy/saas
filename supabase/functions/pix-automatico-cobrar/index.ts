import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireAdmin } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"
import { PRODUCAO_LIBERADA } from "../_shared/pix-automatico.js"
import { trocarBoletoPorPix } from "../_shared/pix-automatico-troca.js"
import { decidirPendencia, textoDoAviso, tratarPendencia } from "../_shared/pix-automatico-retentativa.js"

/**
 * Rotina diária do Pix Automático: troca o boleto pelo débito de quem autorizou
 * e cuida dos débitos recusados (nova tentativa ou link para pagar).
 *
 * O emissor e o create-asaas-charge não mudam: o boleto sai como sempre. Aqui,
 * quando o vencimento entra na janela da Asaas (2 a 10 dias úteis), o boleto do
 * aderente vira débito automático. Se der errado, o boleto continua valendo.
 *
 * Corpo: { aplicar?: boolean }. Sem aplicar, só lista o que faria.
 * Chamam: o cron pix-automatico-diario, com o token do Vault, e a equipe.
 * Enquanto PRODUCAO_LIBERADA for false, aplicar é recusado.
 */
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
})

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')

    try {
        const token = req.headers.get('x-pix-automatico-token')
        if (token) {
            const { data, error } = await supabase.rpc('fn_validar_token_pix_automatico', { p_token: token })
            if (error || data !== true) return resposta({ success: false, error: 'Token inválido.' }, 401)
        } else {
            const auth = await requireAdmin(req, supabase)
            if (!auth.ok) return resposta({ success: false, error: auth.error }, auth.status)
        }
        const { aplicar } = await req.json().catch(() => ({}))

        const rpc = async (nome: string, args: Record<string, unknown> = {}) => {
            const { data, error } = await supabase.rpc(nome, args)
            if (error) throw new Error(error.message)
            return data
        }
        const fila = await rpc('fn_pix_automatico_fila') || []
        if (aplicar !== true) {
            const pendencias = await rpc('fn_pix_automatico_pendencias') || []
            return resposta({
                success: true, aplicado: false, fila,
                pendencias: pendencias.map((p: any) => ({ consolidada: p.consolidated_invoice_id, ...decidirPendencia(p) })),
            })
        }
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
            if (!r.ok || !d || d.errors) {
                throw Object.assign(new Error(d?.errors?.[0]?.description || `Asaas respondeu ${r.status}`), { status: r.status })
            }
            return d
        }

        const ok = ({ data, error }: any) => { if (error) throw new Error(error.message); return data }
        const historico = async (p: any, content: string) => {
            await supabase.from('crm_history').insert({
                entity_type: 'subscriber', entity_id: p.subscriber_id, content,
                metadata: { consolidated_invoice_id: p.consolidated_invoice_id, origem: 'pix-automatico-cobrar' },
            })
        }
        // A linha entra antes do envio: na dúvida, a mensagem não se repete.
        const reservarAviso = async (p: any, chave: string) => {
            const { data, error } = await supabase.from('pix_automatico_avisos')
                .insert({ troca_id: p.troca_id, chave }).select('id').single()
            if (error?.code === '23505') return null
            return ok({ data, error }).id
        }
        const enviar = async (funcao: string, body: unknown) => {
            const { data, error } = await supabase.functions.invoke(funcao, { body })
            if (error || data?.error) throw new Error(data?.error || error!.message)
        }
        const avisar = async (p: any, tipo: string, chave: string) => {
            const id = await reservarAviso(p, chave)
            if (!id) return false
            const text = textoDoAviso(tipo, p)
            const falhas: string[] = []
            let canal = ''
            for (const [nome, tem, mandar] of [
                ['WhatsApp', p.telefone, () => enviar('send-whatsapp', { phone: String(p.telefone).replace(/\D/g, ''), text })],
                ['e-mail', p.email, () => enviar('send-email', { to: p.email, subject: 'Sua fatura B2W Energia', text: text.replace(/\*/g, '') })],
            ] as [string, unknown, () => Promise<void>][]) {
                if (!tem || canal) continue
                try { await mandar(); canal = nome } catch (e) { falhas.push(`${nome}: ${(e as Error).message}`) }
            }
            await supabase.from('pix_automatico_avisos').update({ resultado: canal || falhas.join(' | ') || 'sem contato' }).eq('id', id)
            if (!canal) await historico(p, `ATENÇÃO: o aviso do débito automático não chegou ao assinante (${falhas.join(' | ') || 'sem telefone e sem e-mail'}).`)
            return true
        }
        const db = {
            reservarAviso, avisar, historico,
            reservar: async (troca_id: string, numero: number, data: string) => {
                const r = await supabase.from('pix_automatico_retentativas').insert({ troca_id, numero, data }).select('id').single()
                if (r.error?.code === '23505') return null
                return ok(r).id
            },
            concluir: async (id: string, situacao: string, erro: string | null) => {
                ok(await supabase.from('pix_automatico_retentativas').update({ situacao, erro }).eq('id', id))
            },
            registrarOrdem: (ordem: any) => rpc('fn_pix_automatico_evento', { p_evento: { paymentInstruction: ordem } }),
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

        // Depois das trocas: a pendência recém-criada só precisa de aviso se o
        // assinante já tinha recebido o boleto que acabou de ser cancelado.
        const pendencias = await rpc('fn_pix_automatico_pendencias') || []
        const trocadas = resultados.filter((r: any) => r.ok).map((r: any) => r.consolidada)
        const { data: entregues, error: entErr } = trocadas.length
            ? await supabase.from('consolidated_invoices').select('id').in('id', trocadas).not('fatura_enviada_em', 'is', null)
            : { data: [], error: null }
        if (entErr) throw new Error(entErr.message)
        const debitos = []
        for (const p of pendencias) {
            try {
                if (entregues!.some((e: any) => e.id === p.consolidated_invoice_id)) await avisar(p, 'boleto_substituido', 'boleto_substituido')
                debitos.push({ consolidada: p.consolidated_invoice_id, ...await tratarPendencia({ asaas, db, p }) })
            } catch (e) {
                debitos.push({ consolidada: p.consolidated_invoice_id, acao: 'erro', motivo: (e as Error).message })
            }
        }
        return resposta({ success: true, aplicado: true, resultados, debitos })
    } catch (e) {
        console.error('pix-automatico-cobrar', (e as Error).message)
        return resposta({ success: false, error: (e as Error).message }, 500)
    }
})
