/**
 * Rede do originador (dono, 02/12/2026).
 *
 *   Líder      → parceiros da equipe (originators_v2.lider_id = Líder), cada
 *                um com as próprias indicações num dropdown.
 *   Não Líder  → as próprias indicações.
 *
 * Indicação = assinante com originator_id = parceiro, mais o lead com o mesmo
 * originator_id que ainda não virou assinante (subscribers.lead_id).
 */

const ROTULO_STATUS = {
    sem_interacao: 'Sem interação', indicado: 'Indicado', qualificando: 'Qualificando', simulacao: 'Simulação',
    negociacao: 'Negociação', reuniao_agendada: 'Reunião agendada', contrato_enviado: 'Contrato enviado',
    ativacao: 'Ativação', contrato_assinado: 'Contrato assinado', ativo: 'Ativo', ativo_inadimplente: 'Ativo inadimplente',
    pago: 'Pago', transferido: 'Transferido', cancelado: 'Cancelado', cancelado_inadimplente: 'Cancelado inadimplente',
    negocio_perdido: 'Negócio perdido',
};

export const rotuloStatusIndicacao = (s) => ROTULO_STATUS[s] || (s ? String(s).replace(/_/g, ' ') : '—');

/** Tom do selo: verde = ativo, vermelho = perdido/cancelado, âmbar = o resto. */
export const tomStatusIndicacao = (s) => {
    if (['ativo', 'pago', 'contrato_assinado'].includes(s)) return 'ok';
    if (['cancelado', 'cancelado_inadimplente', 'negocio_perdido', 'ativo_inadimplente'].includes(s)) return 'ruim';
    return 'meio';
};

/** Junta assinantes e leads em indicações, sem repetir o lead que já virou assinante. */
export const montarIndicacoes = (assinantes = [], leads = []) => {
    const leadsConvertidos = new Set(assinantes.map((a) => a.lead_id).filter(Boolean));
    const itens = [
        ...assinantes.map((a) => ({
            id: `s-${a.id}`, tipo: 'Assinante', originadorId: a.originator_id, nome: a.name || 'Sem nome',
            status: a.status || null, email: a.email || '', telefone: a.phone || '', criadoEm: a.created_at || null,
        })),
        ...leads.filter((l) => !leadsConvertidos.has(l.id)).map((l) => ({
            id: `l-${l.id}`, tipo: 'Lead', originadorId: l.originator_id, nome: l.name || 'Sem nome',
            status: l.status || null, email: l.email || '', telefone: l.phone || '', criadoEm: l.created_at || null,
        })),
    ];
    return itens.sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')));
};

/** Indicações por originador: Map id → lista. */
export const indicacoesPorOriginador = (indicacoes = []) => {
    const m = new Map();
    indicacoes.forEach((i) => {
        if (!m.has(i.originadorId)) m.set(i.originadorId, []);
        m.get(i.originadorId).push(i);
    });
    return m;
};

/** Busca as indicações de uma lista de originadores (assinantes + leads). */
export const carregarIndicacoes = async (supabase, ids) => {
    const lista = [...new Set((ids || []).filter(Boolean))];
    if (!lista.length) return [];
    const [s, l] = await Promise.all([
        supabase.from('subscribers').select('id, name, status, email, phone, created_at, originator_id, lead_id').in('originator_id', lista),
        supabase.from('leads').select('id, name, status, email, phone, created_at, originator_id').in('originator_id', lista),
    ]);
    if (s.error) throw s.error;
    if (l.error) throw l.error;
    return montarIndicacoes(s.data || [], l.data || []);
};

export const ehLider = (o) => String(o?.cargo || '').toLowerCase() === 'lider';

/**
 * Lista por Líder: um grupo por Líder (cargo líder ou quem tem alguém na
 * equipe), com os parceiros dele, e o grupo "Sem Líder" no fim.
 * `casa(o)` filtra; o grupo aparece se o Líder ou alguém da equipe casar.
 */
export const agruparPorLider = (originadores = [], casa = () => true) => {
    const porId = new Map(originadores.map((o) => [o.id, o]));
    const equipe = new Map();
    originadores.forEach((o) => {
        const lid = o.lider_id && porId.has(o.lider_id) && o.lider_id !== o.id ? o.lider_id : null;
        if (!lid) return;
        if (!equipe.has(lid)) equipe.set(lid, []);
        equipe.get(lid).push(o);
    });
    const ordenar = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
    const lideres = originadores.filter((o) => ehLider(o) || equipe.has(o.id)).sort(ordenar);
    const idsLideres = new Set(lideres.map((o) => o.id));

    const grupos = lideres.map((lider) => {
        const membros = (equipe.get(lider.id) || []).slice().sort(ordenar);
        const liderCasa = casa(lider);
        const membrosCasam = membros.filter(casa);
        return { id: lider.id, lider, membros: liderCasa ? membros : membrosCasam, visivel: liderCasa || membrosCasam.length > 0, total: membros.length };
    }).filter((g) => g.visivel);

    const soltos = originadores
        .filter((o) => !idsLideres.has(o.id) && !(o.lider_id && porId.has(o.lider_id) && o.lider_id !== o.id))
        .filter(casa)
        .sort(ordenar);
    if (soltos.length) grupos.push({ id: 'sem-lider', lider: null, membros: soltos, visivel: true, total: soltos.length });
    return grupos;
};

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Líderes que casam com o texto digitado (nome ou e-mail). */
export const filtrarLideres = (lideres = [], termo = '', limite = 8) => {
    const t = semAcento(termo).trim();
    const lista = t ? lideres.filter((l) => semAcento(l.name).includes(t) || semAcento(l.email).includes(t)) : lideres;
    return lista.slice(0, limite);
};
