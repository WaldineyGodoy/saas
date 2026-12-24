import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { requireUser } from "../_shared/auth.ts"
import { corsHeaders } from "../_shared/cors.ts"
import { disponivelPara, idDoContrato, inicioDaVigencia, lerConfig, montarDebitos, PRODUCAO_LIBERADA } from "../_shared/pix-automatico.js"

/**
 * Pix Automático do assinante, na Asaas.
 *
 * Corpo: { acao, subscriber_id?, origem?, valor? }
 *   status      — autorização atual, sem chamar a Asaas
 *   criar       — gera o QR Code (paga a cobrança e pede a autorização)
 *   sincronizar — pergunta à Asaas o estado atual
 *   cancelar    — encerra a autorização
 *   cobrar_teste — só sandbox e só equipe: cobrança recorrente avulsa
 *
 * Assinante logado (app) age só sobre o próprio cadastro: o subscriber_id do
 * corpo é ignorado e sai do login. A equipe informa o subscriber_id.
 *
 * Sandbox: cliente fictício, valor de teste, nenhuma fatura é tocada.
 * Produção: o QR vale a fatura em aberto; pago, ele substitui o boleto dela
 * (asaas-webhook). Travada por PRODUCAO_LIBERADA.
 */
const PAPEIS_INTERNOS = ['super_admin', 'admin', 'manager', 'coordinator']
const VALIDADE_QR_SEGUNDOS = 3 * 24 * 60 * 60
const CLIENTE_TESTE = { name: 'Assinante Teste Pix Automatico', cpfCnpj: '24971563792', notificationDisabled: true }
const VALOR_TESTE = 10

class Recusa extends Error {
    constructor(msg: string, public status = 400) { super(msg) }
}

const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
})

const hojeBR = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

    const supabase = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    try {
        const auth = await requireUser(req, supabase)
        if (!auth.ok) throw new Recusa(auth.error, auth.status)
        const interno = PAPEIS_INTERNOS.includes(auth.role)

        const corpo = await req.json().catch(() => ({}))
        const acao = String(corpo.acao || 'status')

        // ---- de quem é -------------------------------------------------------
        let consulta = supabase.from('subscribers').select('id, billing_mode, status, asaas_customer_id')
        if (interno) {
            if (!corpo.subscriber_id) throw new Recusa('Informe o assinante.')
            consulta = consulta.eq('id', corpo.subscriber_id)
        } else {
            consulta = consulta.eq('user_id', auth.userId).order('created_at').limit(1)
        }
        const { data: sub, error: subErr } = await consulta.maybeSingle()
        if (subErr) throw new Error(`leitura do assinante: ${subErr.message}`)
        if (!sub) throw new Recusa('Assinante não encontrado.', 404)

        // ---- ambiente --------------------------------------------------------
        const { data: cfg, error: cfgErr } = await supabase.from('integrations_config')
            .select('api_key, endpoint_url, sandbox_api_key, sandbox_endpoint_url, variables')
            .eq('service_name', 'financial_api').single()
        if (cfgErr || !cfg) throw new Recusa('Integração Asaas não configurada no painel.')
        const { ambiente, testadores } = lerConfig(cfg.variables)
        const sandbox = ambiente === 'sandbox'

        if (!disponivelPara({ interno, ambiente, testadores }, sub.id) || (!sandbox && !PRODUCAO_LIBERADA)) {
            if (acao === 'status') return resposta({ success: true, disponivel: false })
            throw new Recusa('Pix Automático ainda não está disponível.', 403)
        }

        const chave = sandbox ? cfg.sandbox_api_key : cfg.api_key
        const url = sandbox ? cfg.sandbox_endpoint_url : cfg.endpoint_url
        if (!chave || !url) throw new Recusa('Configurações da Asaas incompletas.')

        const asaas = async (metodo: string, caminho: string, body?: unknown) => {
            const r = await fetch(`${url}${caminho}`, {
                method: metodo,
                headers: { 'Content-Type': 'application/json', 'User-Agent': 'crm', access_token: chave },
                body: body ? JSON.stringify(body) : undefined,
            })
            const d = await r.json().catch(() => null)
            if (!r.ok || !d || d.errors) {
                throw new Recusa(`Asaas: ${d?.errors?.[0]?.description || `erro ${r.status}`}`, 502)
            }
            return d
        }

        const atual = async () => {
            const { data, error } = await supabase.from('pix_automatico_autorizacoes').select('*')
                .eq('subscriber_id', sub.id).eq('ambiente', ambiente)
                .order('created_at', { ascending: false }).limit(1).maybeSingle()
            if (error) throw new Error(`leitura da autorização: ${error.message}`)
            return data
        }
        const publico = (a: any) => a && {
            id: a.id, status: a.status, valor_primeira: Number(a.valor_primeira),
            qr_payload: a.status === 'CREATED' ? a.qr_payload : null,
            qr_expira_em: a.qr_expira_em, inicio_vigencia: a.inicio_vigencia,
            ativada_em: a.ativada_em, encerrada_em: a.encerrada_em,
            motivo_encerramento: a.motivo_encerramento, criada_em: a.created_at,
            primeira_paga: !!a.primeira_paga_em,
        }
        // Busca pelo assinante, não pela autorização atual: quem cancela e gera
        // outro QR continua com a fatura trocada pela autorização anterior.
        const debitos = async () => {
            if (sandbox) return []
            const { data: trocas, error } = await supabase.from('pix_automatico_trocas')
                .select('payment_novo, pix_automatico_autorizacoes!inner(subscriber_id, status), consolidated_invoices!inner(id, due_date, total_value, status)')
                .eq('pix_automatico_autorizacoes.subscriber_id', sub.id).eq('situacao', 'feita').eq('tipo', 'recorrente')
                .eq('consolidated_invoices.status', 'pending')
            if (error) throw new Error(`leitura dos débitos: ${error.message}`)
            if (!trocas?.length) return []
            const [ordens, faturas] = await Promise.all([
                supabase.from('pix_automatico_instrucoes').select('asaas_payment_id, status')
                    .in('asaas_payment_id', trocas.map((t: any) => t.payment_novo)).order('created_at'),
                supabase.from('invoices').select('id, consolidated_invoice_id')
                    .in('consolidated_invoice_id', trocas.map((t: any) => t.consolidated_invoices.id)),
            ])
            if (ordens.error || faturas.error) throw new Error(`leitura dos débitos: ${(ordens.error || faturas.error)!.message}`)
            return montarDebitos(trocas, ordens.data || [], faturas.data || [])
        }
        const devolver = async (extra = {}) => {
            const a = await atual()
            return resposta({ success: true, disponivel: true, ambiente, autorizacao: publico(a), debitos: await debitos(), ...extra })
        }

        const sincronizar = async (a: any) => {
            const r = await asaas('GET', `/pix/automatic/authorizations/${encodeURIComponent(a.asaas_authorization_id)}`)
            const { error } = await supabase.rpc('fn_pix_automatico_aplicar_status', {
                p_asaas_authorization_id: r.id, p_status: r.status, p_motivo: r.cancellationReason ?? null,
            })
            if (error) throw new Error(`gravação do status: ${error.message}`)
        }
        const encerrar = async (a: any, motivo: string) => {
            await asaas('DELETE', `/pix/automatic/authorizations/${encodeURIComponent(a.asaas_authorization_id)}`)
            const { error } = await supabase.rpc('fn_pix_automatico_aplicar_status', {
                p_asaas_authorization_id: a.asaas_authorization_id, p_status: 'CANCELLED', p_motivo: motivo,
            })
            if (error) throw new Error(`gravação do cancelamento: ${error.message}`)
        }

        const viva = async () => {
            const a = await atual()
            return a && ['CREATED', 'ACTIVE'].includes(a.status) ? a : null
        }

        if (acao === 'status') return await devolver()

        if (acao === 'sincronizar') {
            const a = await viva()
            if (a) await sincronizar(a)
            return await devolver()
        }

        if (acao === 'cancelar') {
            const a = await viva()
            if (!a) throw new Recusa('Não há Pix Automático para cancelar.')
            await encerrar(a, interno ? 'cancelado pela equipe' : 'cancelado pelo assinante')
            return await devolver()
        }

        if (acao === 'criar') {
            if (sub.billing_mode !== 'consolidada') {
                throw new Recusa(interno
                    ? 'O Pix Automático exige faturamento consolidado: o banco debita uma cobrança por mês.'
                    : 'O Pix Automático ainda não está disponível para a sua forma de cobrança. Fale com a B2W Energia.')
            }

            // Em produção o QR paga a fatura em aberto mais antiga.
            let fatura: any = null
            if (!sandbox) {
                const { data, error } = await supabase.from('consolidated_invoices')
                    .select('id, total_value, due_date').eq('subscriber_id', sub.id).eq('status', 'pending')
                    .not('asaas_payment_id', 'is', null).order('due_date').limit(1).maybeSingle()
                if (error) throw new Error(`leitura da fatura: ${error.message}`)
                if (!data) throw new Recusa('Não há fatura em aberto agora. Você poderá ativar o Pix Automático quando a próxima fatura chegar.')
                if (!sub.asaas_customer_id) throw new Recusa('Não foi possível ativar agora. Fale com a B2W Energia.')
                fatura = data
            }
            const valor = sandbox ? VALOR_TESTE : Number(fatura.total_value)

            // O estado local pode estar atrasado (webhook perdido): confirma antes.
            let a = await viva()
            if (a) { await sincronizar(a); a = await viva() }
            if (a?.status === 'ACTIVE') throw new Recusa('O Pix Automático já está ativo.')
            if (a) {
                const mesmaFatura = a.consolidated_invoice_id === (fatura?.id ?? null) && Number(a.valor_primeira) === valor
                if (mesmaFatura && a.qr_payload && a.qr_expira_em && new Date(a.qr_expira_em) > new Date()) return await devolver()
                await encerrar(a, 'QR Code substituído por outro')
            }

            const cliente = sandbox ? await asaas('POST', '/customers', CLIENTE_TESTE) : { id: sub.asaas_customer_id }
            const hoje = hojeBR()
            const inicio = inicioDaVigencia(fatura?.due_date ?? null, hoje)
            const contrato = idDoContrato(sub.id)
            const nova = await asaas('POST', '/pix/automatic/authorizations', {
                frequency: 'MONTHLY',
                contractId: contrato,
                startDate: inicio,
                customerId: cliente.id,
                description: 'Fatura B2W Energia',
                // Sem `value`: cada mês cobra o valor da fatura.
                retryPolicy: 'ALLOW_THREE_IN_SEVEN_DAYS',
                immediateQrCode: { expirationSeconds: VALIDADE_QR_SEGUNDOS, originalValue: valor },
            })

            const origem = interno ? (corpo.origem === 'crm_uc' ? 'crm_uc' : 'crm_assinante') : 'app'
            const { error } = await supabase.from('pix_automatico_autorizacoes').insert({
                subscriber_id: sub.id, ambiente,
                asaas_authorization_id: nova.id, asaas_customer_id: cliente.id,
                contract_id: contrato, status: 'CREATED',
                qr_payload: nova.payload,
                qr_expira_em: new Date(Date.now() + VALIDADE_QR_SEGUNDOS * 1000).toISOString(),
                conciliacao_id: nova.immediateQrCode?.conciliationIdentifier ?? null,
                valor_primeira: valor, inicio_vigencia: inicio,
                consolidated_invoice_id: fatura?.id ?? null,
                origem, criado_por: auth.userId,
            })
            if (error) {
                // Sem registro local ninguém acompanharia este QR: desfaz na Asaas.
                await asaas('DELETE', `/pix/automatic/authorizations/${nova.id}`).catch(() => null)
                if (error.code === '23505') throw new Recusa('Já há um QR Code sendo gerado para este assinante. Atualize a tela.', 409)
                throw new Error(`gravação da autorização: ${error.message}`)
            }
            return await devolver()
        }

        if (acao === 'cobrar_teste') {
            if (!interno || !sandbox) throw new Recusa('Ação só para teste.', 403)
            const a = await viva()
            if (a?.status !== 'ACTIVE') throw new Recusa('A autorização ainda não está ativa.')
            const valor = Number(corpo.valor)
            if (!(valor >= 1 && valor <= 1000) || !/^\d{4}-\d{2}-\d{2}$/.test(corpo.vencimento || '')) {
                throw new Recusa('Informe valor (1 a 1000) e vencimento (AAAA-MM-DD).')
            }
            const p = await asaas('POST', '/payments', {
                customer: a.asaas_customer_id, billingType: 'PIX', value: valor,
                dueDate: corpo.vencimento, description: 'Cobrança recorrente de teste',
                pixAutomaticAuthorizationId: a.asaas_authorization_id,
            })
            return await devolver({ cobranca: { id: p.id, status: p.status, vencimento: p.dueDate, valor: p.value } })
        }

        throw new Recusa('Ação desconhecida.')
    } catch (e) {
        if (e instanceof Recusa) return resposta({ success: false, error: e.message }, e.status)
        console.error('pix-automatico', (e as Error).message)
        return resposta({ success: false, error: 'Falha interna no Pix Automático.' }, 500)
    }
})
