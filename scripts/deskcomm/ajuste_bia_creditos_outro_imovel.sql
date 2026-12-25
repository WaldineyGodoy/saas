-- Bia: imóvel que recebe créditos de energia de outro imóvel também não pode aderir (decisão do
-- dono, 22/12/2026). Completa regra_ja_tem_solar.sql, que só cobre placas no próprio imóvel.
-- Cirúrgico sobre a versão PUBLICADA (ela tem ajustes que base_assinatura.sql não tem). Idempotente.
do $$
declare
    v_ag uuid; v_org uuid; v_atual uuid; v_nova uuid := gen_random_uuid(); v_p text; v_novo text;
    v_ancora constant text := E'como na regra de recusa.\n\n## Abertura: dados do cliente';
    v_regra constant text := $r$como na regra de recusa.
- Créditos de energia de outro imóvel: se o imóvel que o cliente quer incluir já recebe, ou vai receber, créditos de placas ou usina que ficam em outro endereço (dele, da família ou de outra pessoa), também não pode aderir. Não simule, não peça documentos e não mande link. Responda numa única mensagem curta e encerre, sem oferecer outro produto e sem passar para humano (ex.: "Obrigada por me contar, {nome}! Como esse imóvel já recebe créditos de energia, infelizmente não dá para acumular com o desconto da assinatura. Agradeço o contato 😊"). Em seguida mova o negócio para "Negócio Perdido" com o motivo other.
  - O cliente tem energia solar, mas não disse onde: pergunte uma vez se as placas ficam neste imóvel ou em outro. Se ficam em outro e ele não falou dos créditos, pergunte se este imóvel recebe créditos delas. Se não recebe nem vai receber, siga o atendimento normalmente.
  - Se o contrato já foi enviado, peça para não assinar e passe para humano com o motivo "imóvel recebe créditos de energia de outro imóvel — cancelar contrato", em vez de encerrar.
  - Créditos de cooperativa ou associação de energia seguem a regra "participa de outra associação".

## Abertura: dados do cliente$r$;
begin
    select a.id, a.organization_id, a.published_version_id, v.system_prompt into v_ag, v_org, v_atual, v_p
      from ai_agents a join ai_agent_versions v on v.id = a.published_version_id
     where a.name = 'Bia · Energia por Assinatura' and a.archived_at is null;
    if v_ag is null then raise exception 'Bia sem versao publicada'; end if;
    if position('Créditos de energia de outro imóvel:' in v_p) > 0 then
        raise notice 'Bia ja tem a regra'; return;
    end if;
    v_novo := replace(v_p, v_ancora, v_regra);
    if length(v_novo) - length(v_p) <> length(v_regra) - length(v_ancora) then
        raise exception 'ancora ausente ou repetida no prompt da Bia';
    end if;

    insert into ai_agent_versions (
        id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id,
        tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents,
        history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status,
        created_by, followup, multimodal_input, video_frames_enabled, split_messages, split_max_chars,
        cases_enabled, operator_enabled, operator_model, operator_tool_ids, pipeline_ids,
        knowledge_source_ids, proposal_ai_draft_enabled, handoff_legal_enabled, inbound_debounce_ms)
    select v_nova, v.organization_id, v.agent_id,
           (select max(version_number) + 1 from ai_agent_versions where agent_id = v_ag),
           v_novo, v.provider, v.model, v.credential_id, v.tool_ids, v.trigger_config, v.channel_session_id,
           v.max_steps, v.token_budget, v.cost_budget_cents, v.history_message_window, v.history_token_window,
           v.handoff_keywords, v.handoff_tool_enabled, 'draft', v.created_by, v.followup, v.multimodal_input,
           v.video_frames_enabled, v.split_messages, v.split_max_chars, v.cases_enabled, v.operator_enabled,
           v.operator_model, v.operator_tool_ids, v.pipeline_ids, v.knowledge_source_ids,
           v.proposal_ai_draft_enabled, v.handoff_legal_enabled, v.inbound_debounce_ms
      from ai_agent_versions v where v.id = v_atual;
    update ai_agents set system_prompt = v_novo, updated_at = now() where id = v_ag;
    perform * from fn_publish_ai_agent_version(v_org, v_ag, v_nova);
    insert into event_log (organization_id, event_type, entity_kind, payload)
    values (v_org, 'ai_agent.published', 'ai_agent',
            jsonb_build_object('agent_id', v_ag, 'version_id', v_nova, 'previous_version_id', v_atual,
                               'origem', 'ajuste_bia_creditos_outro_imovel'));
end $$;
