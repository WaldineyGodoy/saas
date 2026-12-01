-- Teste: LINK DE RECRUTAMENTO DO LIDER (20261130r). Roda depois da migracao,
-- no mesmo lote; sucesso = erro 'SANDBOX_OK' (tudo desfeito).
-- (a) parceiro comum que se cadastra com lider_id de um Lider ativo fica com ele
-- (b) lider_id de quem nao e Lider (ou inativo) e descartado
-- (c) o parceiro continua sem poder trocar o Lider depois
-- (d) fn_lider_publico: so o primeiro nome, e so para Lider valido
DO $$
DECLARE
  v_dono text := current_user;
  v_lider uuid := gen_random_uuid();
  v_lider_in uuid := gen_random_uuid();
  v_ppf uuid := gen_random_uuid();
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_c uuid := gen_random_uuid();
  r record; j jsonb; v_ok boolean;
BEGIN
  -- fixture pela B2W (confiavel)
  INSERT INTO public.originators_v2 (id, name, email, cargo) VALUES (v_lider, 'Lider Recruta Teste', 'sbx-lr@exemplo.invalid', 'lider');
  INSERT INTO public.originators_v2 (id, name, email, cargo, ativo) VALUES (v_lider_in, 'Lider Inativo', 'sbx-li@exemplo.invalid', 'lider', false);
  INSERT INTO public.originators_v2 (id, name, email, cargo) VALUES (v_ppf, 'Parceiro Comum', 'sbx-pc@exemplo.invalid', 'ppf');

  GRANT INSERT, UPDATE ON public.originators_v2 TO authenticated;

  -- (a) usuario comum (nao interno) cadastrando-se com o link
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, lider_id, cargo) VALUES (v_a, 'Novo Parceiro A', 'sbx-a@exemplo.invalid', v_lider, 'lider');
  -- (b)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, lider_id) VALUES (v_b, 'Novo Parceiro B', 'sbx-b@exemplo.invalid', v_ppf);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, lider_id) VALUES (v_c, 'Novo Parceiro C', 'sbx-c@exemplo.invalid', v_lider_in);

  -- (c) A tenta trocar o proprio Lider
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_ok := false;
  BEGIN
    UPDATE public.originators_v2 SET lider_id = NULL WHERE id = v_a;
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true;
  END;

  PERFORM set_config('role', v_dono, true);
  PERFORM set_config('request.jwt.claims', '', true);

  SELECT * INTO r FROM public.originators_v2 WHERE id = v_a;
  IF r.lider_id IS DISTINCT FROM v_lider OR r.cargo <> 'ppf' THEN
    RAISE EXCEPTION 'FALHA a: lider=% cargo=%', r.lider_id, r.cargo;
  END IF;
  IF (SELECT lider_id FROM public.originators_v2 WHERE id = v_b) IS NOT NULL
     OR (SELECT lider_id FROM public.originators_v2 WHERE id = v_c) IS NOT NULL THEN
    RAISE EXCEPTION 'FALHA b: lider invalido foi aceito';
  END IF;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHA c: parceiro trocou o proprio Lider'; END IF;

  -- (d)
  j := public.fn_lider_publico(v_lider::text);
  IF NOT (j->>'valido')::boolean OR j->>'primeiro_nome' <> 'Lider' OR j ? 'id' THEN RAISE EXCEPTION 'FALHA d1: %', j; END IF;
  IF (public.fn_lider_publico(v_ppf::text)->>'valido')::boolean
     OR (public.fn_lider_publico(v_lider_in::text)->>'valido')::boolean
     OR (public.fn_lider_publico('nao-e-uuid')->>'valido')::boolean THEN
    RAISE EXCEPTION 'FALHA d2';
  END IF;
  IF NOT has_function_privilege('anon', 'public.fn_lider_publico(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALHA d3: anon sem acesso ao convite';
  END IF;

  RAISE EXCEPTION 'SANDBOX_OK';
END $$;
