/**
 * Central de atendimento: o agente que aciona a distribuidora pelo WhatsApp
 * (spec docs/superpowers/specs/2026-11-30-central-atendimento-distribuidora-design.md).
 *
 * A tela só fala com o banco por RPC (central_acionar, central_cancelar,
 * central_devolver) e lê central_tarefas. Quem conversa é o agente no Deskcomm;
 * quem cuida da fila é o coordenador (Edge Function central-coordenador).
 */

export const DESKCOMM_INBOX = 'https://chat.b2wenergia.com.br/app/inbox?id=';

export const TIPOS_PEDIDO = [
    { id: 'consulta', label: 'Consulta', ajuda: 'Débitos, leitura, histórico de consumo, compensação de créditos.' },
    { id: 'reclamacao', label: 'Reclamação / contestação', ajuda: 'Leitura errada, créditos não compensados, cobrança indevida. Abre chamado e registra o protocolo.' },
    { id: 'acompanhar', label: 'Acompanhar protocolo', ajuda: 'Consulta o andamento de um protocolo já aberto na distribuidora.' },
];

export const STATUS_TAREFA = {
    na_fila: { label: 'Na fila', color: '#475569', bg: '#f1f5f9' },
    conversando: { label: 'Conversando', color: '#1d4ed8', bg: '#dbeafe' },
    aguardando: { label: 'Aguardando a distribuidora', color: '#b45309', bg: '#fef3c7' },
    precisa_equipe: { label: 'Precisa da equipe', color: '#b91c1c', bg: '#fee2e2' },
    registrado: { label: 'Protocolo registrado', color: '#166534', bg: '#dcfce7' },
    encerrado: { label: 'Encerrado', color: '#334155', bg: '#e2e8f0' },
    cancelado: { label: 'Cancelado', color: '#64748b', bg: '#f1f5f9' },
};

export const EM_ANDAMENTO = ['na_fila', 'conversando', 'aguardando', 'precisa_equipe'];

export function tarefaEmAndamento(tarefa) {
    return !!tarefa && EM_ANDAMENTO.includes(tarefa.status);
}

/** Mensagem legível para os erros que a RPC levanta (o texto dela já é em português). */
export function mensagemDeErro(error) {
    if (!error) return 'Erro desconhecido.';
    if (error.code === '42501') return 'Seu perfil não pode acionar a distribuidora.';
    return error.message || String(error);
}

export async function acionarDistribuidora(supabase, { consumerUnitId, tipo, contexto, protocolId = null, invoiceId = null }) {
    const { data, error } = await supabase.rpc('central_acionar', {
        p_consumer_unit_id: consumerUnitId,
        p_tipo: tipo,
        p_contexto: contexto,
        p_protocol_id: protocolId,
        p_invoice_id: invoiceId,
    });
    if (error) throw new Error(mensagemDeErro(error));
    return data;
}

export async function cancelarTarefa(supabase, tarefaId, motivo = null) {
    const { data, error } = await supabase.rpc('central_cancelar', { p_tarefa: tarefaId, p_motivo: motivo });
    if (error) throw new Error(mensagemDeErro(error));
    return data;
}

export async function devolverAoAgente(supabase, tarefaId, orientacao = null) {
    const { data, error } = await supabase.rpc('central_devolver', { p_tarefa: tarefaId, p_orientacao: orientacao });
    if (error) throw new Error(mensagemDeErro(error));
    return data;
}

/** Tarefas ligadas a estes protocolos (o protocolo e os sub-protocolos), mais recentes primeiro. */
export async function tarefasDosProtocolos(supabase, protocolIds) {
    const ids = (protocolIds || []).filter(Boolean);
    if (!ids.length) return [];
    const { data, error } = await supabase
        .from('central_tarefas')
        .select('id, protocol_id, tipo, status, motivo_equipe, resumo, protocolo_distribuidora, prazo_dias, conversation_id, criado_em, iniciada_em, encerrada_em')
        .in('protocol_id', ids)
        .order('criado_em', { ascending: false });
    if (error) throw error;
    return data || [];
}
