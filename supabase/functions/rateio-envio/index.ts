import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { carregarEstrategias } from "../_shared/carregarEstrategias.js"
import { consultaVencida, ordenarFila, prazoPorUsina } from "../_shared/filaEnvio.js"

/**
 * Ponte entre o CRM e o script que envia a lista de rateio no portal da Cosern.
 * O script roda no computador da equipe, porque o login do portal tem captcha.
 *
 * Quem entra: só a chave do script (cabeçalho x-rateio-envio-chave). O banco guarda o
 * hash dela. Por isso verify_jwt = false: a chave anon é pública e não provaria nada.
 *
 * Corpo:
 *   { acao: 'fila' }                                          o que enviar e o que consultar
 *   { acao: 'envio', rateio_id, etapa, protocolo?, motivo? }  avanço do envio
 *   { acao: 'status', rateio_id, status, detalhe }            leitura do portal
 */
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { 'Content-Type': 'application/json' },
})

const soData = (d: Date | null) => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const ETAPAS = ['preparando', 'solicitada', 'enviando', 'enviado', 'parado']
const STATUS_PORTAL = ['em_analise', 'aprovada', 'reprovada', 'cancelada_pela_distribuidora']

serve(async (req) => {
    if (req.method !== 'POST') return resposta({ success: false, error: 'Use POST.' }, 405)
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
    const rpc = async (nome: string, args: Record<string, unknown> = {}) => {
        const { data, error } = await supabase.rpc(nome, args)
        if (error) throw new Error(error.message)
        return data
    }

    try {
        const chave = req.headers.get('x-rateio-envio-chave') || ''
        if (!chave || await rpc('fn_validar_chave_rateio_envio', { p_chave: chave }) !== true) {
            return resposta({ success: false, error: 'Chave inválida.' }, 401)
        }
        const corpo = await req.json().catch(() => ({}))

        if (corpo.acao === 'fila') {
            const [{ data: cfg, error: e1 }, { data: abertas, error: e2 }, fila, estrategias] = await Promise.all([
                supabase.from('rateio_envio_config').select('ativo').single(),
                supabase.from('rateio_lists')
                    .select('id, usina_name, protocolo, prazo_limite, portal_status, portal_ultima_consulta_em, status_dates')
                    .eq('status', 'processando').ilike('concessionaria', '%cosern%').not('protocolo', 'is', null),
                rpc('fn_rateio_fila_envio'),
                carregarEstrategias(supabase, new Date(), { usarAnteriores: true }),
            ])
            if (e1 || e2) throw new Error((e1 || e2)!.message)
            return resposta({
                success: true,
                ligado: cfg!.ativo,
                fila: ordenarFila(fila, prazoPorUsina(estrategias)).map((i: any) => ({ ...i, envioAte: soData(i.envioAte) })),
                consultar: (abertas || []).map((l: any) => ({
                    id: l.id, usina: l.usina_name, protocolo: l.protocolo, prazo_limite: l.prazo_limite, vencida: consultaVencida(l),
                })),
            })
        }
        if (corpo.acao === 'envio' && ETAPAS.includes(corpo.etapa)) {
            await rpc('fn_rateio_envio_marcar', {
                p_rateio_id: corpo.rateio_id, p_etapa: corpo.etapa, p_protocolo: corpo.protocolo ?? null, p_motivo: corpo.motivo ?? null,
            })
            return resposta({ success: true })
        }
        if (corpo.acao === 'status' && STATUS_PORTAL.includes(corpo.status)) {
            await rpc('fn_rateio_registrar_status_portal', {
                p_rateio_id: corpo.rateio_id, p_status: corpo.status, p_detalhe: String(corpo.detalhe || '').slice(0, 500),
            })
            return resposta({ success: true })
        }
        return resposta({ success: false, error: 'Pedido desconhecido.' }, 400)
    } catch (err) {
        return resposta({ success: false, error: (err as Error).message }, 500)
    }
})
