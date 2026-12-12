import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { criarDependenciasCentral } from './central-io.ts'
import type { PlanoCru } from './parceiro.ts'
import type { PedidoValido } from './assinante.ts'
import { responder, tokenConfere, type Concessionaria, type Identificacao, type Simulacao, type StatusAdesao } from './logica.ts'

/**
 * b2w-mcp — servidor MCP (Streamable HTTP, resposta em JSON) cadastrado no
 * DeskcommCRM como servidor externo. Ferramentas de leitura:
 * b2w_concessionaria, b2w_identificar_contato, b2w_simular_assinatura e
 * b2w_status_adesao (logica.ts); b2w_parceiro e b2w_programa_parceiros da Paula
 * (parceiro.ts); b2w_assinante, b2w_segunda_via e b2w_registrar_pedido da Clara
 * (assinante.ts); e as central_* do agente da central de
 * atendimento (central.ts / central-io.ts), que so valem na conversa com a
 * distribuidora.
 *
 * Autenticacao: Authorization: Bearer <B2W_MCP_TOKEN> (Secrets da funcao; a
 * mesma chave cadastrada no Deskcomm). Publicada com verify_jwt = false porque
 * o Bearer e o nosso, nao um JWT do Supabase.
 *
 * O banco entra por RPCs restritas a service_role
 * (migrations 20261020c_bel_recepcao.sql e 20261021a_base_agente_assinatura.sql).
 */

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
    // Sem stream de servidor (GET) nem sessao (DELETE): o transporte aceita 405.
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })

    const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null
    if (!tokenConfere(bearer, Deno.env.get('B2W_MCP_TOKEN'))) return json(401, { error: 'unauthorized' })

    let corpo: any
    try {
        corpo = await req.json()
    } catch {
        return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }

    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const deps = {
        central: criarDependenciasCentral(supabase),
        parceiro: {
            async parceiro(telefone: string) {
                const { data, error } = await supabase.rpc('b2w_mcp_parceiro', { p_telefone: telefone })
                if (error) throw error
                return data as Record<string, unknown>
            },
            async programa() {
                const { data, error } = await supabase.rpc('b2w_mcp_programa_parceiros')
                if (error) throw error
                return data as { planos: PlanoCru[] }
            },
        },
        assinante: {
            async assinante(telefone: string) {
                const { data, error } = await supabase.rpc('b2w_mcp_assinante', { p_telefone: telefone })
                if (error) throw error
                return data as Record<string, unknown>
            },
            async segundaVia(telefone: string, a: { fatura_id: string | null; cpf_cnpj: string | null; numero_uc: string | null }) {
                const { data, error } = await supabase.rpc('b2w_mcp_segunda_via', {
                    p_telefone: telefone, p_fatura_id: a.fatura_id, p_cpf_cnpj: a.cpf_cnpj, p_numero_uc: a.numero_uc,
                })
                if (error) throw error
                return data as Record<string, unknown>
            },
            async registrarPedido(telefone: string, a: PedidoValido) {
                const { data, error } = await supabase.rpc('b2w_mcp_registrar_pedido', {
                    p_telefone: telefone, p_tipo: a.tipo, p_uc_id: a.uc_id, p_fatura_id: a.fatura_id,
                    p_resumo: a.resumo, p_prioridade: a.prioridade, p_conta: a.conta,
                })
                if (error) throw error
                return data as Record<string, unknown>
            },
        },
        async concessionaria(cidade: string, uf: string | null): Promise<Concessionaria> {
            const { data, error } = await supabase.rpc('b2w_mcp_concessionaria', { p_cidade: cidade, p_uf: uf })
            if (error) throw error
            return data as Concessionaria
        },
        async identificar(telefone: string): Promise<Identificacao> {
            const { data, error } = await supabase.rpc('b2w_mcp_identificar', { p_telefone: telefone })
            if (error) throw error
            return data as Identificacao
        },
        async simular(cidade: string, uf: string, consumoKwh: number | null, valorReais: number | null,
                      telefone: string | null): Promise<Simulacao> {
            const { data, error } = await supabase.rpc('b2w_mcp_simular_assinatura', {
                p_cidade: cidade, p_uf: uf, p_consumo_kwh: consumoKwh, p_valor_reais: valorReais, p_telefone: telefone,
            })
            if (error) throw error
            return data as Simulacao
        },
        async statusAdesao(telefone: string): Promise<StatusAdesao> {
            const { data, error } = await supabase.rpc('b2w_mcp_status_adesao', { p_telefone: telefone })
            if (error) throw error
            return data as StatusAdesao
        },
    }
    const ctx = { telefone: req.headers.get('x-deskcomm-contato-telefone') }

    if (Array.isArray(corpo)) {
        const respostas = (await Promise.all(corpo.map((p) => responder(p, ctx, deps)))).filter((r) => r !== null)
        return respostas.length ? json(200, respostas) : new Response(null, { status: 202 })
    }
    const resposta = await responder(corpo, ctx, deps)
    return resposta === null ? new Response(null, { status: 202 }) : json(200, resposta)
})
