-- ===========================================================================
-- MINHA EQUIPE do Lider no app (dono, 08/12/2026).
--
-- Antes o Lider so via os convites que fez pelo botao Cadastrar Parceiro
-- Power (app_meus_convites_parceiro). Quem entrava pelo LINK de recrutamento
-- (20261130r) nao aparecia em lugar nenhum, e o Lider nao via os clientes dos
-- parceiros da equipe.
--
--   app_minha_equipe()             -> parceiros com lider_id = Lider logado
--                                     (por convite, link ou equipe B2W), com
--                                     clientes por etapa e a comissao que o
--                                     Lider ja recebeu sobre a carteira deles.
--   app_equipe_clientes(parceiro)  -> clientes de UM parceiro da equipe:
--                                     nome, etapa, UC, cidade, consumo, a
--                                     comissao do Lider, telefone e e-mail.
--                                     SEM CPF/CNPJ nem documentos (dono,
--                                     08/12/2026: "pode mostrar somente
--                                     telefone e email ao lider").
--
-- Comissao do Lider = beneficiario papel 'lider' com id = Lider nas
-- recompensas aplicadas das faturas (motor do split, 20260928b/e).
-- So cargo 'lider' ativo (fn_lider_valido). Etapas iguais a app_rede_parceiro.
-- ===========================================================================

-- Etapa do assinante na jornada (mesma regra de app_rede_parceiro).
CREATE OR REPLACE FUNCTION public.fn_etapa_assinante_app(p_status text, p_signature_link text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE WHEN p_status = 'ativacao' AND p_signature_link IS NULL THEN 'adesao'
              WHEN p_status = 'ativacao' THEN 'assinatura'
              ELSE p_status END
$$;

-- Comissao paga a um beneficiario sobre as faturas de um assinante.
CREATE OR REPLACE FUNCTION public.fn_comissao_lider_assinante(p_subscriber uuid, p_lider uuid)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT coalesce(sum((b ->> 'valor')::numeric), 0)
    FROM public.consumer_units c
    JOIN public.invoices i ON i.uc_id = c.id
    CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(i.recompensas_aplicadas #> '{resultado,beneficiarios}') = 'array'
                THEN i.recompensas_aplicadas #> '{resultado,beneficiarios}'
                ELSE '[]'::jsonb END) b
   WHERE c.subscriber_id = p_subscriber
     AND b ->> 'id' = p_lider::text
     AND b ->> 'papel' = 'lider'
     AND (b ->> 'valor') ~ '^-?[0-9]+(\.[0-9]+)?$'
$$;

REVOKE ALL ON FUNCTION public.fn_etapa_assinante_app(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_comissao_lider_assinante(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_etapa_assinante_app(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_comissao_lider_assinante(uuid, uuid) TO service_role;

-- --------------------------------------------------------------- clientes de um parceiro
-- Interna: sem checagem de quem chama (as RPCs do app checam).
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

-- --------------------------------------------------------------- app: equipe
CREATE OR REPLACE FUNCTION public.app_minha_equipe()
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

  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', o.id,
             'nome', o.name,
             'cargo', o.cargo,
             'entrou_em', o.created_at,
             'ativo', o.ativo IS DISTINCT FROM false,
             'licenca_status', o.licenca_status,
             'origem', CASE WHEN EXISTS (SELECT 1 FROM public.convites_parceiro cv
                                          WHERE cv.parceiro_id = o.id AND cv.lider_id = v_uid
                                            AND cv.status = 'aceito')
                            THEN 'convite' ELSE 'link' END,
             'clientes', jsonb_build_object(
                'interessado', coalesce(k.interessado, 0),
                'adesao',      coalesce(k.adesao, 0),
                'assinatura',  coalesce(k.assinatura, 0),
                'ativacao',    coalesce(k.ativacao, 0),
                'ativo',       coalesce(k.ativo, 0)),
             'comissao', coalesce(k.comissao, 0))
             ORDER BY o.created_at DESC), '[]'::jsonb)
      FROM public.originators_v2 o
      LEFT JOIN LATERAL (
            SELECT count(*) FILTER (WHERE c.etapa = 'interessado')                         AS interessado,
                   count(*) FILTER (WHERE c.etapa = 'adesao')                              AS adesao,
                   count(*) FILTER (WHERE c.etapa = 'assinatura')                          AS assinatura,
                   count(*) FILTER (WHERE c.etapa = 'contrato_assinado')                   AS ativacao,
                   count(*) FILTER (WHERE c.etapa IN ('ativo', 'ativo_inadimplente'))      AS ativo,
                   sum(c.comissao)                                                         AS comissao
              FROM public.fn_clientes_parceiro_lider(o.id, v_uid) c) k ON true
     WHERE o.lider_id = v_uid AND o.id <> v_uid
  );
END;
$function$;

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

REVOKE ALL ON FUNCTION public.app_minha_equipe() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_equipe_clientes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_minha_equipe() TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_equipe_clientes(uuid) TO authenticated;
