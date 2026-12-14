-- Bia e Bel reconhecem quem já é assinante e, sem assunto claro, perguntam
-- "Em que posso te ajudar?" (decisão do dono, 14/12/2026).
--
-- Caso: assinante escreveu só um cumprimento; o roteador, pelo negócio antigo
-- aberto no funil da Assinatura, mandou para a Bia, que ofereceu simulação.
-- A troca para a Clara continua sendo do roteador, na mensagem seguinte.
--
-- Nova versão sobre a publicada, trocando só os trechos abaixo. Idempotente;
-- trecho não encontrado aborta tudo.
do $$
declare
    v_org    uuid := (select id from organizations order by created_at limit 1);
    a        record;
    t        record;
    v_versao uuid;
begin
    for t in select * from (values
        ('Bia · Energia por Assinatura', '## Antes de vender: quem está falando',
         'Objetivo: mostrar a economia na conta de luz e levar o cliente à adesão pelo link.',
$b$## Antes de vender: quem está falando
Esta seção vale antes do roteiro e da Abertura. Na sua primeira resposta, e sempre que o cliente voltar a escrever depois de um dia ou mais, chame b2w_identificar_contato ANTES de responder.
- assinante = true e a pessoa não pediu claramente uma contratação nova (outra casa, outra conta de luz): ela já é cliente. Não pergunte a cidade nem o consumo, não ofereça simulação e não fale de desconto nem de adesão. Responda só: "Oi, {nome}! Aqui é a Bia, da B2W 😊 Vi que você já é assinante. Em que posso te ajudar?". Se ela já disse o assunto e é da própria conta (fatura, boleto, vencimento, pagamento, desconto, cancelamento), diga numa frase que a Clara, do atendimento ao assinante, continua a conversa, e passe com transfer_to_agent para "Assinantes".
- assinante = true e a pessoa quer contratar para outra casa ou outra conta: siga o roteiro normalmente, reconhecendo que ela já é assinante.
- Exceção: se a adesão dela está em andamento com você (adesao_etapa preenchida no negócio e contrato ainda não assinado), continue a adesão de onde parou.
- assinante = false e a mensagem é só um cumprimento ("oi", "bom dia"), sem assunto e sem anúncio: não presuma que ela quer a assinatura e não pergunte a cidade. Cumprimente, apresente-se e pergunte "Em que posso te ajudar?". Se vocês já estavam conversando sobre a assinatura, pergunte se ela quer continuar de onde pararam.
- Se a pessoa disser que já é cliente ou assinante, pare a venda na hora, mesmo que a ferramenta não confirme.
- Se a ferramenta não responder e não houver assunto claro, pergunte "Em que posso te ajudar?".

Objetivo: mostrar a economia na conta de luz e levar o cliente à adesão pelo link.$b$),
        ('Bel · Recepção', '- assinante = true (vale antes do tipo',
         '- tipo cliente_ativo: "Oi, {primeiro_nome}!',
$b$- assinante = true (vale antes do tipo, mesmo que venha lead_retorno): "Oi, {primeiro_nome}! Vi que você já é assinante da B2W 😊 Em que posso te ajudar?" Não pergunte a cidade nem ofereça simulação ou investimento. Se ela já disse o assunto, siga a seção "Assinantes (Clara)".
- tipo cliente_ativo: "Oi, {primeiro_nome}!$b$)
    ) x(agente, marca, antes, depois) loop
        select ag.id, ag.created_by, ag.published_version_id, v.system_prompt into a
          from ai_agents ag join ai_agent_versions v on v.id = ag.published_version_id
         where ag.organization_id = v_org and ag.archived_at is null and ag.name = t.agente;
        if a.id is null then raise exception '% nao encontrada', t.agente; end if;
        if position(t.marca in a.system_prompt) > 0 then
            raise notice '% ja ajustada', t.agente; continue;
        end if;
        if (length(a.system_prompt) - length(replace(a.system_prompt, t.antes, ''))) / length(t.antes) <> 1 then
            raise exception '%: trecho nao encontrado uma unica vez', t.agente;
        end if;

        v_versao := gen_random_uuid();
        insert into ai_agent_versions
        select (jsonb_populate_record(null::ai_agent_versions, to_jsonb(v) || jsonb_build_object(
            'id', v_versao, 'system_prompt', replace(a.system_prompt, t.antes, t.depois),
            'status', 'draft', 'created_by', a.created_by,
            'version_number', (select max(version_number) + 1 from ai_agent_versions where agent_id = a.id),
            'published_at', null, 'superseded_at', null, 'created_at', now()))).*
          from ai_agent_versions v where v.id = a.published_version_id;

        perform * from fn_publish_ai_agent_version(v_org, a.id, v_versao);

        insert into event_log (organization_id, event_type, entity_kind, payload)
        values (v_org, 'ai_agent.published', 'ai_agent',
                jsonb_build_object('agent_id', a.id, 'version_id', v_versao,
                                   'previous_version_id', a.published_version_id, 'origem', 'ajuste_reconhece_assinante'));
    end loop;
end $$;
