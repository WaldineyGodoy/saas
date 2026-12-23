import { supabase } from './supabase';
import { dinheiro, competenciaLegivel } from './rateioArrendamento';

/**
 * O motivo real, e não "Edge Function returned a non-2xx status code".
 *
 * Quando a função responde 4xx, o supabase-js entrega um FunctionsHttpError
 * cuja mensagem só diz que houve erro; o que aconteceu está no corpo da
 * resposta, pendurado em `error.context`. Sem ler esse corpo, a recusa do
 * Asaas — chave inexistente, saldo insuficiente, transferência sem token
 * configurado — chega ao operador como uma frase que não ajuda em nada.
 */
export async function motivoDaFalha(error, data) {
    let bruto = null;

    if (data?.error) {
        bruto = data.error;
    } else {
        try {
            const corpo = await error?.context?.json?.();
            bruto = corpo?.error || corpo?.message || null;
        } catch {
            try {
                const texto = await error?.context?.text?.();
                if (texto) bruto = texto.slice(0, 400);
            } catch { /* sem corpo legível: fica a mensagem original */ }
        }
    }

    return traduzir(bruto || error?.message || 'falha desconhecida');
}

/**
 * Duas recusas previsíveis merecem uma frase que diga o que fazer.
 *
 * O Asaas recusa com 409 qualquer transferência idêntica a outra dos últimos
 * 15 minutos, e a mensagem crua cita um identificador que não diz nada a quem
 * está pagando. Duas competências do mesmo arrendante são idênticas para ele:
 * mesma chave, mesmo valor. A descrição, que para nós separa os meses, ele
 * não compara.
 */
function traduzir(mensagem) {
    const m = String(mensagem);

    if (/j[áa]\s+solicitad/i.test(m)) {
        return 'O Asaas recusou por duplicidade: ele bloqueia toda transferência idêntica a outra '
             + 'dos últimos 15 minutos, e duas competências do mesmo arrendante são idênticas para ele '
             + '(mesma chave, mesmo valor). Espere 15 minutos desde o repasse anterior desta pessoa e '
             + 'tente de novo. Nada foi enviado agora.';
    }

    if (/bloqueio de seguran/i.test(m)) {
        return 'Nossa própria trava antifraude barrou: já houve um repasse a este beneficiário nos '
             + 'últimos 2 minutos. Espere e tente de novo. Nada foi enviado agora.';
    }

    return m;
}

/**
 * Paga pelo Asaas o boleto de um repasse de arrendamento. Usado pela lista de
 * boletos da área e pela fila de repasses. Devolve se algo mudou no banco.
 *
 * `obterRepasseId` só roda DEPOIS da confirmação: é ele que reconhece a
 * competência na pré-operação, e desistir não pode deixar obrigação lançada.
 */
export async function pagarBoletoRepasse({ linhaDigitavel, valor, competencia, vencimento, nome, obterRepasseId, showAlert, showConfirm }) {
    const linha = String(linhaDigitavel || '').trim();
    if (!linha) {
        showAlert('Cole a linha digitável do boleto desta competência.', 'warning');
        return false;
    }

    // A linha digitável carrega o valor dentro dela: boleto do mês errado ou de
    // outro credor para aqui, antes do Asaas.
    const { data: v, error: ve } = await supabase.rpc('fn_validar_linha_digitavel', {
        p_linha: linha, p_valor: Number(valor), p_vencimento: vencimento
    });
    if (ve) { showAlert('Erro ao conferir o boleto: ' + ve.message, 'error'); return false; }
    const divergencias = v?.divergencias || [];
    if (!v?.ok) { showAlert('Boleto recusado:\n\n' + divergencias.join('\n'), 'error'); return false; }

    const ok = await showConfirm(
        (divergencias.length ? divergencias.join('\n') + '\n\n' : '')
        + `Pagar pelo Asaas ${dinheiro(valor)} a ${nome}, competência ${competenciaLegivel(competencia)}?`,
        divergencias.length ? 'Divergência no boleto' : 'Confirmar pagamento'
    );
    if (!ok) return false;

    let id = null;
    const marcar = async (status, extra = {}) => {
        const { error } = await supabase.from('arrendamento_pagamentos').update({ status, ...extra }).eq('id', id);
        if (error) throw error;
    };

    try {
        id = await obterRepasseId();
        await marcar('enfileirado', { linha_digitavel: linha });
        const { data, error } = await supabase.functions.invoke('pay-asaas-bill', {
            body: {
                identification: linha,
                value: Number(valor),
                description: `Arrendamento ${competenciaLegivel(competencia)}`,
                dueDate: vencimento
            }
        });
        if (error || data?.success === false) throw new Error(await motivoDaFalha(error, data));

        // O Asaas aceita o boleto e paga depois. A baixa vem do webhook, com os
        // juros e a multa que ele cobrou; o identificador é o elo entre os dois.
        // Falha ao gravá-lo não é falha do pagamento: a linha digitável também acha.
        // Sem tocar no status: se o aviso de pago chegou antes, não se desfaz.
        if (data?.data?.id) {
            await supabase.from('arrendamento_pagamentos').update({ asaas_bill_id: data.data.id }).eq('id', id);
        }
        showAlert(
            `Boleto de ${dinheiro(valor)} enviado ao Asaas. Autorize por lá se ele pedir. `
            + 'Quando o pagamento sair, o status muda sozinho para Pago.', 'info');
    } catch (e) {
        if (id) { try { await marcar('falhou', { observacoes: e.message }); } catch { /* o alerta abaixo já reporta */ } }
        showAlert('Falha no pagamento do boleto: ' + e.message, 'error');
    }
    return Boolean(id);
}

const RESUMO = {
    pago: (r) => `${dinheiro(r.valor)} pago${Number(r.encargos) ? `, mais ${dinheiro(r.encargos)} de juros e multa` : ''}.`,
    ja_pago: () => 'Já estava pago.',
    pendente: () => 'Ainda em processamento no Asaas.',
    falhou: () => 'O Asaas não concluiu o pagamento. O boleto voltou para a lista de abertos.',
    divergente: (r) => `Pago com ${dinheiro(r.valor)}, valor distante do aluguel. Baixa não lançada: confira.`,
    nao_encontrado: () => 'Não encontrado nos últimos pagamentos do Asaas.',
    erro: (r) => `Erro: ${r.erro}`
};

/** Confere no Asaas todos os boletos de arrendamento enviados e ainda sem baixa. */
export async function conferirBoletosNoAsaas(showAlert) {
    const { data, error } = await supabase.functions.invoke('conciliar-boletos-asaas', { body: {} });
    if (error || data?.error) {
        showAlert('Não foi possível conferir no Asaas: ' + await motivoDaFalha(error, data), 'error');
        return false;
    }
    const linhas = (data?.resultados || []).map(r => RESUMO[r.resultado]?.(r) || 'Sem alteração.');
    showAlert(linhas.length ? linhas.join('\n') : 'Nenhum boleto aguardando confirmação.', 'info', 'Conferência no Asaas');
    return true;
}
