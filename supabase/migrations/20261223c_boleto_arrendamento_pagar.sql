-- Pagar o boleto direto da lista da area e registrar pagamento feito por
-- outra conta.
--
-- O botao de pagar nasce do repasse, e na pre-operacao ninguem reconhecia a
-- competencia: o boleto ficava guardado sem ter como ser pago. Agora o proprio
-- boleto reconhece a competencia dele na hora de pagar.

-- De onde o dinheiro saiu. NULL em linha paga antiga = Asaas.
--   asaas   = Banco Asaas (1.1.1.01)
--   btg     = Banco BTG   (1.1.1.02)
--   externa = conta que nao e' da B2W: nenhum banco do razao se move
alter table public.arrendamento_pagamentos
    add column if not exists pago_via text check (pago_via in ('asaas', 'btg', 'externa'));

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
    v_via    text;
    v_sinal  numeric;
    v_tx     uuid := gen_random_uuid();
    v_contra text;
    v_banco  text;
    v_pass   uuid;
    v_conta  uuid;
    v_nome   text;
    v_usina  text;
    v_comp   text := to_char(new.competencia, 'MM/YYYY');
    v_tipo   text;
begin
    if not (v_paga or v_desfaz) then
        return new;
    end if;

    -- No estorno vale a conta de quando foi pago: o gatilho BEFORE ja' limpou
    -- a da linha nova.
    v_via   := coalesce(case when v_paga then new.pago_via else old.pago_via end, 'asaas');
    v_sinal := case when v_paga then 1 else -1 end;
    v_tipo  := case when v_paga then 'arrendamento_pago' else 'arrendamento_estorno' end;

    if v_via = 'externa' then
        -- Quem pagou nao foi a B2W: a obrigacao some junto com a despesa que
        -- ela gerou. Com origem no fornecedor a contrapartida seria o repasse
        -- dele, e essa decisao nao se toma por gatilho.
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

    select id into v_pass  from ledger_accounts where code = '2.1.5';
    select id into v_conta from ledger_accounts where code = v_contra;
    if v_pass is null or v_conta is null then
        raise exception 'Plano de contas incompleto: falta 2.1.5 ou %', v_contra;
    end if;

    select b.nome into v_nome  from leased_area_beneficiaries b where b.id = new.beneficiary_id;
    select u.name into v_usina from usinas u where u.id = new.usina_id;

    insert into ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id)
    values (v_tx, v_pass, v_sinal * new.valor,
            case when v_paga then 'Pagamento' else 'Estorno' end || ' de arrendamento — '
                || coalesce(v_nome, '?') || ' (' || coalesce(v_usina, '?') || ') ' || v_comp,
            v_tipo, new.id,
            v_tipo || ':' || new.id || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'));

    insert into ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id)
    values (v_tx, v_conta, -v_sinal * new.valor,
            case when v_paga then '' else 'Estorno ' end || v_banco || ' — arrendamento ' || v_comp,
            v_tipo, new.id);

    return new;
end;
$$;

-- Reconhece SO' a parcela deste boleto, e devolve o repasse. Reconhecer a area
-- inteira criaria tambem a obrigacao com os outros beneficiarios, que ninguem
-- pediu. As chaves sao as mesmas de fn_reconhecer_arrendamento, entao se a area
-- for reconhecida depois nada duplica.
create or replace function public.fn_boleto_arrendamento_preparar(p_boleto_id uuid)
returns uuid language plpgsql set search_path to 'public' as $$
declare
    v_b      record;
    v_usina  record;
    v_n      integer;
    v_parte  numeric;
    v_pag    uuid;
    v_ref    text;
    v_comp   text;
    v_tx     uuid := gen_random_uuid();
begin
    select ab.*, lb.nome, lb.tipo, lb.leased_area_id, la.valor_aluguel
      into v_b
      from arrendamento_boletos ab
      join leased_area_beneficiaries lb on lb.id = ab.beneficiary_id
      join leased_areas la on la.id = lb.leased_area_id
     where ab.id = p_boleto_id
       for update of ab;
    if not found then
        raise exception 'Boleto nao encontrado ou sem permissao';
    end if;

    if v_b.arrendamento_pagamento_id is not null then
        return v_b.arrendamento_pagamento_id;
    end if;

    v_comp := to_char(v_b.competencia, 'MM/YYYY');

    select count(*) into v_n from usinas where leased_area_id = v_b.leased_area_id;
    if v_n <> 1 then
        raise exception 'A area precisa ter exatamente uma usina vinculada para o boleto ser pago por aqui (tem %)', v_n;
    end if;
    select id, name, status::text as status into v_usina
      from usinas where leased_area_id = v_b.leased_area_id;

    -- Usina em operacao: quem reconhece e' o fechamento do mes, porque e' ele
    -- que debita o fornecedor. Reconhecer aqui jogaria o custo na B2W.
    if v_usina.status in ('gerando', 'manutencao') then
        raise exception 'A usina % esta em operacao: feche o mes % primeiro, e o fechamento que cobra o fornecedor e libera este boleto', v_usina.name, v_comp;
    end if;

    select r.valor into v_parte
      from fn_ratear_arrendamento(v_b.leased_area_id, v_b.valor_aluguel) r
     where r.beneficiary_id = v_b.beneficiary_id;
    if v_parte is distinct from v_b.valor then
        raise exception 'O boleto e de R$ % e a parte de % no cadastro da area e R$ %. Acerte o cadastro (ou confira o boleto) antes de seguir', v_b.valor, v_b.nome, v_parte;
    end if;

    v_ref := 'arrendamento:' || v_usina.id || ':' || to_char(v_b.competencia, 'YYYY-MM') || ':' || v_b.beneficiary_id;

    insert into arrendamento_pagamentos
        (beneficiary_id, usina_id, competencia, valor, vencimento, origem, forma_pagamento, linha_digitavel, external_id)
    values
        (v_b.beneficiary_id, v_usina.id, v_b.competencia, v_b.valor, v_b.vencimento,
         'b2w_pre_operacao', 'boleto', v_b.linha_digitavel, v_ref)
    returning id into v_pag;

    insert into ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id)
    select v_tx, a.id, x.valor, x.descr || ' (' || v_usina.name || ') ' || v_comp, 'arrendamento', v_b.beneficiary_id, v_ref || x.sufixo
      from (values ('2.1.5', -v_b.valor, 'Arrendamento a pagar', ':passivo'),
                   ('4.2.1',  v_b.valor, 'Arrendamento pre-operacao', ':despesa')) x(code, valor, descr, sufixo)
      join ledger_accounts a on a.code = x.code;

    update arrendamento_boletos set arrendamento_pagamento_id = v_pag where id = p_boleto_id;
    return v_pag;
end;
$$;

-- Muda a situacao a mao: pago por outra conta, confirmado no Asaas, ou de
-- volta para "a pagar" quando a baixa foi engano.
create or replace function public.fn_repasse_arrendamento_definir_status(
    p_pagamento_id uuid,
    p_status       text,
    p_via          text default null,
    p_pago_em      date default null
)
returns text language plpgsql set search_path to 'public' as $$
declare
    v_ap record;
begin
    select * into v_ap from arrendamento_pagamentos where id = p_pagamento_id for update;
    if not found then
        raise exception 'Repasse nao encontrado ou sem permissao';
    end if;

    if p_status = 'pago' then
        if v_ap.status = 'pago' then
            raise exception 'Este repasse ja esta pago';
        end if;
        if p_via is null or p_via not in ('asaas', 'btg', 'externa') then
            raise exception 'Informe de qual conta o dinheiro saiu';
        end if;
        -- Enviado ao banco e pago por outra conta seria pagar duas vezes.
        if v_ap.status = 'enfileirado' and p_via <> 'asaas' then
            raise exception 'Este repasse foi enviado ao Asaas. Cancele la e volte para a pagar antes de registrar outra conta';
        end if;
        if p_pago_em > (now() at time zone 'America/Sao_Paulo')::date then
            raise exception 'A data do pagamento esta no futuro';
        end if;
        update arrendamento_pagamentos
           set status = 'pago', pago_via = p_via,
               pago_em = coalesce((p_pago_em + time '12:00') at time zone 'America/Sao_Paulo', now())
         where id = p_pagamento_id;
    elsif p_status = 'a_pagar' then
        if v_ap.status = 'pago' and coalesce(v_ap.pago_via, 'asaas') = 'asaas' then
            raise exception 'Pagamento feito pelo Asaas nao se desfaz por aqui';
        end if;
        update arrendamento_pagamentos
           set status = case when forma_pagamento = 'boleto' and linha_digitavel is null
                             then 'aguardando_boleto' else 'a_pagar' end
         where id = p_pagamento_id;
    else
        raise exception 'Situacao % nao se define a mao', p_status;
    end if;

    return p_status;
end;
$$;

revoke execute on function public.fn_boleto_arrendamento_preparar(uuid) from public, anon;
grant  execute on function public.fn_boleto_arrendamento_preparar(uuid) to authenticated, service_role;
revoke execute on function public.fn_repasse_arrendamento_definir_status(uuid, text, text, date) from public, anon;
grant  execute on function public.fn_repasse_arrendamento_definir_status(uuid, text, text, date) to authenticated, service_role;
