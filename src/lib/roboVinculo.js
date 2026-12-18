/**
 * Robô de vínculo de UC (18/12/2026): quando o assinante assina, cada UC em
 * Aguardando Conexão vai para a usina de menor prioridade_vinculo com vaga
 * (fn_robo_vincular_uc_interno). O resultado fica em uc_robo_vinculo; aqui só
 * traduzimos esse registro para o modal da UC.
 */

const TITULOS = {
    pendente: 'Robô de vínculo: aguardando',
    tt_iniciada: 'Robô de vínculo: TT iniciada',
    vinculada: 'Robô de vínculo: vinculada',
};

export function resumoRoboVinculo(registro) {
    if (!registro?.situacao) return null;
    const detalhe = registro.detalhe || {};
    const descartes = (detalhe.escolha?.descartes || [])
        .map((d) => `${d.usina}: ${d.motivo}`);
    const avisos = [];
    if (detalhe.titular_assumido) {
        avisos.push('Titular da conta assumido como o próprio assinante (a UC estava sem titular).');
    }
    return {
        titulo: TITULOS[registro.situacao] || `Robô de vínculo: ${registro.situacao}`,
        tom: registro.situacao === 'pendente' ? 'alerta' : 'ok',
        motivo: registro.motivo || '',
        descartes,
        avisos,
        tentativas: registro.tentativas || 0,
        atualizadoEm: registro.atualizado_em || null,
    };
}
