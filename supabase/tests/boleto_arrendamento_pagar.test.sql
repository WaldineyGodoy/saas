-- Teste de 20261223c. Tudo desfeito pelo SANDBOX_OK no fim.
DO $$
DECLARE
    v_ben uuid; v_us uuid; v_bol uuid; v_bol2 uuid; v_pag uuid; v_pag2 uuid; v_pegou boolean; v_forn uuid;
    s0 jsonb; s1 jsonb;
    q text := $q$select jsonb_object_agg(code, s) from (select a.code, coalesce(sum(e.amount),0) s
              from ledger_accounts a left join ledger_entries e on e.account_id=a.id
              where a.code in ('1.1.1.01','1.1.1.02','2.1.5','4.2.1') group by 1) x$q$;
    linha text := '23793381286000782772395000063305411510000026138';
BEGIN
    SELECT b.id, u.id INTO v_ben, v_us FROM leased_area_beneficiaries b
      JOIN leased_areas la ON la.id=b.leased_area_id JOIN usinas u ON u.leased_area_id=la.id
     WHERE la.nome='Santa Maria - Anita' AND b.forma_pagamento='boleto';
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-01-01',linha) RETURNING id INTO v_bol;
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-02-01',linha) RETURNING id INTO v_bol2;
    EXECUTE q INTO s0;

    -- 1. Preparar reconhece so' a parcela do boleto, e repetir nao duplica.
    v_pag := fn_boleto_arrendamento_preparar(v_bol);
    IF fn_boleto_arrendamento_preparar(v_bol) <> v_pag THEN RAISE EXCEPTION 'FALHOU 1: duplicou'; END IF;
    IF (SELECT count(*) FROM arrendamento_pagamentos WHERE competencia='2099-01-01') <> 1 THEN RAISE EXCEPTION 'FALHOU 1: outros beneficiarios'; END IF;
    EXECUTE q INTO s1;
    IF (s1->>'2.1.5')::numeric - (s0->>'2.1.5')::numeric <> -261.38 OR (s1->>'4.2.1')::numeric - (s0->>'4.2.1')::numeric <> 261.38 THEN RAISE EXCEPTION 'FALHOU 1: % %', s0, s1; END IF;

    -- 2. BTG: sai do BTG, o Asaas nao se move.
    PERFORM fn_repasse_arrendamento_definir_status(v_pag,'pago','btg','2026-12-10');
    EXECUTE q INTO s1;
    IF s1->>'1.1.1.01' <> s0->>'1.1.1.01' OR (s1->>'1.1.1.02')::numeric - (s0->>'1.1.1.02')::numeric <> -261.38
       OR (s1->>'2.1.5')::numeric <> (s0->>'2.1.5')::numeric THEN RAISE EXCEPTION 'FALHOU 2: % %', s0, s1; END IF;
    IF (SELECT (pago_em at time zone 'America/Sao_Paulo')::date FROM arrendamento_pagamentos WHERE id=v_pag) <> '2026-12-10' THEN RAISE EXCEPTION 'FALHOU 2: data'; END IF;

    -- 3. Desfazer devolve o BTG e a obrigacao.
    PERFORM fn_repasse_arrendamento_definir_status(v_pag,'a_pagar');
    EXECUTE q INTO s1;
    IF s1->>'1.1.1.02' <> s0->>'1.1.1.02' AND (s1->>'1.1.1.02')::numeric <> (s0->>'1.1.1.02')::numeric THEN RAISE EXCEPTION 'FALHOU 3'; END IF;

    -- 4. Enviado ao Asaas nao aceita outra conta; confirmado sai do Asaas e nao se desfaz.
    UPDATE arrendamento_pagamentos SET status='enfileirado' WHERE id=v_pag;
    v_pegou := false; BEGIN PERFORM fn_repasse_arrendamento_definir_status(v_pag,'pago','btg'); EXCEPTION WHEN OTHERS THEN v_pegou := true; END;
    IF NOT v_pegou THEN RAISE EXCEPTION 'FALHOU 4: pagaria duas vezes'; END IF;
    UPDATE arrendamento_pagamentos SET status='pago' WHERE id=v_pag;
    EXECUTE q INTO s1;
    IF (s1->>'1.1.1.01')::numeric - (s0->>'1.1.1.01')::numeric <> -261.38 THEN RAISE EXCEPTION 'FALHOU 4: asaas'; END IF;
    v_pegou := false; BEGIN PERFORM fn_repasse_arrendamento_definir_status(v_pag,'a_pagar'); EXCEPTION WHEN OTHERS THEN v_pegou := true; END;
    IF NOT v_pegou THEN RAISE EXCEPTION 'FALHOU 4: desfez Asaas'; END IF;

    -- 5. Terceiro: nada muda em lugar nenhum.
    EXECUTE q INTO s0;
    v_pag2 := fn_boleto_arrendamento_preparar(v_bol2);
    PERFORM fn_repasse_arrendamento_definir_status(v_pag2,'pago','externa');
    EXECUTE q INTO s1;
    IF s1 <> s0 THEN RAISE EXCEPTION 'FALHOU 5: % %', s0, s1; END IF;

    -- 6. Repasse cobrado do fornecedor nao aceita terceiro.
    SELECT id INTO v_forn FROM arrendamento_pagamentos WHERE origem='fornecedor' AND status='a_pagar' LIMIT 1;
    IF v_forn IS NOT NULL THEN
        v_pegou := false; BEGIN PERFORM fn_repasse_arrendamento_definir_status(v_forn,'pago','externa'); EXCEPTION WHEN OTHERS THEN v_pegou := true; END;
        IF NOT v_pegou THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
    END IF;

    -- 7. Usina em operacao: e' o fechamento que reconhece.
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-03-01',linha) RETURNING id INTO v_bol;
    UPDATE usinas SET status='gerando' WHERE id=v_us;
    v_pegou := false; BEGIN PERFORM fn_boleto_arrendamento_preparar(v_bol); EXCEPTION WHEN OTHERS THEN v_pegou := true; END;
    IF NOT v_pegou THEN RAISE EXCEPTION 'FALHOU 7'; END IF;

    RAISE EXCEPTION 'SANDBOX_OK';
END $$;
