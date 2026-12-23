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

/** Texto do aviso quando alguma UC já estava numa lista enviada à concessionária. */
export function avisoListasEnviadas(resultado) {
    const lista = resultado?.listas_ja_enviadas || [];
    if (!lista.length) return null;
    const itens = lista.map(l => `${l.uc} (${l.usina})`).join(', ');
    return `UC já constava em lista de rateio enviada à concessionária: ${itens}. O CRM soltou a UC da usina, mas a retirada na concessionária precisa ser pedida por fora.`;
}
