/**
 * Funil dos Originadores no CRM (dono, 02/12/2026): Kanban com os convites
 * que os Líderes fazem no app (`convites_parceiro`) e os parceiros já
 * cadastrados (`originators_v2`). A coluna é derivada, nunca gravada.
 *
 *   convidado   convite pendente, pessoa ainda sem cadastro
 *   incompleto  parceiro sem CPF/CNPJ ou sem chave Pix (a comissão não paga)
 *   licenca     licença pendente (não paga) ou vencida
 *   ativo       licença ativa ou isenta
 *   encerrado   convite cancelado ou parceiro inativo
 *
 * Convite aceito não vira card: o parceiro que nasceu dele já está na lista
 * e ganha o selo "Convite do Líder".
 */

export const COLUNAS_FUNIL = [
    { id: 'convidado', rotulo: 'Convidado', cor: '#7c3aed' },
    { id: 'incompleto', rotulo: 'Cadastro incompleto', cor: '#d97706' },
    { id: 'licenca', rotulo: 'Licença pendente', cor: '#dc2626' },
    { id: 'ativo', rotulo: 'Ativo', cor: '#16a34a' },
    { id: 'encerrado', rotulo: 'Encerrado', cor: '#64748b' },
];

export const DIAS_CONVITE_PARADO = 30;

const digitos = (v) => String(v ?? '').replace(/\D/g, '');

/** Coluna de um parceiro já cadastrado. */
export const colunaDoOriginador = (o) => {
    if (o?.ativo === false) return 'encerrado';
    const doc = digitos(o?.cpf_cnpj);
    if (!(doc.length === 11 || doc.length === 14) || !String(o?.pix_key ?? '').trim()) return 'incompleto';
    const lic = o?.licenca_status || 'isenta';
    if (lic === 'pendente' || lic === 'vencida') return 'licenca';
    return 'ativo';
};

/** Coluna de um convite; null quando o convite já virou parceiro. */
export const colunaDoConvite = (c) => {
    if (c?.status === 'pendente') return 'convidado';
    if (c?.status === 'cancelado') return 'encerrado';
    return null;
};

/** Dias inteiros desde `iso` até `agora`. */
export const diasDesde = (iso, agora = new Date()) => {
    const t = new Date(iso).getTime();
    if (Number.isNaN(t)) return 0;
    return Math.max(0, Math.floor((agora.getTime() - t) / 86400000));
};

/**
 * Cards do Kanban: um por parceiro e um por convite pendente ou cancelado.
 * O nome do Líder vem da própria lista de originadores.
 */
export const montarCardsFunil = (originadores = [], convites = [], agora = new Date()) => {
    const nomePorId = new Map(originadores.map((o) => [o.id, o.name]));
    const veioDeConvite = new Set(convites.filter((c) => c.status === 'aceito' && c.parceiro_id).map((c) => c.parceiro_id));

    const deParceiros = originadores.map((o) => ({
        tipo: 'originador',
        id: o.id,
        coluna: colunaDoOriginador(o),
        nome: o.name || 'Sem nome',
        email: o.email || '',
        telefone: o.phone || '',
        liderId: o.lider_id || null,
        lider: o.lider_id ? nomePorId.get(o.lider_id) || null : null,
        criadoEm: o.created_at || null,
        convite: veioDeConvite.has(o.id),
        licenca: o.licenca_status || 'isenta',
        registro: o,
    }));

    const deConvites = convites
        .map((c) => ({ c, coluna: colunaDoConvite(c) }))
        .filter(({ coluna }) => coluna)
        .map(({ c, coluna }) => ({
            tipo: 'convite',
            id: `convite-${c.id}`,
            coluna,
            nome: c.nome || 'Sem nome',
            email: c.email || '',
            telefone: c.telefone || '',
            liderId: c.lider_id || null,
            lider: nomePorId.get(c.lider_id) || null,
            criadoEm: c.created_at || null,
            dias: diasDesde(c.created_at, agora),
            parado: coluna === 'convidado' && diasDesde(c.created_at, agora) >= DIAS_CONVITE_PARADO,
            convite: true,
            registro: c,
        }));

    return [...deConvites, ...deParceiros];
};

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca por nome, e-mail ou telefone (com ou sem máscara). */
export const casaBuscaFunil = (card, busca) => {
    const q = String(busca ?? '').trim();
    if (!q) return true;
    const d = digitos(q);
    if (d.length >= 3 && digitos(card.telefone).includes(d)) return true;
    const t = semAcento(q);
    return semAcento(card.nome).includes(t) || semAcento(card.email).includes(t);
};

/** Filtro por Líder: '' = todos, 'sem' = sem Líder, ou o id do Líder. */
export const casaLiderFunil = (card, lider) => {
    if (!lider) return true;
    if (lider === 'sem') return !card.liderId;
    return card.liderId === lider;
};

/** Período de criação em dias: 0 = todos. */
export const casaPeriodoFunil = (card, dias, agora = new Date()) => {
    if (!dias) return true;
    if (!card.criadoEm) return false;
    return diasDesde(card.criadoEm, agora) <= dias;
};

/** (84) 98888-1111 a partir dos dígitos. */
export const foneFunil = (v) => {
    const n = digitos(v).replace(/^55(?=\d{10,11}$)/, '');
    if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
    if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
    return String(v ?? '');
};

/** Link wa.me para o número do convite (Brasil). */
export const whatsappConvite = (telefone, texto) => {
    const n = digitos(telefone).replace(/^55(?=\d{10,11}$)/, '');
    if (n.length < 10) return '';
    return `https://wa.me/55${n}?text=${encodeURIComponent(texto || '')}`;
};

/** Mensagem de reenvio do convite, com o link de recrutamento do Líder. */
export const textoReenvioConvite = (nomeConvidado, nomeLider, link) => {
    const primeiro = String(nomeConvidado || '').trim().split(/\s+/)[0] || '';
    const lider = String(nomeLider || '').trim().split(/\s+/)[0] || '';
    return `Olá${primeiro ? `, ${primeiro}` : ''}! ${lider ? `${lider} te convidou` : 'Você foi convidado'} para ser Parceiro Power da B2W Energia. Faça seu cadastro por este link: ${link}`;
};
