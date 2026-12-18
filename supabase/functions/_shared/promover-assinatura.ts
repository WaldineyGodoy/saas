// Efeitos de um documento ASSINADO, iguais para os dois provedores
// (autentique-webhook e documenso-webhook). Extraído do autentique-webhook em
// 18/12/2026 sem mudar a regra:
//  - fornecedor: data da Gestão ou da Compra e Venda (o status sai do banco);
//  - lead com termo aditivo de UC: cria a UC (fn_criar_uc_do_aditivo);
//  - assinante: procuração só registra; contrato de adesão promove para
//    'contrato_assinado' (só quem está em 'ativacao').
// Rejeição e cancelamento não passam por aqui: quem decide é uma pessoa.

// deno-lint-ignore no-explicit-any
type Admin = any;

export async function promoverAssinados(
    supabaseAdmin: Admin,
    // deno-lint-ignore no-explicit-any
    assinaturas: any[],
    docId: string,
    origem: string,
): Promise<string[]> {
    const promovidos: string[] = [];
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
                        origem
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
                    origem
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
                origem
            }
        });
    }
    return promovidos;
}
