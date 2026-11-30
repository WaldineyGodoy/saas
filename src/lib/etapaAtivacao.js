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
