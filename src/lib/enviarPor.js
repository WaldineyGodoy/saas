// Regra do seletor "Enviar por" dos gatilhos (spec 2026-12-11-clara-assinantes-design.md §6).
// Espelha o check notification_triggers_enviar_por_check do banco.
const ENTIDADES_ASSINANTE = ['invoice', 'consumer_unit', 'subscriber'];

export function podeEnviarPeloNumeroPrincipal(entityType, recipientTypes) {
    return ENTIDADES_ASSINANTE.includes(entityType) && Array.isArray(recipientTypes) && recipientTypes.includes('self');
}

export function enviarPorParaSalvar(formData) {
    return formData?.enviar_por === 'deskcomm' && podeEnviarPeloNumeroPrincipal(formData.entity_type, formData.recipient_types)
        ? 'deskcomm'
        : 'evolution';
}
