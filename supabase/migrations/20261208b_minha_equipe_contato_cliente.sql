-- Minha equipe: o Lider ve telefone e e-mail dos clientes da equipe; CPF/CNPJ e
-- documentos seguem fora (dono, 08/12/2026: "pode mostrar somente telefone e
-- email ao lider"). Mesmo conteudo final de 20261208a; esta migracao leva o
-- banco, que ja tinha a 1a versao de 20261208a, para a versao com contato.
DROP FUNCTION IF EXISTS public.fn_clientes_parceiro_lider(uuid, uuid);
CREATE FUNCTION public.fn_clientes_parceiro_lider(p_parceiro uuid, p_lider uuid)
RETURNS TABLE(id uuid, tipo text, nome text, etapa text, numero_uc text, cidade text, uf text,
              consumo_kwh numeric, comissao numeric, criado_em timestamptz,
              telefone text, email text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT s.id, 'assinante', s.name,
         public.fn_etapa_assinante_app(s.status::text, s.signature_link),
         u.numero_uc, s.cidade, s.uf,
         CASE WHEN u.franquia ~ '^[0-9]+(\.[0-9]+)?$' THEN u.franquia::numeric END,
         public.fn_comissao_lider_assinante(s.id, p_lider),
         s.created_at,
         s.phone::text, nullif(lower(btrim(s.email)), '')
    FROM public.subscribers s
    LEFT JOIN LATERAL (
          SELECT c.numero_uc, c.franquia::text AS franquia FROM public.consumer_units c
           WHERE c.subscriber_id = s.id ORDER BY c.created_at LIMIT 1) u ON true
   WHERE s.originator_id = p_parceiro
     AND (s.status::text <> 'cancelado' OR s.signature_link IS NOT NULL)
  UNION ALL
  SELECT l.id, 'lead', l.name, 'interessado', NULL, l.cidade, l.uf,
         CASE WHEN l.consumo_kwh::text ~ '^[0-9]+(\.[0-9]+)?$' THEN l.consumo_kwh::text::numeric END,
         0, l.created_at,
         l.phone::text, nullif(lower(btrim(l.email)), '')
    FROM public.leads l
   WHERE l.originator_id = p_parceiro
     AND l.arquivado_em IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.subscribers s WHERE s.lead_id = l.id)
     AND (NOT ('#Investidor' = ANY(coalesce(l.tags, '{}'::text[])))
          OR '#Energia por Assinatura' = ANY(l.tags))
$$;

REVOKE ALL ON FUNCTION public.fn_clientes_parceiro_lider(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_clientes_parceiro_lider(uuid, uuid) TO service_role;

-- --------------------------------------------------------------- app: clientes de um parceiro
CREATE OR REPLACE FUNCTION public.app_equipe_clientes(p_parceiro uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.fn_lider_valido(v_uid) THEN
    RAISE EXCEPTION 'Só Líderes ativos têm equipe.' USING ERRCODE = '42501';
  END IF;
  IF p_parceiro IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.originators_v2 o WHERE o.id = p_parceiro AND o.lider_id = v_uid AND o.id <> v_uid) THEN
    RAISE EXCEPTION 'Parceiro não encontrado na sua equipe.' USING ERRCODE = '42501';
  END IF;

  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id, 'tipo', c.tipo, 'nome', c.nome, 'etapa', c.etapa,
             'numero_uc', c.numero_uc, 'cidade', c.cidade, 'uf', c.uf,
             'consumo_kwh', c.consumo_kwh, 'comissao', c.comissao, 'criado_em', c.criado_em,
             'telefone', public.fn_telefone_br(c.telefone), 'email', c.email)
             ORDER BY c.criado_em DESC), '[]'::jsonb)
      FROM public.fn_clientes_parceiro_lider(p_parceiro, v_uid) c
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.app_equipe_clientes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_equipe_clientes(uuid) TO authenticated;
