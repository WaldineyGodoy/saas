import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import {
    decidirPerfil, descreverFaltantes, escolherLink, keywordAdesao, keywordProcuracao, keywordTermos,
    urlTermos, textoWhatsappContrato, textoOriginador,
} from '../_shared/onboarding-regras.ts'
import { htmlEmailContrato } from '../_shared/email-contrato.ts'
import { montarPdfAdesao, montarPdfProcuracao } from '../_shared/pdf-adesao.ts'
import { ASSINATURA_Y_PROCURACAO, STATUS_UC_FORA_DA_PROCURACAO } from '../_shared/procuracao-texto.js'

/**
 * Fecha a adesao publica sem passar por admin (v5).
 *
 * POST { token, pdf_base64, paginas_termo, procuracao_pdf_base64, paginas_procuracao }
 *                                               (pagina publica: PDFs do navegador)
 * POST { token, pdf_base64, paginas_termo }   (pagina publica em cache, antes de 30/11/2026:
 *                                                termo + procuracao num PDF so)
 * POST { token, gerar_no_servidor: true }      (app: PDFs montados aqui, mesmo texto)
 * POST { token, gerar_no_servidor: true, sem_whatsapp: true }
 *                                               (adesao pelo WhatsApp: a Bia entrega os links
 *                                                na conversa; aqui so o e-mail)
 * POST { token, gerar_no_servidor: true, apenas_links: true }
 *                                               (app reabrindo a assinatura: contrato ja
 *                                                pendente -> so devolve os links, sem reenviar)
 *   Adesao assistida (feita pelo Parceiro Power): os links so saem para o
 *   proprio assinante logado; para os demais vem o endereco do app.
 *   200 tambem traz { provedor, assinaturas: [{ tipo, titulo, url }] }: links DIRETOS
 *   (sem YOURLS) para o app abrir a assinatura dentro dele (Documenso).
 *
 * Provedor (18/12/2026): Autentique ou Documenso, conforme Configuracoes >
 * Assinatura Eletronica (integrations_config 'assinatura_eletronica',
 * provedor_adesao). A escolha fica em create-autentique-document (fluxo 'adesao').
 *
 *   200 { success, signature_link, procuracao_link, contrato_url, contrato_url_curta, reenviado, avisos }
 *
 * Desde 30/11/2026 sao DOIS documentos na Autentique: o Contrato de Adesao
 * (document_type 'adesao') e a Procuracao ('procuracao'), cada um com o seu
 * link. So o contrato promove o assinante (autentique-webhook). Se a
 * procuracao falhar, o contrato segue sozinho e o aviso fica no historico.
 *   400 paginas_termo/pdf invalidos | 401 token | 409 { error, faltantes } | 502 { error: 'contrato_indisponivel' }
 *
 * 1. token -> assinante (fn_onboarding_assinante_por_token); nulo = 401.
 * 2. documentos obrigatorios (fn_onboarding_documentos_faltantes); falta = 409.
 * 3. idempotencia: ja existe assinatura pendente com short_url -> nao cria
 *    documento, reenvia WhatsApp + e-mail com O MESMO link curto da pagina
 *    de termos do primeiro envio. Esse link fica gravado em
 *    crm_history.metadata.contrato_url_curta (junto do autentique_doc_id).
 *    Nao usamos signatures.metadata porque o autentique-webhook sobrescreve
 *    essa coluna com o payload do evento.
 * 4. conta de acesso + profile. Perfil que JA EXISTE e preservado inteiro
 *    (papel, nome, CPF, telefone, endereco): so o vinculo assinante<->conta e
 *    gravado. Ver decidirPerfil em _shared/onboarding-regras.ts.
 * 5-6. documento na Autentique com signatario SEM e-mail (so assim ela
 *    devolve link publico); sem link -> 502 e nada e enviado.
 * 7-9. encurta assinatura e pagina de termos; WhatsApp e e-mail com o mesmo
 *    link curto da pagina de termos.
 * 10. aviso ao originador.
 *
 * ATENCAO: todo texto que chega ao CLIENTE fica em \u escapes (uma versao
 * anterior foi publicada com os acentos removidos). Este arquivo e ASCII.
 * Mensagens de erro internas ficam no log; o chamador e anonimo e so recebe
 * rotulos genericos.
 */

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const PAGINA_TERMOS = 'https://www.b2wenergia.com.br/contrato/';
/** Adesao assistida: no lugar do link de assinatura, o parceiro recebe o app
 *  (apps ate a 9.6.0 exigem um signature_link na resposta). */
const LINK_APP = 'https://apps.b2wenergia.com.br/';
const ASSUNTO_EMAIL = 'Seu contrato B2W Energia est\u00e1 pronto para assinar';

const soDigitos = (v: string | null | undefined) => (v || '').replace(/\D/g, '');
const msg = (e: unknown) => (e as Error)?.message ?? String(e);

/** Links diretos (sem encurtar) para o app abrir a assinatura dentro dele. */
const listaAssinaturas = (contrato: string | null, procuracao: string | null) => [
    ...(contrato ? [{ tipo: 'adesao', titulo: 'Contrato de Ades\u00e3o', url: contrato }] : []),
    ...(procuracao ? [{ tipo: 'procuracao', titulo: 'Procura\u00e7\u00e3o', url: procuracao }] : []),
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status
});

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    const supabaseAdmin = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const avisos: string[] = [];

    /** Encurta no YOURLS; devolve null (e registra aviso) se nao encurtar. */
    const encurtar = async (url: string, keyword: string, title: string, rotulo: string): Promise<string | null> => {
        try {
            const { data, error } = await supabaseAdmin.functions.invoke('yourls-shorten', {
                body: { url, keyword, title }
            });
            if (error) throw error;
            if (data?.success && data.shortUrl) return data.shortUrl as string;
            console.error(`onboarding-finalizar: YOURLS (${rotulo}) sem shortUrl`, data);
        } catch (e) {
            console.error(`onboarding-finalizar: YOURLS (${rotulo})`, e);
        }
        avisos.push(`YOURLS nao encurtou ${rotulo}.`);
        return null;
    };

    /** Quem chamou e o proprio assinante logado (ou chamada interna com a
     *  chave de servico, ex.: Bia)? Sem login, ou outro login: nao. */
    const ehOProprioAssinante = async (r: Request, sub: Record<string, any>): Promise<boolean> => {
        const jwt = (r.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
        if (!jwt) return false;
        if (jwt === (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) return true;
        const { data } = await supabaseAdmin.auth.getUser(jwt);
        const uid = data?.user?.id;
        if (!uid) return false;
        if (sub.user_id) return uid === sub.user_id;
        if (!sub.email) return false;
        const { data: porEmail } = await supabaseAdmin.rpc('fn_auth_user_id_por_email', { p_email: sub.email });
        return porEmail === uid;
    };

    /** WhatsApp + e-mail ao assinante, os dois com os MESMOS links. */
    const enviarAoAssinante = async (
        sub: Record<string, any>,
        link: string,
        uc0: Record<string, any> | undefined,
        semWhatsapp: boolean,
        procuracaoLink: string | null = null
    ) => {
        const envio = { whatsapp: false, email: false };

        if (semWhatsapp) {
            // Adesao pelo WhatsApp: a Bia entrega o link na propria conversa.
        } else if (sub.phone) {
            try {
                const { data, error } = await supabaseAdmin.functions.invoke('send-whatsapp', {
                    body: { phone: soDigitos(sub.phone), text: textoWhatsappContrato(sub.name, link, procuracaoLink) }
                });
                if (error || data?.error) throw error ?? new Error(String(data.error));
                envio.whatsapp = true;
            } catch (e) {
                console.error('onboarding-finalizar: WhatsApp', e);
                avisos.push('WhatsApp nao enviado.');
            }
        } else {
            avisos.push('Assinante sem telefone: WhatsApp nao enviado.');
        }

        if (sub.email) {
            try {
                const { data, error } = await supabaseAdmin.functions.invoke('send-email', {
                    body: {
                        to: sub.email,
                        subject: ASSUNTO_EMAIL,
                        html: htmlEmailContrato({
                            nome: sub.name,
                            link,
                            desconto: uc0?.desconto_assinante ?? null,
                            concessionaria: uc0?.concessionaria || '',
                            procuracaoLink
                        })
                    }
                });
                if (error || data?.error) throw error ?? new Error(String(data.error));
                envio.email = true;
            } catch (e) {
                console.error('onboarding-finalizar: e-mail', e);
                avisos.push('E-mail nao enviado.');
            }
        } else {
            avisos.push('Assinante sem e-mail: e-mail nao enviado.');
        }

        return envio;
    };

    try {
        const body = await req.json().catch(() => ({}));
        const { token, gerar_no_servidor, sem_whatsapp, apenas_links } = body ?? {};
        let { pdf_base64, paginas_termo, procuracao_pdf_base64, paginas_procuracao } = body ?? {};

        // 1. Token -> assinante
        if (!token || typeof token !== 'string') {
            return json({ error: 'Link de ades\u00e3o inv\u00e1lido ou expirado.' }, 401);
        }
        const { data: subscriberId, error: tokErr } = await supabaseAdmin
            .rpc('fn_onboarding_assinante_por_token', { p_token: token });
        if (tokErr) console.error('onboarding-finalizar: token', tokErr);
        if (!subscriberId) {
            return json({ error: 'Link de ades\u00e3o inv\u00e1lido ou expirado.' }, 401);
        }
        const subscriber_id = subscriberId as string;

        // 2. Documentos obrigatorios
        const { data: faltantes, error: faltErr } = await supabaseAdmin
            .rpc('fn_onboarding_documentos_faltantes', { p_subscriber: subscriber_id });
        if (faltErr) throw faltErr;
        if (Array.isArray(faltantes) && faltantes.length > 0) {
            return json({
                error: `Envie os documentos que faltam: ${descreverFaltantes(faltantes)}.`,
                faltantes
            }, 409);
        }

        const { data: sub, error: subErr } = await supabaseAdmin
            .from('subscribers')
            .select('*')
            .eq('id', subscriber_id)
            .single();
        if (subErr || !sub) throw subErr ?? new Error('assinante nao encontrado');

        // F2: fora de 'ativacao' (cancelado, ou assinado na mao/gov.br) ->
        // recusa antes de tocar em qualquer coisa (idempotencia ou Autentique).
        if (sub.status !== 'ativacao') {
            return json({ error: 'Esta ades\u00e3o n\u00e3o est\u00e1 mais aguardando contrato.' }, 409);
        }

        // Adesao assistida (23/12/2026): o Parceiro Power fez a adesao pelo
        // cliente e tem o token dela. O termo e do cliente e so ele assina:
        // os links diretos (contrato, procuracao, pagina de termos) so saem
        // para o proprio assinante logado no app. O parceiro gera o contrato
        // (WhatsApp e e-mail vao para o cliente), mas nao recebe os links.
        const podeVerLinks = !sub.adesao_assistida_por || await ehOProprioAssinante(req, sub);
        const resposta = (r: Record<string, unknown>) => podeVerLinks ? r : {
            ...r,
            assinaturas: [],
            signature_link: LINK_APP,
            procuracao_link: null,
            contrato_url: null,
            contrato_url_curta: null,
            so_o_cliente_assina: true,
        };
        if (apenas_links === true && !podeVerLinks) {
            return json({ error: 'Quem assina \u00e9 o pr\u00f3prio cliente: pelo app B2W, entrando com o e-mail dele, ou pelo link que ele recebeu.' }, 403);
        }

        const { data: ucs } = await supabaseAdmin
            .from('consumer_units')
            .select('numero_uc, concessionaria, desconto_assinante, created_at')
            .eq('subscriber_id', subscriber_id)
            .order('created_at', { ascending: true });
        const uc0 = ucs?.[0];

        // 3. Idempotencia: contrato pendente ja enviado -> reenvia o mesmo link
        const { data: pendente } = await supabaseAdmin
            .from('signatures')
            .select('id, autentique_doc_id, autentique_url, short_url, provedor, created_at')
            .eq('signer_id', subscriber_id)
            .eq('signer_type', 'subscriber')
            .eq('status', 'pending')
            // A procuração enviada pelo CRM também é do assinante e fica
            // pendente: não pode ser reenviada como se fosse o contrato.
            .or('document_type.is.null,document_type.eq.adesao')
            .not('short_url', 'is', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (pendente?.short_url) {
            const { data: hist } = await supabaseAdmin
                .from('crm_history')
                .select('metadata')
                .eq('entity_type', 'subscriber')
                .eq('entity_id', subscriber_id)
                .eq('metadata->>autentique_doc_id', pendente.autentique_doc_id)
                .not('metadata->>contrato_url_curta', 'is', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            const contratoUrl: string = hist?.metadata?.contrato_url || urlTermos(PAGINA_TERMOS, {
                link: pendente.short_url,
                nome: sub.name || '',
                concessionaria: uc0?.concessionaria || '',
                desconto: uc0?.desconto_assinante ?? null
            });

            // Sem registro do primeiro envio (ex.: contrato mandado pelo CRM),
            // encurta agora e grava abaixo: os proximos reenvios reusam este.
            let termosCurta: string | null = hist?.metadata?.contrato_url_curta ?? null;
            if (!termosCurta) {
                termosCurta = await encurtar(contratoUrl, keywordTermos(subscriber_id, new Date()),
                    `Termos do contrato - ${sub.name}`, 'a pagina de termos') ?? contratoUrl;
            }

            // Procuracao pendente do mesmo envio (documento proprio desde
            // 30/11/2026). Contrato antigo, de PDF unico, nao tem: segue so ele.
            const { data: procPendente } = await supabaseAdmin
                .from('signatures')
                .select('autentique_doc_id, autentique_url, short_url')
                .eq('signer_id', subscriber_id)
                .eq('signer_type', 'subscriber')
                .eq('status', 'pending')
                .eq('document_type', 'procuracao')
                .gte('created_at', pendente.created_at)
                .not('short_url', 'is', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
            const procuracaoLink: string | null = procPendente?.short_url ?? null;

            const assinaturasPendentes = listaAssinaturas(
                pendente.autentique_url || pendente.short_url,
                procPendente ? (procPendente.autentique_url || procPendente.short_url) : null
            );

            // App reabrindo a assinatura: so os links, nada e reenviado.
            if (apenas_links === true) {
                return json(resposta({
                    success: true,
                    subscriber_id,
                    provedor: pendente.provedor ?? 'autentique',
                    assinaturas: assinaturasPendentes,
                    signature_link: pendente.short_url,
                    procuracao_link: procuracaoLink,
                    contrato_url: contratoUrl,
                    contrato_url_curta: termosCurta,
                    reenviado: false,
                    avisos
                }));
            }

            const envio = await enviarAoAssinante(sub, termosCurta, uc0, sem_whatsapp === true, procuracaoLink);

            await supabaseAdmin.from('crm_history').insert({
                entity_type: 'subscriber',
                entity_id: subscriber_id,
                content: procuracaoLink
                    ? 'Ades\u00e3o p\u00fablica: contrato e procura\u00e7\u00e3o pendentes reenviados por WhatsApp e e-mail (mesmos links).'
                    : 'Ades\u00e3o p\u00fablica: contrato pendente reenviado por WhatsApp e e-mail (mesmo link).',
                metadata: {
                    autentique_doc_id: pendente.autentique_doc_id,
                    signature_link: pendente.short_url,
                    contrato_url: contratoUrl,
                    contrato_url_curta: termosCurta,
                    procuracao_autentique_doc_id: procPendente?.autentique_doc_id ?? null,
                    procuracao_url: procuracaoLink,
                    reenviado: true,
                    envio,
                    avisos
                }
            });

            return json(resposta({
                success: true,
                subscriber_id,
                provedor: pendente.provedor ?? 'autentique',
                assinaturas: assinaturasPendentes,
                signature_link: pendente.short_url,
                procuracao_link: procuracaoLink,
                contrato_url: contratoUrl,
                contrato_url_curta: termosCurta,
                reenviado: true,
                avisos
            }));
        }

        // App (sem navegador para capturar): o termo e montado aqui, com o
        // mesmo texto e as mesmas folhas da pagina publica (_shared/termo-adesao.js).
        if (gerar_no_servidor === true) {
            const [{ data: ucsContrato }, { data: marca }] = await Promise.all([
                supabaseAdmin.from('consumer_units')
                    .select('numero_uc, concessionaria, desconto_assinante, dia_vencimento, address, status, created_at')
                    .eq('subscriber_id', subscriber_id)
                    .order('created_at', { ascending: true }),
                supabaseAdmin.from('branding_settings').select('company_name, primary_color, logo_url').limit(1).maybeSingle(),
            ]);
            const lista = (ucsContrato ?? []).map((u: any) => ({
                numero_uc: u.numero_uc, concessionaria: u.concessionaria, desconto_assinante: u.desconto_assinante,
                dia_vencimento: u.dia_vencimento, cidade: u.address?.cidade, uf: u.address?.uf, status: u.status,
            }));
            const gerado = await montarPdfAdesao(sub, lista, marca ?? {});
            pdf_base64 = gerado.base64;
            paginas_termo = gerado.paginasTermo;
            // Procuracao: todas as UCs vigentes (encerradas ficam de fora).
            const proc = await montarPdfProcuracao(sub,
                lista.filter((u: any) => !STATUS_UC_FORA_DA_PROCURACAO.includes(u.status)), marca ?? {});
            procuracao_pdf_base64 = proc.base64;
            paginas_procuracao = proc.paginas;
        }

        // Validacao do corpo so e necessaria quando vamos criar o documento
        const paginas = Number(paginas_termo);
        if (!Number.isInteger(paginas) || paginas < 1) {
            return json({ error: 'paginas_termo deve ser um inteiro maior ou igual a 1.' }, 400);
        }
        if (!pdf_base64 || typeof pdf_base64 !== 'string') {
            return json({ error: 'pdf_base64 \u00e9 obrigat\u00f3rio.' }, 400);
        }
        // Procuracao separada (desde 30/11/2026). Sem ela, e a pagina publica
        // antiga em cache: o PDF unico traz a procuracao na ultima folha.
        const procuracaoSeparada = typeof procuracao_pdf_base64 === 'string' && procuracao_pdf_base64.length > 0;
        const paginasProc = Number(paginas_procuracao);
        if (procuracaoSeparada && (!Number.isInteger(paginasProc) || paginasProc < 1)) {
            return json({ error: 'paginas_procuracao deve ser um inteiro maior ou igual a 1.' }, 400);
        }

        // 4. Conta de acesso - user_id
        // profile_id NAO serve de fonte: ha assinante com profile_id apontando
        // para o perfil de outra pessoa (ex.: o admin que fez o cadastro), e
        // copiar isso para user_id daria a ela os dados deste assinante no app.
        let userId: string | null = sub.user_id || null;

        if (!userId && sub.email) {
            try {
                const { data: existente } = await supabaseAdmin
                    .rpc('fn_auth_user_id_por_email', { p_email: sub.email });

                if (existente) {
                    userId = existente as string;
                } else {
                    const { data: criado, error: authErr } = await supabaseAdmin.auth.admin.createUser({
                        email: sub.email,
                        email_confirm: true,
                        user_metadata: {
                            name: sub.name,
                            role: 'subscriber',
                            cpf_cnpj: sub.cpf_cnpj,
                            phone: sub.phone
                        }
                    });
                    if (authErr) throw authErr;
                    userId = criado.user?.id ?? null;
                }
            } catch (e) {
                console.error('onboarding-finalizar: conta de acesso', e);
                avisos.push('Conta de acesso nao criada.');
            }
        }

        if (userId) {
            // Perfil que JA EXISTE nunca e reescrito: o e-mail da adesao pode
            // ser de um embaixador/originador/admin que aderiu pelo proprio
            // link. O upsert cego rebaixava o papel para 'subscriber' e apagava
            // nome/CPF/telefone/endereco, derrubando o acesso ao CRM.
            const { data: perfilExistente, error: leituraErr } = await supabaseAdmin
                .from('profiles')
                .select('id, role')
                .eq('id', userId)
                .maybeSingle();

            if (leituraErr) {
                console.error('onboarding-finalizar: leitura do profile', leituraErr);
                avisos.push('Profile nao verificado: nada foi gravado no perfil.');
            }

            // Leitura falhou -> preserva (nao escrever e menos grave que
            // rebaixar o papel de um usuario interno).
            const decisao = leituraErr ? { acao: 'preservar' as const } : decidirPerfil({ perfilExistente });

            if (decisao.acao === 'criar') {
                const { error: profErr } = await supabaseAdmin.from('profiles').upsert({
                    id: userId,
                    name: sub.name,
                    cpf_cnpj: sub.cpf_cnpj,
                    email: sub.email,
                    phone: sub.phone,
                    role: 'subscriber',
                    address: {
                        cep: sub.cep, rua: sub.rua, numero: sub.numero,
                        complemento: sub.complemento, bairro: sub.bairro,
                        cidade: sub.cidade, uf: sub.uf
                    }
                }, { onConflict: 'id' });

                if (profErr) {
                    console.error('onboarding-finalizar: profile', profErr);
                    avisos.push('Profile nao gravado.');
                }
            } else if (perfilExistente) {
                await supabaseAdmin.from('crm_history').insert({
                    entity_type: 'subscriber',
                    entity_id: subscriber_id,
                    content: 'Ades\u00e3o p\u00fablica: esta conta de acesso j\u00e1 tinha perfil no CRM; o perfil foi preservado e nada foi sobrescrito.',
                    metadata: {
                        user_id: userId,
                        perfil_preservado: true,
                        role_existente: perfilExistente.role ?? null
                    }
                });
            }

            const { error: linkErr } = await supabaseAdmin
                .from('subscribers')
                .update({ profile_id: userId, user_id: userId })
                .eq('id', subscriber_id);

            if (linkErr) {
                console.error('onboarding-finalizar: vinculo', linkErr);
                avisos.push('Vinculo do assinante com a conta nao gravado.');
            }
        }

        // 5. Documento na Autentique. Signatario SEM e-mail: com e-mail a
        // Autentique entrega por conta propria e nao devolve link publico.
        // Posicoes: mesma regra do SubscriberModal.handleSendContract (fim do
        // termo). PDF unico antigo: tambem na procuracao, na pagina seguinte.
        const nomeArquivo = `Contrato_${(sub.name || 'Assinante').replace(/\s+/g, '_')}_${subscriber_id.slice(0, 8)}.pdf`;

        let autentique: Record<string, any> | null = null;
        try {
            const { data, error: autErr } = await supabaseAdmin.functions.invoke(
                'create-autentique-document',
                {
                    body: {
                        documentName: nomeArquivo,
                        fileBase64: pdf_base64,
                        signers: [{
                            name: sub.name,
                            action: 'SIGN',
                            positions: procuracaoSeparada
                                ? [{ x: 50, y: 82, z: paginas }]
                                : [
                                    { x: 50, y: 82, z: paginas },
                                    { x: 50, y: 82, z: paginas + 1 }
                                ]
                        }],
                        signerId: subscriber_id,
                        signerType: 'subscriber',
                        fluxo: 'adesao'
                    }
                }
            );
            if (autErr) throw autErr;
            if (data?.error) throw new Error(String(data.error));
            autentique = data;
        } catch (e) {
            console.error('onboarding-finalizar: Autentique', e);
        }

        // 6. Sem link de assinatura -> nada e enviado
        const escolha = escolherLink(autentique ?? {});
        if (!escolha.ok) {
            // A linha 'pending'/short_url NULL que create-autentique-document
            // ja gravou fica orfa: sem isto, fn_onboarding_estado marcava
            // 'enviado' mesmo sem nada enviado (ver 20260922b).
            if (autentique?.documentId) {
                const { error: cancelErr } = await supabaseAdmin
                    .from('signatures')
                    .update({ status: 'canceled' })
                    .eq('autentique_doc_id', autentique.documentId);
                if (cancelErr) {
                    console.error('onboarding-finalizar: cancelar assinatura orfa', cancelErr);
                    avisos.push('Assinatura pendente sem link nao cancelada.');
                }
            }
            await supabaseAdmin.from('crm_history').insert({
                entity_type: 'subscriber',
                entity_id: subscriber_id,
                content: 'Ades\u00e3o p\u00fablica: Autentique sem link de assinatura; contrato N\u00c3O enviado.',
                metadata: {
                    autentique_doc_id: autentique?.documentId ?? null,
                    motivo: escolha.motivo,
                    conta_criada: !!userId,
                    avisos
                }
            });
            return json({ error: 'contrato_indisponivel' }, 502);
        }

        const linkAssinatura = escolha.url;

        // 7. Encurta o link de assinatura (nao bloqueante)
        const linkFinal = await encurtar(linkAssinatura, keywordAdesao(subscriber_id, new Date()),
            `Contrato de Adesao - ${sub.name}`, 'o link de assinatura') ?? linkAssinatura;

        await supabaseAdmin.from('subscribers')
            .update({ signature_link: linkFinal })
            .eq('id', subscriber_id);

        await supabaseAdmin.from('signatures')
            .update(procuracaoSeparada
                ? { short_url: linkFinal, document_name: nomeArquivo, document_type: 'adesao' }
                : { short_url: linkFinal, document_name: nomeArquivo })
            .eq('autentique_doc_id', autentique!.documentId);

        // 7b. Procuracao: documento proprio, com link proprio. Falhou -> o
        // contrato segue sozinho; o aviso fica no historico e a equipe
        // reenvia pelo CRM.
        let procuracaoLink: string | null = null;
        let procuracaoDireto: string | null = null;
        let procuracaoDocId: string | null = null;
        let procuracaoErro: string | null = null;
        const nomeArquivoProc = `Procuracao_${(sub.name || 'Assinante').replace(/\s+/g, '_')}_${subscriber_id.slice(0, 8)}.pdf`;
        if (procuracaoSeparada) {
            try {
                const { data, error: pErr } = await supabaseAdmin.functions.invoke('create-autentique-document', {
                    body: {
                        documentName: nomeArquivoProc,
                        fileBase64: procuracao_pdf_base64,
                        signers: [{
                            name: sub.name,
                            action: 'SIGN',
                            positions: [{ x: 50, y: ASSINATURA_Y_PROCURACAO, z: paginasProc }]
                        }],
                        signerId: subscriber_id,
                        signerType: 'subscriber',
                        fluxo: 'adesao'
                    }
                });
                if (pErr) throw pErr;
                if (data?.error) throw new Error(String(data.error));
                procuracaoDocId = data?.documentId ?? null;
                const esc = escolherLink(data ?? {});
                if (!esc.ok) throw new Error(esc.motivo);
                procuracaoDireto = esc.url;
                procuracaoLink = await encurtar(esc.url, keywordProcuracao(subscriber_id, new Date()),
                    `Procuracao - ${sub.name}`, 'o link da procuracao') ?? esc.url;
                const { error: tipoErr } = await supabaseAdmin.from('signatures')
                    .update({ short_url: procuracaoLink, document_name: nomeArquivoProc, document_type: 'procuracao' })
                    .eq('autentique_doc_id', procuracaoDocId);
                if (tipoErr) throw tipoErr;
            } catch (e) {
                console.error('onboarding-finalizar: procuracao', e);
                procuracaoErro = msg(e);
                avisos.push('Procuracao nao criada: so o contrato foi enviado.');
                // Linha orfa (sem link ou sem tipo) nao pode ficar pendente:
                // seria lida como contrato pelo reenvio.
                if (procuracaoDocId) {
                    await supabaseAdmin.from('signatures')
                        .update({ status: 'canceled', document_type: 'procuracao' })
                        .eq('autentique_doc_id', procuracaoDocId);
                }
                procuracaoLink = null;
                procuracaoDireto = null;
            }
        }

        // 8. Pagina de termos (sem CPF/endereco na URL) e seu link curto
        const contratoUrl = urlTermos(PAGINA_TERMOS, {
            link: linkFinal,
            nome: sub.name || '',
            concessionaria: uc0?.concessionaria || '',
            desconto: uc0?.desconto_assinante ?? null
        });

        const termosCurta = await encurtar(contratoUrl, keywordTermos(subscriber_id, new Date()),
            `Termos do contrato - ${sub.name}`, 'a pagina de termos') ?? contratoUrl;

        // 9. WhatsApp + e-mail com o mesmo link curto
        const envio = await enviarAoAssinante(sub, termosCurta, uc0, sem_whatsapp === true, procuracaoLink);

        // 10. Originador
        let originadorAvisado = false;
        if (sub.originator_id) {
            try {
                const { data: orig } = await supabaseAdmin
                    .from('originators_v2')
                    .select('phone')
                    .eq('id', sub.originator_id)
                    .maybeSingle();
                if (orig?.phone) {
                    const { data, error } = await supabaseAdmin.functions.invoke('send-whatsapp', {
                        body: { phone: soDigitos(orig.phone), text: textoOriginador(sub.name) }
                    });
                    if (error || data?.error) throw error ?? new Error(String(data.error));
                    originadorAvisado = true;
                }
            } catch (e) {
                console.error('onboarding-finalizar: originador', e);
                avisos.push('Originador nao avisado.');
            }
        }

        // 11. Historico (e fonte do link para reenvios)
        await supabaseAdmin.from('crm_history').insert({
            entity_type: 'subscriber',
            entity_id: subscriber_id,
            content: procuracaoLink
                ? 'Ades\u00e3o p\u00fablica conclu\u00edda: conta criada; contrato e procura\u00e7\u00e3o enviados para assinatura.'
                : procuracaoErro
                    ? `Ades\u00e3o p\u00fablica conclu\u00edda: conta criada e contrato enviado; procura\u00e7\u00e3o N\u00c3O criada (${procuracaoErro}).`
                    : 'Ades\u00e3o p\u00fablica conclu\u00edda: conta criada e contrato enviado para assinatura.',
            metadata: {
                autentique_doc_id: autentique!.documentId,
                signature_link: linkFinal,
                contrato_url: contratoUrl,
                contrato_url_curta: termosCurta,
                procuracao_separada: procuracaoSeparada,
                procuracao_document_name: procuracaoLink ? nomeArquivoProc : null,
                procuracao_autentique_doc_id: procuracaoDocId,
                procuracao_url: procuracaoLink,
                procuracao_erro: procuracaoErro,
                conta_criada: !!userId,
                envio,
                originador_avisado: originadorAvisado,
                avisos
            }
        });

        return json(resposta({
            success: true,
            subscriber_id,
            user_id: userId,
            provedor: autentique?.provedor ?? 'autentique',
            assinaturas: listaAssinaturas(linkAssinatura, procuracaoDireto),
            signature_link: linkFinal,
            procuracao_link: procuracaoLink,
            contrato_url: contratoUrl,
            contrato_url_curta: termosCurta,
            reenviado: false,
            avisos
        }));

    } catch (error) {
        console.error('onboarding-finalizar:', msg(error), error);
        return json({
            error: 'N\u00e3o foi poss\u00edvel concluir a ades\u00e3o agora. Tente novamente em instantes.',
            avisos
        }, 500);
    }
})
