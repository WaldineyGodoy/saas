
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "npm:@supabase/supabase-js@2.45.0"
import { cancelarQrs } from "../_shared/pix-automatico-qr.js"
import { chamarAsaas } from "../_shared/pix-automatico-asaas.js"

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    try {
        const supabase = createClient(
            Deno.env.get('SUPABASE_URL') ?? '',
            Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
        );

        // 1. Get Financial Config for Security and API access
        const { data: finConfig, error: finError } = await supabase
            .from('integrations_config')
            .select('*')
            .eq('service_name', 'financial_api')
            .single();

        if (finError || !finConfig) {
            console.error('Financial integration not configured');
            throw new Error('Financial integration not configured');
        }

        // Log raw request for debugging
        const rawBody = await req.text();
        const headers = Object.fromEntries(req.headers.entries());
        const receivedToken = req.headers.get('asaas-access-token');

        // Security Check: Validate Asaas Webhook Token (Aceita tanto o token de produção quanto o de sandbox)
        const isAuthorized = 
            (!finConfig.secret_key && !finConfig.sandbox_secret_key) || 
            (receivedToken === finConfig.secret_key) || 
            (receivedToken === finConfig.sandbox_secret_key);

        // Log to database
        await supabase.from('webhook_logs').insert({
            service_name: 'asaas-webhook',
            payload: { raw: rawBody },
            headers: headers,
            status_code: isAuthorized ? 200 : 401
        });

        if (!isAuthorized) {
            console.error(`Invalid Asaas access token. Received: ${receivedToken?.substring(0, 10)}...`);
            return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: corsHeaders });
        }

        if (!rawBody) {
            return new Response(JSON.stringify({ received: true, status: 'empty_body' }), { headers: corsHeaders });
        }

        const eventData = JSON.parse(rawBody);
        const { event, payment, transfer, bill } = eventData;

        console.log(`Webhook Event: ${event}`, payment || transfer);

        // Pix Automático. Um erro aqui nunca devolve 400: a Asaas pausaria a fila
        // e as baixas dos boletos reais parariam junto. O que se perder volta
        // pela ação "sincronizar"; o evento cru está em webhook_logs.
        const pixAutomatico = async (nome: string, args: Record<string, unknown>) => {
            const { data, error } = await supabase.rpc(nome, args);
            if (error) console.error('[Asaas Webhook] Pix Automatico:', event, error.message);
            else console.log('[Asaas Webhook] Pix Automatico:', event, JSON.stringify(data));
            return error ? null : data;
        };
        const primeiraPaga = (sandbox: boolean) => pixAutomatico('fn_pix_automatico_primeira_paga', {
            p_qrcode_id: payment.pixQrCodeId, p_payment_id: payment.id, p_valor: payment.value,
            p_url: payment.invoiceUrl ?? null, p_sandbox: sandbox
        });
        const responder = (status: string) => new Response(JSON.stringify({ received: true, status }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

        if (event?.startsWith('PIX_AUTOMATIC_')) {
            await pixAutomatico('fn_pix_automatico_evento', { p_evento: eventData });
            return responder('pix_automatico_processed');
        }

        // Com o CRM em produção, evento do sandbox para aqui: não chega a
        // fatura, boleto, transferência nem licença.
        if (finConfig.environment === 'production' && receivedToken !== finConfig.secret_key && receivedToken === finConfig.sandbox_secret_key) {
            if (event === 'PAYMENT_RECEIVED' && payment?.pixQrCodeId) await primeiraPaga(true);
            return responder('sandbox_ignored');
        }

        // Boleto pago por nós (pague contas): conta de energia ou arrendamento.
        // Cada RPC devolve 'ignorado' quando o boleto não é dela.
        if (event?.startsWith('BILL_') && bill) {
            let { data, error } = await supabase.rpc('fn_conciliar_boleto_concessionaria', { p_bill: bill });
            if (!error && data?.resultado === 'ignorado') {
                ({ data, error } = await supabase.rpc('fn_conciliar_boleto_arrendamento', { p_bill: bill }));
            }
            if (error) throw new Error('Falha ao conciliar boleto: ' + error.message);
            console.log('[Asaas Webhook] Boleto:', bill.id, JSON.stringify(data));
            return new Response(JSON.stringify({ received: true, status: 'bill_processed' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        if (event.startsWith('TRANSFER_') && transfer && transfer.id) {
            // Process Transfer Event
            let newStatus = '';
            if (event === 'TRANSFER_DONE' || event === 'TRANSFER_CONFIRMED') newStatus = 'completed';
            else if (event === 'TRANSFER_FAILED' || event === 'TRANSFER_REVERSED') newStatus = 'failed';
            else if (event === 'TRANSFER_PENDING') newStatus = 'pending';

            if (newStatus) {
                const { data: finTransfer, error: finError } = await supabase
                    .from('financial_transfers')
                    .update({ status: newStatus })
                    .eq('asaas_transfer_id', transfer.id)
                    .select('id, destination_id, amount')
                    .single();
            }

            return new Response(JSON.stringify({ received: true, status: 'transfer_processed' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        if (!payment || !payment.id) {
            return new Response(JSON.stringify({ received: true, status: 'no_payment' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        // 1.4 Boleto da licenca anual do originador (20261114a)
        const { data: licenca } = await supabase
            .from('originador_licenca_cobrancas')
            .select('id, status')
            .eq('asaas_payment_id', payment.id)
            .maybeSingle();

        if (licenca) {
            if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(event)) {
                const dataPagamento = payment.paymentDate || payment.clientPaymentDate || payment.confirmedDate || null;
                const { data: baixa, error: baixaErr } = await supabase.rpc('fn_licenca_registrar_pagamento', {
                    p_asaas_payment_id: payment.id,
                    p_data: dataPagamento
                });
                if (baixaErr) {
                    console.error('[Asaas Webhook] Falha na baixa da licenca:', baixaErr.message);
                    throw new Error('Falha na baixa da licenca: ' + baixaErr.message);
                }
                console.log('[Asaas Webhook] Licenca baixada:', JSON.stringify(baixa));
            } else if (event === 'PAYMENT_OVERDUE' && licenca.status === 'pendente') {
                await supabase.from('originador_licenca_cobrancas').update({ status: 'vencido' }).eq('id', licenca.id);
            } else if (event === 'PAYMENT_DELETED' && licenca.status !== 'pago') {
                await supabase.from('originador_licenca_cobrancas').update({ status: 'cancelado' }).eq('id', licenca.id);
            } else if (['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'].includes(event)) {
                // Estorno: nao desfaz a licenca sozinho; registra para a equipe.
                await supabase.from('crm_history').insert({
                    entity_type: 'originator_licenca_cobranca',
                    entity_id: licenca.id,
                    content: `Asaas informou ${event} no boleto da licenca. Revisar a licenca do originador.`,
                    metadata: { asaas_payment_id: payment.id, event }
                });
            }
            return new Response(JSON.stringify({ received: true, status: 'licenca_processed' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        // 1.5 Check if it's a Token Recharge Transaction
        const { data: tokenTx } = await supabase
            .from('token_transactions')
            .select('*')
            .eq('asaas_payment_id', payment.id)
            .maybeSingle();

        if (tokenTx) {
            console.log(`[Asaas Webhook] Pagamento de tokens identificado: ${tokenTx.id}`);
            if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(event) && tokenTx.status !== 'completed') {
                // Update transaction status
                await supabase.from('token_transactions').update({ status: 'completed' }).eq('id', tokenTx.id);

                // Increment user tokens (Using RPC is best, but doing a select and update since we are in admin context)
                const { data: profile } = await supabase.from('profiles').select('tokens').eq('id', tokenTx.profile_id).single();
                if (profile) {
                    const newTokens = (profile.tokens || 0) + tokenTx.amount;
                    await supabase.from('profiles').update({ tokens: newTokens }).eq('id', tokenTx.profile_id);
                    console.log(`[Asaas Webhook] Tokens adicionados com sucesso ao profile ${tokenTx.profile_id}. Novo saldo: ${newTokens}`);
                }
            } else if (['PAYMENT_OVERDUE', 'PAYMENT_DELETED'].includes(event)) {
                await supabase.from('token_transactions').update({ status: 'failed' }).eq('id', tokenTx.id);
            }
            return new Response(JSON.stringify({ received: true, status: 'token_processed' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        // 2. Identify Invoice Type (Individual or Consolidated)
        let invoicesToProcess = [];
        let isConsolidated = false;

        const identificar = async () => {
        // Try individual first
        const { data: individualInvoice } = await supabase
            .from('invoices')
            .select(`*, consumer_units (*)`)
            .eq('asaas_payment_id', payment.id)
            .maybeSingle();

        if (individualInvoice) {
            invoicesToProcess = [individualInvoice];
        } else {
            // Try consolidated
            const { data: consolidatedInvoice } = await supabase
                .from('consolidated_invoices')
                .select('*')
                .eq('asaas_payment_id', payment.id)
                .maybeSingle();

            if (consolidatedInvoice) {
                isConsolidated = true;
                // Update consolidated status
                if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(event)) {
                    await supabase.from('consolidated_invoices').update({ status: 'paid' }).eq('id', consolidatedInvoice.id);
                }

                // Get linked individual invoices
                const { data: linkedInvoices } = await supabase
                    .from('invoices')
                    .select(`*, consumer_units (*)`)
                    .eq('consolidated_invoice_id', consolidatedInvoice.id);
                
                invoicesToProcess = linkedInvoices || [];
            }
        }
        };
        await identificar();

        // Pagamento sem fatura: pode ser o primeiro QR do Pix Automático. Ele
        // assume o lugar do boleto e a baixa segue pelo caminho de sempre.
        if (invoicesToProcess.length === 0 && event === 'PAYMENT_RECEIVED' && payment.pixQrCodeId) {
            const primeira = await primeiraPaga(false);
            if (primeira?.resultado === 'trocada') {
                await identificar();
                if (primeira.payment_anterior) {
                    const ok = await fetch(`${finConfig.endpoint_url}/payments/${primeira.payment_anterior}`, {
                        method: 'DELETE', headers: { 'User-Agent': 'crm', access_token: finConfig.api_key }
                    }).then((r) => r.ok).catch(() => false);
                    if (!ok) await supabase.from('crm_history').insert({
                        entity_type: 'consolidated_invoice', entity_id: invoicesToProcess[0]?.consolidated_invoice_id,
                        content: 'ATENÇÃO: fatura paga pelo Pix Automático, mas o boleto antigo não foi cancelado na Asaas. Cancelar à mão.',
                        metadata: { asaas_payment_id: primeira.payment_anterior }
                    });
                }
            }
        }

        if (invoicesToProcess.length === 0) {
            console.warn(`No invoice found for payment.id: ${payment.id}`);
            return new Response(JSON.stringify({ received: true, status: 'ignored' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }

        // 3. Update Invoice Status
        let newStatus = '';
        let asaasStatus = '';

        if (event === 'PAYMENT_CONFIRMED') {
            newStatus = 'confirmado';
            asaasStatus = 'CONFIRMED';
        } else if (event === 'PAYMENT_RECEIVED') {
            newStatus = 'pago';
            asaasStatus = 'RECEIVED';
        } else if (['PAYMENT_OVERDUE'].includes(event)) {
            newStatus = 'atrasado';
            asaasStatus = 'OVERDUE';
        } else if (event === 'PAYMENT_DELETED') {
            newStatus = 'cancelado';
            asaasStatus = 'CANCELLED';
        }

        if (newStatus) {
            const { error: updateError } = await supabase
                .from('invoices')
                .update({ status: newStatus, asaas_status: asaasStatus })
                .in('id', invoicesToProcess.map(i => i.id));
            
            if (updateError) console.error('Error updating invoices:', updateError);

            // NEW: Register Consolidated Bank Fee if applicable (Only on definitive payment)
            if (event === 'PAYMENT_RECEIVED' && isConsolidated) {
                const { data: consolidated } = await supabase
                    .from('consolidated_invoices')
                    .select('id')
                    .eq('asaas_payment_id', payment.id)
                    .single();

                if (consolidated) {
                    const taxaValue = (new Date() < new Date('2026-04-19')) ? 0.99 : 1.99;
                    await supabase.rpc('register_consolidated_fee', {
                        p_consolidated_invoice_id: consolidated.id,
                        p_amount: taxaValue,
                        p_is_sandbox: finConfig.environment === 'sandbox'
                    });
                }
            }
        }

        // Fatura paga pelo boleto: o QR do Pix Automático dela não pode seguir
        // valendo, senão o assinante paga duas vezes. Erro aqui não segura a baixa.
        if (isConsolidated && ['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(event)) {
            const orfaos = await pixAutomatico('fn_pix_automatico_qrs_quitados', {
                p_consolidada: invoicesToProcess[0]?.consolidated_invoice_id
            });
            if (orfaos?.length) {
                const r = await cancelarQrs({ asaas: chamarAsaas(finConfig), rpc: pixAutomatico, lista: orfaos });
                console.log('[Asaas Webhook] QR do Pix Automatico:', JSON.stringify(r));
            }
        }

        // 4. Automation: Auto Payment of Energy Bill (STRICTLY ON PAYMENT_RECEIVED)
        if (event === 'PAYMENT_RECEIVED') {
            const isAutoPaymentEnabled = finConfig?.variables?.auto_payment === true;

            if (isAutoPaymentEnabled) {
                const isSandbox = finConfig.environment === 'sandbox';
                const asaasKey = isSandbox ? finConfig.sandbox_api_key : finConfig.api_key;
                const asaasUrl = isSandbox ? finConfig.sandbox_endpoint_url : finConfig.endpoint_url;

                for (const inv of invoicesToProcess) {
                    // Criteria Check
                    const isAutoConsumo = inv.consumer_units?.modalidade === 'auto_consumo_remoto';
                    const hasLinhaDigitavel = !!inv.linha_digitavel;

                    if (isAutoConsumo && hasLinhaDigitavel) {
                        try {
                            const valorParaPagar = Number(inv.valor_concessionaria) || (
                                (Number(inv.iluminacao_publica) || 0) + 
                                (Number(inv.tarifa_minima) || 0) + 
                                (Number(inv.outros_lancamentos) || 0) + 
                                (Number(inv.consumo_reais) || 0)
                            );

                            if (valorParaPagar <= 0) throw new Error('Valor inválido para pagamento');

                            console.log(`Processing Auto Payment for Invoice ${inv.id} - Value: ${valorParaPagar}`);

                            const billResponse = await fetch(`${asaasUrl}/bill`, {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json',
                                    'access_token': asaasKey
                                },
                                body: JSON.stringify({
                                    identificationField: inv.linha_digitavel,
                                    scheduleDate: new Date().toISOString().split('T')[0], // Immediate
                                    description: `Pagamento Automático Concessionária - UC ${inv.consumer_units?.numero_uc}`,
                                    value: valorParaPagar
                                })
                            });

                            let billData;
                            const responseText = await billResponse.text();
                            
                            try {
                                billData = responseText ? JSON.parse(responseText) : {};
                            } catch (e) {
                                throw new Error(`Resposta inválida do Asaas (Status ${billResponse.status}): ${responseText || 'Corpo vazio'}`);
                            }

                            if (!billResponse.ok || billData.errors) {
                                const errorMsg = billData.errors ? billData.errors[0].description : `Erro ${billResponse.status}`;
                                throw new Error(errorMsg);
                            }

                            // Success History
                            await supabase.from('crm_history').insert({
                                entity_type: 'invoice',
                                entity_id: inv.id,
                                content: `Pagamento automático da conta de energia realizado via Asaas. Protocolo: ${billData.id}`,
                                metadata: { asaas_id: billData.id, value: valorParaPagar }
                            });

                            // Update energy_bill_status to paid
                            await supabase.from('invoices').update({ 
                                energy_bill_status: 'pago' 
                            }).eq('id', inv.id);

                            // NEW: Register Liquidation in Ledger
                            const { error: ledgerError } = await supabase.rpc('liquidate_concessionaria_payment', {
                                p_invoice_id: inv.id,
                                p_amount: valorParaPagar
                            });
                            
                            if (ledgerError) console.error(`Ledger Liquidation Error for ${inv.id}:`, ledgerError);

                        } catch (err) {
                            console.error(`Auto Payment Failed for Invoice ${inv.id}:`, err.message);
                            
                            // Update Status to Error
                            await supabase.from('invoices').update({ status: 'erro' }).eq('id', inv.id);

                            // Failure History
                            await supabase.from('crm_history').insert({
                                entity_type: 'invoice',
                                entity_id: inv.id,
                                content: `FALHA no pagamento automático: ${err.message}. Status alterado para ERRO.`,
                                metadata: { error: err.message, status: 'erro' }
                            });
                        }
                    }
                }
            }
        }

        return new Response(
            JSON.stringify({ received: true }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )

    } catch (error) {
        console.error('Webhook processing error:', error);
        return new Response(
            JSON.stringify({ error: error.message }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
    }
})
