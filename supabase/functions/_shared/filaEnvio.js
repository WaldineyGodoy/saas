/**
 * Fila de envio da lista de rateio ao portal: ordem e quando vale pedir o login.
 * Usada pela tela Lista de Rateio e pela Edge Function rateio-envio.
 */
const DIA = 86400000;
const diasEntre = (a, b) => Math.floor((b.getTime() - a.getTime()) / DIA);

/** Prazo da estratégia da UC saldo; só vale quando a lista gerada é a dela. */
export function prazoPorUsina(estrategias) {
    return Object.fromEntries((estrategias || [])
        .filter(({ e }) => e?.situacao === 'ajustar' && e.passos?.gerar && e.envioAte)
        .map(({ usina, e }) => [usina.id, e.envioAte]));
}

/** Solicitação já aberta primeiro, depois a que vence antes, depois a mais antiga. */
export function ordenarFila(itens, prazos = {}) {
    return (itens || [])
        .map((i) => ({ ...i, envioAte: prazos[i.usina_id] || null }))
        .sort((a, b) => Number(Boolean(b.envio_protocolo)) - Number(Boolean(a.envio_protocolo))
            || (a.envioAte?.getTime() ?? Infinity) - (b.envioAte?.getTime() ?? Infinity) || 0
            || new Date(a.criada_em) - new Date(b.criada_em));
}

export const DIAS_CONSULTA = 7;
export const DIAS_CONSULTA_VENCIDA = 3;

/** Lista em processamento que já merece nova consulta: a cada 7 dias, ou 3 depois do prazo. */
export function consultaVencida(lista, agora = new Date()) {
    const ultima = lista.portal_ultima_consulta_em || lista.status_dates?.processando_at;
    if (!ultima) return true;
    const passou = lista.prazo_limite && new Date(`${lista.prazo_limite}T23:59:59-03:00`) < agora;
    return diasEntre(new Date(ultima), agora) >= (passou ? DIAS_CONSULTA_VENCIDA : DIAS_CONSULTA);
}
