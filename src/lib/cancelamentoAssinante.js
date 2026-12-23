// Cancelamento de assinante com UCs vinculadas (dono, 23/12/2026).
// Ao levar o assinante a "cancelado", a tela pergunta o que fazer com as UCs:
// cancelar (e soltar da usina) ou transferir a outro assinante.

const CANCELADOS = ['cancelado', 'cancelado_inadimplente'];

export function ehStatusCancelado(status) {
    return CANCELADOS.includes(status);
}

/** True quando a mudança de status é um cancelamento novo (não quem já estava cancelado). */
export function statusCancelaAssinante(anterior, novo) {
    return ehStatusCancelado(novo) && !ehStatusCancelado(anterior);
}

export async function buscarUCsAbertas(supabase, subscriberId) {
    const { data, error } = await supabase.rpc('fn_ucs_abertas_do_assinante', { p_subscriber_id: subscriberId });
    if (error) throw error;
    return data || [];
}

export async function cancelarUCsDoAssinante(supabase, subscriberId) {
    const { data, error } = await supabase.rpc('fn_cancelar_ucs_assinante', { p_subscriber_id: subscriberId });
    if (error) throw error;
    return data || {};
}

/**
 * Aviso depois de cancelar UC que estava numa usina: a concessionária só retira
 * a UC com uma nova lista de rateio, que o CRM gera/atualiza na usina.
 */
export function avisoListasAtualizadas(resultado) {
    const listas = resultado?.listas || [];
    if (!listas.length) return null;
    const linhas = listas.map(l => {
        if (l.situacao === 'pendente') return `${l.usina}: há lista em processamento na concessionária; a nova lista, sem a UC, sai quando ela fechar.`;
        const corte = l.corte ? l.corte.split('-').reverse().slice(0, 2).join('/') : null;
        return `${l.usina}: lista "Criada" atualizada sem a UC${corte ? `, segue no corte de ${corte}` : ''}.`;
    });
    return `A UC só deixa de receber créditos quando a concessionária receber a lista nova.\n${linhas.join('\n')}`;
}
