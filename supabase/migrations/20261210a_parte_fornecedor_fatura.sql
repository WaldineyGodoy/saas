-- Parte do investidor (fornecedor) por fatura, paga ou nao (dono, 10/12/2026).
-- Usada pelo faturamento_investidor de fn_usina_apuracao_mes (20261210b).
-- Conferencia ao aplicar: as 17 faturas pagas da versao atual do gatilho
-- (20261112_start_por_energia) batem com o fornecedor_caixa gravado; as das
-- versoes antigas diferem em centavos porque a regra mudou depois.

CREATE OR REPLACE FUNCTION public.fn_parte_fornecedor_fatura(p_invoice uuid, p_ordinal int DEFAULT NULL)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
-- Parte do FORNECEDOR (investidor) numa fatura, paga ou nao (dono, 10/12/2026).
-- Fatura ja lancada no razao: o fornecedor_caixa gravado (o que foi creditado).
-- Fatura ainda nao paga: o mesmo calculo de handle_invoice_paid_ledger, como se
-- ela fosse paga agora (ordinal = proxima fatura compensada da UC), SEM gravar
-- nada. O corpo abaixo e copia do gatilho (secoes 1 a 4c): mudou o gatilho,
-- muda aqui tambem. NULL = cadastro incompleto (o gatilho tambem bloquearia).
-- p_ordinal: so para conferencia (recalcular uma fatura paga com o ordinal dela).
DECLARE
    v_inv public.invoices%rowtype;
    c_base_formula constant text :=
        'consumo_compensado * (tarifa * (1 - desconto_pct / 100) - fio_b)';
    v_uc_encontrada       boolean;
    v_usina_id            uuid;
    v_supplier_id         uuid;
    v_subscriber_id       uuid;
    v_service_values      jsonb;
    v_tipo_unidade        text;
    v_fatura_terceiro     boolean;
    v_valor_total         numeric;
    v_valor_concessionaria numeric;
    v_caixa_liquido       numeric;
    v_base_info           jsonb;
    v_base_calculo        numeric;
    v_plano               jsonb;
    v_matriz              jsonb;
    v_start_config        jsonb;
    v_participantes       jsonb;
    v_piso_pct            numeric;
    v_piso_reais          numeric;
    v_teto_piso           numeric;
    v_teto_deducao        numeric;
    v_teto_formula        text;
    v_split               jsonb;
    v_motivo              text;
    v_caminho             text;
    v_bloqueado           boolean := false;
    v_ordinal             integer;
    v_start_elegivel      boolean := false;
    v_start_regras        jsonb;
    v_tipo_recompensa     text;
    v_start_hibrido       boolean := false;
    v_start_aplicado      boolean := false;
    v_start_motivo        text;
    v_matriz_efetiva      jsonb;
    v_papel_key           text;
    v_pct_start           numeric;
    v_niveis_papel        jsonb;
    v_max_papel           int;
    v_pct_b2w             numeric;
    v_valor_b2w           numeric := 0;
    v_fornecedor_base     numeric;
    v_valor_fornecedor    numeric;
    v_ben_papel           text;
    v_faturas_retidas     int := 0;
    v_start_antigo        boolean;
    v_start_repetido      boolean;
    v_start_bloqueio      text;
    v_start_parceiro      boolean := false;
    v_part                jsonb;
    v_part_nivel          int;
    v_part_regra          text;
    v_po                  jsonb;
    v_po_entrada          jsonb;
    v_regras_parceiros    jsonb := '{}'::jsonb;
    v_fill_po             jsonb;
    v_fill_papel          text;
    v_fill_entrada        jsonb;
    v_base_bruta          numeric;
    v_tarifa_cheia        numeric;
    v_kwh_comp            numeric;
    v_start_base_kwh      numeric;
    v_kwh_legado          numeric := 0;
    v_kwh_pago_antes      numeric;
    v_po_res              jsonb;
    v_part_base           numeric;
    v_bases_part          jsonb := '{}'::jsonb;
    c_base_gestao_pu      constant text := 'bruta';
BEGIN
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice;
    IF NOT FOUND OR v_inv.status::text = 'cancelado' THEN RETURN NULL; END IF;

    IF p_ordinal IS NULL AND v_inv.recompensas_aplicadas ? 'fornecedor_caixa'
       AND COALESCE(v_inv.recompensas_aplicadas ->> 'lancado', 'true') <> 'false' THEN
        RETURN (v_inv.recompensas_aplicadas ->> 'fornecedor_caixa')::numeric;
    END IF;

    SELECT u.id, u.supplier_id, u.service_values,
           cu.tipo_unidade, cu.fatura_consumo_terceiro, cu.subscriber_id
      INTO v_usina_id, v_supplier_id, v_service_values,
           v_tipo_unidade, v_fatura_terceiro, v_subscriber_id
      FROM public.consumer_units cu
      LEFT JOIN public.usinas u ON u.id = cu.usina_id
     WHERE cu.id = v_inv.uc_id;
    v_uc_encontrada := FOUND;

    IF v_tipo_unidade = 'geradora' AND COALESCE(v_fatura_terceiro, false) = false THEN
        RETURN NULL;
    END IF;

    v_valor_total := COALESCE(v_inv.valor_a_pagar, 0);
    v_valor_concessionaria := COALESCE(v_inv.valor_concessionaria, 0);
    v_caixa_liquido := v_valor_total - v_valor_concessionaria;

    IF NOT v_uc_encontrada THEN
        v_bloqueado := true;
    ELSIF v_usina_id IS NULL THEN
        v_bloqueado := true;
    ELSE
        v_base_info := public.fn_base_recompensa_fatura(v_inv.id);
        IF COALESCE((v_base_info ->> 'ok')::boolean, false) THEN
            v_base_calculo := COALESCE((v_base_info ->> 'base')::numeric, 0);
            v_base_bruta   := COALESCE((v_base_info ->> 'base_bruta')::numeric, 0);
            v_tarifa_cheia := (v_base_info ->> 'tarifa')::numeric;
            v_kwh_comp     := COALESCE((v_base_info ->> 'kwh_compensado')::numeric, 0);
        ELSE
            v_bloqueado := true;
        END IF;
    END IF;

    IF v_bloqueado THEN
        RETURN NULL;
    END IF;

    SELECT COUNT(*) + 1 INTO v_ordinal
      FROM public.invoices
     WHERE uc_id = v_inv.uc_id
       AND status::text = 'pago'
       AND id <> v_inv.id
       AND COALESCE(consumo_compensado, 0) > 0;
    v_ordinal := COALESCE(p_ordinal, v_ordinal);

    SELECT bool_or(COALESCE(i.recompensas_aplicadas #>> '{bonus_start,ordinal_regra}', 'todas_pagas') = 'todas_pagas'),
           bool_or(i.recompensas_aplicadas #>> '{bonus_start,ordinal_regra}' = 'compensadas'
                   AND i.recompensas_aplicadas #>> '{bonus_start,fatura_ordinal}' = v_ordinal::text)
      INTO v_start_antigo, v_start_repetido
      FROM public.invoices i
     WHERE i.uc_id = v_inv.uc_id
       AND i.id <> v_inv.id
       AND i.recompensas_aplicadas #>> '{bonus_start,aplicado}' = 'true'
       AND COALESCE(i.recompensas_aplicadas ->> 'lancado', 'true') <> 'false';

    v_start_bloqueio := CASE
        WHEN COALESCE(v_start_antigo, false) THEN 'antigo'
        WHEN COALESCE(v_start_repetido, false) THEN 'repetido'
    END;

    SELECT cu.start_base_kwh INTO v_start_base_kwh
      FROM public.consumer_units cu WHERE cu.id = v_inv.uc_id;
    SELECT COALESCE(sum(i.consumo_compensado), 0) INTO v_kwh_legado
      FROM public.invoices i
     WHERE i.uc_id = v_inv.uc_id
       AND i.id <> v_inv.id
       AND i.status::text = 'pago'
       AND COALESCE(i.consumo_compensado, 0) > 0
       AND NOT COALESCE(i.recompensas_aplicadas ? 'start_por_energia', false);

    v_plano        := public.fn_regras_recompensa_uc(v_inv.uc_id);
    v_matriz       := v_plano -> 'regras_multinivel';
    v_start_config := v_plano -> 'start_config';
    v_tipo_recompensa := COALESCE(v_plano ->> 'tipo_recompensa', 'start');
    v_start_hibrido   := v_tipo_recompensa IN ('hibrido', 'ambos');

    IF v_plano IS NULL THEN
        v_motivo := 'uc_sem_plano';
    ELSIF jsonb_typeof(v_matriz) <> 'object'
          OR jsonb_typeof(v_matriz #> '{b2w,niveis}') IS DISTINCT FROM 'object' THEN
        v_motivo := 'plano_sem_matriz';
    END IF;

    IF jsonb_typeof(v_start_config) = 'object'
       AND jsonb_typeof(v_start_config -> 'faturas_elegiveis') = 'array' THEN
        SELECT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_start_config -> 'faturas_elegiveis') f
                        WHERE f = v_ordinal::text) INTO v_start_elegivel;
    END IF;
    IF v_start_elegivel THEN
        v_start_regras := v_start_config #> ARRAY['regras', v_ordinal::text];
    ELSE
        v_start_regras := NULL;
    END IF;
    IF v_start_bloqueio IS NOT NULL THEN
        v_start_elegivel := false;
        v_start_regras   := NULL;
    END IF;

    IF v_motivo IS NOT NULL THEN
        v_split := NULL;
    ELSIF COALESCE((v_base_info ->> 'sem_compensacao')::boolean, false) THEN
        v_participantes := public.fn_participantes_recompensa(v_inv.uc_id);
        v_split := public.fn_calcular_split_recompensa(0, 0, v_matriz, v_participantes);
    ELSIF v_base_calculo < 0 THEN
        v_pct_b2w   := GREATEST(COALESCE((v_matriz #>> '{b2w,niveis,L1}')::numeric, 0), 0);
        v_valor_b2w := round(v_base_calculo * v_pct_b2w / 100, 2);
        v_split := jsonb_build_object('fornecedor', v_base_calculo - v_valor_b2w);
    ELSE
        v_piso_pct := COALESCE((v_plano ->> 'piso_pct')::numeric, 0);
        v_piso_reais := round(COALESCE((v_base_info ->> 'kwh_compensado')::numeric, 0)
                              * COALESCE((v_base_info ->> 'tarifa')::numeric, 0)
                              * v_piso_pct / 100, 2);
        v_teto_piso  := GREATEST(round(v_base_calculo, 2) - v_piso_reais, 0);

        IF v_start_elegivel
           AND (v_tipo_recompensa = 'start' OR v_start_hibrido)
           AND jsonb_typeof(v_start_regras) = 'object' THEN
            v_caminho        := 'bonus_start';
            v_start_aplicado := true;
            v_matriz_efetiva := '{}'::jsonb;
            FOR v_papel_key IN
                SELECT k FROM jsonb_object_keys(v_matriz) k
                UNION
                SELECT k FROM jsonb_object_keys(v_start_regras) k
            LOOP
                IF v_papel_key = 'b2w' THEN
                    v_pct_start := COALESCE(NULLIF(v_start_regras ->> 'b2w', '')::numeric,
                                            (v_matriz #>> '{b2w,niveis,L1}')::numeric, 0);
                    v_matriz_efetiva := v_matriz_efetiva || jsonb_build_object(
                        'b2w', jsonb_build_object(
                            'niveis', jsonb_build_object('L1', v_pct_start, 'L2', v_pct_start,
                                                         'L3', v_pct_start, 'L4', v_pct_start),
                            'max_niveis', 4));
                ELSIF v_papel_key IN ('originador_usina', 'lider_originador_usina') THEN
                    v_matriz_efetiva := v_matriz_efetiva || jsonb_build_object(v_papel_key, v_matriz -> v_papel_key);
                ELSE
                    v_pct_start := COALESCE(NULLIF(v_start_regras ->> v_papel_key, '')::numeric, 0);
                    IF v_start_hibrido THEN
                        v_niveis_papel := COALESCE(v_matriz #> ARRAY[v_papel_key, 'niveis'], '{}'::jsonb);
                        IF jsonb_typeof(v_niveis_papel) <> 'object' THEN
                            v_niveis_papel := '{}'::jsonb;
                        END IF;
                        v_niveis_papel := jsonb_set(v_niveis_papel, '{L1}', to_jsonb(v_pct_start));
                        v_max_papel := GREATEST(COALESCE((v_matriz #>> ARRAY[v_papel_key, 'max_niveis'])::int, 0), 1);
                    ELSE
                        v_niveis_papel := jsonb_build_object('L1', v_pct_start, 'L2', 0, 'L3', 0, 'L4', 0);
                        v_max_papel := 1;
                    END IF;
                    v_matriz_efetiva := v_matriz_efetiva || jsonb_build_object(
                        v_papel_key, jsonb_build_object('niveis', v_niveis_papel, 'max_niveis', v_max_papel));
                END IF;
            END LOOP;
            v_teto_deducao := round(v_base_calculo, 2);
        ELSIF v_tipo_recompensa = 'start' THEN
            v_caminho      := 'start_sem_recorrencia';
            v_matriz_efetiva := jsonb_strip_nulls(jsonb_build_object(
                'b2w', v_matriz -> 'b2w',
                'originador_usina', v_matriz -> 'originador_usina',
                'lider_originador_usina', v_matriz -> 'lider_originador_usina'));
            v_teto_deducao := v_teto_piso;
        ELSE
            v_caminho        := 'recorrencia';
            v_matriz_efetiva := v_matriz;
            v_teto_deducao := v_teto_piso;
        END IF;

        v_participantes := public.fn_participantes_recompensa(v_inv.uc_id);
        v_matriz_efetiva := COALESCE(v_matriz_efetiva, '{}'::jsonb)
            - ARRAY['lider', 'ppe', 'ppp', 'ppf', 'associacao', 'embaixador', 'coordenador', 'assinante'];

        FOR v_part IN SELECT * FROM jsonb_array_elements(COALESCE(v_participantes, '[]'::jsonb))
        LOOP
            v_ben_papel := v_part ->> 'papel';
            CONTINUE WHEN COALESCE(v_ben_papel, '') NOT IN ('lider', 'ppe', 'ppp', 'ppf');
            v_part_nivel := NULLIF(v_part ->> 'nivel', '')::int;
            v_po         := public.fn_plano_originador_efetivo(NULLIF(v_part ->> 'id', '')::uuid, v_inv.uc_id);

            SELECT COALESCE(sum(CASE WHEN (e.value ->> 'kwh_start') ~ '^[0-9]+(\.[0-9]+)?$'
                                     THEN (e.value ->> 'kwh_start')::numeric ELSE 0 END), 0)
              INTO v_kwh_pago_antes
              FROM public.invoices i
              CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(i.recompensas_aplicadas -> 'plano_originador') = 'object'
                                                 THEN i.recompensas_aplicadas -> 'plano_originador' ELSE '{}'::jsonb END) e
             WHERE i.uc_id = v_inv.uc_id
               AND i.id <> v_inv.id
               AND i.status::text = 'pago'
               AND i.recompensas_aplicadas ? 'start_por_energia'
               AND COALESCE(i.recompensas_aplicadas ->> 'lancado', 'true') <> 'false'
               AND e.value ->> 'id' = v_part ->> 'id';
            v_kwh_pago_antes := v_kwh_pago_antes + v_kwh_legado;

            v_po_res := public.fn_plano_originador_start_energia(
                            v_po, v_ben_papel, v_kwh_comp, v_start_base_kwh,
                            v_kwh_pago_antes, COALESCE(v_start_antigo, false));
            v_po_entrada := v_po_res -> 'entrada';
            v_part_regra := CASE
                WHEN v_po_entrada IS NOT NULL AND v_part_nivel IS NOT NULL
                     AND v_part_nivel <= COALESCE((v_po_entrada ->> 'max_niveis')::int, 0)
                THEN v_po_res ->> 'matriz' ELSE 'nenhuma' END;
            IF v_part_regra = 'start' THEN
                v_part_base := round(COALESCE((v_po_res ->> 'kwh_start')::numeric, 0) * COALESCE(v_tarifa_cheia, 0), 2);
                v_bases_part := v_bases_part || jsonb_build_object(v_ben_papel, v_part_base);
                v_start_parceiro := true;
            END IF;
            IF v_po_entrada IS NOT NULL THEN
                v_matriz_efetiva := v_matriz_efetiva || jsonb_build_object(v_ben_papel, v_po_entrada);
            END IF;
            v_regras_parceiros := v_regras_parceiros || jsonb_build_object(v_ben_papel, true);
        END LOOP;

        v_fill_po := public.fn_plano_originador_efetivo(NULL, v_inv.uc_id);
        FOR v_fill_papel IN SELECT unnest(ARRAY['lider', 'ppe', 'ppp', 'ppf'])
        LOOP
            CONTINUE WHEN v_matriz_efetiva ? v_fill_papel OR v_regras_parceiros ? v_fill_papel;
            v_fill_entrada := public.fn_plano_originador_start_energia(
                                  v_fill_po, v_fill_papel, v_kwh_comp, v_start_base_kwh,
                                  v_kwh_legado, COALESCE(v_start_antigo, false)) -> 'entrada';
            IF v_fill_entrada IS NOT NULL THEN
                v_matriz_efetiva := v_matriz_efetiva || jsonb_build_object(v_fill_papel, v_fill_entrada);
            END IF;
        END LOOP;

        IF v_start_parceiro AND NOT v_start_aplicado THEN
            v_teto_deducao := round(v_base_calculo, 2);
        END IF;

        IF v_bases_part <> '{}'::jsonb THEN
            SELECT COALESCE(jsonb_agg(CASE WHEN v_bases_part ? (t.p ->> 'papel')
                                           THEN t.p || jsonb_build_object('base', v_bases_part -> (t.p ->> 'papel'))
                                           ELSE t.p END ORDER BY t.ord), '[]'::jsonb)
              INTO v_participantes
              FROM jsonb_array_elements(v_participantes) WITH ORDINALITY AS t(p, ord);
        END IF;

        IF c_base_gestao_pu = 'tarifa_com_desconto'
           AND v_plano ->> 'plano_usina_id' IS NOT NULL
           AND v_caminho IS DISTINCT FROM 'bonus_start'
           AND jsonb_typeof(v_matriz_efetiva -> 'b2w') = 'object' THEN
            v_matriz_efetiva := jsonb_set(v_matriz_efetiva, '{b2w,base}', to_jsonb(round(
                v_kwh_comp * COALESCE(v_tarifa_cheia, 0)
                * (1 - COALESCE((v_base_info ->> 'desconto_pct')::numeric, 0) / 100), 2)));
        END IF;

        v_split := public.fn_calcular_split_recompensa(v_base_bruta, v_teto_deducao, v_matriz_efetiva, v_participantes);
        v_split := v_split || jsonb_build_object(
            'fornecedor', round(v_base_calculo, 2) - COALESCE((v_split ->> 'total_deduzido')::numeric, 0));
    END IF;

    v_fornecedor_base  := COALESCE((v_split ->> 'fornecedor')::numeric, v_caixa_liquido);
    v_valor_fornecedor := round(COALESCE(v_fornecedor_base, 0), 2);

    SELECT CASE WHEN q.x ~ '^[0-9]+(\.0+)?$' THEN trunc(q.x::numeric)::int ELSE 0 END
      INTO v_faturas_retidas
      FROM (SELECT s.contract_terms ->> 'faturasRetidas' AS x
              FROM public.suppliers s WHERE s.id = v_supplier_id) q;
    v_faturas_retidas := COALESCE(v_faturas_retidas, 0);

    IF v_faturas_retidas > 0 AND v_ordinal <= v_faturas_retidas AND v_valor_fornecedor > 0 THEN
        v_valor_fornecedor := 0;
    END IF;

    RETURN v_valor_fornecedor;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_parte_fornecedor_fatura(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_parte_fornecedor_fatura(uuid, int) TO service_role;
