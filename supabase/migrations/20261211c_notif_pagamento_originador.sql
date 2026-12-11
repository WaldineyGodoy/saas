-- 20261211c — Aviso ao originador quando o PIX dele é confirmado (dono, 11/12/2026).
--
-- O gatilho "Pagamento Feito" (entidade Originador, evento "Pagamento
-- Confirmado") nunca disparava: nenhuma tabela dispara a entidade
-- 'originator', o motor só gera "Criação de Registro"/"Alteração de Status" e
-- exige trigger_status = NEW.status.
--
-- O PIX ao originador é uma linha de financial_transfers com destination_type
-- 'originator' (transfer-asaas-pix), que vira 'completed' na criação (sandbox
-- ou DONE imediato) ou pelo webhook da Asaas. Agora, na PRIMEIRA vez que uma
-- transferência de originador fica 'completed', o motor dispara os gatilhos
-- da entidade 'originator' com evento 'Pagamento Confirmado':
--   * destinatário self/originator = telefone (ou e-mail) do originador;
--   * lista personalizada (custom_recipients) recebe também;
--   * variáveis do originador + da transferência ({{Valor}}, {{Chave PIX}},
--     {{Tipo de Chave PIX}}, {{Data do Pagamento}}).
-- Transferências de fornecedor/usina/arrendante não passam por aqui.
-- fn_process_notification_triggers serve 6 tabelas: NEW.destination_type só é
-- lido dentro do ramo de financial_transfer (feedback-trigger-compartilhado).

-- 1. Variáveis da transferência também para originador.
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
        SELECT mes_referencia, vencimento::TEXT as vencimento, linha_digitavel, status::TEXT as status, valor_total::TEXT as valor_total, concessionaria, address INTO v_data FROM public.invoices WHERE id = p_entity_id;
        IF FOUND THEN
            v_result := REPLACE(v_result, '{{Mês de Referência da Fatura}}', COALESCE(v_data.mes_referencia::TEXT, ''));
            v_result := REPLACE(v_result, '{{Vencimento da Fatura}}', COALESCE(v_data.vencimento, ''));
            v_result := REPLACE(v_result, '{{Linha Digitável de Pagamento}}', COALESCE(v_data.linha_digitavel, ''));
            v_result := REPLACE(v_result, '{{Status da Fatura}}', COALESCE(v_data.status, ''));
            v_result := REPLACE(v_result, '{{Valor Total}}', COALESCE(v_data.valor_total, '0.00'));
            v_result := REPLACE(v_result, '{{Concessionária}}', COALESCE(v_data.concessionaria, ''));
            v_result := REPLACE(v_result, '{{Endereço da UC}}', public.fn_format_json_address(v_data.address));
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

-- 2. Disparo dos gatilhos "Pagamento Confirmado" do originador.
CREATE OR REPLACE FUNCTION public.fn_notificar_pagamento_originador(p_transfer uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_ft       record;
    v_trigger  record;
    v_body     text;
    v_rt       text;
    v_dest     text;
    v_phone    text;
BEGIN
    SELECT ft.id, ft.destination_id, o.phone, o.email
      INTO v_ft
      FROM public.financial_transfers ft
      JOIN public.originators_v2 o ON o.id = ft.destination_id
     WHERE ft.id = p_transfer AND ft.destination_type = 'originator';
    IF NOT FOUND THEN RETURN; END IF;

    -- Aviso nunca derruba o pagamento: qualquer erro aqui vira WARNING e a
    -- baixa do PIX (webhook da Asaas) segue.
    BEGIN
    FOR v_trigger IN
        SELECT * FROM public.notification_triggers
         WHERE entity_type = 'originator'
           AND trigger_event = 'Pagamento Confirmado'
           AND is_active = true
    LOOP
        v_body := public.fn_replace_notification_variables(v_trigger.message_body, 'originator', v_ft.destination_id);
        v_body := public.fn_replace_notification_variables(v_body, 'financial_transfer', v_ft.id);

        FOREACH v_rt IN ARRAY coalesce(v_trigger.recipient_types, '{}'::text[]) LOOP
            IF v_rt IN ('self', 'originator') THEN
                v_dest := CASE WHEN v_trigger.channel = 'email' THEN v_ft.email ELSE v_ft.phone END;
                IF coalesce(v_dest, '') <> '' THEN
                    INSERT INTO public.notification_logs (trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata)
                    VALUES (v_trigger.id, 'originator', v_ft.destination_id, v_trigger.channel, v_dest, v_body, 'pending',
                            jsonb_build_object('recipient_role', v_rt, 'financial_transfer_id', v_ft.id));
                END IF;
            END IF;
        END LOOP;

        IF coalesce(v_trigger.custom_recipients, '') <> '' THEN
            FOR v_phone IN SELECT trim(s) FROM unnest(string_to_array(v_trigger.custom_recipients, ';')) s LOOP
                IF v_phone <> '' THEN
                    INSERT INTO public.notification_logs (trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata)
                    VALUES (v_trigger.id, 'originator', v_ft.destination_id, v_trigger.channel, v_phone, v_body, 'pending',
                            jsonb_build_object('recipient_role', 'custom_list', 'financial_transfer_id', v_ft.id));
                END IF;
            END LOOP;
        END IF;
    END LOOP;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'fn_notificar_pagamento_originador(%): %', p_transfer, SQLERRM;
    END;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_notificar_pagamento_originador(uuid) FROM public, anon, authenticated;

-- 3. Motor: chama o disparo na primeira vez que o PIX do originador fica 'completed'.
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
