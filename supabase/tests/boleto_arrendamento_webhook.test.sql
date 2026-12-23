-- Teste de 20261223d. Tudo desfeito pelo SANDBOX_OK no fim.
DO $$
DECLARE
    v_ben uuid; a uuid; b uuid; c uuid; r jsonb; s0 jsonb; s1 jsonb; n int;
    l text := '2379338128600078277239500006330541151000002613';
    q text := $q$select jsonb_object_agg(code, s) from (select x.code, coalesce(sum(e.amount),0) s from ledger_accounts x
        left join ledger_entries e on e.account_id=x.id where x.code in ('1.1.1.01','2.1.5','4.1.1','4.1.2') group by 1) y$q$;
BEGIN
    SELECT b1.id INTO v_ben FROM leased_area_beneficiaries b1 JOIN leased_areas la ON la.id=b1.leased_area_id
     WHERE la.nome='Santa Maria - Anita' AND b1.forma_pagamento='boleto';
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-01-01',l||'8') RETURNING id INTO a;
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-02-01',overlay(l placing '7' from 6)||'8') RETURNING id INTO b;
    INSERT INTO arrendamento_boletos(beneficiary_id,competencia,linha_digitavel) VALUES (v_ben,'2099-03-01',overlay(l placing '9' from 6)||'8') RETURNING id INTO c;
    a := fn_boleto_arrendamento_preparar(a); b := fn_boleto_arrendamento_preparar(b); c := fn_boleto_arrendamento_preparar(c);
    UPDATE arrendamento_pagamentos SET status='enfileirado' WHERE id IN (a,b,c);
    EXECUTE q INTO s0;

    -- 1. value sem encargos: soma juros e multa, e lanca a tarifa.
    r := fn_conciliar_boleto_arrendamento(jsonb_build_object('id','T1','status','PAID','value',261.38,'interest',1.13,'fine',5.23,'discount',0,'fee',1.99,
         'paymentDate','2026-12-23','identificationField',l||'8'));
    EXECUTE q INTO s1;
    IF r->>'resultado'<>'pago' OR (r->>'encargos')::numeric<>6.36 OR (s1->>'1.1.1.01')::numeric-(s0->>'1.1.1.01')::numeric<>-269.73
       OR (s1->>'2.1.5')::numeric-(s0->>'2.1.5')::numeric<>261.38 OR (s1->>'4.1.2')::numeric-(s0->>'4.1.2')::numeric<>6.36
       OR (s1->>'4.1.1')::numeric-(s0->>'4.1.1')::numeric<>1.99 THEN RAISE EXCEPTION 'FALHOU 1: % % %', r, s0, s1; END IF;
    -- 2. Aviso repetido nao lanca de novo.
    r := fn_conciliar_boleto_arrendamento('{"id":"T1","status":"PAID","value":261.38}');
    s0 := s1; EXECUTE q INTO s1;
    IF r->>'resultado'<>'ja_pago' OR s0<>s1 THEN RAISE EXCEPTION 'FALHOU 2: %', r; END IF;
    -- 3. Estornado no Asaas devolve tudo, inclusive encargos e tarifa.
    PERFORM fn_conciliar_boleto_arrendamento('{"id":"T1","status":"REFUNDED"}');
    EXECUTE q INTO s1;
    IF (s1->>'1.1.1.01')::numeric-(s0->>'1.1.1.01')::numeric<>269.73 OR (s1->>'4.1.2')::numeric-(s0->>'4.1.2')::numeric<>-6.36 THEN RAISE EXCEPTION 'FALHOU 3: % %', s0, s1; END IF;
    -- 4. value ja' com encargos: a diferenca e' o encargo, sem somar de novo.
    s0 := s1; r := fn_conciliar_boleto_arrendamento(jsonb_build_object('id','T2','status','PAID','value',267.74,'interest',1.13,'fine',5.23,'identificationField',overlay(l placing '7' from 6)||'8'));
    EXECUTE q INTO s1;
    IF (r->>'encargos')::numeric<>6.36 OR (s1->>'1.1.1.01')::numeric-(s0->>'1.1.1.01')::numeric<>-267.74 THEN RAISE EXCEPTION 'FALHOU 4: %', r; END IF;
    -- 5. Pendente guarda o id; recusado volta para a lista com o motivo; aviso de outra tentativa e' ignorado.
    r := fn_conciliar_boleto_arrendamento(jsonb_build_object('id','T3','status','PENDING','identificationField',overlay(l placing '9' from 6)||'8'));
    IF r->>'resultado'<>'pendente' OR (SELECT asaas_bill_id FROM arrendamento_pagamentos WHERE id=c)<>'T3' THEN RAISE EXCEPTION 'FALHOU 5a'; END IF;
    r := fn_conciliar_boleto_arrendamento(jsonb_build_object('id','T0','status','FAILED','identificationField',overlay(l placing '9' from 6)||'8'));
    IF r->>'resultado'<>'ignorado' THEN RAISE EXCEPTION 'FALHOU 5b'; END IF;
    r := fn_conciliar_boleto_arrendamento('{"id":"T3","status":"FAILED","failReasons":["Saldo insuficiente"]}');
    IF (SELECT status||observacoes FROM arrendamento_pagamentos WHERE id=c) NOT LIKE 'falhou%Saldo insuficiente' THEN RAISE EXCEPTION 'FALHOU 5c'; END IF;
    -- 6. Valor absurdo nao lanca. 7. Conta de outro assunto e' ignorada.
    UPDATE arrendamento_pagamentos SET status='enfileirado' WHERE id=c;
    IF fn_conciliar_boleto_arrendamento('{"id":"T3","status":"PAID","value":999}')->>'resultado'<>'divergente' OR (SELECT status FROM arrendamento_pagamentos WHERE id=c)<>'enfileirado' THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
    IF fn_conciliar_boleto_arrendamento('{"id":"ZZ","status":"PAID","value":10,"identificationField":"1"}')->>'resultado'<>'ignorado' THEN RAISE EXCEPTION 'FALHOU 7'; END IF;
    -- 8. Toda transacao fecha em zero.
    SELECT count(*) INTO n FROM (SELECT transaction_id FROM ledger_entries WHERE reference_id IN (a,b,c) GROUP BY 1 HAVING abs(sum(amount))>0.001) z;
    IF n<>0 THEN RAISE EXCEPTION 'FALHOU 8: % desbalanceadas', n; END IF;
    RAISE EXCEPTION 'SANDBOX_OK';
END $$;
