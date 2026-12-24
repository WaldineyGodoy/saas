/** Regras puras do Pix Automático. JS para o vitest do front também testar. */

/**
 * Trava geral da produção, em código de propósito: nenhuma configuração do
 * painel cobra de verdade enquanto isto for false.
 */
export const PRODUCAO_LIBERADA = false

/**
 * A recorrência começa no dia 1º do mês seguinte à cobrança que o QR paga, para
 * o ciclo mensal coincidir com o mês do vencimento.
 */
export function inicioDaVigencia(vencimento, hoje) {
    const base = vencimento && vencimento > hoje ? vencimento : hoje
    const [ano, mes] = base.split('-').map(Number)
    return mes === 12 ? `${ano + 1}-01-01` : `${ano}-${String(mes + 1).padStart(2, '0')}-01`
}

/** Asaas limita contractId a 35 caracteres. */
export function idDoContrato(subscriberId, agora = Date.now()) {
    return `B2W-${String(subscriberId).replace(/-/g, '').slice(0, 12)}-${agora.toString(36)}`.slice(0, 35)
}

/** Sem configuração, ou com valor estranho, vale o sandbox: nunca cobra de verdade por engano. */
export function lerConfig(variables) {
    const c = variables?.pix_automatico || {}
    return {
        ambiente: c.ambiente === 'production' ? 'production' : 'sandbox',
        testadores: Array.isArray(c.testadores) ? c.testadores : [],
    }
}

/** Em sandbox, só a equipe e os assinantes de teste enxergam o recurso. */
export function disponivelPara({ interno, ambiente, testadores }, subscriberId) {
    return interno || ambiente === 'production' || testadores.includes(subscriberId)
}

/**
 * Faturas em aberto cujo boleto já virou débito, para o app não oferecer boleto.
 *
 * 'recusado' é tudo que não vai se pagar sozinho: ordem recusada ou cancelada
 * e também autorização encerrada, porque a Asaas pode não avisar da ordem.
 */
export function montarDebitos(trocas, ordens, faturas) {
    const ordem = new Map(ordens.map((o) => [o.asaas_payment_id, o.status]))
    return trocas.map((t) => {
        const c = t.consolidated_invoices
        const morto = t.pix_automatico_autorizacoes.status !== 'ACTIVE'
            || ['REFUSED', 'CANCELLED'].includes(ordem.get(t.payment_novo))
        return {
            consolidated_invoice_id: c.id,
            invoice_ids: faturas.filter((f) => f.consolidated_invoice_id === c.id).map((f) => f.id),
            vencimento: c.due_date, valor: Number(c.total_value),
            situacao: morto ? 'recusado' : 'agendado',
        }
    })
}
