import { supabase } from './supabase';
import { escolherRepresentante } from './representanteLegal';

/**
 * Senha de portal de concessionária.
 *
 * A senha nunca vai na linha da entidade: quem a guarda é o Vault, e a linha
 * fica só com a referência ao segredo. Antes disso ela morava em texto puro
 * dentro de portal_credentials, e a policy da tabela é "tudo liberado para
 * usuário logado" — ou seja, qualquer pessoa com acesso ao CRM lia a senha
 * de todos os titulares pela API.
 *
 * Só o service_role consegue LER de volta (é o robô que precisa dela). A tela
 * escreve e nunca mais vê o valor. String vazia apaga a senha guardada.
 */
export const salvarSenhaPortal = async (entidade, id, senha) => {
    const { error } = await supabase.rpc('fn_set_portal_password', {
        p_entidade: entidade,
        p_id: id,
        p_senha: senha ?? '',
    });
    if (error) throw error;
};

/** Tira a senha do objeto de credenciais antes de gravar a linha. */
export const semSenha = (credenciais) => {
    const { password, ...resto } = credenciais || {};
    return resto;
};

/**
 * Busca endereço pelo CEP usando VIACEP
 */
export const fetchAddressByCep = async (cep) => {
    const cleanCep = cep.replace(/\D/g, '');
    if (cleanCep.length !== 8) throw new Error('CEP inválido');
    const response = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
    const data = await response.json();
    if (data.erro) throw new Error('CEP não encontrado');
    return {
        rua: data.logradouro,
        bairro: data.bairro,
        cidade: data.localidade,
        uf: data.uf,
        cep: data.cep,
        ibge: data.ibge
    };
};

/**
 * Busca dados do CPF/CNPJ usando API Gratis
 */
export const fetchCpfCnpjData = async (doc) => {
    const cleanDoc = doc.replace(/\D/g, '');
    const isCnpj = cleanDoc.length > 11;

    if (!isCnpj) {
        console.warn('Busca de CPF desabilitada temporariamente.');
        return { nome: '', doc: cleanDoc };
    } else {
        try {
            const response = await fetch(`https://publica.cnpj.ws/cnpj/${cleanDoc}`);
            if (!response.ok) throw new Error('Erro ao buscar CNPJ');
            const data = await response.json();
            const est = data.estabelecimento || {};
            const socio = data.socios && data.socios.length > 0 ? data.socios[0] : null;

            return {
                nome: data.razao_social,
                fantasia: est.nome_fantasia,
                doc: cleanDoc,
                email: est.email,
                telefone: est.ddd1 && est.telefone1 ? `(${est.ddd1}) ${est.telefone1}` : '',
                address: {
                    logradouro: est.logradouro,
                    numero: est.numero,
                    bairro: est.bairro,
                    cep: est.cep,
                    uf: est.estado?.sigla,
                    municipio: est.cidade?.nome,
                    cidade: est.cidade?.nome
                },
                legal_partner: socio ? { nome: socio.nome, cpf: socio.cpf_cnpj_socio } : { nome: '', cpf: '' },
                // Quem assina pela empresa: o socio-administrador (nao o primeiro da
                // lista). O CPF vem mascarado pela Receita, entao so a dica. O
                // `legal_partner` acima segue como estava: o cadastro de fornecedor o usa.
                representante: escolherRepresentante(data.socios),
                raw: data
            };
        } catch (error) {
            console.error('Erro CNPJ', error);
            throw error;
        }
    }
}

/**
 * Consulta nome e data de nascimento pelo CPF (Edge Function `consulta-cpf`,
 * CPFHub). Cada consulta paga custa credito e devolve dado pessoal, entao a
 * chave fica no servidor e quem chama deve validar o CPF ANTES (ver
 * `avaliarCpfDigitado` em ./consultaCpf).
 *
 * Nunca lanca: falha de rede ou da funcao volta como `{ ok: false }` e o
 * formulario segue utilizavel com preenchimento manual. Quem nao e da equipe
 * recebe so o nome; a data de nascimento fica no servidor.
 */
export const consultarCpf = async (cpf) => {
    const indisponivel = {
        ok: false,
        motivo: 'indisponivel',
        mensagem: 'A consulta do CPF está indisponível agora. Preencha os dados manualmente.'
    };
    try {
        const { data, error } = await supabase.functions.invoke('consulta-cpf', { body: { cpf } });
        if (error || !data) return indisponivel;
        return data;
    } catch (e) {
        console.error('Erro ao consultar CPF:', e?.message);
        return indisponivel;
    }
};

/**
 * Helper unificado para chamadas de Edge Functions com tratamento de erro detalhado
 */
const callFunction = async (name, payload) => {
    const { data, error } = await supabase.functions.invoke(name, { body: payload });
    
    if (error) {
        let msg = error.message;
        // "Failed to send a request to the Edge Function" é o supabase-js
        // avisando que o fetch falhou antes de existir resposta. A causa real
        // (rede, bloqueio do navegador, requisição recusada) vem em `context`;
        // sem ela o erro na tela não diz o que aconteceu nem se vale tentar
        // de novo.
        if (error.name === 'FunctionsFetchError' && error.context?.message) {
            const causa = error.context.name ? `${error.context.name}: ${error.context.message}` : error.context.message;
            msg = `${msg} — ${causa}`;
        }
        try {
            // Tenta extrair a mensagem de erro detalhada do corpo da resposta
            const body = await error.context?.json();
            if (body && (body.error || body.message)) {
                msg = body.error || body.message;
            }
        } catch (e) {
            // Se não for JSON, mantém a mensagem original do Supabase
        }
        throw new Error(msg);
    }
    
    if (data?.error) throw new Error(data.error);
    return data;
};

export const manageAsaasCustomer = async (data) => {
    return callFunction('manage-asaas-customer', data);
};

/**
 * Recalcula o valor do assinante no servidor e persiste.
 *
 * A tela continua fazendo a conta enquanto o usuário digita — é o que dá o
 * preview instantâneo — mas o número que FICA gravado vem daqui. Enquanto a
 * fórmula viveu só no React, nenhum processo de servidor sabia calcular o
 * valor, e as duas aritméticas podiam divergir sem ninguém perceber.
 *
 * Recusa faturas que já têm cobrança no Asaas: recalcular mudaria em silêncio
 * um valor que o assinante já recebeu como boleto.
 */
export const recalcularFatura = async (invoiceId) => {
    const { data, error } = await supabase.rpc('fn_calcular_fatura', {
        p_invoice_id: invoiceId,
        p_gravar: true,
    });
    if (error) throw error;
    return data?.[0] || null;
};

/**
 * Tarifa de referência da tabela Concessionária (Configurações -> Conta de
 * Energia -> Tarifas Concessionárias).
 *
 * Resolve por código IBGE quando a linha do município existe e, na falta,
 * por concessionária + UF. O fallback importa: a tabela do RN tem 143 dos
 * 167 municípios, e uma UC em município ausente ficava com tarifa zero para
 * sempre — sem como corrigir, porque o campo na tela é somente leitura.
 *
 * Devolve null quando não há referência cadastrada.
 */
export const buscarTarifaReferencia = async (concessionaria, uf = null, ibge = null) => {
    if (!concessionaria) return null;
    const { data, error } = await supabase.rpc('fn_tarifa_referencia', {
        p_concessionaria: concessionaria,
        p_uf: uf || null,
        p_ibge: ibge || null,
    });
    if (error) throw error;
    return data?.[0] || null;
};

export const fetchOfferData = async (ibge) => {
    const { data, error } = await supabase
        .from('Concessionaria')
        .select('*')
        .eq('"Cod. Ibge"', ibge)
        .single();
    if (error) return null;
    return data;
};

export const createAsaasCharge = async (id, type = 'invoice', extra = {}) => {
    const payload = type === 'invoice' ? { invoice_id: id, ...extra } : { subscriber_id: id, ...extra };
    const result = await callFunction('create-asaas-charge', payload);
    return comAvisoSemBoleto(result);
};

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Duas saídas da emissão não têm boleto (20261006a): o crédito de indicação
 * quitou o ciclo inteiro, ou o ciclo ficou abaixo do mínimo do Asaas e foi
 * adiado para o próximo. Quem chama confere `semBoleto` antes de mexer no
 * status da fatura ou notificar o cliente com um boleto que não existe.
 */
export function comAvisoSemBoleto(result) {
    if (result?.quitado_por_credito) {
        return { ...result, semBoleto: true, mensagem: 'Fatura quitada inteira pelo crédito de indicação. Nenhum boleto foi gerado.' };
    }
    if (result?.adiada) {
        return { ...result, semBoleto: true, mensagem: `Total de ${brl(result.valor)} abaixo do boleto mínimo (R$ 5,00). A cobrança vai junto na próxima fatura.` };
    }
    const abatido = Number(result?.credito?.aplicado || 0);
    return abatido > 0 ? { ...result, mensagem: `Crédito de indicação de ${brl(abatido)} abatido nesta cobrança.` } : result;
}

export async function cancelAsaasCharge(invoiceId, type = 'invoice') {
    return callFunction('cancel-asaas-charge', { invoice_id: invoiceId, type });
}

export async function updateAsaasCharge(invoiceId, value, dueDate) {
    return callFunction('update-asaas-charge', { invoice_id: invoiceId, value, dueDate });
}

export const sendWhatsapp = async (phone, text, mediaUrl = null, mediaBase64 = null, fileName = null, instanceName = null) => {
    return callFunction('send-whatsapp', {
        phone: phone ? phone.replace(/\D/g, '') : '',
        text,
        mediaUrl,
        mediaBase64,
        fileName,
        instanceName
    });
};

/**
 * Mensagem do embaixador (papel originator) ao proprio lead, por modelo.
 * O texto e o telefone sao resolvidos no servidor (Edge Function
 * lead-mensagem); aqui so vai o id do lead e a chave do modelo.
 */
export const sendLeadMensagem = async (leadId, modelo) => {
    return callFunction('lead-mensagem', { lead_id: leadId, modelo });
};

/**
 * PDF da fatura do assinante, desenhado no servidor (Edge Function fatura-pdf):
 * é o mesmo arquivo que o robô de envio manda. Devolve o Blob com `fatura`, que
 * diz o que o PDF cobra: a UC de uma consolidada devolve a consolidada inteira.
 */
export const gerarFaturaPdf = async (id, tipo = 'individual') => {
    const { data, error, response } = await supabase.functions.invoke('fatura-pdf', { body: { tipo, id } });
    if (error) {
        const corpo = await error.context?.json?.().catch(() => null);
        throw new Error(corpo?.error || error.message);
    }
    const blob = new Blob([data], { type: 'application/pdf' });
    blob.fatura = JSON.parse(response?.headers.get('x-fatura') || 'null');
    return blob;
};

export const nomeArquivoFatura = (nome, mesReferencia, uc = '') => {
    const limpo = String(nome || 'Fatura').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_').replace(/[^\w]/g, '');
    const mes = String(mesReferencia || '').slice(0, 7).split('-').reverse().join('_');
    return `Fatura_${[limpo, uc, mes].filter(Boolean).join('_')}.pdf`;
};

export const baixarBlob = (blob, nome) => {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
};

export const parseInvoice = async (pdfBase64) => {
    return callFunction('parse-invoice', { pdfBase64 });
};

export const sendInvoiceEmail = async (to, subject, html = null, attachments = [], variables = null) => {
    return callFunction('send-email', { to, subject, html, attachments, variables });
};

export const createAutentiqueDocument = async (payload) => {
    return callFunction('create-autentique-document', payload);
};

/**
 * Cancela um contrato pendente na Autentique e marca a assinatura como
 * cancelada. Exige admin — a função recusa a chave anônima.
 */
export const cancelAutentiqueDocument = async (signatureId) => {
    return callFunction('cancel-autentique-document', { signatureId });
};

export const shortenLink = async (url, keyword = null, title = null) => {
    return callFunction('yourls-shorten', { url, keyword, title });
};



/**
 * Helper unificado para enviar notificações de fatura (Email + WhatsApp)
 */
export const sendCombinedNotification = async ({
    recipientEmail,
    recipientPhone,
    subscriberName,
    dueDate,
    value,
    pdfBlob,
    fileName,
    subscriberId,
    ucId = null, // Novo: ID da UC para registro de histórico
    profileId,
    isConsolidated = false,
    // Id da fatura (ou do consolidado) que este PDF cobre. Sem ele a fatura
    // fica marcada como NAO enviada e o enviador autonomo a manda de novo --
    // ver o comentario em marcarComoEnviada.
    invoiceId = null
}) => {
    // O texto e a marcação seguem o que o PDF cobra, e não a linha clicada: a UC
    // de uma consolidada leva o PDF, o valor e o vencimento da consolidada.
    const cobrada = pdfBlob?.fatura;
    if (cobrada) {
        value = brl(cobrada.valor);
        dueDate = String(cobrada.vencimento).slice(0, 10).split('-').reverse().join('/');
        isConsolidated = cobrada.tipo === 'consolidada';
        invoiceId = cobrada.id;
    }
    const comCodigos = !['debito', 'link', 'pago'].includes(cobrada?.modo);

    try {
        const { data: configs } = await supabase
            .from('integrations_config')
            .select('*')
            .in('service_name', ['financial_api', 'evolution_api', 'resend_api']);

        const { data: branding } = await supabase
            .from('branding_settings')
            .select('company_name')
            .single();

        const companyName = branding?.company_name || 'B2W Energia';
        const asaasConfig = configs?.find(c => c.service_name === 'financial_api');
        const evolutionConfig = configs?.find(c => c.service_name === 'evolution_api');
        const resendConfig = configs?.find(c => c.service_name === 'resend_api');

        const isSandbox = asaasConfig?.environment === 'sandbox';
        
        let testPhone = '';
        if (evolutionConfig?.variables) {
            const vars = evolutionConfig.variables;
            testPhone = (typeof vars === 'object' && !Array.isArray(vars)) 
                ? vars.test_phone 
                : (Array.isArray(vars) ? vars.find(v => v.key === 'test_phone')?.value : '');
        }

        const targetPhone = isSandbox ? (testPhone || '5533999991234') : recipientPhone;
        const targetEmailForLog = isSandbox ? (resendConfig?.variables?.test_email || 'waldineygodoy@gmail.com') : recipientEmail;

        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(pdfBlob);
            reader.onerror = reject;
            reader.onloadend = async () => {
                const base64Data = reader.result.split(',')[1];
                const fullBase64 = reader.result;

                // E-mail em paralelo com WhatsApp
                const emailPromise = sendInvoiceEmail(
                    recipientEmail, 
                    'Sua fatura B2W Energia chegou!',
                    null,
                    [{ filename: fileName, content: base64Data }],
                    { nome: subscriberName, vencimento: dueDate, valor: value }
                ).catch(e => ({ error: e.message }));

                const waText = `Sua fatura da *${companyName}* chegou! ⚡⚡


Olá, *${subscriberName}*.


Sua fatura com vencimento em *${dueDate}* no valor de *${value}* já está disponível.


Segue em anexo o PDF completo${comCodigos ? ', com os códigos para pagar por Pix ou boleto' : ''}. 📄


Clique no link abaixo para acessar nosso portal e veja o quanto economizou esse mês.
https://apps.b2wenergia.com.br


*${companyName}* ☀️`;
                
                // Agora delegamos o upload para a Edge Function para evitar problemas de RLS no frontend
                const waPromise = targetPhone ? sendWhatsapp(
                    targetPhone,
                    waText,
                    null,       // No mediaUrl at first
                    fullBase64, // Send Base64, Edge Function will upload to Storage
                    fileName
                ).catch(e => ({ error: e.message })) : Promise.resolve({ skipped: true });

                const [emailRes, waRes] = await Promise.all([emailPromise, waPromise]);

                // ------------------------------------------------------------
                // Marca a fatura como entregue.
                //
                // Esta tela emite e envia no mesmo clique, e por anos foi o
                // unico caminho de entrega -- entao ninguem precisava anotar
                // que o envio aconteceu. Com o enviador autonomo isso mudou:
                // fatura sem `fatura_enviada_em` continua na fila dele, e o
                // robo manda um segundo PDF ao cliente no dia seguinte.
                //
                // Aconteceu de verdade em 01/09/2026 com as duas faturas da
                // Brigitte Caturano: reemitidas pela tela, enviadas na hora, e
                // ainda assim de pe na fila.
                //
                // So marca se algum canal saiu. Falha total mantem na fila,
                // que e onde a fatura deve estar.
                //
                // Os canais vao SEPARADOS. `fatura_enviada_em` continua
                // significando "algum canal saiu", que e do que a fila do
                // enviador depende -- mas ele nunca respondeu "o WhatsApp foi?".
                // Em 01/09/2026 a tela chegou a dizer "notificacao via WhatsApp
                // enviada" numa entrega em que so o e-mail tinha saido, porque o
                // carimbo unico nao distingue. `enviado_whatsapp_em` e
                // `enviado_email_em` passam a distinguir.
                const emailOk = !emailRes.error;
                const waOk = !waRes.error && !waRes.skipped;
                const algumCanalSaiu = emailOk || waOk;
                if (invoiceId && algumCanalSaiu) {
                    await supabase.rpc('fn_marcar_fatura_enviada', {
                        p_tipo: isConsolidated ? 'consolidada' : 'individual',
                        p_id: invoiceId,
                        p_invoice_ids: null,
                        p_erro: null,
                        p_whatsapp_ok: waOk,
                        p_whatsapp_erro: waOk ? null : (waRes.error || (waRes.skipped ? 'sem telefone' : null)),
                        p_email_ok: emailOk,
                        p_email_erro: emailOk ? null : emailRes.error
                    });
                }

                const historyPromises = [];
                
                // Registro no Assinante
                historyPromises.push(supabase.from('crm_history').insert({
                    entity_type: 'subscriber',
                    entity_id: subscriberId,
                    content: `Envio de Fatura: Email [${emailRes.error ? 'falhou' : 'enviado'}] | WhatsApp [${waRes.error ? 'falhou' : 'enviado'}]`,
                    metadata: {
                        email_status: emailRes.error ? 'error' : 'sent',
                        wa_status: waRes.error ? 'error' : (waRes.skipped ? 'skipped' : 'sent'),
                        recipient_email: targetEmailForLog,
                        recipient_phone: targetPhone,
                        sandbox: isSandbox,
                        error_details: { email: emailRes.error, wa: waRes.error }
                    },
                    created_by: profileId
                }));

                // Registro na UC (se fornecido)
                if (ucId) {
                    historyPromises.push(supabase.from('crm_history').insert({
                        entity_type: 'uc',
                        entity_id: ucId,
                        content: `Envio de Fatura Individual: Email [${emailRes.error ? 'falhou' : 'enviado'}] | WhatsApp [${waRes.error ? 'falhou' : 'enviado'}]`,
                        metadata: {
                            email_status: emailRes.error ? 'error' : 'sent',
                            wa_status: waRes.error ? 'error' : (waRes.skipped ? 'skipped' : 'sent'),
                            recipient_email: targetEmailForLog,
                            recipient_phone: targetPhone,
                            error_details: { email: emailRes.error, wa: waRes.error }
                        },
                        created_by: profileId
                    }));
                }

                await Promise.all(historyPromises);

                resolve({ emailRes, waRes, isSandbox, targetEmailForLog, targetPhone });
            };
        });
    } catch (error) {
        console.error('Error in sendCombinedNotification:', error);
        throw error;
    }
};
