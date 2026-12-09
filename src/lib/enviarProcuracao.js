import { supabase } from './supabase';
import { createAutentiqueDocument, shortenLink, sendWhatsapp } from './api';
import { textoLinkProcuracaoCrm } from './contratoLink';
import { ASSINATURA_Y_PROCURACAO, paginasProcuracao } from './procuracaoAssinante';

/**
 * Envio da Procuração sozinha, sem Contrato de Adesão.
 *
 * Caso de uso: o titular da conta de uma UG que não é assinante dela — o
 * fornecedor dono da usina. Ele precisa autorizar a Associação a
 * representá-lo na distribuidora (cadastro do rateio), mas não assina o
 * termo de adesão. Serve ao modal do assinante e à aba Contrato da UG.
 *
 * O documento fica em nome do cadastro do titular (signer_type
 * 'subscriber'), então aparece no histórico de assinaturas dele.
 */

export const resumoEnvio = (envio) => `WhatsApp: ${envio.whatsapp} · E-mail: ${envio.email}`;

export const algumCanalFalhou = (envio) =>
    String(envio.whatsapp).startsWith('falhou') || String(envio.email).startsWith('falhou');

/** WhatsApp e e-mail, cada canal por conta própria; devolve o resultado de cada um. */
async function enviarLink(pessoa, texto, assunto) {
    const resultado = { whatsapp: null, email: null };

    if (!pessoa.phone) {
        resultado.whatsapp = 'não enviado (sem telefone cadastrado)';
    } else {
        try {
            let instanceName = 'default';
            const { data: config } = await supabase
                .from('integrations_config')
                .select('variables')
                .eq('service_name', 'evolution_api')
                .single();
            if (config?.variables?.instance_name) instanceName = config.variables.instance_name;
            await sendWhatsapp(pessoa.phone.replace(/\D/g, ''), texto, null, null, null, instanceName);
            resultado.whatsapp = 'enviado';
        } catch (e) {
            console.error('Procuração — WhatsApp:', e);
            resultado.whatsapp = `falhou: ${e.message}`;
        }
    }

    if (!pessoa.email) {
        resultado.email = 'não enviado (sem e-mail cadastrado)';
    } else {
        try {
            const { error } = await supabase.functions.invoke('send-email', {
                body: { to: pessoa.email, subject: assunto, text: texto }
            });
            if (error) throw error;
            resultado.email = 'enviado';
        } catch (e) {
            console.error('Procuração — e-mail:', e);
            resultado.email = `falhou: ${e.message}`;
        }
    }

    return resultado;
}

/**
 * Sobe a procuração à Autentique, encurta o link, envia ao titular e
 * registra no histórico dele.
 *
 * @param {object}   args
 * @param {object}   args.titular    cadastro (subscribers) de quem assina
 * @param {object[]} args.ucs        UCs impressas na procuração (define as folhas)
 * @param {string}   args.pdfBase64  PDF já capturado (gerarPdfProcuracaoBase64)
 * @param {string}   [args.criadoPor] id do perfil, para o histórico
 * @returns {Promise<{ link: string, documentId: string, fileName: string, envio: object }>}
 */
export async function enviarProcuracao({ titular, ucs, pdfBase64, criadoPor = null }) {
    const carimbo = Date.now();
    const fileName = `Procuracao_${String(titular.name).replace(/\s+/g, '_')}_${carimbo}.pdf`;

    const result = await createAutentiqueDocument({
        documentName: fileName,
        fileBase64: pdfBase64,
        signers: [{
            name: titular.name,
            action: 'SIGN',
            positions: [{ x: 50, y: ASSINATURA_Y_PROCURACAO, z: paginasProcuracao(ucs) }]
        }],
        signerId: titular.id,
        signerType: 'subscriber'
    });
    if (result?.error) throw new Error(result.error);
    if (!result?.documentId) throw new Error('Falha ao criar documento na Autentique: ID não retornado');

    let link = result.url;
    try {
        const curto = await shortenLink(
            result.url,
            `procuracao-${titular.id.substring(0, 5)}-${carimbo.toString().slice(-4)}`,
            `Procuração - ${titular.name}`
        );
        if (curto?.success && curto.shortUrl) link = curto.shortUrl;
    } catch (e) {
        console.warn('Falha ao encurtar link da procuração:', e);
    }

    const { error: tipoErr } = await supabase
        .from('signatures')
        .update({ short_url: link, document_type: 'procuracao' })
        .eq('autentique_doc_id', result.documentId);
    if (tipoErr) console.error('Falha ao carimbar procuracao em signatures:', tipoErr);

    const envio = await enviarLink(titular, textoLinkProcuracaoCrm(titular.name, link), 'Procuração - B2W Energia');

    const { error: histErr } = await supabase.from('crm_history').insert({
        entity_type: 'subscriber',
        entity_id: titular.id,
        content: `Procuração enviada para assinatura (sem Contrato de Adesão: titular de UG). ${resumoEnvio(envio)}`,
        metadata: {
            procuracao_document_name: fileName,
            procuracao_autentique_doc_id: result.documentId,
            procuracao_url: link,
            ucs: ucs.map(u => u.numero_uc),
            envio
        },
        created_by: criadoPor
    });
    if (histErr) console.error('Falha ao registrar a procuração no histórico:', histErr);

    return { link, documentId: result.documentId, fileName, envio };
}
