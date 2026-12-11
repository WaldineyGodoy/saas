-- ===========================================================================
-- EXTRATO DE GANHOS do Parceiro Power no app (dono, 11/12/2026).
--
-- Leva ao app (Home Connect) a aba Rede do CRM (saas#219/#220/#221): ganhos,
-- pagos e a receber, e as faturas pagas de cada assinante indicado com o
-- lancamento no razao. Nenhum valor e recalculado: a fonte e o razao, conta
-- 2.1.2, reference_type 'originator' (credito negativo = ganho; positivo =
-- pagamento).
--
--   app_extrato_parceiro() -> jsonb {
--     lancamentos: entradas 2.1.2 do parceiro logado, cada uma com a fatura
--                  da mesma transacao (perna reference_type 'invoice');
--     faturas:     faturas PAGAS das UCs dos assinantes que ele indicou, com
--                  o numero da UC, o assinante e as recompensas aplicadas
--                  REDUZIDAS ao que e dele (sem valores de outros
--                  beneficiarios, da usina ou do fornecedor).
--   }
--
-- O parceiro nao le a perna 'invoice' nem as faturas dos indicados pelo RLS
-- (o CRM roda como interno); por isso a funcao SECURITY DEFINER, presa ao
-- parceiro logado (fn_app_parceiro_ativo). Nao tem pagamento: o PIX ao
-- originador continua so no CRM (transfer-asaas-pix exige admin).
-- ===========================================================================

-- Recompensas aplicadas so com o que e do parceiro (motivo do calculo).
CREATE OR REPLACE FUNCTION public.fn_recompensas_do_parceiro(p_ra jsonb, p_parceiro uuid)
RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH bens AS (
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', b -> 'id', 'papel', b -> 'papel', 'regra', b -> 'regra',
             'valor', b -> 'valor', 'kwh_start', b -> 'kwh_start'))), '[]'::jsonb) AS lista,
           coalesce(array_agg(DISTINCT b ->> 'papel') FILTER (WHERE b ->> 'papel' IS NOT NULL), '{}') AS papeis
      FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(p_ra #> '{resultado,beneficiarios}') = 'array' THEN p_ra #> '{resultado,beneficiarios}'
                  WHEN jsonb_typeof(p_ra #> '{split,beneficiarios}') = 'array' THEN p_ra #> '{split,beneficiarios}'
                  ELSE '[]'::jsonb END) b
     WHERE b ->> 'id' = p_parceiro::text
  ), part AS (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x -> 'id')), '[]'::jsonb) AS lista
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_ra -> 'participantes') = 'array'
                                     THEN p_ra -> 'participantes' ELSE '[]'::jsonb END) x
     WHERE x ->> 'id' = p_parceiro::text
  ), plano AS (
    SELECT coalesce(jsonb_object_agg(k.key, jsonb_strip_nulls(jsonb_build_object(
             'motivo_start', k.value -> 'motivo_start',
             'regras_start', CASE WHEN k.value #> '{regras_start,niveis,L1}' IS NOT NULL
                                  THEN jsonb_build_object('niveis', jsonb_build_object('L1', k.value #> '{regras_start,niveis,L1}')) END)))
             , '{}'::jsonb) AS obj
      FROM bens, jsonb_each(CASE WHEN jsonb_typeof(p_ra -> 'plano_originador') = 'object'
                                 THEN p_ra -> 'plano_originador' ELSE '{}'::jsonb END) k
     WHERE k.key = ANY(bens.papeis)
  )
  SELECT CASE WHEN p_ra IS NULL OR jsonb_typeof(p_ra) <> 'object' OR p_ra = '{}'::jsonb THEN NULL
         ELSE jsonb_strip_nulls(jsonb_build_object(
           'caminho', p_ra -> 'caminho',
           'motivo', p_ra -> 'motivo',
           'tipo_recompensa', p_ra -> 'tipo_recompensa',
           'bonus_start', CASE WHEN p_ra #> '{bonus_start,tipo_recompensa}' IS NOT NULL
                               THEN jsonb_build_object('tipo_recompensa', p_ra #> '{bonus_start,tipo_recompensa}') END,
           'resultado', jsonb_build_object('beneficiarios', bens.lista),
           'participantes', part.lista,
           'plano_originador', plano.obj))
         END
    FROM bens, part, plano
$$;

REVOKE ALL ON FUNCTION public.fn_recompensas_do_parceiro(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_recompensas_do_parceiro(jsonb, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.app_extrato_parceiro()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := public.fn_app_parceiro_ativo();
BEGIN
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Extrato disponível só para Parceiros Power ativos.' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'lancamentos', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', e.id,
               'transaction_id', e.transaction_id,
               'amount', round(e.amount::numeric, 2),
               'description', e.description,
               'created_at', e.created_at,
               'fatura_id', f.reference_id)
               ORDER BY e.created_at DESC), '[]'::jsonb)
        FROM public.ledger_entries e
        JOIN public.ledger_accounts a ON a.id = e.account_id AND a.code = '2.1.2'
        LEFT JOIN LATERAL (
              SELECT x.reference_id FROM public.ledger_entries x
               WHERE x.transaction_id = e.transaction_id AND x.reference_type = 'invoice'
               LIMIT 1) f ON e.amount < 0
       WHERE e.reference_type = 'originator' AND e.reference_id = v_id),
    'faturas', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', i.id,
               'mes_referencia', i.mes_referencia,
               'uc_id', i.uc_id,
               'numero_uc', c.numero_uc,
               'subscriber_id', c.subscriber_id,
               'consumo_compensado', i.consumo_compensado,
               'recompensas_aplicadas', public.fn_recompensas_do_parceiro(i.recompensas_aplicadas, v_id))
               ORDER BY i.mes_referencia DESC), '[]'::jsonb)
        FROM public.subscribers s
        JOIN public.consumer_units c ON c.subscriber_id = s.id
        JOIN public.invoices i ON i.uc_id = c.id AND i.status = 'pago'
       WHERE s.originator_id = v_id)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.app_extrato_parceiro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_extrato_parceiro() TO authenticated;
