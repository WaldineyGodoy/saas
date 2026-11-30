import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const WEBHOOK_SECRET = Deno.env.get('AUTENTIQUE_WEBHOOK_SECRET');

// Helper to convert hex string to Uint8Array
function hexToBytes(hex: string) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    return bytes;
}

async function verifySignature(body: string, signature: string | null, secret: string) {
    if (!signature) return false;
    
    // Autentique enviará a assinatura em minúsculas ou maiúsculas? Normalizamos.
    // O CryptoJS ou SubtleCrypto geralmente precisa dos bytes corretos.
    try {
        const encoder = new TextEncoder();
        const key = await crypto.subtle.importKey(
            "raw",
            encoder.encode(secret),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["verify"]
        );
        
        const signatureBytes = hexToBytes(signature);
        const bodyBytes = encoder.encode(body);
        
        return await crypto.subtle.verify(
            "HMAC",
            key,
            signatureBytes,
            bodyBytes
        );
    } catch (e) {
        console.error('Error verifying signature:', e);
        return false;
    }
}

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    const supabaseAdmin = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    let rawBody = '';
    let payload: any = {};
    let statusCode = 200;
    const headers = Object.fromEntries(req.headers.entries());

    try {
        rawBody = await req.text();
        const signature = req.headers.get('x-autentique-signature');

        // Seguranca: Verificar assinatura HMAC
        if (WEBHOOK_SECRET) {
            const isValid = await verifySignature(rawBody, signature, WEBHOOK_SECRET);
            if (!isValid) {
                console.error('Assinatura Autentique Inválida');
                // Mesmo assim logamos para entender o erro
                await supabaseAdmin.from('webhook_logs').insert({
                    service_name: 'autentique',
                    payload: { raw: rawBody, note: 'HMAC verification failed' },
                    headers: headers,
                    status_code: 401
                });
                return new Response('Unauthorized', { status: 401 });
            }
        }

        payload = JSON.parse(rawBody);
        console.log('Autentique Webhook Payload Received');

        // Autentique V2: O evento pode estar em payload.event.type e os dados em payload.event.data
        const action = payload.action || payload.event?.type || payload.type;
        const docId = payload.document?.id || payload.event?.data?.id || payload.id;

        if (!docId || !action) {
            statusCode = 400;
            console.error('Payload incompleto:', { action, docId });
            await supabaseAdmin.from('webhook_logs').insert({
                service_name: 'autentique',
                payload: payload,
                headers: headers,
                status_code: 400
            });
            return new Response(JSON.stringify({ error: 'Payload incompleto', action, docId }), { status: 400 });
        }

        // Mapeamento de Status
        let newStatus = 'pending';
        // Garantir que action é string para o toLowerCase
        const actionStr = String(action).toLowerCase();
        
        if (actionStr.includes('signed') || actionStr.includes('finished')) newStatus = 'signed';
        else if (actionStr.includes('rejected')) newStatus = 'rejected';
        else if (actionStr.includes('canceled')) newStatus = 'canceled';
        else {
             // Eventos informativos (visto, criado, etc) logamos e retornamos sucesso
             await supabaseAdmin.from('webhook_logs').insert({
                service_name: 'autentique',
                payload: payload,
                headers: headers,
                status_code: 200,
                message: `Evento informativo ignorado: ${actionStr}`
            });
            return new Response(JSON.stringify({ success: true, message: 'Evento ignorado' }), { status: 200 });
        }

        // Atualizar o banco de dados
        const { data: updateData, error: dbError } = await supabaseAdmin
            .from('signatures')
            .update({ 
                status: newStatus,
                updated_at: new Date().toISOString(),
                metadata: payload 
            })
            .eq('autentique_doc_id', docId)
            .select();

        if (dbError) throw dbError;

        // ------------------------------------------------------------------
        // Promover o assinante quando o contrato é assinado.
        //
        // Até aqui o webhook só carimbava `signatures.status`. O assinante
        // ficava em 'ativacao' para sempre, e descobrir quem já tinha
        // assinado exigia abrir contrato por contrato no CRM.
        // Rejeição e cancelamento NÃO mexem no status: quem decide o que
        // fazer com um contrato recusado é uma pessoa, não o webhook.
        // ------------------------------------------------------------------
        const assinaturas = updateData || [];
        const promovidos: string[] = [];

        if (newStatus === 'signed') {
            for (const sig of assinaturas) {
                if (!sig.signer_id) continue;

                // Fornecedor: grava a DATA do contrato assinado; o status é
                // calculado no banco (fn_recalculate_supplier_status). Antes,
                // qualquer documento — até Compra e Venda — virava "Contrato
                // de Gestão assinado" e promovia o fornecedor.
                //
                // Gestão sem tipo: o SupplierModal só passou a carimbar
                // document_type='gestao' em 27/09/2026. Documento de usina
                // sempre tem usina_id.
                if (sig.signer_type === 'supplier') {
                    const agora = new Date().toISOString();
                    const ehGestao = sig.document_type === 'gestao'
                        || (!sig.document_type && !sig.usina_id);
                    let assinado: string | null = null;

                    if (ehGestao) {
                        // .is(null): reenvio do evento não reescreve a data.
                        const { error } = await supabaseAdmin
                            .from('suppliers')
                            .update({ contrato_assinado_em: agora })
                            .eq('id', sig.signer_id)
                            .is('contrato_assinado_em', null);
                        if (error) {
                            console.error(`Falha ao datar a Gestão do fornecedor ${sig.signer_id}:`, error);
                            continue;
                        }
                        assinado = 'Contrato de Gestão';
                    } else if (sig.document_type === 'compra_venda' && sig.usina_id) {
                        // .eq(supplier_id): a data é da Compra e Venda com o
                        // DONO da usina. Contrato enviado a quem não é mais o
                        // dono não promove o dono atual (Santa Maria I, 27/10/2026).
                        const { error } = await supabaseAdmin
                            .from('usinas')
                            .update({ compra_venda_assinada_em: agora })
                            .eq('id', sig.usina_id)
                            .eq('supplier_id', sig.signer_id)
                            .is('compra_venda_assinada_em', null);
                        if (error) {
                            console.error(`Falha ao datar a Compra e Venda da usina ${sig.usina_id}:`, error);
                            continue;
                        }
                        assinado = 'Contrato de Compra e Venda';
                    }

                    if (assinado) {
                        promovidos.push(sig.signer_id);
                        await supabaseAdmin.from('crm_history').insert({
                            entity_type: 'supplier',
                            entity_id: sig.signer_id,
                            content: `${assinado} assinado digitalmente.`,
                            metadata: {
                                autentique_doc_id: docId,
                                signature_id: sig.id,
                                document_type: sig.document_type,
                                usina_id: sig.usina_id,
                                origem: 'autentique-webhook'
                            }
                        });
                    }
                    continue;
                }

                // Termo aditivo pedido pelo app (aditivo-nova-uc): assinado, a
                // UC nasce em 'em_ativacao' com o plano escolhido. A funcao do
                // banco e idempotente, entao evento repetido nao duplica a UC.
                if (sig.signer_type === 'lead' && sig.document_type === 'aditivo_uc') {
                    const { data: criada, error: ucErr } = await supabaseAdmin
                        .rpc('fn_criar_uc_do_aditivo', { p_lead: sig.signer_id });
                    if (ucErr || !criada?.ok) {
                        console.error(`Termo aditivo ${docId} assinado, UC nao criada:`, ucErr ?? criada);
                        continue;
                    }
                    if (!criada.ja_existia) promovidos.push(sig.signer_id);
                    continue;
                }

                if (sig.signer_type !== 'subscriber') continue;

                // Procuração do assinante (documento próprio desde 30/11/2026):
                // assinada, só registra. Quem promove é o contrato de adesão.
                if (sig.document_type === 'procuracao') {
                    await supabaseAdmin.from('crm_history').insert({
                        entity_type: 'subscriber',
                        entity_id: sig.signer_id,
                        content: 'Procuração assinada digitalmente.',
                        metadata: {
                            autentique_doc_id: docId,
                            signature_id: sig.id,
                            document_type: 'procuracao',
                            origem: 'autentique-webhook'
                        }
                    });
                    continue;
                }

                // Só o contrato de adesão promove (sem tipo = contrato antigo,
                // que é o termo de adesão).
                if (sig.document_type && sig.document_type !== 'adesao') continue;

                const { error: subErr } = await supabaseAdmin
                    .from('subscribers')
                    // O link de adesao (onboarding_token) morre junto: depois
                    // de assinado ninguem deve conseguir reabrir a retomada.
                    .update({ status: 'contrato_assinado', onboarding_token: null, onboarding_token_expira_em: null })
                    .eq('id', sig.signer_id)
                    // Só avança quem ainda está em ativação: um assinante já
                    // 'ativo' (ou cancelado) não pode regredir porque a
                    // Autentique reenviou o evento.
                    .eq('status', 'ativacao');

                if (subErr) {
                    console.error(`Falha ao promover assinante ${sig.signer_id}:`, subErr);
                    continue;
                }

                promovidos.push(sig.signer_id);

                await supabaseAdmin.from('crm_history').insert({
                    entity_type: 'subscriber',
                    entity_id: sig.signer_id,
                    content: 'Contrato assinado digitalmente. Status alterado para "Contrato Assinado".',
                    metadata: {
                        autentique_doc_id: docId,
                        signature_id: sig.id,
                        origem: 'autentique-webhook'
                    }
                });
            }
        }

        // Sucesso
        const rowCount = assinaturas.length;
        await supabaseAdmin.from('webhook_logs').insert({
            service_name: 'autentique',
            payload: payload,
            headers: headers,
            status_code: 200,
            message: rowCount > 0
                ? `Documento ${docId} atualizado para ${newStatus}. Registros promovidos: ${promovidos.length}`
                : `Nenhum registro encontrado para docId ${docId}`
        });

        console.log(`Webhook processado: ${docId} -> ${newStatus}. Assinaturas: ${rowCount}, registros promovidos: ${promovidos.length}`);

        return new Response(JSON.stringify({ success: true, rows: rowCount, promovidos: promovidos.length }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200
        });

    } catch (error) {
        console.error('Webhook Error:', error);
        
        // Logar erro no banco
        await supabaseAdmin.from('webhook_logs').insert({
            service_name: 'autentique',
            payload: { error: error.message, stack: error.stack, raw: rawBody },
            headers: headers,
            status_code: 500
        });

        return new Response(JSON.stringify({ error: error.message }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200 // Retornamos 200 para evitar retentativas infinitas se for erro nosso
        });
    }
})
