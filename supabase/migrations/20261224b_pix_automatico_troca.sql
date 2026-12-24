-- Pix Automático, fase 2: trocar o boleto da consolidada pela cobrança Pix.
--
-- O boleto continua saindo como sempre, pelo emissor. A troca só acontece para
-- quem tem autorização de PRODUÇÃO ativa. Autorização de sandbox nunca encosta
-- em fatura: a trava está aqui, no banco, além das Edge Functions.
--
-- Nada chama estas funções por gatilho nem por cron. Sem autorização de
-- produção (hoje não existe nenhuma) a fila é vazia.

alter table public.pix_automatico_autorizacoes
    add column if not exists consolidated_invoice_id uuid references public.consolidated_invoices(id) on delete set null,
    add column if not exists primeira_paga_em timestamptz,
    add column if not exists primeira_payment_id text;

create unique index if not exists pix_automatico_conciliacao
    on public.pix_automatico_autorizacoes (conciliacao_id) where conciliacao_id is not null;

create table if not exists public.pix_automatico_trocas (
    id uuid primary key default gen_random_uuid(),
    autorizacao_id uuid not null references public.pix_automatico_autorizacoes(id) on delete cascade,
    consolidated_invoice_id uuid not null references public.consolidated_invoices(id) on delete cascade,
    tipo text not null check (tipo in ('primeira', 'recorrente')),
    payment_anterior text not null,
    url_anterior text,
    payment_novo text not null unique,
    mes date not null,
    situacao text not null default 'feita' check (situacao in ('feita', 'desfeita')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create unique index if not exists pix_automatico_troca_por_consolidada
    on public.pix_automatico_trocas (consolidated_invoice_id) where situacao = 'feita';
-- O banco do assinante debita uma cobrança por mês.
create unique index if not exists pix_automatico_troca_por_mes
    on public.pix_automatico_trocas (autorizacao_id, mes) where situacao = 'feita';

alter table public.pix_automatico_trocas enable row level security;
revoke all on public.pix_automatico_trocas from anon, authenticated;
grant select on public.pix_automatico_trocas to authenticated;
grant all on public.pix_automatico_trocas to service_role;
drop policy if exists pix_automatico_tro_interno on public.pix_automatico_trocas;
create policy pix_automatico_tro_interno on public.pix_automatico_trocas
    for select to authenticated using (public.fn_papel_interno());

-- ---------------------------------------------------------------- trocar
create or replace function public.fn_pix_automatico_trocar(
    p_autorizacao uuid, p_consolidada uuid, p_payment_novo text, p_url text, p_tipo text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a record; c record; v_n int; v_fora int;
begin
    select * into a from public.pix_automatico_autorizacoes where id = p_autorizacao for update;
    if not found or a.ambiente <> 'production' then
        return jsonb_build_object('trocada', false, 'motivo', 'autorizacao_nao_e_de_producao');
    end if;
    select * into c from public.consolidated_invoices where id = p_consolidada for update;
    if not found or c.subscriber_id is distinct from a.subscriber_id then
        return jsonb_build_object('trocada', false, 'motivo', 'cobranca_de_outro_assinante');
    end if;
    if c.asaas_payment_id = p_payment_novo then
        return jsonb_build_object('trocada', true, 'repetida', true);
    end if;
    if c.status is distinct from 'pending' or c.asaas_payment_id is null then
        return jsonb_build_object('trocada', false, 'motivo', 'cobranca_nao_esta_em_aberto', 'status', c.status);
    end if;

    select count(*), count(*) filter (where asaas_payment_id is distinct from c.asaas_payment_id
                                         or status::text not in ('a_vencer', 'atrasado'))
      into v_n, v_fora
      from (select * from public.invoices where consolidated_invoice_id = c.id for update) i;
    if v_n = 0 or v_fora > 0 then
        return jsonb_build_object('trocada', false, 'motivo', 'faturas_divergem_da_cobranca');
    end if;

    insert into public.pix_automatico_trocas
        (autorizacao_id, consolidated_invoice_id, tipo, payment_anterior, url_anterior, payment_novo, mes)
    values (a.id, c.id, p_tipo, c.asaas_payment_id, c.asaas_boleto_url, p_payment_novo,
            date_trunc('month', c.due_date)::date);

    update public.consolidated_invoices
       set asaas_payment_id = p_payment_novo, asaas_boleto_url = coalesce(p_url, asaas_boleto_url)
     where id = c.id;
    update public.invoices
       set asaas_payment_id = p_payment_novo, asaas_boleto_url = coalesce(p_url, asaas_boleto_url)
     where consolidated_invoice_id = c.id;
    return jsonb_build_object('trocada', true, 'payment_anterior', c.asaas_payment_id);
exception when unique_violation then
    return jsonb_build_object('trocada', false, 'motivo', 'ja_ha_debito_neste_mes');
end $$;

-- -------------------------------------------------------------- destrocar
create or replace function public.fn_pix_automatico_destrocar(p_payment_novo text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t record;
begin
    select * into t from public.pix_automatico_trocas
     where payment_novo = p_payment_novo and situacao = 'feita' for update;
    if not found then return false; end if;
    update public.consolidated_invoices
       set asaas_payment_id = t.payment_anterior, asaas_boleto_url = t.url_anterior
     where id = t.consolidated_invoice_id and asaas_payment_id = p_payment_novo and status = 'pending';
    if not found then return false; end if;
    update public.invoices
       set asaas_payment_id = t.payment_anterior, asaas_boleto_url = t.url_anterior
     where consolidated_invoice_id = t.consolidated_invoice_id and asaas_payment_id = p_payment_novo;
    update public.pix_automatico_trocas set situacao = 'desfeita', updated_at = now() where id = t.id;
    return true;
end $$;

-- ---------------------------------------------- pagamento do primeiro QR
-- A cobrança do QR chega com cliente novo e sem referência; o elo é o
-- pixQrCodeId, igual ao conciliationIdentifier da autorização.
create or replace function public.fn_pix_automatico_primeira_paga(
    p_qrcode_id text, p_payment_id text, p_valor numeric, p_url text, p_sandbox boolean
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a record; v jsonb; v_aviso text;
begin
    select * into a from public.pix_automatico_autorizacoes
     where conciliacao_id = p_qrcode_id
       and ambiente = case when p_sandbox then 'sandbox' else 'production' end
     for update;
    if not found then return jsonb_build_object('resultado', 'ignorado'); end if;

    update public.pix_automatico_autorizacoes
       set primeira_paga_em = coalesce(primeira_paga_em, now()),
           primeira_payment_id = coalesce(primeira_payment_id, p_payment_id), updated_at = now()
     where id = a.id;
    if p_sandbox then return jsonb_build_object('resultado', 'teste'); end if;

    if a.consolidated_invoice_id is null then
        v_aviso := 'sem fatura vinculada';
    elsif not exists (select 1 from public.consolidated_invoices c
                       where c.id = a.consolidated_invoice_id and abs(c.total_value - p_valor) < 0.01) then
        v_aviso := 'valor pago diferente do valor da fatura';
    else
        v := public.fn_pix_automatico_trocar(a.id, a.consolidated_invoice_id, p_payment_id, p_url, 'primeira');
        if (v ->> 'trocada')::boolean then
            return jsonb_build_object('resultado', 'trocada', 'payment_anterior', v ->> 'payment_anterior');
        end if;
        v_aviso := v ->> 'motivo';
    end if;

    if a.primeira_paga_em is null then
        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('subscriber', a.subscriber_id,
                'ATENÇÃO: Pix Automático pago e não baixado em fatura (' || v_aviso || '). Conferir se houve pagamento em dobro.',
                jsonb_build_object('autorizacao_id', a.id, 'asaas_payment_id', p_payment_id, 'valor', p_valor, 'motivo', v_aviso));
    end if;
    return jsonb_build_object('resultado', 'revisar', 'motivo', v_aviso);
end $$;

-- ------------------------------------------------------ fila da recorrência
create or replace function public.fn_pix_automatico_fila()
returns table (autorizacao_id uuid, asaas_authorization_id text, asaas_customer_id text,
               consolidated_invoice_id uuid, subscriber_id uuid, payment_atual text, valor numeric, vencimento date)
language sql stable security definer set search_path = public, pg_temp
as $$
    with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d)
    select distinct on (a.id) a.id, a.asaas_authorization_id, a.asaas_customer_id, c.id, a.subscriber_id,
           c.asaas_payment_id, c.total_value, c.due_date
      from public.pix_automatico_autorizacoes a
      join public.consolidated_invoices c on c.subscriber_id = a.subscriber_id
      cross join hoje h
     where a.ambiente = 'production' and a.status = 'ACTIVE'
       and c.status = 'pending' and c.asaas_payment_id is not null
       and c.due_date >= a.inicio_vigencia
       and c.due_date between public.fn_somar_dias_uteis(h.d, 2) and public.fn_somar_dias_uteis(h.d, 10)
       and public.fn_eh_dia_util(c.due_date)
       and not exists (select 1 from public.pix_automatico_trocas t
                        where t.situacao = 'feita'
                          and (t.consolidated_invoice_id = c.id
                               or (t.autorizacao_id = a.id and t.mes = date_trunc('month', c.due_date)::date)))
     order by a.id, c.due_date, c.created_at;
$$;

do $$ declare f text; begin
    foreach f in array array[
        'fn_pix_automatico_trocar(uuid, uuid, text, text, text)', 'fn_pix_automatico_destrocar(text)',
        'fn_pix_automatico_primeira_paga(text, text, numeric, text, boolean)', 'fn_pix_automatico_fila()'
    ] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
