// Dados exibidos nos cards de assinante (Kanban) e de UC (modal do assinante).

const STATUS_FORA = ['cancelado', 'cancelado_inadimplente', 'desconectado', 'desligado_por_tt'];

/** Soma da franquia (kWh) das UCs consumidoras vigentes do assinante. */
export function franquiaTotalKwh(ucs = []) {
    return ucs
        .filter(u => u.tipo_unidade !== 'geradora' && !STATUS_FORA.includes(u.status))
        .reduce((s, u) => s + (Number(u.franquia) || 0), 0);
}

/** Líder = superior do originador; sem superior, o próprio originador. */
export function liderDoAssinante(originatorId, perfis) {
    const orig = perfis?.get(originatorId);
    if (!orig) return null;
    const sup = orig.superior_id ? perfis.get(orig.superior_id) : null;
    return (sup || orig).name || null;
}

/** Próxima data de leitura a partir do dia do mês (dia_leitura). */
export function proximaLeitura(diaLeitura, hoje = new Date()) {
    const dia = Number(diaLeitura);
    if (!dia || dia < 1 || dia > 31) return null;
    const ultimo = (a, m) => new Date(a, m + 1, 0).getDate();
    let a = hoje.getFullYear(), m = hoje.getMonth();
    const hojeZero = new Date(a, m, hoje.getDate());
    let d = new Date(a, m, Math.min(dia, ultimo(a, m)));
    if (d < hojeZero) {
        m += 1;
        if (m > 11) { m = 0; a += 1; }
        d = new Date(a, m, Math.min(dia, ultimo(a, m)));
    }
    return d;
}

export function formatarDiaMes(d) {
    return d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}` : null;
}

/** Cor da etiqueta da concessionária (por marca, com tom neutro de reserva). */
export function corConcessionaria(nome = '') {
    const n = nome.toLowerCase();
    if (n.includes('cosern') || n.includes('neoenergia')) return { fg: '#0f5d8c', bg: '#e0f2fe', borda: '#bae6fd' };
    if (n.includes('energisa')) return { fg: '#b45309', bg: '#ffedd5', borda: '#fed7aa' };
    if (n.includes('cemig')) return { fg: '#15803d', bg: '#dcfce7', borda: '#bbf7d0' };
    if (n.includes('coelba')) return { fg: '#6d28d9', bg: '#ede9fe', borda: '#ddd6fe' };
    return { fg: '#475569', bg: '#f1f5f9', borda: '#e2e8f0' };
}
