-- Lembrete de assinatura pela Clara: assinante em Ativacao com contrato e/ou procuracao pendente
-- ("Aguardando assinatura" no kanban) recebe a sequencia de mensagens pelo numero principal.
--
-- Nasce DESLIGADO. Modos em lembrete_assinatura_config.modo:
--   desligado  nada sai;
--   teste      so os assinantes de `somente`;
--   ligado     todos, menos os de `nunca`.
-- Os ids entram direto no banco, nunca neste arquivo (repositorio publico).
--
-- Cadencia: 1o lembrete a partir de 2 dias do envio do documento, 2o 3 dias depois, 3o 5 dias
-- depois. No maximo 3. Documento reenviado recomeca a conta.
-- O envio e a aviso-assinante de sempre (enviar_por = 'deskcomm'), com metadata.partes = lista
-- de mensagens. O link so vai depois do "sim": quem manda e a Clara, por contratos_pendentes.

create table if not exists public.lembrete_assinatura_config (
    id         boolean primary key default true check (id),
    modo       text not null default 'desligado' check (modo in ('desligado', 'teste', 'ligado')),
    somente    uuid[] not null default '{}',
    nunca      uuid[] not null default '{}',
    trigger_id uuid references public.notification_triggers(id),
    updated_at timestamptz not null default now()
);
alter table public.lembrete_assinatura_config enable row level security;
revoke all on public.lembrete_assinatura_config from anon, authenticated;
insert into public.lembrete_assinatura_config (id) values (true) on conflict do nothing;

-- Gatilho que da a janela de envio e liga o log a Clara. Fica inativo e com um status que nao
-- existe: a regua por mudanca de status nunca o dispara, so a rotina abaixo.
do $$
declare v_id uuid;
begin
    if (select trigger_id from public.lembrete_assinatura_config) is null then
        insert into public.notification_triggers
            (name, entity_type, trigger_status, trigger_event, channel, message_body, is_active,
             start_time, end_time, allowed_days, recipient_types, enviar_por)
        values ('Lembrete de assinatura (Clara)', 'subscriber', 'rotina_lembrete_assinatura', 'Rotina automática',
                'whatsapp', 'Texto montado pela rotina lembrete_assinatura_mensagens.', false,
                '09:00', '17:00', '[1, 2, 3, 4, 5]'::jsonb, array['self'], 'deskcomm')
        returning id into v_id;
        update public.lembrete_assinatura_config set trigger_id = v_id;
    end if;
end $$;

-- Documentos que o assinante ainda precisa assinar (o mais recente de cada tipo).
create or replace function public.assinante_documentos_pendentes(p_assinante uuid)
returns table (documento text, link text, enviado_em timestamptz, provedor text, doc_id text)
language sql stable security definer set search_path = public, pg_temp as $$
    select d.documento, d.link, d.created_at, d.provedor, d.autentique_doc_id
      from (select distinct on (coalesce(g.document_type, 'adesao'))
                   case coalesce(g.document_type, 'adesao') when 'procuracao' then 'Procuração' else 'Contrato' end as documento,
                   coalesce(nullif(btrim(g.short_url), ''), nullif(btrim(g.autentique_url), '')) as link,
                   g.created_at, g.provedor, g.autentique_doc_id, g.status
              from public.signatures g
             where g.signer_id = p_assinante and g.signer_type = 'subscriber'
               and coalesce(g.document_type, 'adesao') in ('adesao', 'procuracao')
               and g.status in ('pending', 'signed')
             order by coalesce(g.document_type, 'adesao'), (g.status = 'signed') desc, g.created_at desc) d
     where d.status = 'pending' and d.link is not null
     order by d.documento
$$;

-- As mensagens, na ordem. p_numero = 1, 2 ou 3 (qual lembrete).
create or replace function public.lembrete_assinatura_mensagens(p_assinante uuid, p_numero int)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_nome text;
    v_orig text;
    v_docs text;
    v_app  constant text := 'https://apps.b2wenergia.com.br/guiadousuario/assinantes/';
begin
    select initcap(split_part(btrim(coalesce(s.name, '')), ' ', 1)), btrim(regexp_replace(coalesce(o.name, ''), '\s+', ' ', 'g'))
      into v_nome, v_orig
      from public.subscribers s left join public.originators_v2 o on o.id = s.originator_id
     where s.id = p_assinante;
    if not found then return null; end if;

    -- Pessoa: dois primeiros nomes. Empresa: nome inteiro.
    if v_orig !~* '\m(ltda|me|eireli|s/?a|epp)\M\.?$' then
        v_orig := initcap(btrim(split_part(v_orig, ' ', 1) || ' ' || split_part(v_orig, ' ', 2)));
    end if;

    select string_agg(case documento when 'Procuração' then 'na procuração' else 'no contrato' end, ' e ' order by documento)
      into v_docs from public.assinante_documentos_pendentes(p_assinante);
    if v_docs is null then return null; end if;

    if p_numero = 1 then
        return to_jsonb(array_remove(array[
            format('Oi%s! Aqui é a Clara, do atendimento ao assinante da B2W Energia 😊', coalesce(', ' || nullif(v_nome, ''), '')),
            case when v_orig <> '' then format('%s te indicou para receber o benefício do desconto na sua conta de energia.', v_orig) end,
            format('Seu cadastro está quase pronto. Só falta a sua assinatura %s para seguirmos com a ativação do seu desconto na conta de luz.', v_docs),
            'Ficou alguma dúvida antes de assinar?',
            E'Posso te mandar o link para você assinar? Você pode assinar pelo link ou pelo nosso aplicativo:\n\n' || v_app
        ], null));
    elsif p_numero = 2 then
        return to_jsonb(array[
            format('Oi%s! É a Clara, da B2W Energia. Passando para lembrar que ainda falta a sua assinatura %s para ativarmos o seu desconto.', coalesce(', ' || nullif(v_nome, ''), ''), v_docs),
            'Quer que eu te mande o link agora? Se tiver alguma dúvida, é só me perguntar por aqui.'
        ]);
    end if;
    return to_jsonb(array[
        format('Oi%s! É a Clara, da B2W Energia. Seu cadastro continua guardado, esperando só a sua assinatura %s.', coalesce(', ' || nullif(v_nome, ''), ''), v_docs),
        'Este é o meu último lembrete. Quando quiser continuar, é só me responder aqui que eu te mando o link.'
    ]);
end $$;

-- Quem esta em Ativacao aguardando assinatura e o que falta para lembrar. `motivo` null = lembrar hoje.
create or replace function public.lembrete_assinatura_situacao()
returns table (assinante_id uuid, telefone text, documentos int, enviado_em timestamptz, lembretes int, proximo int, motivo text)
language sql stable security definer set search_path = public, pg_temp as $$
    with cfg as (select * from public.lembrete_assinatura_config),
    base as (
        select s.id, s.phone, d.n, d.desde, l.enviados, l.tentados, l.ultimo, l.aberto
          from public.subscribers s
         cross join lateral (select count(*)::int n, max(p.enviado_em) desde
                               from public.assinante_documentos_pendentes(s.id) p) d
         cross join lateral (select count(*) filter (where nl.status = 'sent')::int enviados,
                                    count(*)::int tentados,
                                    max(nl.created_at) filter (where nl.status = 'sent') ultimo,
                                    coalesce(bool_or(nl.status in ('pending', 'retry')), false) aberto
                               from public.notification_logs nl
                              where nl.trigger_id = (select trigger_id from cfg)
                                and nl.entity_id = s.id and nl.created_at > d.desde) l
         where s.status::text = 'ativacao' and d.n > 0)
    select b.id, b.phone, b.n, b.desde, b.enviados, b.enviados + 1,
           case
               when cfg.modo = 'desligado' then 'rotina_desligada'
               when b.id = any (cfg.nunca) then 'na_lista_nunca'
               when cfg.modo = 'teste' and not b.id = any (cfg.somente) then 'fora_do_teste'
               when length(regexp_replace(coalesce(b.phone, ''), '\D', '', 'g')) not between 10 and 13 then 'telefone_invalido'
               when b.aberto then 'lembrete_na_fila'
               when b.enviados >= 3 then 'tres_lembretes_enviados'
               when b.tentados >= 6 then 'muitas_falhas'
               when b.enviados = 0 and b.desde > now() - interval '2 days' then 'documento_recente'
               when b.enviados = 1 and b.ultimo > now() - interval '3 days' then 'aguardando_intervalo'
               when b.enviados = 2 and b.ultimo > now() - interval '5 days' then 'aguardando_intervalo'
               when exists (select 1 from public.contacts c
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and (c.is_blocked or c.is_personal or c.ai_opt_out or c.force_human)) then 'contato_bloqueado_ou_com_equipe'
               when exists (select 1 from public.contacts c join public.conversations v on v.contact_id = c.id
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and (v.assigned_to_user_id is not null or v.contato_trava_humano
                                    or v.bot_silenced_until > now()
                                    or v.last_inbound_at > now() - interval '1 day')) then 'em_conversa'
               when exists (select 1 from public.contacts c join public.followup_enrollments e on e.contact_id = c.id
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and e.status in ('active', 'waiting_reply', 'paused_handoff', 'paused_manual')) then 'em_retomada_de_outro_agente'
           end
      from base b cross join cfg
$$;

-- Rotina diaria: cria um aviso por assinante elegivel. Quem envia e a aviso-assinante.
create or replace function public.lembrete_assinatura_rodar()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    r record;
    v_partes jsonb;
    v_n int := 0;
begin
    if not public.fn_eh_dia_util((now() at time zone 'America/Sao_Paulo')::date) then
        return jsonb_build_object('enfileirados', 0, 'motivo', 'nao_e_dia_util');
    end if;
    perform pg_advisory_xact_lock(hashtext('lembrete_assinatura_rodar'));
    for r in select * from public.lembrete_assinatura_situacao() where motivo is null loop
        v_partes := public.lembrete_assinatura_mensagens(r.assinante_id, r.proximo);
        continue when v_partes is null;
        insert into public.notification_logs (trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata)
        select c.trigger_id, 'subscriber', r.assinante_id, 'whatsapp', r.telefone,
               (select string_agg(x, E'\n\n' order by o) from jsonb_array_elements_text(v_partes) with ordinality t(x, o)),
               'pending',
               jsonb_build_object('recipient_role', 'self', 'tipo', 'lembrete_assinatura', 'numero', r.proximo, 'partes', v_partes)
          from public.lembrete_assinatura_config c;
        v_n := v_n + 1;
    end loop;
    return jsonb_build_object('enfileirados', v_n);
end $$;

-- Conferencia na hora do envio (o log pode ter esperado na fila). null = pode enviar.
create or replace function public.lembrete_assinatura_impedimento(p_log uuid)
returns text
language sql stable security definer set search_path = public, pg_temp as $$
    select case
        when c.modo = 'desligado' then 'rotina_desligada'
        when l.entity_id = any (c.nunca) then 'na_lista_nunca'
        when c.modo = 'teste' and not l.entity_id = any (c.somente) then 'fora_do_teste'
        when not exists (select 1 from public.subscribers s where s.id = l.entity_id and s.status::text = 'ativacao') then 'saiu_da_ativacao'
        when not exists (select 1 from public.assinante_documentos_pendentes(l.entity_id)) then 'ja_assinou'
    end
      from public.notification_logs l cross join public.lembrete_assinatura_config c
     where l.id = p_log
$$;

revoke all on function public.assinante_documentos_pendentes(uuid) from public, anon, authenticated;
revoke all on function public.lembrete_assinatura_mensagens(uuid, int) from public, anon, authenticated;
revoke all on function public.lembrete_assinatura_situacao() from public, anon, authenticated;
revoke all on function public.lembrete_assinatura_rodar() from public, anon, authenticated;
revoke all on function public.lembrete_assinatura_impedimento(uuid) from public, anon, authenticated;
grant execute on function public.assinante_documentos_pendentes(uuid) to service_role;
grant execute on function public.lembrete_assinatura_mensagens(uuid, int) to service_role;
grant execute on function public.lembrete_assinatura_situacao() to service_role;
grant execute on function public.lembrete_assinatura_rodar() to service_role;
grant execute on function public.lembrete_assinatura_impedimento(uuid) to service_role;

-- 09:30 em Brasilia, segunda a sexta (feriado bancario: a propria rotina pula).
select cron.unschedule(jobid) from cron.job where jobname = 'lembrete-assinatura';
select cron.schedule('lembrete-assinatura', '30 12 * * 1-5', $$select public.lembrete_assinatura_rodar()$$);

-- b2w_assinante passa a trazer contratos_pendentes (resto igual a 20261214b).
create or replace function public.b2w_mcp_assinante(p_telefone text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
    v_titulares jsonb;
    v_aviso     jsonb;
begin
    if not exists (select 1 from public.b2w_mcp_assinantes_do_telefone(p_telefone)) then
        return jsonb_build_object('assinante', false);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'titular_id', s.id,
               'primeiro_nome', nullif(split_part(btrim(coalesce(s.name, '')), ' ', 1), ''),
               'status', s.status,
               'cobranca_consolidada', s.billing_mode = 'consolidada',
               -- so em Ativacao: contrato/procuracao que falta assinar, com o link
               'contratos_pendentes', case when s.status::text = 'ativacao' then (
                    select coalesce(jsonb_agg(jsonb_build_object('documento', d.documento, 'link', d.link)
                                              order by d.documento), '[]'::jsonb)
                      from public.assinante_documentos_pendentes(s.id) d) else '[]'::jsonb end,
               'ucs', (select coalesce(jsonb_agg(jsonb_build_object(
                           'uc_id', u.id,
                           'numero_uc', u.numero_uc,
                           'endereco', nullif(btrim(concat_ws(', ', nullif(btrim(u.address ->> 'rua'), ''), nullif(btrim(u.address ->> 'numero'), ''), nullif(btrim(u.address ->> 'complemento'), ''))), ''),
                           'cidade', u.address ->> 'cidade',
                           'concessionaria', u.concessionaria,
                           'status', u.status,
                           'desconto_pct', u.desconto_assinante,
                           'dia_vencimento', u.dia_vencimento,
                           'fatura_atual', public.b2w_mcp_fatura_atual(u.id),
                           'faturas', (select coalesce(jsonb_agg(
                                            public.b2w_mcp_pagamento_da_fatura(i) || jsonb_build_object(
                                                'status', i.status,
                                                'status_asaas', i.asaas_status,
                                                'consumo_kwh', i.consumo_kwh,
                                                'consumo_compensado_kwh', i.consumo_compensado,
                                                'tarifa_concessionaria', i.tarifa_concessionaria,
                                                'desconto_aplicado', i.desconto_aplicado,
                                                'economia', i.economia_reais,
                                                'iluminacao_publica', i.iluminacao_publica,
                                                'outros_lancamentos', i.outros_lancamentos,
                                                'valor_conta_concessionaria', i.valor_concessionaria,
                                                'saldo_kwh', i.saldo_kwh,
                                                'demonstrativo', public.b2w_mcp_demonstrativo(i.id))
                                            order by i.mes_referencia desc), '[]'::jsonb)
                                         from (select * from public.invoices i
                                                where i.uc_id = u.id
                                                  and not coalesce(i.is_placeholder, false)
                                                  and i.status::text not in ('cancelado', 'cancelada', 'sem_faturamento', 'erro')
                                                order by i.mes_referencia desc limit 6) i))
                           order by u.created_at), '[]'::jsonb)
                         from public.consumer_units u
                        where u.subscriber_id = s.id
                          and u.status::text not in ('cancelado')
                          -- registro antigo de troca de titularidade, sem fatura, ao lado da UC atual
                          and not (u.status::text = 'desligado_por_tt'
                                   and exists (select 1 from public.consumer_units x
                                                where x.subscriber_id = u.subscriber_id and x.numero_uc = u.numero_uc
                                                  and x.id <> u.id and x.status::text not in ('cancelado', 'desligado_por_tt'))
                                   and not exists (select 1 from public.invoices f
                                                    where f.uc_id = u.id and not coalesce(f.is_placeholder, false)
                                                      and f.status::text not in ('cancelado', 'cancelada', 'sem_faturamento', 'erro'))))
           ) order by s.created_at), '[]'::jsonb)
      into v_titulares
      from public.b2w_mcp_assinantes_do_telefone(p_telefone) s;

    -- Ultimo aviso da regua para este telefone (7 dias): contexto para responder.
    select jsonb_build_object(
               'gatilho', t.name,
               'entidade', l.entity_type,
               'entidade_id', l.entity_id,
               'enviado_em', to_char(l.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI'))
      into v_aviso
      from public.notification_logs l
      left join public.notification_triggers t on t.id = l.trigger_id
     where l.channel = 'whatsapp' and l.status = 'sent'
       and l.created_at > now() - interval '7 days'
       and coalesce(l.metadata->>'recipient_role', 'self') in ('self', 'subscriber')
       and public.central_mesmo_telefone(l.recipient, p_telefone)
     order by l.created_at desc
     limit 1;

    return jsonb_build_object(
        'assinante', true,
        'primeiro_nome', v_titulares -> 0 ->> 'primeiro_nome',
        'titulares', v_titulares,
        'ultimo_aviso', v_aviso);
end
$$;
