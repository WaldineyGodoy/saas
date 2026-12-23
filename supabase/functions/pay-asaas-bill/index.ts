
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Data de hoje no fuso de Brasilia, em YYYY-MM-DD.
//
// Antes era new Date().toISOString(), que e' UTC: a partir das 21h de Brasilia
// a data ja' virava o dia seguinte, e a Asaas recebia um agendamento para
// amanha. Numa sexta as 21h30, isso virava sabado — dia em que conta vencida
// de concessionaria nao se paga.
function hojeEmBrasilia(agora: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(agora)
}

// Todos os erros que a Asaas devolveu, nao so' o primeiro.
//
// Em 12/09/2026 a Asaas recusou um pagamento com dois erros, e o CRM mostrou
// so' o primeiro ("so' ate as 22 horas", as 17h18) — que era enganoso. O
// motivo real estava no segundo: sabado nao e' dia util.
function descreverErrosAsaas(errors: unknown, status: number): string {
    if (!Array.isArray(errors) || errors.length === 0) return `Erro ${status}`
    return errors
        .map((e) => e?.description ?? e?.code ?? 'erro sem descricao')
        .join(' | ')
}

// Valor que o código de barras de arrecadação (FEBRABAN) manda debitar. Mesma
// regra de src/lib/codigoBarras.js; null quando não dá para afirmar nada.
function valorNoCodigoDeBarras(d: string): number | null {
    let barra = ''
    if (d.length === 48) barra = [0, 12, 24, 36].map((i) => d.slice(i, i + 11)).join('')
    else if (d.length === 44) barra = d
    if (barra[0] !== '8') return null
    const centavos = parseInt(barra.slice(4, 15), 10)
    return Number.isNaN(centavos) ? null : centavos / 100
}

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    const supabase = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )
    // Conta travada em 'enviando' por esta chamada e que ainda pode ser
    // liberada, porque a Asaas não recebeu ou recusou o boleto.
    let contaTravada: string | null = null

    try {

        // 1. Verify User Role (Must be admin or superadmin)
        const authHeader = req.headers.get('Authorization')
        if (!authHeader) throw new Error('Missing Authorization header');

        const token = authHeader.replace('Bearer ', '')
        const { data: { user }, error: userError } = await supabase.auth.getUser(token)

        if (userError || !user) throw new Error('Invalid user token');

        // Check profile role
        const { data: profile } = await supabase
            .from('profiles')
            .select('role')
            .eq('id', user.id)
            .single();

        if (!profile || (profile.role !== 'admin' && profile.role !== 'super_admin' && profile.role !== 'superadmin')) {
            throw new Error(`Unauthorized: Only admin and super_admin can pay bills. Your role is: ${profile?.role}`);
        }

        // 2. Parse Request Body
        const corpo = await req.json()
        const { scheduleDate, description } = corpo
        let { identification, value, dueDate } = corpo
        const invoiceId: string | undefined = corpo.invoiceId

        // Conta de energia: linha digitável e valor vêm do banco, nunca do
        // corpo, e a conta é travada antes de o dinheiro sair. Sem isto a
        // conta seguia "Atrasada" enquanto o boleto esperava autorização no
        // app da Asaas, e o mesmo boleto podia ser enviado de novo.
        if (invoiceId) {
            const { data: inv, error: invErr } = await supabase
                .from('invoices')
                .select('id, valor_concessionaria, linha_digitavel, energy_bill_status, vencimento_concessionaria')
                .eq('id', invoiceId)
                .single()
            if (invErr || !inv) throw new Error('Conta não encontrada.')

            const linha = String(inv.linha_digitavel || '').replace(/\D/g, '')
            const valor = Number(inv.valor_concessionaria) || 0
            if (!linha) throw new Error('Conta sem linha digitável.')
            if (valor <= 0) throw new Error('Conta sem valor apurado. Confira a fatura antes de pagar.')
            // Conta de arrecadação: o valor está nos dígitos do código de barras.
            const noCodigo = valorNoCodigoDeBarras(linha)
            if (noCodigo !== null && Math.abs(noCodigo - valor) > 0.02) {
                throw new Error(`O código de barras cobra ${noCodigo.toFixed(2)}, mas a conta registrada é ${valor.toFixed(2)}. Confira antes de pagar.`)
            }

            // Trava: só uma chamada passa. O gatilho do banco recusa também
            // se houver Pix em andamento ou se a conta já estiver paga.
            const { data: travada, error: travaErr } = await supabase
                .from('invoices')
                .update({
                    boleto_concessionaria_status: 'enviando',
                    boleto_concessionaria_id: null,
                    boleto_concessionaria_enviado_em: new Date().toISOString(),
                    boleto_concessionaria_enviado_por: user.id
                })
                .eq('id', invoiceId)
                .or('boleto_concessionaria_status.is.null,boleto_concessionaria_status.eq.falhou')
                .select('id')
            if (travaErr) throw new Error(travaErr.message)
            if (!travada?.length) {
                throw new Error('Já há um boleto desta conta em andamento na Asaas. Autorize no app e aguarde a confirmação.')
            }

            contaTravada = invoiceId

            identification = inv.linha_digitavel
            value = valor
            dueDate = inv.vencimento_concessionaria || undefined
        }

        if (!identification) {
            throw new Error('Missing required field: identification (linha digitável)');
        }

        // 3. Fetch Credentials from DB
        const { data: configData, error: configError } = await supabase
            .from('integrations_config')
            .select('api_key, endpoint_url, sandbox_api_key, sandbox_endpoint_url, environment')
            .eq('service_name', 'financial_api')
            .single()

        if (configError) {
            throw new Error('Integração Asaas não configurada no painel. Verifique as configurações financeiras.')
        }

        const isSandbox = configData.environment === 'sandbox';
        const asaasKey = isSandbox ? configData.sandbox_api_key : configData.api_key;
        const asaasUrl = isSandbox ? configData.sandbox_endpoint_url : configData.endpoint_url;

        if (!asaasKey || !asaasUrl) {
            throw new Error(`Configurações de ${isSandbox ? 'Sandbox' : 'Produção'} incompletas.`);
        }

        // 4. Prepare Bill Payment Payload
        let cleanDescription = description || 'Pagamento de boleto via sistema';
        if (cleanDescription.length > 50) {
            cleanDescription = cleanDescription.substring(0, 47) + '...';
        }

        const billPayload = {
            identificationField: identification,
            scheduleDate: scheduleDate || hojeEmBrasilia(),
            description: cleanDescription,
            value: value ? Number(value) : undefined,
            dueDate: dueDate || undefined
        };

        console.log('Sending Bill Payment to Asaas:', billPayload);

        // Daqui em diante, sem resposta clara não se sabe se a Asaas aceitou o
        // boleto. A trava fica: liberar abriria porta a pagar duas vezes. O
        // conciliador resolve pela linha digitável.
        contaTravada = null
        const response = await fetch(`${asaasUrl}/bill`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'access_token': asaasKey
            },
            body: JSON.stringify(billPayload)
        });

        const responseText = await response.text();
        let data;
        try {
            data = responseText ? JSON.parse(responseText) : {};
        } catch (e) {
            throw new Error(`Resposta inválida do Asaas (Status ${response.status}): ${responseText || 'Corpo vazio'}`);
        }

        if (!response.ok || data.errors) {
            console.error('Asaas Error:', data.errors);
            // Recusa explícita (4xx): nada foi agendado, pode liberar.
            if (invoiceId && response.status >= 400 && response.status < 500) contaTravada = invoiceId;
            const errorMsg = descreverErrosAsaas(data.errors, response.status);
            throw new Error(`Asaas Bill Payment Failed: ${errorMsg}`);
        }

        // Guarda o boleto na conta. Já pago, sai com a baixa lançada; senão o
        // webhook BILL_* ou o cron conclui.
        let conta: string | undefined
        if (invoiceId) {
            const { error: gravaErr } = await supabase.from('invoices')
                .update({ boleto_concessionaria_id: data.id, boleto_concessionaria_status: 'PENDING' })
                .eq('id', invoiceId).eq('boleto_concessionaria_status', 'enviando')
            if (gravaErr) console.error('pay-asaas-bill: gravar boleto', gravaErr.message)
            const { data: conc, error: concErr } = await supabase.rpc('fn_conciliar_boleto_concessionaria', { p_bill: data })
            if (concErr) console.error('pay-asaas-bill: conciliar', concErr.message)
            conta = ['pago', 'ja_conciliado'].includes(conc?.resultado) ? 'pago' : 'processando'
            await supabase.from('crm_history').insert({
                entity_type: 'invoice', entity_id: invoiceId, created_by: user.id,
                content: `Boleto da concessionária enviado à Asaas.${conta === 'pago' ? '' : ' Aguardando autorização no app.'}`,
                metadata: { asaas_bill_id: data.id, status: data.status, valor: value }
            })
        }

        return new Response(
            JSON.stringify({ success: true, data: data, conta }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )

    } catch (error) {
        console.error('Function Error:', error);
        if (contaTravada) {
            await supabase.from('invoices').update({ boleto_concessionaria_status: 'falhou' })
                .eq('id', contaTravada).eq('boleto_concessionaria_status', 'enviando')
        }
        return new Response(
            JSON.stringify({ success: false, error: error.message, message: error.message }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        )
    }
})
