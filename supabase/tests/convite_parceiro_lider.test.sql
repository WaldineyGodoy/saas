-- Teste: CONVITE DE PARCEIRO PELO LIDER (20261130s, depois da 20261130r).
-- Sucesso = erro 'SANDBOX_OK' (tudo desfeito).
-- (a) so Lider convida; (b) convite exige e-mail e WhatsApp; (c) outro Lider
-- nao convida a mesma pessoa; (d) cadastro com o e-mail OU o WhatsApp do
-- convite entra na equipe e o convite vira aceito; (e) Lider do link vence
-- o convite; (f) cancelar; (g) o Lider so ve os proprios convites.
DO $$
DECLARE
  v_dono text := current_user;
  v_l1 uuid := gen_random_uuid(); v_l2 uuid := gen_random_uuid(); v_ppf uuid := gen_random_uuid();
  v_n1 uuid := gen_random_uuid(); v_n2 uuid := gen_random_uuid(); v_n3 uuid := gen_random_uuid();
  j jsonb; v_c3 uuid; v_ok boolean; r record;
BEGIN
  INSERT INTO public.originators_v2 (id, name, email, cargo) VALUES (v_l1, 'Lider Um', 'sbx-l1@exemplo.invalid', 'lider');
  INSERT INTO public.originators_v2 (id, name, email, cargo) VALUES (v_l2, 'Lider Dois', 'sbx-l2@exemplo.invalid', 'lider');
  INSERT INTO public.originators_v2 (id, name, email, cargo) VALUES (v_ppf, 'Parceiro Free', 'sbx-pf@exemplo.invalid', 'ppf');
  GRANT INSERT ON public.originators_v2 TO authenticated;

  PERFORM set_config('role', 'authenticated', true);

  -- (a)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ppf, 'role', 'authenticated')::text, true);
  v_ok := false;
  BEGIN PERFORM public.app_convidar_parceiro('Fulano Teste', 'f1@exemplo.invalid', '84988887777');
  EXCEPTION WHEN insufficient_privilege THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHA a'; END IF;

  -- (b)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_l1, 'role', 'authenticated')::text, true);
  v_ok := false;
  BEGIN PERFORM public.app_convidar_parceiro('Sem Zap', 'f0@exemplo.invalid', '');
  EXCEPTION WHEN invalid_parameter_value THEN v_ok := true; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHA b'; END IF;

  j := public.app_convidar_parceiro('Ana Convidada', ' Ana@Exemplo.invalid ', '(84) 98888-1111');
  PERFORM public.app_convidar_parceiro('Bia Convidada', 'bia@exemplo.invalid', '5584988882222');
  v_c3 := (public.app_convidar_parceiro('Caio Convidado', 'caio@exemplo.invalid', '84988883333')->>'id')::uuid;
  PERFORM public.app_convidar_parceiro('Duda Convidada', 'duda@exemplo.invalid', '84988884444');
  IF j->>'email' <> 'ana@exemplo.invalid' OR j->>'telefone' <> '84988881111' THEN RAISE EXCEPTION 'FALHA b2: %', j; END IF;

  -- (c)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_l2, 'role', 'authenticated')::text, true);
  v_ok := false;
  BEGIN PERFORM public.app_convidar_parceiro('Ana de Novo', 'outra@exemplo.invalid', '84988881111');
  EXCEPTION WHEN invalid_parameter_value THEN v_ok := SQLERRM LIKE '%outro Líder%'; END;
  IF NOT v_ok THEN RAISE EXCEPTION 'FALHA c'; END IF;
  -- (g)
  IF jsonb_array_length(public.app_meus_convites_parceiro()) <> 0 THEN RAISE EXCEPTION 'FALHA g'; END IF;

  -- (d) Ana se cadastra com o e-mail (WhatsApp diferente); Bia com o WhatsApp
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_n1, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, phone) VALUES (v_n1, 'Ana Convidada', 'ANA@exemplo.invalid', '84900000000');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_n2, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, phone) VALUES (v_n2, 'Bia Convidada', 'bia.outro@exemplo.invalid', '84 98888-2222');
  -- (e) Duda chega pelo link do Lider Dois: o link vence
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_n3, 'role', 'authenticated')::text, true);
  INSERT INTO public.originators_v2 (id, name, email, phone, lider_id) VALUES (v_n3, 'Duda Convidada', 'duda@exemplo.invalid', '84911112222', v_l2);

  -- (f) Lider Um cancela o do Caio
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_l1, 'role', 'authenticated')::text, true);
  PERFORM public.app_cancelar_convite_parceiro(v_c3);
  j := public.app_meus_convites_parceiro();

  PERFORM set_config('role', v_dono, true);
  PERFORM set_config('request.jwt.claims', '', true);

  IF (SELECT lider_id FROM public.originators_v2 WHERE id = v_n1) IS DISTINCT FROM v_l1
     OR (SELECT lider_id FROM public.originators_v2 WHERE id = v_n2) IS DISTINCT FROM v_l1 THEN
    RAISE EXCEPTION 'FALHA d: lider nao veio do convite';
  END IF;
  IF (SELECT count(*) FROM public.convites_parceiro WHERE lider_id = v_l1 AND status = 'aceito') <> 3 THEN
    RAISE EXCEPTION 'FALHA d2: convites aceitos = %', (SELECT count(*) FROM public.convites_parceiro WHERE lider_id = v_l1 AND status = 'aceito');
  END IF;
  IF (SELECT lider_id FROM public.originators_v2 WHERE id = v_n3) IS DISTINCT FROM v_l2 THEN
    RAISE EXCEPTION 'FALHA e';
  END IF;
  IF (SELECT status FROM public.convites_parceiro WHERE id = v_c3) <> 'cancelado' OR jsonb_array_length(j) <> 3 THEN
    RAISE EXCEPTION 'FALHA f: % convites listados', jsonb_array_length(j);
  END IF;
  IF has_table_privilege('authenticated', 'public.convites_parceiro', 'INSERT') OR has_table_privilege('anon', 'public.convites_parceiro', 'SELECT') THEN
    RAISE EXCEPTION 'FALHA h: escrita direta liberada';
  END IF;

  RAISE EXCEPTION 'SANDBOX_OK';
END $$;
