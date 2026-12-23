-- Adesao assistida: so o proprio cliente assina (23/12/2026).
--
-- Quando o Parceiro Power faz a adesao pelo cliente (Home Connect), o termo
-- sai em nome do cliente, mas o parceiro alcancava o link de assinatura por
-- quatro caminhos: a tela dele, o token da adesao, a ficha do cliente
-- (subscribers.signature_link; a RLS deixa o originador ler) e o historico
-- (crm_history.metadata). Com o link podia assinar no lugar do cliente.
--
--   1. subscribers.adesao_assistida_por marca a adesao feita pelo parceiro;
--   2. nessas adesoes, signature_link guarda o endereco do app no lugar do
--      link real (gatilho: vale para o servidor e para o CRM). A coluna
--      continua preenchida porque fn_etapa_assinante_app a usa para dizer
--      que o contrato ja saiu. O link real fica em signatures, que o
--      parceiro nao le;
--   3. fn_onboarding_estado (anonima, por token) nao devolve o link da
--      procuracao dessas adesoes, e a tela do parceiro nunca devolve;
--   4. o originador deixa de ler as linhas do historico que guardam link de
--      contrato. A equipe interna continua lendo tudo (crm_history_interno).
--
-- O onboarding-finalizar entrega os links diretos so ao proprio assinante.
-- Ligar o cadastro a uma conta que ja existia nao precisa de nada aqui:
-- trg_subscriber_vincula_login ja faz isso na criacao.

ALTER TABLE public.subscribers
  ADD COLUMN IF NOT EXISTS adesao_assistida_por uuid;

COMMENT ON COLUMN public.subscribers.adesao_assistida_por IS
  'Parceiro (originators_v2.id) que fez a adesao pelo cliente no app. Nulo: o proprio cliente aderiu.';

CREATE OR REPLACE FUNCTION public.fn_trg_assinatura_so_do_cliente()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.adesao_assistida_por IS NOT NULL AND NEW.signature_link IS NOT NULL THEN
    NEW.signature_link := 'https://apps.b2wenergia.com.br/';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_assinatura_so_do_cliente() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_assinatura_so_do_cliente ON public.subscribers;
CREATE TRIGGER trg_assinatura_so_do_cliente
  BEFORE INSERT OR UPDATE OF signature_link, adesao_assistida_por ON public.subscribers
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_assinatura_so_do_cliente();

CREATE OR REPLACE FUNCTION public.app_criar_adesao_cliente(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_par uuid := public.fn_app_parceiro_ativo();
  v_email text := lower(btrim(coalesce(p_dados ->> 'email', '')));
  v_meu_email text;
  r jsonb;
BEGIN
  IF v_par IS NULL THEN
    RAISE EXCEPTION 'Disponivel para Parceiros Power ativos.' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Informe o e-mail do cliente: o contrato vai para ele.' USING ERRCODE = '22023';
  END IF;
  SELECT lower(u.email) INTO v_meu_email FROM auth.users u WHERE u.id = auth.uid();
  IF v_email = v_meu_email THEN
    RAISE EXCEPTION 'Este e-mail e o seu. Para a sua propria adesao, use a aba Energia.' USING ERRCODE = '22023';
  END IF;
  r := public.fn_criar_assinante_publico(
    p_dados ->> 'name', p_dados ->> 'cpf_cnpj', v_email, p_dados ->> 'phone',
    p_dados ->> 'cep', p_dados ->> 'rua', p_dados ->> 'numero', p_dados ->> 'complemento',
    p_dados ->> 'bairro', p_dados ->> 'cidade', p_dados ->> 'uf', p_dados ->> 'ibge',
    v_par::text, NULL, coalesce(p_dados -> 'ucs', '[]'::jsonb),
    nullif(p_dados ->> 'dia_vencimento', '')::integer,
    p_dados ->> 'representante_nome', p_dados ->> 'representante_cpf',
    p_dados ->> 'aceite_versao', NULL);
  UPDATE public.subscribers
     SET originator_id = v_par, adesao_assistida_por = v_par
   WHERE id = (r ->> 'subscriber_id')::uuid;
  RETURN r;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_onboarding_estado(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_sub uuid := public.fn_onboarding_assinante_por_token(p_token); s record; v_falt jsonb; v_etapa text;
BEGIN
  IF v_sub IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM subscribers WHERE id = v_sub;
  v_falt := public.fn_onboarding_documentos_faltantes(v_sub);
  v_etapa := CASE
    WHEN s.status <> 'ativacao' THEN 'assinado'
    WHEN jsonb_array_length(v_falt) > 0 THEN 'documentos'
    WHEN EXISTS (SELECT 1 FROM signatures g WHERE g.signer_id = v_sub AND g.signer_type = 'subscriber' AND g.status = 'pending'
                   AND g.short_url IS NOT NULL AND coalesce(g.document_type, 'adesao') = 'adesao') THEN 'enviado'
    ELSE 'contrato' END;
  RETURN jsonb_build_object('etapa', v_etapa,
    'subscriber', jsonb_build_object('id', s.id, 'name', s.name, 'cpf_cnpj', s.cpf_cnpj, 'email', s.email, 'phone', s.phone,
      'cep', s.cep, 'rua', s.rua, 'numero', s.numero, 'complemento', s.complemento, 'bairro', s.bairro, 'cidade', s.cidade, 'uf', s.uf,
      'representante_nome', s.representante_nome, 'representante_cpf', s.representante_cpf),
    'ucs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero_uc', numero_uc, 'titular_conta', titular_conta,
      'concessionaria', concessionaria, 'franquia', franquia, 'desconto_assinante', desconto_assinante, 'dia_vencimento', dia_vencimento,
      'cidade', address->>'cidade', 'uf', address->>'uf', 'cep', address->>'cep')
      ORDER BY created_at), '[]'::jsonb) FROM consumer_units WHERE subscriber_id = v_sub),
    'faltantes', v_falt,
    -- Adesao assistida: aqui ja e o endereco do app (trg_assinatura_so_do_cliente).
    'signature_link', s.signature_link,
    'procuracao_link', CASE WHEN s.adesao_assistida_por IS NULL THEN
                        (SELECT g.short_url FROM signatures g
                          WHERE g.signer_id = v_sub AND g.signer_type = 'subscriber' AND g.status = 'pending'
                            AND g.document_type = 'procuracao' AND g.short_url IS NOT NULL
                          ORDER BY g.created_at DESC LIMIT 1) END);
END;
$function$;

-- Tela do parceiro: sem link de assinatura tambem nas adesoes sem a marca.
CREATE OR REPLACE FUNCTION public.app_adesao_cliente(p_subscriber_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_par uuid := public.fn_app_parceiro_ativo();
  v_sub record;
  r jsonb;
BEGIN
  IF v_par IS NULL THEN RETURN NULL; END IF;
  SELECT s.id, s.status, s.name, s.email, s.phone, s.onboarding_token INTO v_sub
    FROM public.subscribers s
   WHERE s.id = p_subscriber_id AND s.originator_id = v_par AND s.status <> 'cancelado';
  IF v_sub.id IS NULL THEN RETURN NULL; END IF;
  IF v_sub.status <> 'ativacao' THEN
    RETURN jsonb_build_object('etapa', 'assinado', 'status', v_sub.status, 'nome', v_sub.name);
  END IF;
  UPDATE public.subscribers
     SET onboarding_token = coalesce(onboarding_token, gen_random_uuid()),
         onboarding_token_expira_em = greatest(coalesce(onboarding_token_expira_em, now()), now() + interval '30 days')
   WHERE id = v_sub.id
  RETURNING onboarding_token INTO v_sub.onboarding_token;
  r := public.fn_onboarding_estado(v_sub.onboarding_token) - 'procuracao_link';
  -- Apps ate a 9.6.0 mostram o que vier em signature_link: endereco do app.
  IF r ->> 'signature_link' IS NOT NULL THEN
    r := r || jsonb_build_object('signature_link', 'https://apps.b2wenergia.com.br/');
  END IF;
  RETURN r || jsonb_build_object('token', v_sub.onboarding_token, 'nome', v_sub.name, 'email', v_sub.email, 'phone', v_sub.phone);
END;
$function$;

DROP POLICY IF EXISTS crm_history_leitura ON public.crm_history;
CREATE POLICY crm_history_leitura ON public.crm_history
  FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR (
      public.fn_rls_ve_historico(entity_type, entity_id)
      AND coalesce(metadata ->> 'signature_link', metadata ->> 'contrato_url',
                   metadata ->> 'contrato_url_curta', metadata ->> 'procuracao_url') IS NULL
    )
  );
