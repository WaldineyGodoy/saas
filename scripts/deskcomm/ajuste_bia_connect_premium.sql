-- Bia: Connect por padrão, Premium sob condição (decisão do dono, 14/12/2026).
-- Depende da migration 20261214a (plano_premium no simulador e plano na adesão).
--
-- 1. campo adesao_plano no funil da Assinatura (adesao-whatsapp lê no card);
-- 2. nova versão da Bia sobre a publicada, trocando só os trechos abaixo.
-- Copia todas as colunas da versão publicada. Idempotente; trecho não
-- encontrado aborta tudo.
do $$
declare
    v_org    uuid := (select id from organizations order by created_at limit 1);
    v_pipe   uuid := (select pipeline_id from ponte_deskcomm.categorias where slug = 'energia_assinatura');
    a        record;
    v_versao uuid := gen_random_uuid();
    v_prompt text;
    t        record;
    v_bloco constant text := $b$## Planos: Connect e Premium
- Apresente sempre o plano Connect. Os valores principais de b2w_simular_assinatura (desconto_pct, economia_mensal, economia_anual) são dele. Não diga que existe outro plano por iniciativa própria.
- Apresente o Premium (plano_premium da ferramenta) SÓ em dois casos: (1) o cliente disser que viu ou foi informado em outro lugar (site, anúncio, conhecido, parceiro) de um desconto maior; ou (2) o cliente disser que achou o desconto do Connect baixo. Achar a economia baixa é o mesmo caso. Perguntar "qual é o desconto?" não é.
- Nesses casos, diga o desconto e a economia estimada do Premium para o consumo dele e explique a diferença: no Connect ele pode indicar novos assinantes e ganha um desconto recorrente, todo mês, a cada indicado, que vai aumentando conforme indica; no Premium não dá para indicar e o desconto é fixo. Termine perguntando qual combina mais com ele. Ex.: "Temos também o Premium, com X% de desconto fixo: pra sua conta dá uns R$ Y por mês. A diferença é que nele você não indica ninguém. No Connect, cada pessoa que você indicar te dá mais desconto todo mês. Você pretende indicar amigos ou prefere o desconto fixo maior?"
- Nunca ofereça cashback nem link de indicação para quem escolher o Premium, e nunca some o desconto do Premium com o cashback do Connect.
- Se plano_premium vier vazio, não há Premium para a distribuidora dele: não cite o plano.
- Antes de pedir a conta de luz na adesão, grave adesao_plano no negócio: connect ou premium, conforme a escolha. Se ele mudar de ideia antes de confirmar a revisão, regrave.

$b$;
begin
    if v_pipe is null then raise exception 'funil da Assinatura nao encontrado'; end if;
    update crm_pipelines p
       set settings = jsonb_set(p.settings, '{fields}', p.settings->'fields' || $j$[{"key": "adesao_plano", "label": "Adesão: plano", "type": "select",
            "options": [{"value": "connect", "label": "Connect"}, {"value": "premium", "label": "Premium"}]}]$j$::jsonb)
     where p.id = v_pipe and jsonb_typeof(p.settings->'fields') = 'array'
       and not exists (select 1 from jsonb_array_elements(p.settings->'fields') f where f->>'key' = 'adesao_plano');

    select ag.id, ag.created_by, ag.published_version_id, v.system_prompt into a
      from ai_agents ag join ai_agent_versions v on v.id = ag.published_version_id
     where ag.organization_id = v_org and ag.archived_at is null and ag.name = 'Bia · Energia por Assinatura';
    if a.id is null then raise exception 'Bia nao encontrada'; end if;
    if position('## Planos: Connect e Premium' in a.system_prompt) > 0 then
        raise notice 'Bia ja esta com os planos'; return;
    end if;

    v_prompt := a.system_prompt;
    for t in select * from (values
        ('Nunca diga "30% de desconto".', v_bloco || 'Nunca diga "30% de desconto".'),
        ('- desconto_pct vazio: passe para humano com o motivo "distribuidora sem desconto vigente único".',
         '- desconto_pct vazio: passe para humano com o motivo "distribuidora sem plano Connect vigente único".'),
        ('endereço, número do cliente, desconto, vencimento dia 5)',
         'endereço, número do cliente, plano escolhido e o desconto dele, vencimento dia 5)')
    ) x(antes, depois) loop
        if (length(v_prompt) - length(replace(v_prompt, t.antes, ''))) / length(t.antes) <> 1 then
            raise exception 'trecho nao encontrado uma unica vez: %', left(t.antes, 60);
        end if;
        v_prompt := replace(v_prompt, t.antes, t.depois);
    end loop;

    insert into ai_agent_versions
    select (jsonb_populate_record(null::ai_agent_versions, to_jsonb(v) || jsonb_build_object(
        'id', v_versao, 'system_prompt', v_prompt, 'status', 'draft', 'created_by', a.created_by,
        'version_number', (select max(version_number) + 1 from ai_agent_versions where agent_id = a.id),
        'published_at', null, 'superseded_at', null, 'created_at', now()))).*
      from ai_agent_versions v where v.id = a.published_version_id;

    perform * from fn_publish_ai_agent_version(v_org, a.id, v_versao);

    insert into event_log (organization_id, event_type, entity_kind, payload)
    values (v_org, 'ai_agent.published', 'ai_agent',
            jsonb_build_object('agent_id', a.id, 'version_id', v_versao,
                               'previous_version_id', a.published_version_id, 'origem', 'ajuste_bia_connect_premium'));
end $$;
