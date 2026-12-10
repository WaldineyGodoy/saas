-- Tela da usina no app (dono, 10/12/2026): faturamento do investidor, valor
-- ja pago, amortizado e payback. So ACRESCENTA chaves a fn_usina_apuracao_mes
-- (o CRM le as que ja existiam pelo crm_usina_apuracao_mes).
--
-- faturamento_investidor = soma de fn_parte_fornecedor_fatura (20261210a) das
--   faturas do periodo, pagas ou nao: energia compensada x tarifa liquida do
--   investidor, ja sem a gestao B2W e as recompensas, pela regra do razao.
-- fn_usina_resumo_investidor:
--   pago_investidor  pagamentos ao fornecedor no razao (2.1.1, payout_supplier),
--                    divididos entre as usinas dele pela receita liquida de cada
--                    uma (decisao do dono); o primeiro pagamento e de 05/2026.
--   amortizado_pct   pago_investidor / valor_investido.
--   payback_anos     valor_investido / media da receita liquida dos meses ja
--                    fechados (ate o mes atual - 2, pagamento em M+2), contando
--                    os negativos (decisao do dono).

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
    v_fat_inv numeric := 0; v_sem_calculo int := 0;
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
    SELECT coalesce(sum(e.consumo_compensado), 0),
           coalesce(sum(e.valor_a_pagar), 0),
           coalesce(sum(e.valor_a_pagar) FILTER (WHERE e.status = 'pago'), 0),
           coalesce(sum(e.valor_concessionaria), 0),
           coalesce(sum(e.consumo_compensado) FILTER (WHERE e.status = 'pago'), 0),
           count(*) FILTER (WHERE e.status = 'pago'),
           coalesce(sum(
               CASE WHEN e.recompensas_aplicadas ? 'fornecedor_caixa'
                    THEN (e.recompensas_aplicadas ->> 'fornecedor_caixa')::numeric
                    WHEN (e.recompensas_aplicadas #>> '{retencao_associacao,aplicado}')::boolean
                    THEN 0
                    ELSE (e.valor_a_pagar - coalesce(e.valor_concessionaria, 0))
                         * (1 - coalesce(u.gestao_percentual, 0) / 100)
               END) FILTER (WHERE e.status = 'pago'), 0),
           -- 20261210b: faturamento do investidor = parte do fornecedor em TODAS
           -- as faturas do periodo (paga: a mesma da receita; nao paga: a regra
           -- do razao, por fn_parte_fornecedor_fatura).
           coalesce(sum(x.parte), 0),
           count(*) FILTER (WHERE x.parte IS NULL)
      INTO v_comp, v_fat, v_pago, v_contas, v_kwh_pago, v_faturas_pagas, v_receita, v_fat_inv, v_sem_calculo
      FROM escolhidas e
      CROSS JOIN LATERAL (SELECT CASE
               WHEN e.recompensas_aplicadas ? 'fornecedor_caixa'
               THEN (e.recompensas_aplicadas ->> 'fornecedor_caixa')::numeric
               WHEN e.status = 'pago' AND (e.recompensas_aplicadas #>> '{retencao_associacao,aplicado}')::boolean
               THEN 0
               WHEN e.status = 'pago'
               THEN (e.valor_a_pagar - coalesce(e.valor_concessionaria, 0))
                    * (1 - coalesce(u.gestao_percentual, 0) / 100)
               ELSE public.fn_parte_fornecedor_fatura(e.id) END AS parte) x;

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
        'faturamento_investidor', round(v_fat_inv, 2),
        'faturas_sem_calculo', v_sem_calculo,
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

CREATE OR REPLACE FUNCTION public.fn_usina_resumo_investidor(p_usina uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    u public.usinas%rowtype;
    v_pago_fornecedor numeric := 0;
    v_liq_usina numeric := 0;
    v_liq_todas numeric := 0;
    v_n_usinas int := 0;
    v_pago numeric := 0;
    v_media numeric;
    v_meses int := 0;
    v_corte date := (date_trunc('month', now()) - interval '2 month')::date;
BEGIN
    SELECT * INTO u FROM public.usinas WHERE id = p_usina;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT coalesce(sum(le.amount), 0) INTO v_pago_fornecedor
      FROM public.ledger_entries le
      JOIN public.ledger_accounts a ON a.id = le.account_id AND a.code = '2.1.1'
      JOIN public.financial_transfers ft ON ft.id = le.reference_id
     WHERE le.reference_type = 'payout_supplier'
       AND ft.destination_type = 'supplier'
       AND ft.destination_id = u.supplier_id;

    SELECT count(*) INTO v_n_usinas FROM public.usinas WHERE supplier_id = u.supplier_id;

    -- rateio pela receita liquida de cada usina: so quando ha o que ratear
    IF v_pago_fornecedor <> 0 AND v_n_usinas > 1 THEN
        WITH liq AS (
            SELECT x.id, sum(coalesce((public.fn_usina_apuracao_mes(x.id, m) ->> 'saldo_receber')::numeric, 0)) AS saldo
              FROM public.usinas x
              CROSS JOIN LATERAL public.fn_usina_meses(x.id) m
             WHERE x.supplier_id = u.supplier_id
             GROUP BY x.id
        )
        SELECT coalesce(sum(saldo) FILTER (WHERE id = u.id), 0),
               coalesce(sum(greatest(saldo, 0)), 0)
          INTO v_liq_usina, v_liq_todas
          FROM liq;
    END IF;

    v_pago := CASE
        WHEN u.supplier_id IS NULL THEN 0
        WHEN v_n_usinas <= 1 THEN v_pago_fornecedor
        WHEN v_liq_todas > 0 THEN v_pago_fornecedor * greatest(v_liq_usina, 0) / v_liq_todas
        ELSE v_pago_fornecedor / v_n_usinas END;

    SELECT avg((a ->> 'saldo_receber')::numeric), count(*)
      INTO v_media, v_meses
      FROM public.fn_usina_meses(p_usina) m
      CROSS JOIN LATERAL (SELECT public.fn_usina_apuracao_mes(p_usina, m) AS a) q
     WHERE m <= v_corte;

    RETURN jsonb_build_object(
        'valor_investido', u.valor_investido,
        'pago_investidor', round(v_pago, 2),
        'pago_fornecedor_total', round(v_pago_fornecedor, 2),
        'usinas_do_fornecedor', v_n_usinas,
        'amortizado_pct', CASE WHEN coalesce(u.valor_investido, 0) > 0
                               THEN round(v_pago / u.valor_investido * 100, 2) END,
        'media_receita_liquida', round(v_media, 2),
        'meses_media', v_meses,
        'payback_anos', CASE WHEN coalesce(u.valor_investido, 0) > 0 AND v_media > 0
                             THEN round(u.valor_investido / v_media / 12, 1) END,
        'payback_corte', v_corte
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_usina_resumo_investidor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_usina_resumo_investidor(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.app_usina_detalhe(p_usina uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select jsonb_build_object(
        'usina', to_jsonb(u) - 'portal_credentials' - 'portal_password_secret_id'
                             - 'contract_terms' - 'cnpj_cpf',
        'producao', coalesce((
            select jsonb_agg(public.fn_usina_apuracao_mes(u.id, m) order by m desc)
              from public.fn_usina_meses(u.id) m), '[]'::jsonb),
        'resumo', public.fn_usina_resumo_investidor(u.id)
    )
    from usinas u
    where u.id = p_usina and u.supplier_id = fn_app_supplier_id();
$function$;

-- CRM: o mesmo resumo, com a mesma regra de acesso do crm_usina_apuracao_mes.
CREATE OR REPLACE FUNCTION public.crm_usina_resumo_investidor(p_usina uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT (public.fn_papel_interno() OR public.fn_rls_ve_usina(p_usina)) THEN
        RAISE EXCEPTION 'Sem acesso a esta usina.' USING ERRCODE = '42501';
    END IF;
    RETURN public.fn_usina_resumo_investidor(p_usina);
END;
$function$;

REVOKE ALL ON FUNCTION public.crm_usina_resumo_investidor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_usina_resumo_investidor(uuid) TO authenticated, service_role;
