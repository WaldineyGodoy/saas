/**
 * Troca o boleto de uma consolidada pela cobrança do Pix Automático.
 *
 * Regra que manda em tudo: em nenhum momento o assinante pode ficar com duas
 * cobranças que se paguem sozinhas, nem sem nenhuma. Se algo falha, o boleto
 * continua valendo e a cobrança Pix é desfeita.
 *
 * `asaas(metodo, caminho, corpo?)` lança em erro; `rpc(nome, args)` idem.
 */
export const referenciaDaTroca = (consolidadaId) => `PIXAUTO-${consolidadaId}`

const mesmoValor = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01

export async function trocarBoletoPorPix({ asaas, rpc, item }) {
    const boleto = await asaas('GET', `/payments/${item.payment_atual}`)
    if (boleto.deleted || boleto.status !== 'PENDING') return { ok: false, motivo: `boleto está ${boleto.deleted ? 'excluído' : boleto.status}` }
    if (!mesmoValor(boleto.value, item.valor) || boleto.dueDate !== item.vencimento) {
        return { ok: false, motivo: 'boleto diverge da fatura em valor ou vencimento' }
    }

    // Uma execução que caiu no meio pode ter deixado a cobrança criada: reaproveita.
    const referencia = referenciaDaTroca(item.consolidated_invoice_id)
    const antigas = await asaas('GET', `/payments?externalReference=${encodeURIComponent(referencia)}`)
    let pix = (antigas.data || []).find((p) => !p.deleted && p.status === 'PENDING')
    if (pix && (!mesmoValor(pix.value, item.valor) || pix.dueDate !== item.vencimento)) {
        await asaas('DELETE', `/payments/${pix.id}`)
        pix = null
    }
    if (!pix) {
        pix = await asaas('POST', '/payments', {
            customer: item.asaas_customer_id, billingType: 'PIX', value: Number(item.valor), dueDate: item.vencimento,
            description: 'Fatura B2W Energia - Pix Automático', externalReference: referencia,
            pixAutomaticAuthorizationId: item.asaas_authorization_id,
        })
    }

    const descartarPix = async (motivo) => {
        try {
            await asaas('DELETE', `/payments/${pix.id}`)
            return { ok: false, motivo }
        } catch (e) {
            return { ok: false, grave: true, pix: pix.id, motivo: `${motivo}; a cobrança Pix ficou ativa junto com o boleto: ${e.message}` }
        }
    }

    let troca
    try {
        troca = await rpc('fn_pix_automatico_trocar', {
            p_autorizacao: item.autorizacao_id, p_consolidada: item.consolidated_invoice_id,
            p_payment_novo: pix.id, p_url: pix.invoiceUrl ?? null, p_tipo: 'recorrente',
        })
    } catch (e) {
        // Sem saber se gravou, desfaz: destrocar não faz nada se não houve troca.
        await rpc('fn_pix_automatico_destrocar', { p_payment_novo: pix.id })
        return await descartarPix(`gravação da troca falhou: ${e.message}`)
    }
    if (!troca?.trocada) return await descartarPix(`troca recusada: ${troca?.motivo}`)

    // Só agora o boleto sai: o evento de exclusão dele já não encontra a fatura.
    try {
        await asaas('DELETE', `/payments/${item.payment_atual}`)
    } catch (e) {
        const agora = await asaas('GET', `/payments/${item.payment_atual}`).catch(() => null)
        if (!agora?.deleted) {
            const voltou = await rpc('fn_pix_automatico_destrocar', { p_payment_novo: pix.id })
            if (!voltou) return { ok: false, grave: true, pix: pix.id, motivo: `boleto não cancelou e a troca não voltou: ${e.message}` }
            const fim = await descartarPix(`boleto não pôde ser cancelado (${agora?.status || e.message})`)
            // Boleto pago no meio da troca: o aviso dele pode ter se perdido.
            return agora && agora.status !== 'PENDING' ? { ...fim, grave: true, boletoStatus: agora.status } : fim
        }
    }
    return { ok: true, payment: pix.id }
}
