-- Pix Automático, fase 2 (final): entrega da fatura sem boleto, novas
-- tentativas do débito recusado e rotina diária.
--
-- Nada disto age sem autorização de PRODUÇÃO: as consultas filtram por
-- ambiente, e o disparo diário nem chama a Edge Function se não houver nenhuma.

create table if not exists public.pix_automatico_retentativas (
    id uuid primary key default gen_random_uuid(),
    troca_id uuid not null references public.pix_automatico_trocas(id) on delete cascade,
    numero int not null check (numero between 1 and 3),
    data date not null,
    situacao text not null default 'enviando' check (situacao in ('enviando', 'aceita', 'recusada')),
    erro text,
    created_at timestamptz not null default now(),
    unique (troca_id, numero),
    unique (troca_id, data)
);

-- Um aviso de cada tipo por troca (e por data de nova tentativa): a linha é
-- gravada antes do envio, então rodar de novo não repete mensagem.
create table if not exists public.pix_automatico_avisos (
    id uuid primary key default gen_random_uuid(),
    troca_id uuid not null references public.pix_automatico_trocas(id) on delete cascade,
    chave text not null,
    resultado text,
    created_at timestamptz not null default now(),
    unique (troca_id, chave)
);

do $$ declare t text; begin
    foreach t in array array['pix_automatico_retentativas', 'pix_automatico_avisos'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon, authenticated', t);
        execute format('grant select on public.%I to authenticated', t);
        execute format('grant all on public.%I to service_role', t);
        execute format('drop policy if exists %I on public.%I', t || '_interno', t);
        execute format('create policy %I on public.%I for select to authenticated using (public.fn_papel_interno())', t || '_interno', t);
    end loop;
end $$;

-- ------------------------------------------- débito vivo de cada troca
create or replace view public.vw_pix_automatico_debitos with (security_invoker = true) as
select t.id as troca_id, t.consolidated_invoice_id, t.payment_novo, a.id as autorizacao_id, a.subscriber_id,
       a.status as autorizacao_status, o.asaas_instruction_id, o.status as ordem_status, o.motivo as ordem_motivo,
       (a.status <> 'ACTIVE' or coalesce(o.status, '') in ('REFUSED', 'CANCELLED')) as morto
  from public.pix_automatico_trocas t
  join public.pix_automatico_autorizacoes a on a.id = t.autorizacao_id
  left join lateral (select * from public.pix_automatico_instrucoes i
                      where i.asaas_payment_id = t.payment_novo
                      order by i.created_at desc limit 1) o on true
 where t.situacao = 'feita' and t.tipo = 'recorrente' and a.ambiente = 'production';
revoke all on public.vw_pix_automatico_debitos from anon, authenticated;
grant select on public.vw_pix_automatico_debitos to service_role;

-- ------------------------------------------------ como entregar a fatura
-- 'debito'   já virou débito: PDF sem boleto
-- 'link'     era débito e não vai acontecer: paga pelo link
-- 'aguardar' vai virar débito, mas o vencimento ainda não entrou na janela
-- (sem linha) boleto, como sempre
create or replace function public.fn_pix_automatico_envio(p_consolidadas uuid[])
returns table (consolidated_invoice_id uuid, modo text)
language sql stable security definer set search_path = public, pg_temp
as $$
    select d.consolidated_invoice_id, case when d.morto then 'link' else 'debito' end
      from public.vw_pix_automatico_debitos d
     where d.consolidated_invoice_id = any(p_consolidadas)
    union all
    select c.id, 'aguardar'
      from public.consolidated_invoices c
      join public.pix_automatico_autorizacoes a
        on a.subscriber_id = c.subscriber_id and a.ambiente = 'production' and a.status = 'ACTIVE'
     where c.id = any(p_consolidadas) and c.status = 'pending'
       and c.due_date >= a.inicio_vigencia
       and c.due_date > public.fn_somar_dias_uteis((now() at time zone 'America/Sao_Paulo')::date, 10)
       and public.fn_eh_dia_util(c.due_date)
       and not exists (select 1 from public.pix_automatico_trocas t
                        where t.situacao = 'feita'
                          and (t.consolidated_invoice_id = c.id
                               or (t.autorizacao_id = a.id and t.mes = date_trunc('month', c.due_date)::date)));
$$;

-- --------------------------------------------- débitos ainda não pagos
-- proxima_data: dia útil seguinte, com ao menos um dia entre tentativas, e só
-- dentro dos 7 dias corridos que a Asaas aceita.
create or replace function public.fn_pix_automatico_pendencias()
returns table (troca_id uuid, consolidated_invoice_id uuid, subscriber_id uuid, nome text, telefone text, email text,
               valor numeric, vencimento date, link text, autorizacao_status text, asaas_instruction_id text,
               ordem_status text, ordem_motivo text, tentativas int, ultima_data date, proxima_data date, hoje date)
language sql stable security definer set search_path = public, pg_temp
as $$
    select d.troca_id, c.id, d.subscriber_id, s.name, s.phone, s.email, c.total_value, c.due_date, c.asaas_boleto_url,
           d.autorizacao_status, d.asaas_instruction_id, d.ordem_status, d.ordem_motivo,
           r.n, r.ultima, case when p.data <= c.due_date + 7 then p.data end, h.d
      from public.vw_pix_automatico_debitos d
      join public.consolidated_invoices c on c.id = d.consolidated_invoice_id and c.asaas_payment_id = d.payment_novo
      join public.subscribers s on s.id = d.subscriber_id
      cross join (select (now() at time zone 'America/Sao_Paulo')::date as d) h
      cross join lateral (select count(*)::int as n, max(x.data) as ultima
                            from public.pix_automatico_retentativas x where x.troca_id = d.troca_id) r
      cross join lateral (select public.fn_somar_dias_uteis(greatest(h.d, r.ultima + 1), 1) as data) p
     where c.status = 'pending'
     order by c.due_date;
$$;

-- ---------------------------------------------------------- rotina diária
do $$ begin
    if not exists (select 1 from vault.secrets where name = 'cron:pix_automatico_token') then
        perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron:pix_automatico_token',
            'Token do cron que chama a Edge Function pix-automatico-cobrar.');
    end if;
end $$;

create or replace function public.fn_validar_token_pix_automatico(p_token text)
returns boolean language sql security definer set search_path = public, pg_temp
as $$
    select exists (select 1 from vault.decrypted_secrets
                    where name = 'cron:pix_automatico_token' and decrypted_secret = p_token);
$$;

create or replace function public.fn_disparar_pix_automatico()
returns bigint language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_token text; v_anon text; v_req bigint;
begin
    if not exists (select 1 from public.pix_automatico_autorizacoes where ambiente = 'production') then
        return null;
    end if;
    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'cron:pix_automatico_token';
    select decrypted_secret into v_anon from vault.decrypted_secrets where name = 'cron:anon_key';
    if v_token is null then raise exception 'Segredo cron:pix_automatico_token ausente no Vault.'; end if;
    select net.http_post(
        url := 'https://abbysvxnnhwvvzhftoms.supabase.co/functions/v1/pix-automatico-cobrar',
        body := '{"aplicar":true}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_anon,
                                      'x-pix-automatico-token', v_token),
        timeout_milliseconds := 120000) into v_req;
    return v_req;
end $$;

do $$ declare f text; begin
    foreach f in array array['fn_pix_automatico_envio(uuid[])', 'fn_pix_automatico_pendencias()',
                             'fn_validar_token_pix_automatico(text)', 'fn_disparar_pix_automatico()'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;

-- 07:40 em Brasília: depois do emissor (07:17) e antes do enviador (08:23),
-- para a fatura já sair dizendo que será debitada.
select cron.schedule('pix-automatico-diario', '40 10 * * *', $c$ select public.fn_disparar_pix_automatico() $c$);
