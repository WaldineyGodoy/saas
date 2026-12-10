-- Amortizado por usina com a divisao registrada no PIX (dono, 10/12/2026).
-- Pagamento ao fornecedor com linhas em repasse_usina_parcelas (20261210e):
-- a usina fica com a parcela dela. Pagamento sem divisao registrada (todos
-- ate 10/12/2026, inclusive o PIX manual pelo BTG): segue o rateio pela
-- receita liquida de cada usina do fornecedor. Lancamentos de perna unica em
-- 2.1.1 continuam fora (decisao do dono).

CREATE OR REPLACE FUNCTION public.fn_usina_resumo_investidor(p_usina uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    u public.usinas%rowtype;
    v_pago_fornecedor numeric := 0;
    v_pago_dividido numeric := 0;
    v_pago_sem_divisao numeric := 0;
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
    WITH pagos AS (
        SELECT le.amount,
               CASE WHEN le.reference_type = 'payout_supplier' THEN ft.id END AS transfer_id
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
                                   AND ab.code LIKE '1.1.1%')) < 0.01
    ), com_divisao AS (
        SELECT p.*, EXISTS (SELECT 1 FROM public.repasse_usina_parcelas r
                             WHERE r.financial_transfer_id = p.transfer_id) AS dividido
          FROM pagos p
    )
    SELECT coalesce(sum(amount), 0),
           coalesce(sum(amount) FILTER (WHERE NOT dividido), 0),
           coalesce((SELECT sum(r.valor)
                       FROM public.repasse_usina_parcelas r
                      WHERE r.usina_id = u.id
                        AND r.financial_transfer_id IN (SELECT transfer_id FROM com_divisao WHERE dividido)), 0)
      INTO v_pago_fornecedor, v_pago_sem_divisao, v_pago_dividido
      FROM com_divisao;

    SELECT count(*) INTO v_n_usinas FROM public.usinas WHERE supplier_id = u.supplier_id;

    IF v_pago_sem_divisao <> 0 AND v_n_usinas > 1 THEN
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

    v_pago := v_pago_dividido + CASE
        WHEN u.supplier_id IS NULL THEN 0
        WHEN v_n_usinas <= 1 THEN v_pago_sem_divisao
        WHEN v_liq_todas > 0 THEN v_pago_sem_divisao * greatest(v_liq_usina, 0) / v_liq_todas
        ELSE v_pago_sem_divisao / v_n_usinas END;

    SELECT avg((a ->> 'saldo_receber')::numeric), count(*)
      INTO v_media, v_meses
      FROM public.fn_usina_meses(p_usina) m
      CROSS JOIN LATERAL (SELECT public.fn_usina_apuracao_mes(p_usina, m) AS a) q
     WHERE m <= v_corte;

    RETURN jsonb_build_object(
        'valor_investido', u.valor_investido,
        'pago_investidor', round(v_pago, 2),
        'pago_fornecedor_total', round(v_pago_fornecedor, 2),
        'pago_dividido_registrado', round(v_pago_dividido, 2),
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
