/**
 * Cancela o QR Code de quem pagou a fatura pelo boleto.
 *
 * O perigo é o inverso: cancelar a autorização de quem acabou de pagar o QR e
 * cujo aviso ainda não chegou. Por isso, antes, pergunta à Asaas.
 */
export async function cancelarQrs({ asaas, rpc, lista }) {
    const feitos = []
    for (const a of lista) {
        try {
            const r = await asaas('GET', `/payments?pixQrCodeId=${encodeURIComponent(a.conciliacao_id)}`)
            // Confere o id: se o filtro fosse ignorado, viriam cobranças de outros.
            if ((r.data || []).some((p) => p.pixQrCodeId === a.conciliacao_id)) {
                feitos.push({ id: a.id, situacao: 'qr_pago' })
                continue
            }
            const caminho = `/pix/automatic/authorizations/${encodeURIComponent(a.asaas_authorization_id)}`
            const atual = await asaas('GET', caminho)
            const cancelar = atual.status === 'CREATED'
            if (cancelar) await asaas('DELETE', caminho)
            await rpc('fn_pix_automatico_aplicar_status', {
                p_asaas_authorization_id: a.asaas_authorization_id,
                p_status: cancelar ? 'CANCELLED' : atual.status,
                p_motivo: cancelar ? 'fatura já quitada; QR Code cancelado' : atual.cancellationReason ?? null,
            })
            feitos.push({ id: a.id, situacao: cancelar ? 'cancelado' : atual.status })
        } catch (e) {
            // A rotina diária tenta de novo.
            feitos.push({ id: a.id, situacao: 'erro', motivo: e.message })
        }
    }
    return feitos
}
