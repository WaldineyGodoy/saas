/**
 * Saldo de energia da UC (crédito acumulado na distribuidora): `invoices.saldo_kwh`, lido
 * da conta de energia de cada mês. O saldo atual é o da conta mais recente que o trouxe.
 * A conta da UG entra mesmo com a fatura cancelada (UG não cobra assinante).
 */

/** Linhas de invoices → { ucId: [{ mes: 'AAAA-MM', kwh }] }, da conta mais recente para a mais antiga. */
export function agruparSaldos(linhas = []) {
    const porUc = {};
    (linhas || []).forEach((r) => {
        const kwh = Number(r?.saldo_kwh);
        if (r?.saldo_kwh === null || r?.saldo_kwh === undefined || r.saldo_kwh === '' || !Number.isFinite(kwh) || !r.mes_referencia) return;
        (porUc[r.uc_id] ||= []).push({ mes: String(r.mes_referencia).slice(0, 7), kwh });
    });
    Object.values(porUc).forEach((l) => l.sort((x, y) => y.mes.localeCompare(x.mes)));
    return porUc;
}

/** { ucId: kWh } do saldo atual, para os cálculos. */
export const saldosAtuais = (porUc = {}) =>
    Object.fromEntries(Object.entries(porUc).filter(([, l]) => l.length).map(([id, l]) => [id, l[0].kwh]));

/** '2026-12' → 'dez/2026'. */
export function rotuloMes(mes) {
    const [ano, m] = String(mes || '').split('-').map(Number);
    if (!ano || !(m >= 1 && m <= 12)) return '';
    return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1]}/${ano}`;
}

/** Busca o histórico de saldo das UCs. `desde` ('AAAA-MM-DD') limita as contas lidas. */
export async function carregarSaldos(supabase, ucIds = [], desde = null) {
    if (!ucIds.length) return {};
    let q = supabase.from('invoices').select('uc_id, mes_referencia, saldo_kwh').in('uc_id', ucIds).not('saldo_kwh', 'is', null);
    if (desde) q = q.gte('mes_referencia', desde);
    const { data, error } = await q.order('mes_referencia', { ascending: false });
    if (error) throw error;
    return agruparSaldos(data);
}
