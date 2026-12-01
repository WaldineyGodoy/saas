-- ===========================================================================
-- LINK DE RECRUTAMENTO DO LIDER (dono, 30/11/2026)
--
-- O Lider divulga um link proprio para recrutar Parceiros Power. Quem se
-- cadastra como parceiro por ele ja nasce com lider_id = esse Lider
-- (vinculo automatico, sem aprovacao). So vale para quem tem cargo 'lider'
-- e esta ativo; qualquer outro id e ignorado (o parceiro nasce sem Lider).
--
-- Dois caminhos de adesao, os dois aceitam o Lider:
--   * site: crm.b2wenergia.com.br/cadastro-parceiro?lider=<id>
--     (OriginatorSignupForm insere direto em originators_v2);
--   * app:  apps.b2wenergia.com.br/p/<id> -> criar conta -> "Ser parceiro"
--     (RPC app_cadastrar_parceiro, campo lider_id).
-- A guarda continua impedindo o proprio parceiro de TROCAR o Lider depois.
-- ===========================================================================

-- Lider que pode recrutar: cargo lider e ativo.
CREATE OR REPLACE FUNCTION public.fn_lider_valido(p_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT p_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.originators_v2 o
     WHERE o.id = p_id AND o.cargo = 'lider' AND o.ativo IS DISTINCT FROM false)
$$;

REVOKE ALL ON FUNCTION public.fn_lider_valido(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_lider_valido(uuid) TO anon, authenticated, service_role;

-- Para a tela do convite: so o primeiro nome do Lider, nada mais.
CREATE OR REPLACE FUNCTION public.fn_lider_publico(p_id text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_id uuid;
  v_nome text;
BEGIN
  IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN jsonb_build_object('valido', false);
  END IF;
  v_id := p_id::uuid;
  IF NOT public.fn_lider_valido(v_id) THEN
    RETURN jsonb_build_object('valido', false);
  END IF;
  SELECT split_part(btrim(o.name), ' ', 1) INTO v_nome FROM public.originators_v2 o WHERE o.id = v_id;
  RETURN jsonb_build_object('valido', true, 'primeiro_nome', nullif(v_nome, ''));
END;
$$;

REVOKE ALL ON FUNCTION public.fn_lider_publico(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_lider_publico(text) TO anon, authenticated, service_role;

-- Guarda: no INSERT de quem nao e da equipe, o Lider so fica se for um Lider
-- valido (o do link de recrutamento). O resto segue normalizado como antes.
CREATE OR REPLACE FUNCTION public.fn_originador_guarda_campos_sensiveis()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_claim text := coalesce(auth.role(), '');
  v_guc   text := coalesce(current_setting('role', true), '');
BEGIN
  -- Confiavel: papel interno, ou service role / postgres (migracao, cron).
  -- `auth.uid() IS NULL` NAO e evidencia de service role: o anon tambem nao
  -- tem uid.
  IF public.fn_papel_interno()
     OR (v_claim IN ('', 'service_role')
         AND v_guc IN ('none', '', 'postgres', 'service_role', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.split_commission := '{"start": 0, "recurrent": 0}'::jsonb;
    NEW.short_url := NULL;
    NEW.cargo := 'ppf';
    -- Link de recrutamento do Lider (30/11/2026): vinculo automatico.
    IF NEW.lider_id IS NOT NULL
       AND (NEW.lider_id = NEW.id OR NOT public.fn_lider_valido(NEW.lider_id)) THEN
      NEW.lider_id := NULL;
    END IF;
    NEW.licenca_valor := NULL;
    NEW.licenca_vencimento := NULL;
    NEW.licenca_paga_em := NULL;
    NEW.licenca_voucher_id := NULL;
    NEW.ativo := true;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Nao e possivel trocar o id do embaixador. Fale com a equipe da B2W.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.split_commission IS DISTINCT FROM OLD.split_commission THEN
    RAISE EXCEPTION 'A comissao (split_commission) e definida pela B2W e nao pode ser alterada pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.short_url IS DISTINCT FROM OLD.short_url THEN
    RAISE EXCEPTION 'O link de indicacao encurtado (short_url) e gerado pela B2W e nao pode ser alterado aqui.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.cpf_cnpj IS DISTINCT FROM OLD.cpf_cnpj THEN
    RAISE EXCEPTION 'O CPF/CNPJ do embaixador so pode ser corrigido pela equipe da B2W.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.cargo IS DISTINCT FROM OLD.cargo THEN
    RAISE EXCEPTION 'O cargo do embaixador e definido pela B2W e nao pode ser alterado pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.lider_id IS DISTINCT FROM OLD.lider_id THEN
    RAISE EXCEPTION 'O lider do embaixador e definido pela B2W e nao pode ser alterado pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.licenca_valor IS DISTINCT FROM OLD.licenca_valor THEN
    RAISE EXCEPTION 'O valor da licenca e definido pela B2W e nao pode ser alterado pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.licenca_vencimento IS DISTINCT FROM OLD.licenca_vencimento THEN
    RAISE EXCEPTION 'O vencimento da licenca e definido pela B2W e nao pode ser alterado pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.licenca_paga_em IS DISTINCT FROM OLD.licenca_paga_em THEN
    RAISE EXCEPTION 'O pagamento da licenca e registrado pela B2W e nao pode ser alterado pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.licenca_voucher_id IS DISTINCT FROM OLD.licenca_voucher_id THEN
    RAISE EXCEPTION 'O voucher da licenca e aplicado pela B2W.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.ativo IS DISTINCT FROM OLD.ativo THEN
    RAISE EXCEPTION 'A situacao (ativo) do embaixador e definida pela B2W e nao pode ser alterada pelo proprio embaixador.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$function$;

-- App: o cadastro do parceiro aceita o Lider do link (lider_id). Invalido
-- vira NULL pela guarda; aqui so passa o valor adiante.
CREATE OR REPLACE FUNCTION public.app_cadastrar_parceiro(p_dados jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_nome text := btrim(regexp_replace(coalesce(p_dados ->> 'name', ''), '\s+', ' ', 'g'));
  v_tel text := public.fn_telefone_br(p_dados ->> 'phone');
  v_doc text := regexp_replace(coalesce(p_dados ->> 'cpf_cnpj', ''), '\D', '', 'g');
  v_pix_tipo text := lower(coalesce(p_dados ->> 'pix_key_type', ''));
  v_pix text := btrim(coalesce(p_dados ->> 'pix_key', ''));
  v_end jsonb := coalesce(p_dados -> 'address', '{}'::jsonb);
  v_lider uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para continuar.' USING ERRCODE = '42501';
  END IF;
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid AND u.email_confirmed_at IS NOT NULL;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Confirme seu e-mail para continuar.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.originators_v2 o WHERE o.id = v_uid) THEN
    RAISE EXCEPTION 'Voce ja e parceiro B2W.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.originators_v2 o WHERE lower(btrim(o.email)) = lower(btrim(v_email))) THEN
    RAISE EXCEPTION 'Ja existe um parceiro com este e-mail. Fale com a equipe B2W.' USING ERRCODE = '22023';
  END IF;
  IF array_length(string_to_array(v_nome, ' '), 1) < 2 THEN
    RAISE EXCEPTION 'Informe nome e sobrenome.' USING ERRCODE = '22023';
  END IF;
  IF v_tel IS NULL THEN
    RAISE EXCEPTION 'WhatsApp invalido. Informe DDD + numero.' USING ERRCODE = '22023';
  END IF;
  IF NOT public.fn_documento_valido(v_doc) THEN
    RAISE EXCEPTION 'CPF ou CNPJ invalido.' USING ERRCODE = '22023';
  END IF;
  IF v_pix_tipo NOT IN ('cpf', 'cnpj', 'email', 'telefone', 'aleatoria') THEN
    RAISE EXCEPTION 'Escolha o tipo da chave PIX.' USING ERRCODE = '22023';
  END IF;
  IF v_pix_tipo IN ('cpf', 'cnpj') THEN v_pix := v_doc; END IF;
  IF v_pix = '' THEN
    RAISE EXCEPTION 'Informe a chave PIX para o pagamento das comissoes.' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(v_end ->> 'cep'), '') IS NULL OR nullif(btrim(v_end ->> 'cidade'), '') IS NULL THEN
    RAISE EXCEPTION 'Informe o CEP e o endereco.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_dados ->> 'lider_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_lider := (p_dados ->> 'lider_id')::uuid;
  END IF;
  INSERT INTO public.originators_v2 (id, name, email, phone, cpf_cnpj, pix_key, pix_key_type, profession, address, lider_id)
  VALUES (v_uid, v_nome, v_email, v_tel, v_doc, v_pix, v_pix_tipo,
          nullif(btrim(coalesce(p_dados ->> 'profession', '')), ''),
          jsonb_build_object(
            'cep', btrim(coalesce(v_end ->> 'cep', '')), 'rua', btrim(coalesce(v_end ->> 'rua', '')),
            'numero', btrim(coalesce(v_end ->> 'numero', '')), 'complemento', btrim(coalesce(v_end ->> 'complemento', '')),
            'bairro', btrim(coalesce(v_end ->> 'bairro', '')), 'cidade', btrim(coalesce(v_end ->> 'cidade', '')),
            'uf', upper(btrim(coalesce(v_end ->> 'uf', '')))),
          v_lider);
  RETURN v_uid;
END;
$function$;

-- App: o Lider ve o proprio cargo para mostrar o link de recrutamento.
CREATE OR REPLACE FUNCTION public.app_meu_originador()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', o.id, 'name', o.name, 'short_url', o.short_url,
                            'ativo', o.ativo IS DISTINCT FROM false, 'cargo', o.cargo)
    FROM public.originators_v2 o
   WHERE o.id = auth.uid();
$function$;
