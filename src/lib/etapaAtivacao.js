/**
 * Etapa do assinante dentro da coluna Ativacao do kanban.
 *
 * Ativacao = o cadastro esta sendo preparado a mao, antes do contrato
 * assinado. Dentro dela ha duas situacoes, calculadas na hora (nunca
 * gravadas, para nao ficarem velhas como o status do BEM Potiguar):
 *  - "Aguardando assinatura": existe assinatura pendente na Autentique.
 *  - "Preparando": nenhuma assinatura pendente (contrato ainda nao enviado).
 *
 * `pendentes` e o conjunto de ids de assinantes com assinatura pendente.
 */
export function etapaAtivacao(assinante, { pendentes, agora = new Date() } = {}) {
    if (!assinante || assinante.status !== 'ativacao') return null;

    if (pendentes && pendentes.has(assinante.id)) {
        return { etapa: 'aguardando_assinatura', rotulo: 'Aguardando assinatura', dias: diasDesde(assinante.created_at, agora) };
    }
    return { etapa: 'preparando', rotulo: 'Preparando', dias: diasDesde(assinante.created_at, agora) };
}

function diasDesde(data, agora) {
    if (!data) return 0;
    const ms = new Date(agora).getTime() - new Date(data).getTime();
    return Math.max(0, Math.floor(ms / 86400000));
}

/**
 * Nome de cada status de UC na tela (jornada definida pelo dono, 03/12/2026).
 * Os valores do banco NAO mudam: `em_ativacao` e a UC recem-criada, que espera a
 * conexao; `aguardando_conexao` e a UC cuja troca de titularidade concluiu e que
 * espera a lista de rateio ser processada pela distribuidora (ao concluir vira ativo).
 */
export const UC_STATUS_LABEL = {
    em_ativacao: 'Aguardando Conexão',
    vinculado: 'Vinculado a Usina',
    em_transf_titularidade: 'Transf. de Titularidade',
    aguardando_conexao: 'Lista de Rateio',
};

// Ordem da jornada: a UC mais atrasada define a fase mostrada no cartao.
const FASES_ANTES_DA_ATIVACAO = ['em_ativacao', 'vinculado', 'em_transf_titularidade', 'aguardando_conexao'];

/**
 * Fase da jornada de quem ja assinou o contrato (coluna Contrato Assinado):
 * em que passo estao as UCs antes de ficarem ativas. Calculada na hora.
 * `ucs` = UCs do assinante ({ status }).
 */
export function faseContratoAssinado(assinante, ucs) {
    if (!assinante || assinante.status !== 'contrato_assinado') return null;

    const lista = Array.isArray(ucs) ? ucs : [];
    if (lista.length === 0) {
        return { etapa: 'fase_uc', fase: 'sem_uc', rotulo: 'Sem UC cadastrada', quantidade: 0 };
    }

    const pendentes = lista.filter(u => FASES_ANTES_DA_ATIVACAO.includes(u.status));
    if (pendentes.length === 0) return null;

    const fase = FASES_ANTES_DA_ATIVACAO.find(f => pendentes.some(u => u.status === f));
    const rotulo = UC_STATUS_LABEL[fase] + (pendentes.length > 1 ? ` · ${pendentes.length} UCs` : '');
    return { etapa: 'fase_uc', fase, rotulo, quantidade: pendentes.length };
}

/** O que o cartao do kanban mostra, conforme a coluna do assinante. */
export function etapaDoAssinante(assinante, { pendentes, ucs, agora } = {}) {
    if (!assinante) return null;
    if (assinante.status === 'ativacao') return etapaAtivacao(assinante, { pendentes, agora });
    if (assinante.status === 'contrato_assinado') return faseContratoAssinado(assinante, ucs);
    return null;
}
