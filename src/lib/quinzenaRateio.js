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
