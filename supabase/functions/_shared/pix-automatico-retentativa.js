/**
 * O que fazer com cada débito que ainda não foi pago.
 *
 * O banco do assinante já tenta de novo no próprio dia. Aqui são as tentativas
 * em outros dias: até 3, em 7 dias corridos do vencimento, pedidas até a
 * véspera e sempre com o mesmo valor (regra da Asaas).
 */
const MAXIMO = 3

/** Recusas que outro dia pode resolver. As demais (conta encerrada, CPF divergente…) não adianta insistir. */
const VALE_TENTAR = ['PAYMENT_OVERDUE', 'EXTERNAL_INSTITUTION_ERROR', 'SAME_INSTITUTION_ERROR', 'OTHER']

const diaBR = (iso) => String(iso).split('-').reverse().join('/')
const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const maisDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10)

export function decidirPendencia(p) {
    if (p.autorizacao_status !== 'ACTIVE') return { acao: 'falhou', motivo: 'autorização encerrada' }
    if (p.ordem_status === 'CANCELLED') return { acao: 'falhou', motivo: 'débito cancelado' }
    if (p.ordem_status === 'REFUSED') {
        if (!VALE_TENTAR.includes(p.ordem_motivo)) return { acao: 'falhou', motivo: p.ordem_motivo || 'recusado sem motivo' }
        // Nova tentativa só existe depois do vencimento.
        if (p.hoje < p.vencimento) return { acao: 'aguardar' }
        if (p.tentativas >= MAXIMO) return { acao: 'falhou', motivo: 'três novas tentativas recusadas' }
        if (!p.proxima_data) return { acao: 'falhou', motivo: 'prazo de 7 dias encerrado' }
        return { acao: 'retentar', data: p.proxima_data }
    }
    // Passou da data e a Asaas não disse nada: alguém precisa olhar.
    if (p.hoje > maisDias(p.ultima_data || p.vencimento, 2)) return { acao: 'conferir' }
    return { acao: 'aguardar' }
}

export function textoDoAviso(tipo, p) {
    const inicio = `Olá, *${p.nome}*.\n\n`
    const fim = '\n\n*B2W Energia*'
    const link = `\n${p.link}`
    if (tipo === 'boleto_substituido') {
        return `${inicio}Sua fatura de *${moeda(p.valor)}* entrou no débito automático: a gente debita no dia *${diaBR(p.vencimento)}*, na conta em que você autorizou o Pix Automático.\n\nO boleto que enviamos antes foi cancelado, não pague por ele. É só deixar saldo na conta nesse dia.${fim}`
    }
    if (tipo === 'retentativa') {
        return `${inicio}O débito automático da sua fatura de *${moeda(p.valor)}* não foi concluído. A gente tenta de novo no dia *${diaBR(p.data)}*: é só deixar saldo na conta.\n\nSe preferir pagar antes, use este link até a véspera:${link}${fim}`
    }
    return `${inicio}O débito automático da sua fatura de *${moeda(p.valor)}*, com vencimento em *${diaBR(p.vencimento)}*, não foi concluído e não vamos tentar de novo.\n\nPague por este link:${link}${fim}`
}

/**
 * `asaas` lança erro com `.status` HTTP. `db` traz as gravações:
 *   reservar(troca, numero, data) → id, ou null se outra execução já reservou
 *   concluir(id, situacao, erro), registrarOrdem(ordem), avisar(p, tipo, chave), historico(p, texto)
 */
export async function tratarPendencia({ asaas, db, p }) {
    const d = decidirPendencia(p)
    if (d.acao === 'aguardar') return d

    const falhou = async (motivo) => {
        // O histórico acompanha o aviso: um de cada, por mais vezes que rode.
        if (await db.avisar(p, 'falhou', 'falhou')) {
            await db.historico(p, `Débito automático não realizado (${motivo}). O assinante recebeu o link para pagar.`)
        }
        return { acao: 'falhou', motivo }
    }
    if (d.acao === 'falhou') return await falhou(d.motivo)

    if (d.acao === 'conferir') {
        if (await db.reservarAviso(p, 'conferir')) {
            await db.historico(p, 'ATENÇÃO: passou a data do débito automático e a Asaas não informou o resultado. Conferir a cobrança.')
        }
        return d
    }

    const id = await db.reservar(p.troca_id, p.tentativas + 1, d.data)
    if (!id) return { acao: 'aguardar', motivo: 'tentativa já reservada' }
    let ordem
    try {
        ordem = await asaas('POST', `/pix/automatic/paymentInstructions/${p.asaas_instruction_id}/retries`, { dueDate: d.data })
    } catch (e) {
        // 4xx é resposta da Asaas. Queda de rede não: a tentativa pode ter sido criada.
        if (e.status >= 400 && e.status < 500) {
            await db.concluir(id, 'recusada', e.message)
            return await falhou(e.message)
        }
        await db.concluir(id, 'enviando', e.message)
        await db.historico(p, `ATENÇÃO: não deu para confirmar a nova tentativa do débito automático em ${diaBR(d.data)}. Conferir na Asaas. ${e.message}`)
        return { acao: 'conferir', motivo: e.message }
    }
    await db.concluir(id, 'aceita', null)
    await db.registrarOrdem(ordem)
    await db.avisar({ ...p, data: d.data }, 'retentativa', `retentativa:${d.data}`)
    await db.historico(p, `Débito automático recusado (${p.ordem_motivo}). Nova tentativa em ${diaBR(d.data)}.`)
    return d
}
