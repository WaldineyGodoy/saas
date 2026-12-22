/**
 * Lista de rateio por quinzena (pedido do dono, 18/12/2026).
 *
 * A UC que conclui a troca de titularidade (ou é vinculada pelo robô) fica em
 * "Lista de Rateio" esperando o corte: todo dia 16 e no último dia do mês, um
 * único card por usina junta todas as UCs que estão esperando. "Processar lista
 * agora" antecipa o corte. A rotina do banco é fn_rateio_corte_quinzena; esta é
 * a mesma regra de data, só para mostrar nas telas.
 */

const ultimoDiaDoMes = (data) => new Date(data.getFullYear(), data.getMonth() + 1, 0).getDate();

export function ehDiaDeCorte(data = new Date()) {
    const dia = data.getDate();
    return dia === 16 || dia === ultimoDiaDoMes(data);
}

/** Data (meia-noite local) do próximo corte; hoje, se hoje é dia de corte. */
export function proximoCorte(data = new Date()) {
    const dia = data.getDate();
    const alvo = dia <= 16 ? 16 : ultimoDiaDoMes(data);
    return new Date(data.getFullYear(), data.getMonth(), alvo);
}

const ddmm = (dt) => `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;

export function textoProximoCorte(data = new Date()) {
    const corte = proximoCorte(data);
    return corte.getDate() === data.getDate()
        ? `Entra na lista de hoje (${ddmm(corte)})`
        : `Entra na lista de ${ddmm(corte)}`;
}

/** Selo do card "criada" que acumula UCs até o corte; null quando não se aplica. */
export function esperaDoCard(card) {
    if (card?.status !== 'criada' || !card.data_corte) return null;
    if (card.liberada_em) return { aguardando: false, texto: 'Pronta para envio' };
    const [, mes, dia] = card.data_corte.split('-');
    return { aguardando: true, texto: `Aguarda corte ${dia}/${mes}` };
}

/** Data em que o robô tenta de novo sozinho uma TT parada em dia de faturamento. */
export function novaTentativaEm(erro) {
    return /dia de faturamento.*a partir de (\d{2}\/\d{2}\/\d{4})/.exec(erro || '')?.[1] ?? null;
}
