-- Clara · Assinantes (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §3 e §10).
-- RPCs do b2w-mcp (so service_role). O telefone vem do cabecalho do Deskcomm, nunca do modelo.

-- ---------------------------------------------------------------------------
-- Dias uteis
-- ---------------------------------------------------------------------------
create or replace function public.fn_somar_dias_uteis(p_inicio date, p_n int)
returns date language plpgsql stable as $$
declare d date := p_inicio; n int := 0;
begin
    if p_inicio is null then return null; end if;
    while n < greatest(p_n, 0) loop
        d := d + 1;
        if public.fn_eh_dia_util(d) then n := n + 1; end if;
    end loop;
    return d;
end $$;

revoke all on function public.fn_somar_dias_uteis(date, int) from public, anon, authenticated;
grant execute on function public.fn_somar_dias_uteis(date, int) to service_role;

-- ---------------------------------------------------------------------------
-- Tentativas de segunda via por CPF/CNPJ + UC (bloqueio: 3 recusas por hora)
-- ---------------------------------------------------------------------------
create table if not exists public.b2w_mcp_segunda_via_tentativas (
    id         bigint generated always as identity primary key,
    telefone   text not null,
    ok         boolean not null,
    criado_em  timestamptz not null default now()
);
create index if not exists b2w_mcp_sv_tent_tel on public.b2w_mcp_segunda_via_tentativas (telefone, criado_em desc);
alter table public.b2w_mcp_segunda_via_tentativas enable row level security;
revoke all on public.b2w_mcp_segunda_via_tentativas from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Titulares deste telefone
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_assinantes_do_telefone(p_telefone text)
returns setof public.subscribers
language sql stable security definer set search_path = public, pg_temp
as $$
    select s.* from public.subscribers s
     where p_telefone is not null
       and s.status::text in ('ativacao', 'contrato_assinado', 'ativo', 'ativo_inadimplente', 'cancelado_inadimplente')
       and public.central_mesmo_telefone(s.phone, p_telefone)
$$;

-- Campos de pagamento de uma fatura (o que vai na segunda via).
create or replace function public.b2w_mcp_pagamento_da_fatura(i public.invoices)
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'fatura_id', i.id,
        'mes_referencia', to_char(i.mes_referencia, 'YYYY-MM'),
        'valor', i.valor_a_pagar,
        'vencimento', i.vencimento,
        'vencida', i.status::text = 'atrasado' or (i.status::text = 'a_vencer' and i.vencimento < (now() at time zone 'America/Sao_Paulo')::date),
        'paga', i.status::text in ('pago', 'confirmado') or i.asaas_status in ('RECEIVED', 'PAID', 'CONFIRMED', 'RECEIVED_IN_CASH'),
        'link_boleto', i.asaas_boleto_url,
        'linha_digitavel', i.linha_digitavel,
        'pix_copia_e_cola', i.pix_string,
        'pdf', i.asaas_pdf_storage_url)
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_assinante: tudo do titular dono do telefone
-- ---------------------------------------------------------------------------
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
               'ucs', (select coalesce(jsonb_agg(jsonb_build_object(
                           'uc_id', u.id,
                           'numero_uc', u.numero_uc,
                           'endereco', nullif(btrim(concat_ws(', ', u.address ->> 'rua', u.address ->> 'numero')), ''),
                           'cidade', u.address ->> 'cidade',
                           'concessionaria', u.concessionaria,
                           'status', u.status,
                           'desconto_pct', u.desconto_assinante,
                           'dia_vencimento', u.dia_vencimento,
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
                                                'saldo_kwh', i.saldo_kwh)
                                            order by i.mes_referencia desc), '[]'::jsonb)
                                         from (select * from public.invoices i
                                                where i.uc_id = u.id
                                                  and not coalesce(i.is_placeholder, false)
                                                  and i.status::text not in ('cancelado', 'cancelada', 'sem_faturamento', 'erro')
                                                order by i.mes_referencia desc limit 6) i))
                           order by u.created_at), '[]'::jsonb)
                         from public.consumer_units u
                        where u.subscriber_id = s.id
                          and u.status::text not in ('cancelado'))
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

-- ---------------------------------------------------------------------------
-- b2w_mcp_segunda_via
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_segunda_via(
    p_telefone text, p_fatura_id uuid, p_cpf_cnpj text, p_numero_uc text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
    i        public.invoices;
    v_doc    text := regexp_replace(coalesce(p_cpf_cnpj, ''), '\D', '', 'g');
    v_uc_num text := regexp_replace(coalesce(p_numero_uc, ''), '\D', '', 'g');
    v_uc     uuid;
    v_abertas jsonb;
begin
    -- 1. Titular: fatura de uma UC dele.
    if p_fatura_id is not null then
        select f.* into i from public.invoices f
          join public.consumer_units u on u.id = f.uc_id
         where f.id = p_fatura_id
           and u.subscriber_id in (select s.id from public.b2w_mcp_assinantes_do_telefone(p_telefone) s);
        if not found then
            return jsonb_build_object('ok', false, 'motivo', 'fatura_nao_e_deste_titular');
        end if;
        return jsonb_build_object('ok', true, 'titular', true, 'faturas', jsonb_build_array(public.b2w_mcp_pagamento_da_fatura(i)));
    end if;

    -- 2. Outro telefone: CPF/CNPJ + UC, com bloqueio de 3 recusas por hora.
    if (select count(*) from public.b2w_mcp_segunda_via_tentativas t
         where t.telefone = coalesce(p_telefone, '') and not t.ok and t.criado_em > now() - interval '1 hour') >= 3 then
        return jsonb_build_object('ok', false, 'motivo', 'bloqueado');
    end if;
    if length(v_doc) not in (11, 14) or length(v_uc_num) < 4 then
        return jsonb_build_object('ok', false, 'motivo', 'dados_incompletos');
    end if;

    select u.id into v_uc
      from public.consumer_units u
      join public.subscribers s on s.id = u.subscriber_id
     where regexp_replace(coalesce(u.numero_uc, ''), '\D', '', 'g') = v_uc_num
       and (regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g') = v_doc
            or regexp_replace(coalesce(u.cpf_cnpj_fatura, ''), '\D', '', 'g') = v_doc)
     limit 1;

    insert into public.b2w_mcp_segunda_via_tentativas (telefone, ok) values (coalesce(p_telefone, ''), v_uc is not null);
    if v_uc is null then
        return jsonb_build_object('ok', false, 'motivo', 'nao_confere');
    end if;

    select coalesce(jsonb_agg(public.b2w_mcp_pagamento_da_fatura(f) order by f.vencimento), '[]'::jsonb)
      into v_abertas
      from (select * from public.invoices f
             where f.uc_id = v_uc and f.status::text in ('a_vencer', 'atrasado')
               and not coalesce(f.is_placeholder, false)
             order by f.vencimento limit 3) f;

    return jsonb_build_object('ok', true, 'titular', false, 'faturas', v_abertas);
end
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_registrar_pedido: protocolo + historico (so o titular do telefone)
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_registrar_pedido(
    p_telefone text, p_tipo text, p_uc_id uuid, p_fatura_id uuid, p_resumo text,
    p_prioridade text default 'normal', p_conta text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
    u        public.consumer_units;
    v_titulo text;
    v_prazo  int;
    v_ate    date;
    v_proto  public.protocols;
    v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
    v_texto  text;
    v_meta   jsonb;
begin
    if p_tipo is null or p_tipo not in ('contestacao', 'parcelamento', 'alteracao_vencimento', 'cancelamento',
                      'pagamento_nao_compensado', 'outro') then
        return jsonb_build_object('ok', false, 'motivo', 'tipo_invalido');
    end if;
    if nullif(btrim(coalesce(p_resumo, '')), '') is null then
        return jsonb_build_object('ok', false, 'motivo', 'resumo_vazio');
    end if;

    select x.* into u from public.consumer_units x
     where x.id = p_uc_id
       and x.subscriber_id in (select s.id from public.b2w_mcp_assinantes_do_telefone(p_telefone) s);
    if not found then
        return jsonb_build_object('ok', false, 'motivo', 'uc_nao_e_deste_titular');
    end if;
    if p_fatura_id is not null
       and not exists (select 1 from public.invoices f where f.id = p_fatura_id and f.uc_id = u.id) then
        return jsonb_build_object('ok', false, 'motivo', 'fatura_nao_e_desta_uc');
    end if;

    v_titulo := case p_tipo
        when 'contestacao' then 'Contestação de valor'
        when 'parcelamento' then 'Pedido de parcelamento'
        when 'alteracao_vencimento' then 'Alteração de vencimento'
        when 'cancelamento' then 'Pedido de cancelamento'
        when 'pagamento_nao_compensado' then 'Pagamento não compensado'
        else 'Atendimento ao assinante' end
        || ' - UC ' || coalesce(u.numero_uc, '?');

    perform pg_advisory_xact_lock(hashtext('clara_pedido:' || coalesce(p_fatura_id, u.id)::text || ':' || p_tipo));

    -- Mesmo pedido aberto nas ultimas 24 h: devolve o existente (o modelo pode chamar duas vezes).
    select * into v_proto from public.protocols p
     where p.title = v_titulo and p.status in ('gerar', 'em_tratativa', 'atrasado')
       and p.linked_entity_id = coalesce(p_fatura_id, u.id)
       and p.created_at > now() - interval '24 hours'
     order by p.created_at desc limit 1;
    if found then
        -- Segundo assunto no mesmo protocolo: registra no historico para nao se perder.
        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('protocol', v_proto.id,
                'Novo pedido pelo WhatsApp (Clara): ' || left(btrim(p_resumo), 2000),
                jsonb_build_object('origem', 'clara_assinantes', 'protocol_id', v_proto.id, 'tipo', p_tipo,
                                   'message', 'Novo pedido pelo WhatsApp (Clara): ' || left(btrim(p_resumo), 2000)));
        return jsonb_build_object('ok', true, 'ja_existia', true,
            'protocolo', upper(left(v_proto.id::text, 8)),
            'prazo_dias_uteis', v_proto.deadline_days,
            'prazo_ate', to_char(v_proto.due_date at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'));
    end if;

    v_prazo := case when p_tipo = 'cancelamento' or p_prioridade = 'alta' then 1 else 2 end;
    v_ate   := public.fn_somar_dias_uteis(v_hoje, v_prazo);

    insert into public.protocols (title, description, status, linked_entity_type, linked_entity_id,
                                  deadline_days, due_date, created_by)
    values (v_titulo,
            left(btrim(p_resumo), 2000) || E'\n\nRegistrado pela Clara (WhatsApp)'
                || case when p_prioridade = 'alta' then ' - PRIORIDADE ALTA' else '' end || '.',
            'gerar',
            case when p_fatura_id is not null then 'conta_energia' else 'unidade_consumidora' end,
            coalesce(p_fatura_id, u.id), v_prazo,
            (v_ate + time '18:00') at time zone 'America/Sao_Paulo', null)
    returning * into v_proto;

    if p_tipo = 'contestacao' and p_conta = 'concessionaria' and p_fatura_id is not null then
        update public.invoices
           set energy_bill_status = case when energy_bill_status in ('pago', 'inconsistente_pago', 'contestada_pago')
                                         then 'contestada_pago' else 'contestada' end
         where id = p_fatura_id
           and coalesce(energy_bill_status, '') not in ('contestada', 'contestada_pago');
    end if;

    v_texto := 'Clara registrou pelo WhatsApp: ' || v_titulo || ' (protocolo ' || upper(left(v_proto.id::text, 8))
               || ', retorno até ' || to_char(v_ate, 'DD/MM/YYYY') || ').';
    v_meta  := jsonb_build_object('origem', 'clara_assinantes', 'protocol_id', v_proto.id, 'tipo', p_tipo, 'message', v_texto);
    insert into public.crm_history (entity_type, entity_id, content, metadata)
    values ('uc', u.id, v_texto, v_meta), ('protocol', v_proto.id, v_texto, v_meta);
    if p_fatura_id is not null then
        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', p_fatura_id, v_texto, v_meta);
    end if;

    return jsonb_build_object('ok', true, 'ja_existia', false,
        'protocolo', upper(left(v_proto.id::text, 8)),
        'prazo_dias_uteis', v_prazo,
        'prazo_ate', to_char(v_ate, 'YYYY-MM-DD'));
end
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_identificar: igual ao da Paula (20261207a) em tipo/primeiro_nome + campo novo assinante
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.b2w_mcp_identificar(p_telefone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_tel       text := ponte_deskcomm.fn_telefone(p_telefone);
    v_nome      text;
    v_parceiro  boolean;
    v_assinante boolean;
begin
    if v_tel is null then
        return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', false, 'assinante', false);
    end if;

    select exists (select 1 from public.originators_v2 o
                    where o.ativo and public.central_mesmo_telefone(o.phone, v_tel))
      into v_parceiro;
    select exists (select 1 from public.b2w_mcp_assinantes_do_telefone(v_tel)) into v_assinante;

    select n into v_nome from (
        select s.name as n from subscribers s
         where s.status in ('contrato_assinado', 'ativo', 'ativo_inadimplente')
           and ponte_deskcomm.fn_telefone(s.phone) = v_tel
        union all
        select f.name from suppliers f
         where f.status in ('ativo', 'contrato_assinado') and ponte_deskcomm.fn_telefone(f.phone) = v_tel
        union all
        select o.name from originators_v2 o
         where o.ativo and ponte_deskcomm.fn_telefone(o.phone) = v_tel
    ) t limit 1;
    if found then
        return jsonb_build_object('tipo', 'cliente_ativo',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro, 'assinante', v_assinante);
    end if;

    select l.name into v_nome from leads l
     where ponte_deskcomm.fn_telefone(l.phone) = v_tel
       and l.arquivado_em is null
       and l.created_at < now() - interval '2 hours'
     order by l.updated_at desc nulls last
     limit 1;
    if found then
        return jsonb_build_object('tipo', 'lead_retorno',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro, 'assinante', v_assinante);
    end if;

    return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', v_parceiro, 'assinante', v_assinante);
end;
$function$;

revoke all on function public.b2w_mcp_assinantes_do_telefone(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_pagamento_da_fatura(public.invoices) from public, anon, authenticated;
revoke all on function public.b2w_mcp_assinante(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_segunda_via(text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_registrar_pedido(text, text, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_identificar(text) from public, anon, authenticated;
grant execute on function public.b2w_mcp_assinante(text) to service_role;
grant execute on function public.b2w_mcp_segunda_via(text, uuid, text, text) to service_role;
grant execute on function public.b2w_mcp_registrar_pedido(text, text, uuid, uuid, text, text, text) to service_role;
grant execute on function public.b2w_mcp_identificar(text) to service_role;

-- Fonte da FAQ da Clara: a deskcomm-base so cria a fonte no Deskcomm se a chave existir aqui.
insert into ponte_deskcomm.fontes_base (chave) values ('assinantes_faq') on conflict (chave) do nothing;
