import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { idGuardado, segredoConfere } from '../_shared/documenso.ts'
import { promoverAssinados } from '../_shared/promover-assinatura.ts'

/**
 * Webhook do Documenso (docs.b2wenergia.com.br). Cadastrado no time do
 * Documenso apontando para .../functions/v1/documenso-webhook, com os eventos
 * DOCUMENT_COMPLETED, DOCUMENT_REJECTED e DOCUMENT_CANCELLED.
 *
 * Segurança: o Documenso manda o segredo do webhook no cabeçalho
 * X-Documenso-Secret; ele tem de ser igual a integrations_config
 * (documenso_api).secret_key. Sem segredo configurado, nada é processado.
 *
 * Casa o documento por externalId (= signatures.id, gravado na criação) e,
 * na falta dele, por autentique_doc_id = 'documenso:<id>'.
 * Assinado: mesmos efeitos do autentique-webhook (_shared/promover-assinatura.ts).
 */

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status
});

const STATUS: Record<string, 'signed' | 'rejected' | 'canceled'> = {
    DOCUMENT_COMPLETED: 'signed',
    DOCUMENT_REJECTED: 'rejected',
    DOCUMENT_CANCELLED: 'canceled',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(async (req) => {
    if (req.method !== 'POST') return json({ error: 'method' }, 405);

    const supabaseAdmin = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const headers = Object.fromEntries(
        [...req.headers.entries()].filter(([k]) => k.toLowerCase() !== 'x-documenso-secret')
    );
    const log = (payload: unknown, status_code: number, message: string) =>
        // webhook_logs nao tem coluna de mensagem: ela vai junto do payload.
        supabaseAdmin.from('webhook_logs').insert({
            service_name: 'documenso',
            payload: { nota: message, corpo: payload },
            headers,
            status_code,
        });

    let rawBody = '';
    try {
        rawBody = await req.text();

        const { data: cfg } = await supabaseAdmin
            .from('integrations_config')
            .select('secret_key')
            .eq('service_name', 'documenso_api')
            .maybeSingle();

        if (!segredoConfere(req.headers.get('x-documenso-secret'), cfg?.secret_key ?? null)) {
            await log({ note: 'segredo do webhook ausente ou diferente' }, 401, 'Webhook Documenso recusado');
            return json({ error: 'unauthorized' }, 401);
        }

        const corpo = JSON.parse(rawBody);
        const evento = String(corpo?.event ?? '');
        const doc = corpo?.payload ?? {};
        const novo = STATUS[evento];

        if (!novo) {
            await log({ event: evento, id: doc?.id ?? null }, 200, `Evento informativo ignorado: ${evento}`);
            return json({ success: true, ignorado: evento });
        }

        // Linhas deste documento: externalId (signatures.id) ou o id guardado.
        const externalId = typeof doc?.externalId === 'string' && UUID.test(doc.externalId) ? doc.externalId : null;
        let consulta = supabaseAdmin.from('signatures').select('*').eq('provedor', 'documenso');
        consulta = externalId
            ? consulta.or(`id.eq.${externalId},autentique_doc_id.eq.${idGuardado(doc.id)}`)
            : consulta.eq('autentique_doc_id', idGuardado(doc.id));
        const { data: linhas, error: selErr } = await consulta;
        if (selErr) throw selErr;

        const docId = linhas?.[0]?.autentique_doc_id ?? idGuardado(doc.id);
        const atualizadas = [];
        for (const sig of linhas ?? []) {
            // Assinado não volta atrás; o mesmo evento repetido não reescreve nada.
            if (sig.status === 'signed' || sig.status === novo) continue;
            const { data, error } = await supabaseAdmin.from('signatures')
                .update({
                    status: novo,
                    updated_at: new Date().toISOString(),
                    // Mescla: o token do signatário (usado pelo app) fica.
                    metadata: {
                        ...(sig.metadata || {}),
                        ultimo_evento: evento,
                        concluido_em: doc?.completedAt ?? null,
                        recusa: (doc?.recipients || []).find((r: any) => r?.rejectionReason)?.rejectionReason ?? null,
                    }
                })
                .eq('id', sig.id)
                .select()
                .single();
            if (error) {
                console.error(`documenso-webhook: falha ao atualizar ${sig.id}`, error);
                continue;
            }
            atualizadas.push(data);
        }

        const promovidos = novo === 'signed'
            ? await promoverAssinados(supabaseAdmin, atualizadas, docId, 'documenso-webhook')
            : [];

        await log(
            { event: evento, id: doc?.id ?? null, externalId, status: doc?.status ?? null },
            200,
            (linhas?.length ?? 0) > 0
                ? `Documento ${docId} -> ${novo}. Atualizadas: ${atualizadas.length}. Promovidos: ${promovidos.length}`
                : `Nenhuma assinatura encontrada para ${docId}`
        );

        return json({ success: true, rows: atualizadas.length, promovidos: promovidos.length });
    } catch (error) {
        console.error('documenso-webhook:', error);
        await log({ error: (error as Error).message, raw: rawBody.slice(0, 2000) }, 500, 'Erro no webhook Documenso');
        // 200: erro nosso não deve virar retentativa infinita.
        return json({ error: (error as Error).message });
    }
});
