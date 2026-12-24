-- Pix Automático (débito recorrente autorizado no banco do assinante), via Asaas.
-- Fase 1: autorização. Um QR Code paga a primeira cobrança e pede a autorização
-- das próximas. A autorização é do ASSINANTE: o faturamento consolidado gera uma
-- cobrança por mês, que é também o ciclo da recorrência.
--
-- Só a Edge Function pix-automatico e o asaas-webhook (service_role) gravam aqui.

create table if not exists public.pix_automatico_autorizacoes (
    id uuid primary key default gen_random_uuid(),
    subscriber_id uuid not null references public.subscribers(id) on delete cascade,
    ambiente text not null check (ambiente in ('sandbox', 'production')),
    asaas_authorization_id text not null,
    asaas_customer_id text not null,
    contract_id text not null,
    status text not null default 'CREATED'
        check (status in ('CREATED', 'ACTIVE', 'CANCELLED', 'REFUSED', 'EXPIRED')),
    qr_payload text,
    qr_expira_em timestamptz,
    conciliacao_id text,
    valor_primeira numeric(12,2) not null,
    inicio_vigencia date not null,
    origem text not null check (origem in ('crm_assinante', 'crm_uc', 'app')),
    criado_por uuid,
    motivo_encerramento text,
    ativada_em timestamptz,
    encerrada_em timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (ambiente, asaas_authorization_id)
);

-- Uma autorização viva por assinante em cada ambiente: duas ativas debitariam em dobro.
create unique index if not exists pix_automatico_uma_viva
    on public.pix_automatico_autorizacoes (subscriber_id, ambiente)
    where status in ('CREATED', 'ACTIVE');

create table if not exists public.pix_automatico_instrucoes (
    id uuid primary key default gen_random_uuid(),
    autorizacao_id uuid not null references public.pix_automatico_autorizacoes(id) on delete cascade,
    asaas_instruction_id text not null unique,
    asaas_payment_id text,
    status text not null,
    vencimento date,
    motivo text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists pix_automatico_instrucoes_aut
    on public.pix_automatico_instrucoes (autorizacao_id);

alter table public.pix_automatico_autorizacoes enable row level security;
alter table public.pix_automatico_instrucoes enable row level security;
revoke all on public.pix_automatico_autorizacoes, public.pix_automatico_instrucoes from anon, authenticated;
grant select on public.pix_automatico_autorizacoes, public.pix_automatico_instrucoes to authenticated;
grant all on public.pix_automatico_autorizacoes, public.pix_automatico_instrucoes to service_role;

drop policy if exists pix_automatico_aut_interno on public.pix_automatico_autorizacoes;
create policy pix_automatico_aut_interno on public.pix_automatico_autorizacoes
    for select to authenticated using (public.fn_papel_interno());
drop policy if exists pix_automatico_ins_interno on public.pix_automatico_instrucoes;
create policy pix_automatico_ins_interno on public.pix_automatico_instrucoes
    for select to authenticated using (public.fn_papel_interno());

-- Aplica o estado informado pela Asaas (consulta ou webhook). Os eventos chegam
-- repetidos e fora de ordem: encerrada não volta, e ativa não volta a CREATED.
create or replace function public.fn_pix_automatico_aplicar_status(
    p_asaas_authorization_id text, p_status text, p_motivo text default null
) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v record;
begin
    select * into v from public.pix_automatico_autorizacoes
     where asaas_authorization_id = p_asaas_authorization_id for update;
    if not found then return 'ignorado'; end if;
    if p_status is null or p_status not in ('CREATED', 'ACTIVE', 'CANCELLED', 'REFUSED', 'EXPIRED') then
        return 'status_desconhecido';
    end if;
    if v.status = p_status or p_status = 'CREATED'
       or v.status in ('CANCELLED', 'REFUSED', 'EXPIRED') then
        return 'sem_mudanca';
    end if;

    update public.pix_automatico_autorizacoes
       set status = p_status,
           ativada_em = case when p_status = 'ACTIVE' then now() else ativada_em end,
           encerrada_em = case when p_status <> 'ACTIVE' then now() else encerrada_em end,
           motivo_encerramento = case when p_status <> 'ACTIVE' then p_motivo else motivo_encerramento end,
           updated_at = now()
     where id = v.id;

    insert into public.crm_history (entity_type, entity_id, content, metadata)
    values ('subscriber', v.subscriber_id,
            case when v.ambiente = 'sandbox' then '[TESTE] ' else '' end ||
            case p_status
                when 'ACTIVE' then 'Pix Automático autorizado pelo assinante no banco.'
                when 'CANCELLED' then 'Pix Automático cancelado.'
                when 'REFUSED' then 'Pix Automático recusado pelo banco ou pelo assinante.'
                else 'Pix Automático expirou sem autorização.' end,
            jsonb_build_object('autorizacao_id', v.id, 'ambiente', v.ambiente, 'motivo', p_motivo));
    return 'aplicado';
end $$;

create or replace function public.fn_pix_automatico_evento(p_evento jsonb)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
    v_a jsonb := p_evento -> 'authorization';
    v_i jsonb := p_evento -> 'paymentInstruction';
    v_aut uuid;
begin
    if v_a is not null then
        return public.fn_pix_automatico_aplicar_status(
            v_a ->> 'id', v_a ->> 'status', v_a ->> 'cancellationReason');
    end if;
    if v_i is null or v_i ->> 'id' is null then return 'ignorado'; end if;

    select id into v_aut from public.pix_automatico_autorizacoes
     where asaas_authorization_id = v_i #>> '{authorization,id}';
    if v_aut is null then return 'ignorado'; end if;

    insert into public.pix_automatico_instrucoes as t
        (autorizacao_id, asaas_instruction_id, asaas_payment_id, status, vencimento, motivo)
    values (v_aut, v_i ->> 'id', v_i ->> 'paymentId', coalesce(v_i ->> 'status', 'DESCONHECIDO'),
            nullif(v_i ->> 'dueDate', '')::date, coalesce(v_i ->> 'refusalReason', v_i ->> 'cancellationReason'))
    on conflict (asaas_instruction_id) do update
       set status = excluded.status,
           asaas_payment_id = coalesce(excluded.asaas_payment_id, t.asaas_payment_id),
           motivo = coalesce(excluded.motivo, t.motivo),
           updated_at = now()
     where t.status not in ('DONE', 'REFUSED', 'CANCELLED');
    return 'instrucao';
end $$;

revoke all on function public.fn_pix_automatico_aplicar_status(text, text, text) from public, anon, authenticated;
revoke all on function public.fn_pix_automatico_evento(jsonb) from public, anon, authenticated;
grant execute on function public.fn_pix_automatico_aplicar_status(text, text, text) to service_role;
grant execute on function public.fn_pix_automatico_evento(jsonb) to service_role;
