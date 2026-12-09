-- Repasse ao fornecedor pelo kWh PAGO (pedido do dono, 09/12/2026).
--
-- Antes: saldo = (faturamento pago - contas de energia das UCs - retido)
--               - gestao % - custos.
-- Isso entregava ao fornecedor cobranca que nao e energia (taxas e ajustes
-- lancados na fatura) e descontava a conta de energia de UC que ainda nao
-- pagou.
--
-- Agora: receita do fornecedor = soma de recompensas_aplicadas->>'fornecedor_caixa'
-- das faturas PAGAS das UCs beneficiarias com leitura no periodo da usina.
-- E o valor que handle_invoice_paid_ledger credita ao fornecedor no razao:
-- kWh compensado x (tarifa x (1 - desconto) - Fio B), ja sem a gestao B2W,
-- as recompensas do plano e a retencao contratual.
-- Repasse = receita do fornecedor - custos fixos do mes (manutencao,
-- arrendamento, energia da UG e demais servicos contratados).
-- A gestao NAO se desconta de novo: ja saiu do fornecedor_caixa.
--
-- Fatura paga antes do motor de recompensas (sem fornecedor_caixa): vale o
-- metodo antigo so para ela, (valor_a_pagar - conta da concessionaria) menos a
-- gestao %, para os meses antigos nao zerarem.
--
-- Fonte unica: fn_usina_apuracao_mes (app_minhas_usinas e app_usina_detalhe
-- ja a usam). O CRM le pelo wrapper crm_usina_apuracao_mes, abaixo.

CREATE OR REPLACE FUNCTION public.fn_usina_apuracao_mes(p_usina uuid, p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    u public.usinas%rowtype;
    v_mes date := date_trunc('month', p_mes)::date;
    v_ug public.consumer_units%rowtype;
    v_ug_inv record;
    v_prod public.generation_production%rowtype;
    v_injetada numeric := 0;
    v_ug_valor numeric := 0;
    v_ug_fim date;
    v_ini date; v_fim date;
    v_dia int;
    v_comp numeric := 0; v_fat numeric := 0; v_pago numeric := 0;
    v_contas numeric := 0;
    v_kwh_pago numeric := 0; v_receita numeric := 0; v_faturas_pagas int := 0;
    v_manut numeric := 0; v_arrend numeric := 0; v_serv numeric := 0;
    v_custos numeric;
    v_detalhes jsonb := '{}'::jsonb;
    s text;
    v_saldo numeric;
    v_prevista numeric;
BEGIN
    SELECT * INTO u FROM public.usinas WHERE id = p_usina;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT * INTO v_ug FROM public.consumer_units
     WHERE usina_id = u.id AND tipo_unidade = 'geradora' LIMIT 1;
    IF v_ug.id IS NULL AND u.unidade_geradora IS NOT NULL THEN
        SELECT * INTO v_ug FROM public.consumer_units
         WHERE numero_uc = u.unidade_geradora
            OR numero_uc = regexp_replace(u.unidade_geradora, '\D', '', 'g')
         LIMIT 1;
    END IF;

    IF v_ug.id IS NOT NULL THEN
        SELECT i.energia_injetada, i.valor_concessionaria, i.data_leitura, i.data_leitura_anterior
          INTO v_ug_inv
          FROM public.invoices i
         WHERE i.uc_id = v_ug.id AND i.mes_referencia = v_mes
         ORDER BY i.created_at DESC LIMIT 1;
        IF FOUND THEN
            v_injetada := coalesce(v_ug_inv.energia_injetada, 0);
            IF NOT coalesce(v_ug.fatura_consumo_terceiro, false) THEN
                v_ug_valor := coalesce(v_ug_inv.valor_concessionaria, 0);
            END IF;
            IF v_ug_inv.data_leitura IS NOT NULL AND v_ug_inv.data_leitura_anterior IS NOT NULL THEN
                v_ug_fim := v_ug_inv.data_leitura;
            END IF;
        END IF;
    END IF;

    IF v_ug_fim IS NULL THEN
        v_dia := coalesce(u.dia_leitura, v_ug.dia_leitura);
        v_ug_fim := CASE WHEN v_dia IS NOT NULL
            THEN v_mes + (least(v_dia, extract(day from (v_mes + interval '1 month - 1 day'))::int) - 1)
            ELSE (v_mes + interval '1 month - 1 day')::date END;
    END IF;
    v_ini := v_ug_fim + 1;
    v_fim := (v_ug_fim + interval '1 month')::date;

    WITH fat AS (
        SELECT i.* FROM public.invoices i
          JOIN public.consumer_units c ON c.id = i.uc_id
         WHERE c.usina_id = u.id AND c.tipo_unidade <> 'geradora'
           AND i.status <> 'cancelado'
           AND i.mes_referencia BETWEEN (v_mes - interval '1 month')::date AND (v_mes + interval '2 month')::date
    ), com_leitura AS (
        SELECT DISTINCT ON (uc_id) * FROM fat
         WHERE data_leitura BETWEEN v_ini AND v_fim
         ORDER BY uc_id, data_leitura
    ), escolhidas AS (
        SELECT * FROM com_leitura
        UNION ALL
        SELECT DISTINCT ON (uc_id) f.* FROM fat f
         WHERE f.data_leitura IS NULL AND f.mes_referencia = v_mes
           AND NOT EXISTS (SELECT 1 FROM com_leitura c WHERE c.uc_id = f.uc_id)
    )
    SELECT coalesce(sum(consumo_compensado), 0),
           coalesce(sum(valor_a_pagar), 0),
           coalesce(sum(valor_a_pagar) FILTER (WHERE status = 'pago'), 0),
           coalesce(sum(valor_concessionaria), 0),
           coalesce(sum(consumo_compensado) FILTER (WHERE status = 'pago'), 0),
           count(*) FILTER (WHERE status = 'pago'),
           coalesce(sum(
               CASE WHEN recompensas_aplicadas ? 'fornecedor_caixa'
                    THEN (recompensas_aplicadas ->> 'fornecedor_caixa')::numeric
                    WHEN (recompensas_aplicadas #>> '{retencao_associacao,aplicado}')::boolean
                    THEN 0
                    ELSE (valor_a_pagar - coalesce(valor_concessionaria, 0))
                         * (1 - coalesce(u.gestao_percentual, 0) / 100)
               END) FILTER (WHERE status = 'pago'), 0)
      INTO v_comp, v_fat, v_pago, v_contas, v_kwh_pago, v_faturas_pagas, v_receita
      FROM escolhidas;

    SELECT * INTO v_prod FROM public.generation_production
     WHERE usina_id = u.id AND mes_referencia = v_mes
     ORDER BY created_at DESC LIMIT 1;

    IF v_prod.id IS NOT NULL THEN
        v_manut := coalesce(v_prod.manutencao, 0);
        v_arrend := coalesce(v_prod.arrendamento, 0);
        v_detalhes := coalesce(v_prod.service_details, '{}'::jsonb);
        IF 'Energia' = ANY (coalesce(u.servicos_contratados, '{}')) THEN
            v_detalhes := v_detalhes || jsonb_build_object('Energia',
                CASE WHEN v_ug_valor > 0 THEN v_ug_valor
                     ELSE coalesce(public.fn_valor_servico(v_detalhes -> 'Energia'), 0) END);
        END IF;
        FOREACH s IN ARRAY coalesce(u.servicos_contratados, '{}') LOOP
            IF s NOT IN ('Gestão', 'Manutenção', 'Arrendamento') AND NOT v_detalhes ? s THEN
                v_detalhes := v_detalhes || jsonb_build_object(s, coalesce(public.fn_valor_servico(u.service_values -> s), 0));
            END IF;
        END LOOP;
    ELSE
        v_manut := coalesce(public.fn_valor_servico(u.service_values -> 'Manutenção'), 0);
        v_arrend := coalesce(public.fn_valor_servico(u.service_values -> 'Arrendamento'), 0);
        FOREACH s IN ARRAY coalesce(u.servicos_contratados, '{}') LOOP
            IF s NOT IN ('Gestão', 'Manutenção', 'Arrendamento') THEN
                v_detalhes := v_detalhes || jsonb_build_object(s,
                    CASE WHEN s = 'Energia' AND v_ug_valor > 0 THEN v_ug_valor
                         ELSE coalesce(public.fn_valor_servico(u.service_values -> s), 0) END);
            END IF;
        END LOOP;
    END IF;
    SELECT coalesce(sum(public.fn_valor_servico(value)), 0) INTO v_serv FROM jsonb_each(v_detalhes);

    v_receita := round(v_receita, 2);
    v_custos := round(v_manut + v_arrend + v_serv, 2);
    v_saldo := v_receita - v_custos;

    BEGIN
        v_prevista := (public.fn_geracao_estimada_mensal(u.id) ->> to_char(v_mes, 'MM'))::numeric;
    EXCEPTION WHEN others THEN
        v_prevista := NULL;
    END;

    RETURN jsonb_build_object(
        'id', coalesce(v_prod.id::text, to_char(v_mes, 'YYYY-MM')),
        'mes_referencia', v_mes,
        'geracao_mensal_kwh', CASE WHEN v_injetada > 0 THEN v_injetada ELSE coalesce(v_prod.geracao_mensal_kwh, 0) END,
        'geracao_prevista', coalesce(v_prevista, v_prod.geracao_prevista),
        'energia_compensada', v_comp,
        'faturamento_mensal', v_fat,
        'faturamento_pago', v_pago,
        'contas_energia', v_contas,
        'kwh_pago', v_kwh_pago,
        'faturas_pagas', v_faturas_pagas,
        'receita_fornecedor', v_receita,
        'custos_fixos', jsonb_build_object(
            'manutencao', v_manut, 'arrendamento', v_arrend,
            'servicos', v_detalhes, 'total', v_custos),
        'total_despesas', CASE WHEN v_prod.saldo_receber IS NOT NULL THEN v_prod.total_despesas
                               ELSE v_custos END,
        'saldo_receber', coalesce(v_prod.saldo_receber, round(v_saldo, 2)),
        'metodo', CASE WHEN v_prod.saldo_receber IS NOT NULL THEN 'fechado' ELSE 'kwh_pago' END,
        'status', v_prod.status,
        'repasse_status', v_prod.repasse_status,
        'periodo_ucs', jsonb_build_object('ini', v_ini, 'fim', v_fim)
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_usina_apuracao_mes(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_usina_apuracao_mes(uuid, date) TO service_role;

-- Leitura para o CRM: equipe interna ve qualquer usina; o fornecedor, so a dele.
CREATE OR REPLACE FUNCTION public.crm_usina_apuracao_mes(p_usina uuid, p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT (public.fn_papel_interno() OR public.fn_rls_ve_usina(p_usina)) THEN
        RAISE EXCEPTION 'Sem acesso a esta usina.' USING ERRCODE = '42501';
    END IF;
    RETURN public.fn_usina_apuracao_mes(p_usina, p_mes);
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_usina_apuracao_mes(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_usina_apuracao_mes(uuid, date) TO authenticated, service_role;
