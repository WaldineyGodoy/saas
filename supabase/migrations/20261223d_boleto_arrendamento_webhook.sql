-- Baixa automatica do boleto de arrendamento, com juros e multa.
--
-- O boleto vencido sai do Asaas por mais do que o aluguel. Sem registrar a
-- diferenca, o Banco Asaas do razao fica maior que o saldo real.

alter table public.arrendamento_pagamentos
    add column if not exists asaas_bill_id   text,
    add column if not exists encargos        numeric not null default 0, -- juros + multa - desconto
    add column if not exists taxa            numeric not null default 0, -- tarifa do Asaas pelo pagamento
    add column if not exists comprovante_url text;

create unique index if not exists arrendamento_pagamentos_bill_idx
    on public.arrendamento_pagamentos (asaas_bill_id) where asaas_bill_id is not null;

insert into public.ledger_accounts (code, name, type, parent_id)
select '4.1.2', 'Juros e Multas Pagos', 'expense', id from public.ledger_accounts where code = '4.1.0'
on conflict (code) do nothing;

create or replace function public.fn_arrendamento_pagamento_status_inicial()
returns trigger language plpgsql set search_path to 'public' as $$
begin
    if tg_op = 'INSERT' and new.status = 'a_pagar'
       and new.forma_pagamento = 'boleto' and new.linha_digitavel is null then
        new.status := 'aguardando_boleto';
    end if;

    if new.status = 'pago' and (tg_op = 'INSERT' or old.status is distinct from 'pago') then
        new.pago_em  := coalesce(new.pago_em, now());
        new.pago_via := coalesce(new.pago_via, 'asaas');
    elsif new.status is distinct from 'pago' then
        new.pago_em  := null;
        new.pago_via := null;
        new.encargos := 0;
        new.taxa     := 0;
        new.comprovante_url := null;
    end if;

    new.updated_at := now();
    return new;
end;
$$;

create or replace function public.fn_arrendamento_pagamento_ledger()
returns trigger language plpgsql set search_path to 'public' as $$
declare
    v_paga   boolean := new.status = 'pago' and old.status is distinct from 'pago';
    v_desfaz boolean := old.status = 'pago' and new.status is distinct from 'pago';
    v_ref    record;
    v_via    text;
    v_sinal  numeric;
    v_tx     uuid := gen_random_uuid();
    v_contra text;
    v_banco  text;
    v_nome   text;
    v_usina  text;
    v_comp   text := to_char(new.competencia, 'MM/YYYY');
    v_tipo   text;
    v_n      integer;
    v_pernas integer;
begin
    if not (v_paga or v_desfaz) then
        return new;
    end if;

    -- No estorno valem a conta e os valores de quando foi pago: o gatilho
    -- BEFORE ja' limpou os da linha nova.
    v_ref   := case when v_paga then new else old end;
    v_via   := coalesce(v_ref.pago_via, 'asaas');
    v_sinal := case when v_paga then 1 else -1 end;
    v_tipo  := case when v_paga then 'arrendamento_pago' else 'arrendamento_estorno' end;

    if v_via = 'externa' then
        if new.origem <> 'b2w_pre_operacao' then
            raise exception 'Repasse cobrado do fornecedor nao pode ser baixado como pago por terceiro: o valor ja saiu do repasse dele';
        end if;
        v_contra := '4.2.1';
        v_banco  := 'Pago por terceiro, sem saida da B2W';
    elsif v_via = 'btg' then
        v_contra := '1.1.1.02';
        v_banco  := 'Saída Banco BTG';
    else
        v_contra := '1.1.1.01';
        v_banco  := 'Saída Banco Asaas';
    end if;

    select b.nome into v_nome  from leased_area_beneficiaries b where b.id = new.beneficiary_id;
    select u.name into v_usina from usinas u where u.id = new.usina_id;

    v_pernas := 2 + (v_ref.encargos <> 0)::int + (v_ref.taxa <> 0)::int;

    insert into ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id)
    select v_tx, a.id, v_sinal * p.valor,
           case when v_paga then '' else 'Estorno: ' end || p.descr || ' ' || v_comp,
           v_tipo, new.id,
           case when p.ord = 1 then v_tipo || ':' || new.id || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS') end
      from (values
            (1, '2.1.5', new.valor, 'Pagamento de arrendamento — ' || coalesce(v_nome, '?') || ' (' || coalesce(v_usina, '?') || ')'),
            (2, '4.1.2', v_ref.encargos, 'Juros e multa do boleto — arrendamento'),
            (3, '4.1.1', v_ref.taxa, 'Tarifa Asaas do boleto — arrendamento'),
            (4, v_contra, -(new.valor + v_ref.encargos + v_ref.taxa), v_banco || ' — arrendamento')
           ) p(ord, code, valor, descr)
      join ledger_accounts a on a.code = p.code
     where p.valor <> 0;
    get diagnostics v_n = row_count;
    if v_n <> v_pernas then
        raise exception 'Plano de contas incompleto para baixar o repasse (% de % lancamentos)', v_n, v_pernas;
    end if;

    return new;
end;
$$;

-- Aplica o que o Asaas informou sobre um boleto. Chamada pelo webhook e pela
-- conferencia manual; receber o mesmo aviso duas vezes nao lanca de novo.
create or replace function public.fn_conciliar_boleto_arrendamento(p_bill jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
    v_ap       record;
    v_id       text := p_bill->>'id';
    v_status   text := upper(coalesce(p_bill->>'status', ''));
    v_linha    text := regexp_replace(coalesce(p_bill->>'identificationField', ''), '\D', '', 'g');
    v_valor    numeric := (p_bill->>'value')::numeric;
    v_extras   numeric := coalesce((p_bill->>'interest')::numeric, 0) + coalesce((p_bill->>'fine')::numeric, 0)
                        - coalesce((p_bill->>'discount')::numeric, 0);
    v_encargos numeric;
begin
    if v_id is null then
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    -- Pelo identificador; sem ele gravado, pela linha digitavel.
    select * into v_ap from arrendamento_pagamentos
     where asaas_bill_id = v_id
        or (v_linha <> '' and forma_pagamento = 'boleto'
            and regexp_replace(coalesce(linha_digitavel, ''), '\D', '', 'g') = v_linha)
     order by (asaas_bill_id = v_id) desc nulls last
     limit 1 for update;
    if not found then
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    if v_status = 'PAID' then
        if v_ap.status = 'pago' then
            return jsonb_build_object('resultado', 'ja_pago', 'repasse', v_ap.id);
        end if;

        -- A documentacao nao diz se `value` ja' traz juros e multa. Igual ao
        -- aluguel, nao traz; diferente, e' o total que saiu.
        v_encargos := round(case when abs(v_valor - v_ap.valor) <= 0.02 then v_extras else v_valor - v_ap.valor end, 2);
        if v_valor is null or v_encargos < -0.2 * v_ap.valor or v_encargos > 0.5 * v_ap.valor then
            update arrendamento_pagamentos
               set observacoes = format('Pago no Asaas com valor %s, distante do aluguel (%s). Baixa nao lancada: conferir.', v_valor, v_ap.valor)
             where id = v_ap.id;
            return jsonb_build_object('resultado', 'divergente', 'repasse', v_ap.id, 'valor', v_valor);
        end if;

        update arrendamento_pagamentos
           set status = 'pago', pago_via = 'asaas', asaas_bill_id = v_id,
               pago_em = coalesce(((p_bill->>'paymentDate')::date + time '12:00') at time zone 'America/Sao_Paulo', now()),
               encargos = v_encargos, taxa = coalesce((p_bill->>'fee')::numeric, 0),
               comprovante_url = p_bill->>'transactionReceiptUrl', observacoes = null
         where id = v_ap.id;
        return jsonb_build_object('resultado', 'pago', 'repasse', v_ap.id, 'valor', v_ap.valor, 'encargos', v_encargos);
    end if;

    -- Aviso de uma tentativa antiga nao derruba a atual.
    if v_ap.asaas_bill_id is not null and v_ap.asaas_bill_id <> v_id then
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    if v_status in ('FAILED', 'CANCELLED', 'REFUNDED') then
        if v_ap.status = 'enfileirado'
           or (v_status = 'REFUNDED' and v_ap.status = 'pago' and coalesce(v_ap.pago_via, 'asaas') = 'asaas') then
            update arrendamento_pagamentos
               set status = 'falhou', asaas_bill_id = v_id,
                   observacoes = 'Asaas: ' || case v_status when 'FAILED' then 'pagamento recusado' when 'CANCELLED' then 'pagamento cancelado' else 'pagamento estornado' end
                       || coalesce(' — ' || (select string_agg(x, '; ') from jsonb_array_elements_text(
                              case when jsonb_typeof(p_bill->'failReasons') = 'array' then p_bill->'failReasons' else '[]'::jsonb end) x), '')
             where id = v_ap.id;
            return jsonb_build_object('resultado', 'falhou', 'repasse', v_ap.id);
        end if;
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    update arrendamento_pagamentos set asaas_bill_id = v_id where id = v_ap.id and asaas_bill_id is null;
    return jsonb_build_object('resultado', 'pendente', 'repasse', v_ap.id, 'status', v_status);
end;
$$;

revoke execute on function public.fn_conciliar_boleto_arrendamento(jsonb) from public, anon, authenticated;
grant  execute on function public.fn_conciliar_boleto_arrendamento(jsonb) to service_role;
