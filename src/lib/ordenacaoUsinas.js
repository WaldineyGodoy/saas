/**
 * Ordenação da lista e do Kanban de usinas.
 *
 * Empates e valores ausentes: quem não tem o dado vai para o fim, e o
 * desempate é sempre pelo nome (A–Z), para a ordem não "pular" entre
 * recarregamentos.
 */

export const ORDENACOES_USINA = [
    { id: 'recentes', label: 'Mais recentes' },
    { id: 'nome_az', label: 'Nome (A–Z)' },
    { id: 'nome_za', label: 'Nome (Z–A)' },
    { id: 'geracao', label: 'Geração (maior primeiro)' },
    { id: 'disponibilidade', label: 'Disponibilidade (maior primeiro)' },
    { id: 'prioridade', label: 'Prioridade (1 primeiro)' },
    { id: 'status', label: 'Status' },
];

export const ORDENACAO_PADRAO = 'recentes';

/** Ordem da jornada da usina, a mesma das colunas do Kanban. */
export const ORDEM_STATUS_USINA = [
    'prospectado', 'pre_operacao', 'em_conexao', 'gerando', 'manutencao', 'inativa', 'cancelada',
];

const porNome = (a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR', { sensitivity: 'base', numeric: true });

const numeroOuNulo = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/** Compara números com ausentes no fim; `desc` inverte só os presentes. */
const porNumero = (va, vb, desc) => {
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return desc ? vb - va : va - vb;
};

const posicaoStatus = (s) => {
    const i = ORDEM_STATUS_USINA.indexOf(s);
    return i === -1 ? ORDEM_STATUS_USINA.length : i;
};

/**
 * Devolve uma cópia ordenada.
 * @param {Array} usinas
 * @param {string} criterio  um id de ORDENACOES_USINA
 * @param {{ disponivel?: (u) => number|null }} [opcoes]  kWh livres da usina
 *        (negativo = overbook); só usado em "disponibilidade".
 */
export function ordenarUsinas(usinas, criterio, { disponivel } = {}) {
    const lista = [...(usinas || [])];
    let cmp;
    switch (criterio) {
        case 'nome_az':
            cmp = porNome;
            break;
        case 'nome_za':
            cmp = (a, b) => porNome(b, a);
            break;
        case 'geracao':
            cmp = (a, b) => porNumero(numeroOuNulo(a.geracao_estimada_kwh) || null, numeroOuNulo(b.geracao_estimada_kwh) || null, true) || porNome(a, b);
            break;
        case 'disponibilidade': {
            const cache = new Map(lista.map(u => [u, disponivel ? numeroOuNulo(disponivel(u)) : null]));
            cmp = (a, b) => porNumero(cache.get(a), cache.get(b), true) || porNome(a, b);
            break;
        }
        case 'prioridade':
            cmp = (a, b) => porNumero(numeroOuNulo(a.prioridade_vinculo), numeroOuNulo(b.prioridade_vinculo), false) || porNome(a, b);
            break;
        case 'status':
            cmp = (a, b) => (posicaoStatus(a.status) - posicaoStatus(b.status)) || porNome(a, b);
            break;
        default:
            // "Mais recentes": a ordem em que o banco entregou (created_at desc).
            return lista;
    }
    return lista.sort(cmp);
}

/** Lê a escolha salva, caindo no padrão se for desconhecida. */
export function ordenacaoValida(id) {
    return ORDENACOES_USINA.some(o => o.id === id) ? id : ORDENACAO_PADRAO;
}
