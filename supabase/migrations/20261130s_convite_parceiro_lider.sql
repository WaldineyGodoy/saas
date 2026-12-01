-- ===========================================================================
-- CONVITE DE PARCEIRO PELO LIDER (dono, 30/11/2026) -- "opcao 5"
-- Depende de 20261130r (fn_lider_valido, link de recrutamento).
--
-- O Lider cadastra no app o convidado (nome, e-mail e WhatsApp). Quando
-- alguem se torna Parceiro Power com aquele e-mail OU aquele WhatsApp -- pelo
-- app (iOS/Android/webapp), pelo site ou pela equipe no CRM --, nasce com
-- lider_id = quem convidou. Nao depende de link, de aparelho nem de loja.
--
--   * um convite pendente por e-mail e por WhatsApp (o primeiro Lider vale);
--   * nao convida quem ja e parceiro;
--   * Lider do link (20261130r) ou escolhido pela equipe vence o convite;
--   * o convite vira 'aceito' com o id do parceiro que nasceu.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.convites_parceiro (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lider_id    uuid NOT NULL REFERENCES public.originators_v2(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  email       text,
  telefone    text,
  status      text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aceito', 'cancelado')),
  parceiro_id uuid,                -- sem FK: gravado no BEFORE INSERT do parceiro
  created_at  timestamptz NOT NULL DEFAULT now(),
  aceito_em   timestamptz,
  CONSTRAINT ck_convite_contato CHECK (email IS NOT NULL OR telefone IS NOT NULL),
  CONSTRAINT ck_convite_email CHECK (email IS NULL OR email = lower(btrim(email))),
  CONSTRAINT ck_convite_telefone CHECK (telefone IS NULL OR telefone ~ '^\d{10,11}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_convite_parceiro_email_pendente
  ON public.convites_parceiro (email) WHERE status = 'pendente' AND email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_convite_parceiro_tel_pendente
  ON public.convites_parceiro (telefone) WHERE status = 'pendente' AND telefone IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_convite_parceiro_lider ON public.convites_parceiro (lider_id, created_at DESC);

ALTER TABLE public.convites_parceiro ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS convites_parceiro_leitura ON public.convites_parceiro;
CREATE POLICY convites_parceiro_leitura ON public.convites_parceiro
  FOR SELECT TO authenticated USING (lider_id = auth.uid() OR public.fn_papel_interno());

REVOKE ALL ON public.convites_parceiro FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.convites_parceiro FROM authenticated;
GRANT SELECT ON public.convites_parceiro TO authenticated;

COMMENT ON TABLE public.convites_parceiro IS
  'Convites de Parceiro Power feitos por um Lider (nome, e-mail, WhatsApp). Cadastro de parceiro com o mesmo e-mail ou WhatsApp entra na equipe do Lider. Dono, 30/11/2026.';

-- --------------------------------------------------------------- app: convidar
CREATE OR REPLACE FUNCTION public.app_convidar_parceiro(p_nome text, p_email text, p_telefone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_nome  text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_tel   text := public.fn_telefone_br(nullif(btrim(coalesce(p_telefone, '')), ''));
  v_outro uuid;
  v_id    uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.fn_lider_valido(v_uid) THEN
    RAISE EXCEPTION 'Só Líderes ativos podem convidar Parceiros Power.' USING ERRCODE = '42501';
  END IF;
  IF v_nome = '' THEN
    RAISE EXCEPTION 'Informe o nome do convidado.' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'E-mail inválido.' USING ERRCODE = '22023';
  END IF;
  IF v_tel IS NOT NULL AND length(v_tel) NOT IN (10, 11) THEN
    RAISE EXCEPTION 'WhatsApp inválido. Informe DDD + número.' USING ERRCODE = '22023';
  END IF;
  IF v_email IS NULL OR v_tel IS NULL THEN
    RAISE EXCEPTION 'Informe o e-mail e o WhatsApp do convidado.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.originators_v2 o
              WHERE lower(btrim(o.email)) = v_email OR public.fn_telefone_br(o.phone) = v_tel) THEN
    RAISE EXCEPTION 'Esta pessoa já é Parceiro Power.' USING ERRCODE = '22023';
  END IF;

  SELECT c.lider_id INTO v_outro FROM public.convites_parceiro c
   WHERE c.status = 'pendente' AND (c.email = v_email OR c.telefone = v_tel)
   LIMIT 1;
  IF v_outro IS NOT NULL AND v_outro <> v_uid THEN
    RAISE EXCEPTION 'Esta pessoa já foi convidada por outro Líder.' USING ERRCODE = '22023';
  END IF;
  IF v_outro = v_uid THEN
    RAISE EXCEPTION 'Você já convidou esta pessoa. O convite segue pendente.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.convites_parceiro (lider_id, nome, email, telefone)
  VALUES (v_uid, v_nome, v_email, v_tel)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'nome', v_nome, 'email', v_email, 'telefone', v_tel);
END;
$function$;

-- --------------------------------------------------------------- app: listar / cancelar
CREATE OR REPLACE FUNCTION public.app_meus_convites_parceiro()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'nome', c.nome, 'email', c.email, 'telefone', c.telefone,
           'status', c.status, 'created_at', c.created_at, 'aceito_em', c.aceito_em)
           ORDER BY c.created_at DESC), '[]'::jsonb)
    FROM public.convites_parceiro c
   WHERE c.lider_id = auth.uid() AND c.status <> 'cancelado';
$function$;

CREATE OR REPLACE FUNCTION public.app_cancelar_convite_parceiro(p_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.convites_parceiro SET status = 'cancelado'
   WHERE id = p_id AND lider_id = auth.uid() AND status = 'pendente';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Convite não encontrado ou já aceito.' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.app_convidar_parceiro(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_meus_convites_parceiro() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_cancelar_convite_parceiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_convidar_parceiro(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_meus_convites_parceiro() TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_cancelar_convite_parceiro(uuid) TO authenticated;

-- --------------------------------------------------------------- vinculo no cadastro
-- Roda DEPOIS da guarda (ordem alfabetica dos BEFORE: "guarda" < "h_convite"),
-- em todo cadastro de parceiro, de qualquer origem. So preenche Lider vazio.
CREATE OR REPLACE FUNCTION public.fn_originador_aplicar_convite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_c public.convites_parceiro%ROWTYPE;
  v_email text := nullif(lower(btrim(coalesce(NEW.email, ''))), '');
  v_tel   text := public.fn_telefone_br(NEW.phone);
BEGIN
  IF v_email IS NULL AND v_tel IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_c FROM public.convites_parceiro c
   WHERE c.status = 'pendente'
     AND ((v_email IS NOT NULL AND c.email = v_email) OR (v_tel IS NOT NULL AND c.telefone = v_tel))
     AND c.lider_id <> NEW.id
   ORDER BY c.created_at
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW.lider_id IS NULL AND public.fn_lider_valido(v_c.lider_id) THEN
    NEW.lider_id := v_c.lider_id;
  END IF;

  -- Aceito mesmo quando outro Lider ja veio (link ou equipe): o convite
  -- deixa de prender o e-mail/WhatsApp.
  UPDATE public.convites_parceiro
     SET status = 'aceito', parceiro_id = NEW.id, aceito_em = now()
   WHERE status = 'pendente'
     AND ((v_email IS NOT NULL AND email = v_email) OR (v_tel IS NOT NULL AND telefone = v_tel));

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_originador_h_convite ON public.originators_v2;
CREATE TRIGGER trg_originador_h_convite
  BEFORE INSERT ON public.originators_v2
  FOR EACH ROW EXECUTE FUNCTION public.fn_originador_aplicar_convite();
