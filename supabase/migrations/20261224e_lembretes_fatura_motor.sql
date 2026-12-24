-- Lembretes de fatura: conserta o motor, sem ligar nada.
--
-- Desde junho/2026 nenhum lembrete saía: a função das variáveis lia a coluna
-- invoices.valor_total, que não existe. O erro também desfazia a mudança da
-- fatura para 'atrasado'. Consertar só a coluna soltaria os avisos de 1, 7, 15
-- e 30 dias de uma vez, e um por UC na fatura consolidada.
--
-- Aqui: um lembrete por cobrança, no dia dele. O envio automático e os textos
-- ficam na migração 20261224f.

create or replace function public.fn_dados_cobranca(p_invoice uuid)
returns table (assinante text, email text, telefone text, mes text, vencimento date, valor text,
               link text, ucs text, status text, concessionaria text,
               primeiro_nome text, mes_extenso text, imovel text)
language sql stable security definer set search_path = public, pg_temp
as $$
    with base as (select * from public.invoices where id = p_invoice),
    grupo as (
        select i.* from public.invoices i, base b
         where i.id = b.id
            or (b.consolidated_invoice_id is not null and i.consolidated_invoice_id = b.consolidated_invoice_id
                and i.status::text <> 'cancelado')
    )
    select s.name, s.email, s.phone,
           (select string_agg(m, ' e ' order by o) from (
                select to_char(g.mes_referencia, 'MM/YYYY') m, min(g.mes_referencia) o from grupo g
                 where g.mes_referencia is not null group by 1) x),
           coalesce(c.due_date, b.vencimento),
           translate(to_char(round(coalesce(c.total_value, b.valor_a_pagar), 2), 'FM999,999,990.00'), ',.', '.,'),
           nullif(coalesce(c.asaas_boleto_url, b.asaas_boleto_url), ''),
           (select string_agg(distinct u2.numero_uc, ', ') from grupo g join public.consumer_units u2 on u2.id = g.uc_id),
           b.status::text, coalesce(b.concessionaria, u.concessionaria),
           -- Empresa é chamada pelo nome inteiro.
           case when length(regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g')) = 14 then btrim(s.name)
                else initcap(split_part(btrim(s.name), ' ', 1)) end,
           (select string_agg(m, ' e ' order by o) from (
                select distinct (array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto',
                                       'setembro','outubro','novembro','dezembro'])[extract(month from g.mes_referencia)::int] m,
                       date_trunc('month', g.mes_referencia) o from grupo g where g.mes_referencia is not null) x),
           case when (select count(distinct g.uc_id) from grupo g) > 1
                then (select count(distinct g.uc_id) from grupo g) || ' unidades'
                else 'UC ' || concat_ws(', ', u.numero_uc, nullif(btrim(u.address ->> 'rua'), ''),
                                        nullif(btrim(u.address ->> 'numero'), ''), nullif(btrim(u.address ->> 'complemento'), '')) end
      from base b
      join public.consumer_units u on u.id = b.uc_id
      left join public.consolidated_invoices c on c.id = b.consolidated_invoice_id
      left join public.subscribers s on s.id = coalesce(c.subscriber_id, u.subscriber_id);
$$;

CREATE OR REPLACE FUNCTION public.fn_replace_notification_variables(p_text text, p_entity_type text, p_entity_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    v_result TEXT := p_text;
    v_data RECORD;
    v_valor TEXT;
BEGIN
    -- LEAD
    IF p_entity_type = 'lead' THEN
        SELECT name, email, phone as telefone, status, concessionaria, address INTO v_data FROM public.leads WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome do Lead}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Nome Completo do Lead}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Status do Lead}}', COALESCE(v_data.status::TEXT, ''));
            v_result := REPLACE(v_result, '{{Concessionária}}', COALESCE(v_data.concessionaria, ''));
            v_result := REPLACE(v_result, '{{Endereço}}', public.fn_format_json_address(v_data.address));
        END IF;

    -- ASSINANTE (SUBSCRIBER)
    ELSIF p_entity_type = 'subscriber' THEN
        SELECT name, email, phone as telefone, status, cpf_cnpj, address INTO v_data FROM public.subscribers WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome do Assinante}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Nome Completo do Assinante}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Status do Assinante}}', COALESCE(v_data.status::TEXT, ''));
            v_result := REPLACE(v_result, '{{CPF/CNPJ}}', COALESCE(v_data.cpf_cnpj, ''));
            v_result := REPLACE(v_result, '{{Endereço}}', public.fn_format_json_address(v_data.address));
        END IF;

    -- UNIDADE CONSUMIDORA (CONSUMER_UNIT)
    ELSIF p_entity_type = 'consumer_unit' THEN
        SELECT
            c.numero_uc,
            c.address,
            c.status::TEXT as status,
            c.concessionaria,
            s.name as subscriber_name,
            s.email,
            s.phone as telefone
        INTO v_data
        FROM public.consumer_units c
        LEFT JOIN public.subscribers s ON s.id = c.subscriber_id
        WHERE c.id = p_entity_id;

        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Unidade Consumidora}}', COALESCE(v_data.numero_uc, ''));
            v_result := REPLACE(v_result, '{{Endereço da UC}}', public.fn_format_json_address(v_data.address));
            v_result := REPLACE(v_result, '{{Status da UC}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Número da UC}}', COALESCE(v_data.numero_uc, ''));
            v_result := REPLACE(v_result, '{{Concessionária}}', COALESCE(v_data.concessionaria, ''));
            v_result := REPLACE(v_result, '{{Nome do Assinante}}', COALESCE(v_data.subscriber_name, ''));
        END IF;

    -- FATURA (INVOICE)
    ELSIF p_entity_type = 'invoice' THEN
        -- A fatura vale pela cobrança: a consolidada tem um boleto para várias UCs.
        SELECT f.*, f.telefone AS phone INTO v_data FROM public.fn_dados_cobranca(p_entity_id) f;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome do Assinante}}', COALESCE(v_data.assinante, ''));
            v_result := REPLACE(v_result, '{{Primeiro Nome}}', COALESCE(v_data.primeiro_nome, ''));
            v_result := REPLACE(v_result, '{{Mês por Extenso}}', COALESCE(v_data.mes_extenso, ''));
            v_result := REPLACE(v_result, '{{Imóvel}}', COALESCE(v_data.imovel, ''));
            v_result := REPLACE(v_result, '{{Dia do Vencimento}}', COALESCE(to_char(v_data.vencimento, 'DD/MM'), ''));
            v_result := REPLACE(v_result, '{{Mês de Referência da Fatura}}', COALESCE(v_data.mes, ''));
            v_result := REPLACE(v_result, '{{Mês de Referência}}', COALESCE(v_data.mes, ''));
            v_result := REPLACE(v_result, '{{Vencimento da Fatura}}', COALESCE(to_char(v_data.vencimento, 'DD/MM/YYYY'), ''));
            v_result := REPLACE(v_result, '{{Valor da Fatura}}', COALESCE(v_data.valor, ''));
            v_result := REPLACE(v_result, '{{Valor Total}}', COALESCE(v_data.valor, ''));
            v_result := REPLACE(v_result, '{{Link do Boleto}}', COALESCE(v_data.link, ''));
            v_result := REPLACE(v_result, '{{Unidade Consumidora}}', COALESCE(v_data.ucs, ''));
            v_result := REPLACE(v_result, '{{Status da Fatura}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Concessionária}}', COALESCE(v_data.concessionaria, ''));
        END IF;

    -- ORIGINADOR (ORIGINATOR)
    ELSIF p_entity_type = 'originator' THEN
        -- originators_v2 não tem coluna status: o rótulo é licenca_status (o SELECT
        -- antigo dava erro 42703 e derrubava quem disparasse a notificação).
        SELECT name, email, phone as telefone, licenca_status::TEXT as status, address INTO v_data FROM public.originators_v2 WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome do Originador}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Nome Completo do Originador}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Status do Originador}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Endereço}}', public.fn_format_json_address(v_data.address));
        END IF;

    -- FORNECEDOR (SUPPLIER)
    ELSIF p_entity_type = 'supplier' THEN
        SELECT name, email, phone as telefone, status::TEXT as status, address INTO v_data FROM public.suppliers WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome do Fornecedor}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Nome Completo do Fornecedor}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Status do Fornecedor}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Endereço}}', public.fn_format_json_address(v_data.address));
        END IF;

    -- USINA (POWER_PLANT)
    ELSIF p_entity_type = 'power_plant' THEN
        SELECT name, status::TEXT as status, concessionaria, address INTO v_data FROM public.usinas WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Nome da Usina}}', COALESCE(v_data.name, ''));
            v_result := REPLACE(v_result, '{{Status da Usina}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Concessionária}}', COALESCE(v_data.concessionaria, ''));
            v_result := REPLACE(v_result, '{{Endereço}}', public.fn_format_json_address(v_data.address));
        END IF;

    -- RESGATE DE SALDO / PAGAMENTO PIX (FINANCIAL_TRANSFER)
    ELSIF p_entity_type = 'financial_transfer' THEN
        SELECT
            ft.amount,
            ft.status::TEXT as status,
            ft.destination_type,
            ft.created_at,
            s.name as supplier_name,
            s.email as supplier_email,
            s.phone as supplier_phone,
            COALESCE(s.pix_key, o.pix_key) as pix_key,
            COALESCE(s.pix_key_type, o.pix_key_type) as pix_key_type,
            o.name as originator_name,
            o.email as originator_email,
            o.phone as originator_phone
        INTO v_data
        FROM public.financial_transfers ft
        LEFT JOIN public.suppliers s ON s.id = ft.destination_id AND ft.destination_type = 'supplier'
        LEFT JOIN public.originators_v2 o ON o.id = ft.destination_id AND ft.destination_type = 'originator'
        WHERE ft.id = p_entity_id;

        IF FOUND THEN
            v_valor := 'R$ ' || translate(to_char(v_data.amount::numeric, 'FM999,999,990.00'), ',.', '.,');
            v_result := REPLACE(v_result, '{{Valor do Resgate}}', v_valor);
            v_result := REPLACE(v_result, '{{Valor del Resgate}}', v_valor);
            v_result := REPLACE(v_result, '{{Valor de Resgate}}', v_valor);
            v_result := REPLACE(v_result, '{{Valor Resgatado}}', v_valor);
            v_result := REPLACE(v_result, '{{Valor do Pagamento}}', v_valor);
            v_result := REPLACE(v_result, '{{Valor}}', v_valor);
            v_result := REPLACE(v_result, '{{Status do Resgate}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Chave PIX}}', COALESCE(v_data.pix_key, ''));
            v_result := REPLACE(v_result, '{{Tipo de Chave PIX}}', COALESCE(v_data.pix_key_type, ''));
            v_result := REPLACE(v_result, '{{Nome do Fornecedor}}', COALESCE(v_data.supplier_name, ''));
            v_result := REPLACE(v_result, '{{Nome do Originador}}', COALESCE(v_data.originator_name, ''));
            v_result := REPLACE(v_result, '{{Nome Completo do Originador}}', COALESCE(v_data.originator_name, ''));
            v_result := REPLACE(v_result, '{{Data do Resgate}}', to_char(v_data.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'));
            v_result := REPLACE(v_result, '{{Data do Pagamento}}', to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY'));
            -- Fallbacks genéricos
            v_result := REPLACE(v_result, '{{email}}', COALESCE(v_data.supplier_email, v_data.originator_email, ''));
            v_result := REPLACE(v_result, '{{telefone}}', COALESCE(v_data.supplier_phone, v_data.originator_phone, ''));
        END IF;
    END IF;

    -- Campos genéricos
    IF v_data IS NOT NULL AND p_entity_type <> 'financial_transfer' THEN
        BEGIN
            v_result := REPLACE(v_result, '{{email}}', COALESCE(v_data.email::TEXT, ''));
        EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN
            v_result := REPLACE(v_result, '{{telefone}}', COALESCE(v_data.telefone::TEXT, ''));
        EXCEPTION WHEN OTHERS THEN NULL; END;
    END IF;

    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_process_notification_triggers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    v_trigger RECORD;
    v_processed_body TEXT;
    v_recipient_type TEXT;
    v_recipient TEXT;
    v_custom_phone TEXT;
    v_event_type TEXT;
BEGIN
    IF TG_ARGV[0] = 'consumer_unit' THEN
        IF NEW.tipo_unidade = 'geradora' THEN
            RETURN NEW;
        END IF;
    END IF;

    IF TG_ARGV[0] = 'financial_transfer' THEN
        IF NEW.destination_type = 'originator' AND NEW.status::text = 'completed' THEN
            IF TG_OP = 'INSERT' THEN
                PERFORM public.fn_notificar_pagamento_originador(NEW.id);
            ELSIF OLD.status::text IS DISTINCT FROM 'completed' THEN
                PERFORM public.fn_notificar_pagamento_originador(NEW.id);
            END IF;
        END IF;
    END IF;

    IF (TG_OP = 'INSERT') THEN
        v_event_type := 'Criação de Registro';
    ELSE
        v_event_type := 'Alteração de Status';
    END IF;

    FOR v_trigger IN
        SELECT * FROM public.notification_triggers
        WHERE entity_type = TG_ARGV[0]
        AND trigger_status = NEW.status::TEXT
        AND (trigger_event = v_event_type OR trigger_event IS NULL OR trigger_event = '' OR trigger_event = 'Qualquer Alteração')
        AND is_active = true
        -- Lembrete com prazo (1, 7, 15 dias...) sai pela rotina diária, um por vez.
        AND NOT (TG_ARGV[0] = 'invoice' AND COALESCE(delay_type, 'immediate') <> 'immediate')
    LOOP
        v_processed_body := public.fn_replace_notification_variables(v_trigger.message_body, v_trigger.entity_type, NEW.id);

        FOREACH v_recipient_type IN ARRAY v_trigger.recipient_types
        LOOP
            v_recipient := NULL;

            IF v_recipient_type = 'self' OR v_recipient_type = 'subscriber' OR v_recipient_type = 'supplier' THEN
                IF TG_ARGV[0] = 'subscriber' OR TG_ARGV[0] = 'lead' THEN
                    SELECT phone INTO v_recipient FROM (
                        SELECT phone FROM public.leads WHERE id = NEW.id
                        UNION ALL
                        SELECT phone FROM public.subscribers WHERE id = NEW.id
                    ) s LIMIT 1;
                ELSIF TG_ARGV[0] = 'supplier' THEN
                    SELECT phone INTO v_recipient FROM public.suppliers WHERE id = NEW.id;
                ELSIF TG_ARGV[0] = 'consumer_unit' THEN
                    SELECT s.phone INTO v_recipient
                    FROM public.subscribers s
                    JOIN public.consumer_units c ON c.subscriber_id = s.id
                    WHERE c.id = NEW.id;
                ELSIF TG_ARGV[0] = 'invoice' THEN
                    SELECT s.phone INTO v_recipient
                    FROM public.subscribers s
                    JOIN public.consumer_units c ON c.subscriber_id = s.id
                    WHERE c.id = NEW.uc_id;
                ELSIF TG_ARGV[0] = 'financial_transfer' THEN
                    IF NEW.destination_type = 'supplier' THEN
                        SELECT CASE WHEN v_trigger.channel = 'email' THEN email ELSE phone END INTO v_recipient
                        FROM public.suppliers
                        WHERE id = NEW.destination_id;
                    END IF;
                END IF;

            ELSIF v_recipient_type = 'originator' THEN
                IF TG_ARGV[0] = 'lead' THEN
                    SELECT o.phone INTO v_recipient FROM public.originators_v2 o JOIN public.leads l ON l.originator_id = o.id WHERE l.id = NEW.id;
                ELSIF TG_ARGV[0] = 'subscriber' THEN
                    SELECT o.phone INTO v_recipient FROM public.originators_v2 o JOIN public.subscribers s ON s.originator_id = o.id WHERE s.id = NEW.id;
                ELSIF TG_ARGV[0] = 'consumer_unit' THEN
                    SELECT o.phone INTO v_recipient FROM public.originators_v2 o JOIN public.subscribers s ON s.originator_id = o.id JOIN public.consumer_units c ON c.subscriber_id = s.id WHERE c.id = NEW.id;
                ELSIF TG_ARGV[0] = 'invoice' THEN
                    SELECT o.phone INTO v_recipient FROM public.originators_v2 o JOIN public.subscribers s ON s.originator_id = o.id JOIN public.consumer_units c ON c.subscriber_id = s.id WHERE c.id = NEW.uc_id;
                END IF;
            END IF;

            IF v_recipient IS NOT NULL AND v_recipient <> '' THEN
                INSERT INTO public.notification_logs (
                    trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata
                ) VALUES (
                    v_trigger.id, v_trigger.entity_type, NEW.id, v_trigger.channel, v_recipient, v_processed_body, 'pending',
                    jsonb_build_object('recipient_role', v_recipient_type)
                );
            END IF;
        END LOOP;

        IF v_trigger.custom_recipients IS NOT NULL AND v_trigger.custom_recipients <> '' THEN
            FOR v_custom_phone IN SELECT trim(s) FROM unnest(string_to_array(v_trigger.custom_recipients, ';')) s
            LOOP
                IF v_custom_phone <> '' THEN
                    INSERT INTO public.notification_logs (
                        trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata
                    ) VALUES (
                        v_trigger.id, v_trigger.entity_type, NEW.id, v_trigger.channel, v_custom_phone, v_processed_body, 'pending',
                        jsonb_build_object('recipient_role', 'custom_list')
                    );
                END IF;
            END LOOP;
        END IF;

    END LOOP;

    RETURN NEW;
END;
$function$;

-- O que sairia numa data: uma linha por cobrança, com o motivo quando não sai.
create or replace function public.fn_lembretes_fatura(
    p_hoje date default (now() at time zone 'America/Sao_Paulo')::date)
returns table (trigger_id uuid, gatilho text, invoice_id uuid, canal text, telefone text, assinante text,
               vencimento date, texto text, impedimento text)
language sql stable security definer set search_path = public, pg_temp
as $$
    with cobranca as (
        select (array_agg(i.id order by i.id))[1] id, array_agg(i.id) ids,
               coalesce(c.due_date, max(i.vencimento)) venc,
               bool_and(i.status::text = 'atrasado') atrasada,
               bool_or(i.status::text = 'pago') paga
          from public.invoices i
          left join public.consolidated_invoices c on c.id = i.consolidated_invoice_id
         where i.asaas_payment_id is not null and i.status::text in ('a_vencer', 'atrasado', 'pago')
         group by coalesce(i.consolidated_invoice_id, i.id), c.due_date
    ), candidato as (
        select c.*, t.id tid, t.name, t.channel, t.message_body,
               row_number() over (partition by c.id order by t.delay_days desc) ordem
          from cobranca c
          join public.notification_triggers t on t.entity_type = 'invoice' and t.is_active
          -- Próximo dia em que este gatilho pode enviar.
          cross join lateral (select min(d)::date prox from generate_series(p_hoje + 1, p_hoje + 7, interval '1 day') d
                               where t.allowed_days @> to_jsonb(extract(dow from d)::int)) p
         where not c.paga
           and t.allowed_days @> to_jsonb(extract(dow from p_hoje)::int)
           and case t.delay_type
               -- Se o dia certo cai em dia sem envio, antecipa.
               when 'before_due' then not c.atrasada and c.venc > p_hoje and c.venc - t.delay_days < p.prox
               -- Conta do dia útil em que o banco aceita sem atraso. Se falhar,
               -- ainda sai até 3 dias depois; mais velho que isso, fica para o próximo.
               when 'after_due' then c.atrasada
                    and p_hoje - (public.fn_proximo_dia_util(c.venc) + t.delay_days) between 0 and 3
               else false end
    )
    select c.tid, c.name, c.id, c.channel, d.telefone, d.assinante, c.venc, x.texto,
           case when public.fn_fatura_em_debito_automatico(c.id) then 'débito automático'
                when coalesce(d.telefone, '') = '' then 'assinante sem telefone'
                when d.link is null then 'cobrança sem link do boleto'
                when x.texto like '%{{%' then 'texto com variável desconhecida'
           end
      from candidato c
      cross join lateral public.fn_dados_cobranca(c.id) d
      cross join lateral (select public.fn_replace_notification_variables(c.message_body, 'invoice', c.id) texto) x
     where c.ordem = 1
       and not exists (select 1 from public.notification_logs l
                        where l.trigger_id = c.tid and l.entity_id = any (c.ids)
                          and l.created_at >= c.venc - 10);
$$;

-- Sem p_aplicar só mostra. Fora do horário do gatilho não envia.
-- Uma linha '---' no texto separa mensagens: a Clara manda uma de cada vez e
-- para se a pessoa responder no meio (metadata.partes, em aviso-assinante).
create or replace function public.fn_enviar_lembretes_fatura(p_aplicar boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; v_partes jsonb; v_fila jsonb := '[]'; v_n int := 0; v_hora time := (now() at time zone 'America/Sao_Paulo')::time;
begin
    perform pg_advisory_xact_lock(hashtext('lembretes_fatura'));
    for r in select l.*, t.enviar_por, v_hora between coalesce(t.start_time::time, '00:00') and coalesce(t.end_time::time, '23:59') no_horario
               from public.fn_lembretes_fatura() l join public.notification_triggers t on t.id = l.trigger_id loop
        v_fila := v_fila || jsonb_build_object('gatilho', r.gatilho, 'fatura', r.invoice_id,
            'impedimento', coalesce(r.impedimento, case when not r.no_horario then 'fora do horário' end));
        v_partes := to_jsonb(regexp_split_to_array(r.texto, '\s*\n---\n\s*'));
        if p_aplicar and r.impedimento is null and r.no_horario then
            insert into public.notification_logs (trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata)
            values (r.trigger_id, 'invoice', r.invoice_id, r.canal, r.telefone,
                    regexp_replace(r.texto, '\s*\n---\n\s*', E'\n\n', 'g'), 'pending',
                    jsonb_build_object('recipient_role', 'self')
                    || case when r.enviar_por = 'deskcomm' and jsonb_array_length(v_partes) > 1
                            then jsonb_build_object('partes', v_partes) else '{}' end);
            v_n := v_n + 1;
        end if;
    end loop;
    return jsonb_build_object('aplicado', p_aplicar, 'enviados', v_n, 'fila', v_fila);
end $$;

-- O robô das contas ainda chama este nome toda madrugada, às 5h. Passa a não
-- fazer nada: quem envia é a rotina acima, em horário comercial.
create or replace function public.fn_check_invoice_due_reminders()
returns void language sql security definer set search_path = public, pg_temp as $$ select $$;

do $$ declare f text; begin
    foreach f in array array['fn_dados_cobranca(uuid)', 'fn_lembretes_fatura(date)', 'fn_enviar_lembretes_fatura(boolean)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
