-- Pago ao investidor (10/12/2026, conferencia da sessao Usinas): alem das
-- transferencias Asaas, conta o PIX manual pelo BTG (D 2.1.1 / C 1.1.1.02).
-- Regra: debito em 2.1.1 do fornecedor com saida de banco do mesmo valor na
-- mesma transacao. Lancamentos de perna unica ficam de fora ate o dono dizer
-- o que sao.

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

    -- Pago ao investidor = debito em 2.1.1 (fornecedor a pagar) do fornecedor
    -- cuja contrapartida, na mesma transacao, e saida de banco (1.1.1.*) do
    -- mesmo valor: transferencias Asaas (payout_supplier) e PIX manual (BTG).
    -- Ficam de fora os lancamentos de perna unica e as reclassificacoes 1.1.3.
    SELECT coalesce(sum(le.amount), 0) INTO v_pago_fornecedor
      FROM public.ledger_entries le
      JOIN public.ledger_accounts a ON a.id = le.account_id AND a.code = '2.1.1'
      LEFT JOIN public.financial_transfers ft
             ON ft.id = le.reference_id AND le.reference_type = 'payout_supplier'
     WHERE le.amount > 0
       AND coalesce(le.is_sandbox, false) = false
       AND (  (le.reference_type = 'payout_supplier' AND ft.destination_type = 'supplier'
               AND ft.destination_id = u.supplier_id)
           OR (lower(le.reference_type) = 'supplier' AND le.reference_id = u.supplier_id))
       AND abs(le.amount + (SELECT coalesce(sum(b.amount), 0)
                              FROM public.ledger_entries b
                              JOIN public.ledger_accounts ab ON ab.id = b.account_id
                             WHERE b.transaction_id = le.transaction_id
                               AND ab.code LIKE '1.1.1%')) < 0.01;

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

