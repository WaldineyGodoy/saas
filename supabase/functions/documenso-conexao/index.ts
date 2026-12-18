import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { requireAdmin } from '../_shared/auth.ts'
import { testarDocumenso, type ConfigDocumenso } from '../_shared/documenso.ts'

/**
 * Teste de conexão do Documenso, chamado pelo botão em Configurações >
 * Assinatura Eletrônica. Passa pelo servidor porque a API do Documenso não
 * aceita chamada direta do navegador (CORS) e o token não deve sair do banco.
 *
 * POST { endpoint_url?, api_key? }  -> testa o que está na tela (antes de salvar);
 *                                      sem eles, testa o que está gravado.
 *   200 { ok: true, total } | { ok: false, error }
 */

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status
});

serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    const admin = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const auth = await requireAdmin(req, admin);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    try {
        const body = await req.json().catch(() => ({}));
        let endpoint: string = body?.endpoint_url || '';
        let apiKey: string = body?.api_key || '';

        if (!endpoint || !apiKey) {
            const { data } = await admin.from('integrations_config')
                .select('endpoint_url, api_key').eq('service_name', 'documenso_api').maybeSingle();
            endpoint = endpoint || data?.endpoint_url || 'https://docs.b2wenergia.com.br/api/v2';
            apiKey = apiKey || data?.api_key || '';
        }
        if (!apiKey) return json({ ok: false, error: 'Informe o token de API do Documenso.' });

        // Só o servidor do Documenso da B2W: o token não vai para outro endereço.
        const url = new URL(endpoint);
        if (url.protocol !== 'https:' || url.hostname !== 'docs.b2wenergia.com.br') {
            return json({ ok: false, error: 'Endpoint deve ser https://docs.b2wenergia.com.br/api/v2' });
        }

        const api = endpoint.replace(/\/+$/, '');
        const cfg: ConfigDocumenso = {
            api,
            origem: url.origin,
            apiKey: apiKey.replace(/^Bearer\s+/i, '').trim(),
            webhookSecret: null,
        };
        const r = await testarDocumenso(cfg);
        return json({ ok: true, total: r.total });
    } catch (e) {
        return json({ ok: false, error: (e as Error).message });
    }
});
