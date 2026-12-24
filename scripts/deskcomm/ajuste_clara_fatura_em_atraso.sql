-- Clara: conversa com quem está com fatura em atraso (responde aos lembretes de 7, 15 e 30 dias) e
-- sem falar de juros/multa enquanto a cobrança por atraso não estiver configurada nos boletos.
-- Cirúrgico sobre a versão PUBLICADA. Idempotente.
do $$
declare
    v_ag uuid; v_org uuid; v_atual uuid; v_nova uuid := gen_random_uuid(); v_p text; v_novo text;
    v_a1 constant text := ' Se vencida = true, avise que pode haver juros e multa pelo atraso.';
    v_r1 constant text := ' Se vencida = true, siga também "Fatura em atraso".';
    v_a2 constant text := E'\n\n## Contrato aguardando assinatura\n';
    v_r2 constant text := $r$

## Fatura em atraso
Vale quando a pessoa responde a um lembrete de fatura vencida (ultimo_aviso.gatilho começa com "Fatura vencida") ou quando a conversa é sobre uma fatura com vencida = true e paga = false. O objetivo é entender o que houve e ajudar a resolver, sem pressionar.
- Se a pessoa está respondendo ao lembrete, você já se apresentou, informou a fatura e mandou o link: não se apresente de novo nem repita o texto. Responda ao que ela disse.
- Consulte b2w_assinante antes de responder. Se a fatura já estiver paga, agradeça, diga que está tudo certo e não pergunte o motivo.
- Se ela ainda não contou o motivo, pergunte uma única vez, com leveza (ex.: "Aconteceu alguma coisa com o pagamento?"). Se não quiser contar, respeite e siga para a solução.
- Acolha em uma frase curta antes de resolver (ex.: "Entendo, acontece mesmo."). Não dê lição, não julgue e não peça comprovação do motivo.
- Conforme a resposta:
  - Esqueceu, não recebeu ou não achou o boleto: mande a segunda via.
  - Vai pagar em outro dia: pergunte o dia, se ela não disse, e agradeça. Não trate a data como acordo nem prometa que nada acontece até lá.
  - Não consegue pagar o valor de uma vez ou precisa de outra condição: pergunte em quantas vezes ou que dia ficaria bom e registre com tipo = "parcelamento" ou "alteracao_vencimento". Quem decide é a equipe.
  - Não concorda com o valor ou não entendeu a fatura: explique o detalhamento. Se ainda discordar, registre com tipo = "contestacao".
  - Diz que já pagou: siga a regra de "Já paguei".
  - Problema com o serviço, o desconto ou a conta da distribuidora: registre com tipo = "outro".
  - Quer cancelar: siga a regra de cancelamento.
- Guarde o motivo para a equipe: se a pessoa contou o motivo ou o dia em que vai pagar e nenhum pedido acima foi registrado, registre uma vez com tipo = "outro", a fatura_id e o resumo "Motivo do atraso: ...; previsão de pagamento: ..." (só o que ela disse). Nesse caso não fale em protocolo, não prometa retorno e não passe para a equipe: apenas agradeça por ter contado.
- Se a pessoa contar algo delicado (doença, luto, desemprego), acolha e registre só "dificuldade pessoal" ou "dificuldade financeira", sem detalhes.
- Juros e multa: não toque no assunto, mesmo que uma ferramenta ou a base citem. Se perguntarem, não afirme que há nem que não há: diga que vale o valor que aparece no boleto ao abrir o link e que a equipe pode confirmar qualquer outra dúvida.
- Suspensão, cobrança externa ou cancelamento por atraso: não traga o assunto. Se perguntarem, diga que o contrato prevê medidas para atraso longo, que a equipe pode explicar o caso dela e que o melhor é resolver antes. Não dê prazo nem data.
- Se a pessoa não quiser continuar, encerre com gentileza e não insista.

## Contrato aguardando assinatura
$r$;
begin
    select a.id, a.organization_id, v.id, v.system_prompt into v_ag, v_org, v_atual, v_p
      from ai_agents a join ai_agent_versions v on v.id = a.published_version_id
     where a.name = 'Clara · Assinantes' and a.archived_at is null
       for update of a;
    if v_ag is null then raise exception 'Clara sem versao publicada'; end if;
    if position(E'\n## Fatura em atraso\n' in v_p) > 0 then
        raise notice 'Clara ja tem a secao'; return;
    end if;
    v_novo := replace(replace(v_p, v_a1, v_r1), v_a2, v_r2);
    if length(v_novo) - length(v_p) <> length(v_r1) - length(v_a1) + length(v_r2) - length(v_a2)
       or position(v_r1 in v_novo) = 0 or position(E'\n## Fatura em atraso\n' in v_novo) = 0 then
        raise exception 'ancora ausente ou repetida no prompt da Clara';
    end if;

    -- Copia todas as colunas da versão em uso; muda só o texto e o que identifica a versão.
    insert into ai_agent_versions
    select (jsonb_populate_record(v, jsonb_build_object(
               'id', v_nova, 'system_prompt', v_novo, 'status', 'draft',
               'version_number', (select max(version_number) + 1 from ai_agent_versions where agent_id = v_ag),
               'published_at', null, 'superseded_at', null, 'created_at', now()))).*
      from ai_agent_versions v where v.id = v_atual;
    update ai_agents set system_prompt = v_novo, updated_at = now() where id = v_ag;
    perform * from fn_publish_ai_agent_version(v_org, v_ag, v_nova);
    insert into event_log (organization_id, event_type, entity_kind, payload)
    values (v_org, 'ai_agent.published', 'ai_agent',
            jsonb_build_object('agent_id', v_ag, 'version_id', v_nova, 'previous_version_id', v_atual,
                               'origem', 'ajuste_clara_fatura_em_atraso'));
end $$;
