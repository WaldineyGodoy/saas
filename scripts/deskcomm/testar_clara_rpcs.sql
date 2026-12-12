-- Teste das RPCs da Clara com dados ficticios. Termina com raise exception: NADA fica gravado.
-- Rodar com execute_sql depois da migration 20261211a. Esperado: a mensagem "RESULTADO: {...}"
-- com todas as chaves "ok_*" = true.
do $t$
declare
    v_tel   text := '5599900000001';      -- telefone ficticio (DDD 99)
    v_outro text := '5599900000002';
    v_sub   uuid; v_uc uuid; v_f1 uuid; v_f2 uuid;
    r jsonb; res jsonb := '{}';
begin
    insert into subscribers (name, cpf_cnpj, phone, status)
    values ('Fulana Teste Clara', '000.000.001-91', v_tel, 'ativo') returning id into v_sub;
    insert into consumer_units (subscriber_id, numero_uc, status, address, desconto_assinante, dia_vencimento, concessionaria)
    values (v_sub, '99990001', 'ativacao', '{"rua":"Rua Teste","numero":"1","cidade":"Cidade Teste"}', 15, 10, 'Concessionaria Teste')
    returning id into v_uc;
    insert into invoices (uc_id, status, mes_referencia, vencimento, valor_a_pagar, asaas_boleto_url, linha_digitavel, pix_string)
    values (v_uc, 'atrasado', date '2026-10-01', date '2026-11-10', 100, 'https://exemplo.test/b1', '0001', 'pix1') returning id into v_f1;
    insert into invoices (uc_id, status, mes_referencia, vencimento, valor_a_pagar, asaas_boleto_url, linha_digitavel, pix_string)
    values (v_uc, 'a_vencer', date '2026-11-01', date '2026-12-10', 120, 'https://exemplo.test/b2', '0002', 'pix2') returning id into v_f2;

    r := b2w_mcp_assinante(v_tel);
    res := res || jsonb_build_object('ok_assinante', (r->>'assinante')::boolean and jsonb_array_length(r->'titulares'->0->'ucs'->0->'faturas') = 2);
    r := b2w_mcp_assinante(v_outro);
    res := res || jsonb_build_object('ok_desconhecido', (r->>'assinante')::boolean = false);

    r := b2w_mcp_segunda_via(v_tel, v_f1, null, null);
    res := res || jsonb_build_object('ok_sv_titular', (r->>'ok')::boolean and r->'faturas'->0->>'link_boleto' = 'https://exemplo.test/b1');
    r := b2w_mcp_segunda_via(v_outro, v_f1, null, null);
    res := res || jsonb_build_object('ok_sv_fatura_alheia', r->>'motivo' = 'fatura_nao_e_deste_titular');
    r := b2w_mcp_segunda_via(v_outro, null, '00000000191', '99990001');
    res := res || jsonb_build_object('ok_sv_terceiro', (r->>'ok')::boolean and jsonb_array_length(r->'faturas') = 2
                                     and r->'faturas'->0 ? 'link_boleto' and not (r->'faturas'->0 ? 'consumo_kwh'));
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    r := b2w_mcp_segunda_via(v_outro, null, '00000000191', '99990001');
    res := res || jsonb_build_object('ok_sv_bloqueio', r->>'motivo' = 'bloqueado');

    r := b2w_mcp_registrar_pedido(v_tel, 'parcelamento', v_uc, v_f1, 'Quer parcelar em 3 vezes', 'normal', null);
    res := res || jsonb_build_object('ok_pedido', (r->>'ok')::boolean and (r->>'prazo_dias_uteis')::int = 2 and length(r->>'protocolo') = 8);
    r := b2w_mcp_registrar_pedido(v_tel, 'parcelamento', v_uc, v_f1, 'Quer parcelar em 3 vezes', 'normal', null);
    res := res || jsonb_build_object('ok_pedido_dedupe', (r->>'ja_existia')::boolean);
    r := b2w_mcp_registrar_pedido(v_tel, 'cancelamento', v_uc, null, 'Vai mudar de casa', 'normal', null);
    res := res || jsonb_build_object('ok_cancelamento_1dia', (r->>'prazo_dias_uteis')::int = 1);
    r := b2w_mcp_registrar_pedido(v_outro, 'parcelamento', v_uc, null, 'x', 'normal', null);
    res := res || jsonb_build_object('ok_pedido_alheio', r->>'motivo' = 'uc_nao_e_deste_titular');
    res := res || jsonb_build_object('ok_historico', (select count(*) from crm_history where entity_type = 'uc' and entity_id = v_uc) = 2);

    r := b2w_mcp_identificar(v_tel);
    res := res || jsonb_build_object('ok_identificar', (r->>'assinante')::boolean);
    res := res || jsonb_build_object('ok_dias_uteis', fn_somar_dias_uteis(date '2026-12-11', 2) = date '2026-12-15');

    update invoices set energy_bill_status = 'pago' where id = v_f2;
    r := b2w_mcp_registrar_pedido(v_tel, 'contestacao', v_uc, v_f2, 'Conta da distribuidora veio com consumo errado', 'alta', 'concessionaria');
    res := res || jsonb_build_object('ok_contestacao', (r->>'ok')::boolean and (r->>'prazo_dias_uteis')::int = 1
                                     and (select energy_bill_status from invoices where id = v_f2) = 'contestada_pago');
    r := b2w_mcp_registrar_pedido(v_tel, null, v_uc, null, 'x', 'normal', null);
    res := res || jsonb_build_object('ok_tipo_nulo', r->>'motivo' = 'tipo_invalido');

    raise exception 'RESULTADO: %', res;
end
$t$;
