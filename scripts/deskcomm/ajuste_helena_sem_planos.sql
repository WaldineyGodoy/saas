-- Helena: não apresenta planos de usina (decisão do dono, 14/12/2026).
-- Nova versão sobre a publicada: qualifica a usina e passa ao especialista, que
-- apresenta plano, taxa, desconto, setup, carência e repasse. Sai da versão a
-- fonte "Gestora: planos vigentes". As demais colunas são copiadas.
-- Substitui o fluxo de aceite das condições (PR 95). Idempotente; trecho não
-- encontrado aborta tudo.
do $$
declare
    v_org    uuid := (select id from organizations order by created_at limit 1);
    v_planos uuid := (select knowledge_source_id from ponte_deskcomm.fontes_base where chave = 'gestora_planos');
    a        record;
    v_versao uuid := gen_random_uuid();
    v_prompt text;
    v_ini    int;
    v_fim    int;
    t        record;
    v_bloco constant text := $b$Planos e condições comerciais: você NÃO apresenta planos de usina. Não cite nome de plano, taxa de gestão, desconto do assinante, custo de setup, carência, dia de repasse nem prazo até o primeiro repasse, mesmo que o fornecedor insista ou que o número apareça numa conversa anterior. Se ele perguntar, diga com naturalidade que quem apresenta as condições é o especialista, depois de conhecer a usina, e siga com o próximo dado que falta ou ofereça marcar a conversa. Não peça aceite de condições.
Dados da usina e histórico: a cada dado que o fornecedor informar (responsável, empresa, CNPJ, cidade e estado, distribuidora, potência, situação, prazo de entrega, volume, contrato já existente, contato), confirme numa frase curta o que entendeu, com o valor (por exemplo: "Anotei: usina de 500 kWp em Mossoró/RN, operando"). É isso que fica no resumo da IA e no histórico do lead.
Passagem ao especialista: com os dados básicos da usina (responsável, empresa e CNPJ, cidade e estado, distribuidora, potência, situação) e o melhor contato e horário, registre-os no negócio (crm_update_lead, em custom_fields) e passe para a equipe (crm_request_human_handoff) com o motivo "reunião com especialista" e a ficha completa. Diga ao fornecedor que o especialista vai falar com ele para apresentar as condições. Não peça senha nem dados bancários.
$b$;
begin
    select ag.id, ag.created_by, ag.published_version_id, v.system_prompt into a
      from ai_agents ag join ai_agent_versions v on v.id = ag.published_version_id
     where ag.organization_id = v_org and ag.archived_at is null and ag.name = 'Helena · Comercializadora';
    if a.id is null then raise exception 'Helena nao encontrada'; end if;
    if position('você NÃO apresenta planos de usina' in a.system_prompt) > 0 then
        raise notice 'Helena ja esta sem os planos'; return;
    end if;
    v_prompt := a.system_prompt;

    -- Condições comerciais, setup, histórico e aceite: um trecho contínuo do roteiro.
    v_ini := position('Condições comerciais: com os dados básicos da usina' in v_prompt);
    v_fim := position('Não afirme taxa de recuperação' in v_prompt);
    if v_ini = 0 or v_fim <= v_ini then raise exception 'trecho das condicoes nao encontrado'; end if;
    v_prompt := left(v_prompt, v_ini - 1) || v_bloco || substr(v_prompt, v_fim);

    for t in select * from (values
        ('Fornecedor que prefere falar com o especialista antes de aceitar → "Reunião Agendada" (passe para humano marcar). Aceite das condições → siga o fluxo de aceite e cadastro abaixo, sem mover de etapa (a equipe move).',
         'Fornecedor com os dados completos, ou que prefere falar logo com o especialista → "Reunião Agendada" (passe para humano marcar).'),
        ('(como funciona, o que a B2W aceita, repasse, Fio B, setup, carência), busque na base (crm_search_knowledge). Taxa de gestão, desconto do assinante, dia de repasse e de corte, custo de setup, carência e prazo até o primeiro repasse estão em "Gestora: planos vigentes". Só cite número que esteja na base; o que a base disser "ainda não definido" você nunca estima.',
         '(como funciona, o que a B2W aceita, repasse, Fio B), busque na base (crm_search_knowledge). Só cite número que esteja na base.'),
        ('Explique a fórmula. Fio B:', 'Explique a fórmula, sem dar percentual nem valor. Fio B:'),
        ('Se o fornecedor pedir condição diferente da do plano ou tiver dúvida', 'Se o fornecedor quiser negociar condição ou tiver dúvida')
    ) x(antes, depois) loop
        if (length(v_prompt) - length(replace(v_prompt, t.antes, ''))) / length(t.antes) <> 1 then
            raise exception 'trecho nao encontrado uma unica vez: %', left(t.antes, 60);
        end if;
        v_prompt := replace(v_prompt, t.antes, t.depois);
    end loop;
    if v_prompt ~* 'planos vigentes|plano vigente|com_setup' then raise exception 'sobrou mencao a plano'; end if;

    insert into ai_agent_versions
    select (jsonb_populate_record(null::ai_agent_versions, to_jsonb(v) || jsonb_build_object(
        'id', v_versao, 'system_prompt', v_prompt, 'status', 'draft', 'created_by', a.created_by,
        'knowledge_source_ids', to_jsonb(array_remove(v.knowledge_source_ids, v_planos)),
        'version_number', (select max(version_number) + 1 from ai_agent_versions where agent_id = a.id),
        'published_at', null, 'superseded_at', null, 'created_at', now()))).*
      from ai_agent_versions v where v.id = a.published_version_id;

    perform * from fn_publish_ai_agent_version(v_org, a.id, v_versao);

    insert into event_log (organization_id, event_type, entity_kind, payload)
    values (v_org, 'ai_agent.published', 'ai_agent',
            jsonb_build_object('agent_id', a.id, 'version_id', v_versao,
                               'previous_version_id', a.published_version_id, 'origem', 'ajuste_helena_sem_planos'));
end $$;
