import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { requireInternoOuServidor } from '../_shared/auth.ts'
import {
    apagarDocumentoDocumenso, criarDocumentoDocumenso, lerConfigDocumenso, provedorDoFluxo,
    type Fluxo, type Provedor,
} from '../_shared/documenso.ts'

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const extractSigningLink = (signatures: any[]) => {
    if (!signatures || !Array.isArray(signatures)) return null;
    // Buscamos em toda a lista pela primeira assinatura que possua um link curto válido
    const sigWithLink = signatures.find(s => s.link && s.link.short_link);
    return sigWithLink ? sigWithLink.link.short_link : null;
};

// Documento com mais de um signatário tem um link por pessoa. `url` segue
// sendo o primeiro, para não mudar nada em quem já chama com um signatário
// só; quem manda para vários lê `links` e entrega a cada um o seu.
const extractAllLinks = (signatures: any[]) => {
    if (!signatures || !Array.isArray(signatures)) return [];
    return signatures.map(s => ({
        name: s?.name ?? null,
        public_id: s?.public_id ?? null,
        short_link: s?.link?.short_link ?? null
    }));
};

/** E-mail do signatário no cadastro (o Documenso exige um). */
async function emailDoSignatario(admin: any, signerType: string, signerId: string): Promise<string | null> {
    const tabela: Record<string, string> = {
        subscriber: 'subscribers',
        supplier: 'suppliers',
        lead: 'leads',
        originador: 'originators_v2',
    };
    try {
        if (signerType === 'consumer_unit') {
            // Sem embed: consumer_units tem dois FKs para subscribers (PGRST201).
            const { data: uc } = await admin.from('consumer_units')
                .select('subscriber_id').eq('id', signerId).maybeSingle();
            if (!uc?.subscriber_id) return null;
            const { data } = await admin.from('subscribers')
                .select('email').eq('id', uc.subscriber_id).maybeSingle();
            return data?.email ?? null;
        }
        const t = tabela[signerType];
        if (!t) return null;
        const { data } = await admin.from(t).select('email').eq('id', signerId).maybeSingle();
        return data?.email ?? null;
    } catch {
        return null;
    }
}

/**
 * Mesmo contrato da Autentique (documentId, url, signingLinkFound, links), com
 * o documento no Documenso: um link por signatário, na ordem recebida. As
 * posições vêm no formato da Autentique (x, y, z).
 */
async function criarNoDocumenso(admin: any, p: {
    documentName: string; signers: any[]; fileBase64: string; signerId: string; signerType: string;
}) {
    const cfg = await lerConfigDocumenso(admin);
    const signatureId = crypto.randomUUID();

    // E-mail do cadastro só quando há um signatário: com vários (termo de TT),
    // o signerId é a UC e o e-mail do cadastro não é o de cada pessoa.
    const emailCadastro = p.signers.length === 1 && !p.signers[0]?.email
        ? await emailDoSignatario(admin, p.signerType, p.signerId)
        : null;

    const doc = await criarDocumentoDocumenso(cfg, {
        titulo: String(p.documentName).replace(/\.pdf$/i, ''),
        pdfBase64: p.fileBase64,
        chaveEmail: p.signerId,
        externalId: signatureId,
        signatarios: p.signers.map((s: any) => ({
            nome: s?.name || 'Signatário',
            email: s?.email || emailCadastro,
            // Autentique: SIGN assina; RECOGNIZE/APPROVE só reconhece.
            papel: s?.action && s.action !== 'SIGN' ? 'APPROVER' : 'SIGNER',
            posicoes: Array.isArray(s?.positions) ? s.positions : [],
        })),
    });

    const primeiro = doc.links[0];
    const { error: dbError } = await admin.from('signatures').insert({
        id: signatureId,
        signer_id: p.signerId,
        signer_type: p.signerType,
        provedor: 'documenso',
        autentique_doc_id: doc.guardado,
        autentique_url: primeiro.url,
        document_name: p.documentName,
        status: 'pending',
        metadata: {
            provedor: 'documenso',
            documenso_id: doc.id,
            envelope_id: doc.envelopeId,
            recipient_token: primeiro.token,
            signatarios: doc.links.map((l) => ({ nome: l.nome, token: l.token, url: l.url, email_real: l.emailReal })),
        }
    });
    if (dbError) {
        await apagarDocumentoDocumenso(cfg, doc.id).catch(() => null);
        throw dbError;
    }

    return {
        success: true,
        provedor: 'documenso',
        documentId: doc.guardado,
        url: primeiro.url,
        signingLinkFound: true,
        links: doc.links.map((l) => ({ name: l.nome, public_id: l.token, short_link: l.url }))
    };
}

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    try {
        const supabaseAdmin = createClient(
            Deno.env.get('SUPABASE_URL') ?? '',
            Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
        )

        // Estava aberta (verify_jwt = false e nenhuma checagem): qualquer um
        // criava documento na Autentique na conta da B2W e inseria linha em
        // `signatures`, que o autentique-webhook usa para promover cadastro.
        const auth = await requireInternoOuServidor(req, supabaseAdmin);
        if (!auth.ok) {
            return new Response(JSON.stringify({ error: auth.error }), {
                headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                status: auth.status
            });
        }

        const body = await req.json().catch(() => ({}));
        const { documentName, signers, fileBase64, signerId, signerType } = body;

        console.log(`Recebido documento: ${documentName} (${fileBase64?.length || 0} chars base64)`);

        if (!documentName || !signers || !fileBase64 || !signerId || !signerType) {
            throw new Error('Parâmetros obrigatórios ausentes.');
        }

        // Provedor: quem chama pode pedir um ('provedor'); senão vale o que
        // está configurado para o fluxo ('crm' por padrão; a adesão do
        // assinante e o aditivo do app mandam fluxo 'adesao').
        const fluxo: Fluxo = body.fluxo === 'adesao' ? 'adesao' : 'crm';
        const provedor: Provedor = body.provedor === 'documenso' || body.provedor === 'autentique'
            ? body.provedor
            : await provedorDoFluxo(supabaseAdmin, fluxo);

        if (provedor === 'documenso') {
            const resposta = await criarNoDocumenso(supabaseAdmin, {
                documentName, signers, fileBase64, signerId, signerType
            });
            return new Response(JSON.stringify(resposta), {
                headers: { ...corsHeaders, 'Content-Type': 'application/json' },
                status: 200
            });
        }

        const { data: config, error: configError } = await supabaseAdmin
            .from('integrations_config')
            .select('*')
            .eq('service_name', 'autentique_api')
            .single();

        if (configError || !config) throw new Error('Configuração da Autentique não encontrada.');

        const isSandbox = config.environment === 'sandbox';
        const endpoint = isSandbox ? config.sandbox_endpoint_url : config.endpoint_url;
        const apiKey = isSandbox ? config.sandbox_api_key : config.api_key;

        const binaryString = atob(fileBase64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        const fileBlob = new Blob([bytes], { type: 'application/pdf' });

        // 1. Criar o Documento
        const createMutation = `
            mutation CreateDocumentMutation($document: DocumentInput!, $signers: [SignerInput!]!, $file: Upload!) {
                createDocument(sandbox: ${isSandbox}, document: $document, signers: $signers, file: $file) {
                    id
                    signatures {
                        public_id
                        name
                        link {
                            short_link
                        }
                    }
                }
            }
        `;

        const formData = new FormData();
        formData.append('operations', JSON.stringify({
            query: createMutation,
            variables: { document: { name: documentName }, signers: signers, file: null }
        }));
        formData.append('map', JSON.stringify({ "0": ["variables.file"] }));
        formData.append('0', fileBlob, `${documentName}.pdf`);

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${apiKey}` },
            body: formData
        });

        const result = await response.json();
        if (result.errors) throw new Error(`Autentique: ${result.errors[0].message}`);

        const docData = result.data.createDocument;
        const documentId = docData.id;
        
        let signingLink = extractSigningLink(docData.signatures);
        let capturedVia = signingLink ? 'immediate_scan' : 'none';

        // 2. BACKUP: Se não encontrou de imediato, tenta consulta redundante
        let debugSignatures = null;
        if (!signingLink) {
            await sleep(3500);
            try {
                const queryDoc = `
                    query GetDoc($id: String!) {
                        document(id: $id) {
                            signatures {
                                name
                                link {
                                    short_link
                                }
                            }
                        }
                    }
                `;
                const qRes = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query: queryDoc, variables: { id: documentId } })
                });
                const qData = await qRes.json();
                debugSignatures = qData.data?.document?.signatures;
                signingLink = extractSigningLink(debugSignatures);
                if (signingLink) capturedVia = 'post_query_scan';
            } catch (e) { console.error('Redundancy check failed', e); }
        }

        // 3. Fallback final
        //
        // Esta URL é a página de GESTÃO do documento, que só abre para quem
        // está logado como dono — para o signatário ela responde 404. Ela já
        // foi encurtada e enviada a um fornecedor real, que recebeu "página
        // não encontrada". Continuamos gravando (o documento existe e
        // precisa ser rastreável), mas devolvemos `signingLinkFound` para
        // quem chamou poder recusar o envio em vez de mandar um link morto.
        const finalUrl = signingLink || `https://autentique.com.br/v2/documentos/${documentId}`;
        if (!signingLink) {
            console.error(`Autentique não devolveu link de assinatura para ${documentId}. Verifique se algum signatário foi criado com e-mail: nesse caso a entrega é feita pela Autentique e não há link público.`);
        }

        // 4. Salvar na tabela signatures
        const { error: dbError } = await supabaseAdmin
            .from('signatures')
            .insert({
                signer_id: signerId,
                signer_type: signerType,
                autentique_doc_id: documentId,
                autentique_url: finalUrl,
                // A coluna existia e nunca era preenchida: a tela do
                // fornecedor lista contratos pelo nome, e sem isto toda
                // linha aparecia com o rótulo genérico.
                document_name: documentName,
                status: 'pending',
                metadata: { 
                    ...docData, 
                    debug_signatures: debugSignatures,
                    captured_via: signingLink ? capturedVia : 'fallback'
                }
            });

        if (dbError) throw dbError;

        const links = extractAllLinks(
            (docData.signatures || []).some((s: any) => s?.link?.short_link) ? docData.signatures : debugSignatures
        );

        return new Response(JSON.stringify({ success: true, provedor: 'autentique', documentId, url: finalUrl, signingLinkFound: !!signingLink, links }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200
        });

    } catch (error) {
        console.error('Edge Function Error:', error);
        return new Response(JSON.stringify({ error: error.message }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200
        });
    }
})
