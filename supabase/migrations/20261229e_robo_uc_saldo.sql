-- Robô da UC saldo: mantém a UC saldo e a ordem da fila contra o overbook e gera a lista
-- de rateio dias antes do prazo de envio. Regra em supabase/functions/_shared/
-- estrategiaSaldo.js e roboUcSaldo.js; quem chama é a Edge Function robo-uc-saldo.
--
-- Nasce DESLIGADO. Não envia nada à distribuidora.
--
-- Aplicar ANTES de publicar o front: a tela Lista de Rateio lê consumer_units.saldo_anterior.

-- ------------------------------------------------------- UC saldo antiga
alter table public.consumer_units add column if not exists saldo_anterior boolean not null default false;
comment on column public.consumer_units.saldo_anterior is
    'Foi a UC saldo e ainda gasta o credito guardado: fica no fim da fila, sem a marca. So o robo da UC saldo grava.';

-- A mesma ordem de 20261229d, com a UC saldo antiga logo depois da atual.
create or replace function public.fn_ordem_rateio_usina(p_usina_id uuid)
returns table (uc_id uuid, ordem integer)
language sql
stable
security definer
set search_path to 'public'
as $function$
    with base as (
        select c.id, coalesce(c.tipo_unidade, '') as tipo_unidade, c.subscriber_id, c.numero_uc,
               coalesce(c.franquia, 0) as f,
               (coalesce(c.tipo_unidade, '') = 'geradora'
                or c.status::text in ('ativo', 'em_atraso', 'aguardando_conexao')) as elegivel,
               case
                   when coalesce(c.tipo_unidade, '') = 'geradora' then 0
                   when coalesce(u.rateio_type, 'prioridade') = 'porcentagem' then 0
                   when coalesce(c.franquia, 0) <= 1 then 3
                   when coalesce(c.saldo_remanescente, false) then 1
                   when c.saldo_anterior then 2
                   else 0
               end as fim_da_fila
          from consumer_units c
          join usinas u on u.id = c.usina_id
         where c.usina_id = p_usina_id
    ), assinante as (
        select subscriber_id, max(f) as maior, sum(f) as total
          from base where elegivel group by subscriber_id
    )
    select b.id,
           (row_number() over (
               order by (b.tipo_unidade = 'geradora') desc,
                        b.elegivel desc,
                        b.fim_da_fila,
                        a.maior desc nulls last, a.total desc nulls last, b.subscriber_id,
                        b.f desc, b.numero_uc))::int
      from base b
      left join assinante a on a.subscriber_id is not distinct from b.subscriber_id;
$function$;

-- ------------------------------------------------------- liga/desliga
create table if not exists public.robo_uc_saldo_config (
    id                boolean primary key default true check (id),
    ativo             boolean not null default false,
    antecedencia_dias int not null default 10 check (antecedencia_dias between 1 and 30),
    updated_at        timestamptz not null default now(),
    updated_by        uuid
);
insert into public.robo_uc_saldo_config (id) values (true) on conflict do nothing;

alter table public.robo_uc_saldo_config enable row level security;
revoke all on public.robo_uc_saldo_config from anon, authenticated;
grant select on public.robo_uc_saldo_config to authenticated;
grant all on public.robo_uc_saldo_config to service_role;
drop policy if exists robo_uc_saldo_config_interno on public.robo_uc_saldo_config;
create policy robo_uc_saldo_config_interno on public.robo_uc_saldo_config
    for select to authenticated using (public.fn_papel_interno());

create or replace function public.fn_robo_uc_saldo_ligar(p_ativo boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not coalesce(public.fn_papel_interno(), false) then raise exception 'Sem permissao.'; end if;
    update robo_uc_saldo_config
       set ativo = coalesce(p_ativo, false), updated_at = now(), updated_by = auth.uid()
     where id;
    return coalesce(p_ativo, false);
end $$;

-- ------------------------------------------------------- o que ele grava
-- Troca a UC saldo e gera a lista já liberada, numa transação só. Confere tudo de novo:
-- entre a decisão e a gravação, a equipe pode ter mexido na usina.
create or replace function public.fn_robo_uc_saldo_aplicar(p_usina_id uuid, p_uc_saldo uuid, p_anteriores uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
    v_usina usinas%rowtype;
    v_antes jsonb;
    v_card  uuid;
    v_ant   uuid[] := coalesce(p_anteriores, '{}');
begin
    if not exists (select 1 from robo_uc_saldo_config where ativo) then raise exception 'Robo da UC saldo desligado.'; end if;
    select * into v_usina from usinas where id = p_usina_id for update;
    if not found or v_usina.status::text not in ('gerando', 'manutencao') or coalesce(v_usina.rateio_type, 'prioridade') <> 'prioridade' then
        raise exception 'Usina fora da estrategia.';
    end if;
    if exists (select 1 from rateio_lists where usina_id = p_usina_id and status = 'processando') then
        raise exception 'Ha lista em processamento na distribuidora.';
    end if;
    if not exists (select 1 from consumer_units
                    where id = p_uc_saldo and usina_id = p_usina_id and coalesce(tipo_unidade, '') <> 'geradora'
                      and status::text = 'ativo' and coalesce(franquia, 0) > 1 and data_desligamento is null) then
        raise exception 'A UC escolhida nao pode ser a UC saldo.';
    end if;
    if p_uc_saldo = any(v_ant) or exists (
        select 1 from unnest(v_ant) a where not exists (select 1 from consumer_units c where c.id = a and c.usina_id = p_usina_id)) then
        raise exception 'UC saldo antiga invalida.';
    end if;

    select jsonb_build_object(
               'uc_saldo', coalesce(jsonb_agg(numero_uc) filter (where saldo_remanescente), '[]'::jsonb),
               'antigas', coalesce(jsonb_agg(numero_uc) filter (where saldo_anterior), '[]'::jsonb))
      into v_antes from consumer_units where usina_id = p_usina_id;

    update consumer_units
       set saldo_remanescente = (id = p_uc_saldo), saldo_anterior = (id = any(v_ant))
     where usina_id = p_usina_id
       and (coalesce(saldo_remanescente, false) <> (id = p_uc_saldo) or saldo_anterior <> (id = any(v_ant)));

    v_card := fn_gerar_lista_rateio_interno(p_usina_id, 'manual');
    if v_card is null then raise exception 'A lista nao foi gerada.'; end if;
    perform fn_rateio_evento(v_card, 'robo_uc_saldo', jsonb_build_object(
        'antes', v_antes,
        'uc_saldo', (select numero_uc from consumer_units where id = p_uc_saldo),
        'antigas', (select coalesce(jsonb_agg(numero_uc), '[]'::jsonb) from consumer_units where id = any(v_ant))));
    return v_card;
end $$;

-- Lista concluída: o cadastro passa a ter a ordem dela. Devolve quantas UCs mudaram.
create or replace function public.fn_robo_uc_saldo_sincronizar(p_usina_id uuid)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n int;
begin
    if not exists (select 1 from robo_uc_saldo_config where ativo) then raise exception 'Robo da UC saldo desligado.'; end if;
    select count(*) into v_n from consumer_units c join fn_ordem_rateio_usina(p_usina_id) o on o.uc_id = c.id
     where c.prioridade is distinct from o.ordem;
    perform fn_reordenar_prioridade_usina(p_usina_id);
    return v_n;
end $$;

-- ------------------------------------------------------- disparo diário
do $$ begin
    if not exists (select 1 from vault.secrets where name = 'cron:robo_uc_saldo_token') then
        perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron:robo_uc_saldo_token',
            'Token do cron que chama a Edge Function robo-uc-saldo.');
    end if;
end $$;

create or replace function public.fn_validar_token_robo_uc_saldo(p_token text)
returns boolean language sql security definer set search_path = public, pg_temp
as $$
    select exists (select 1 from vault.decrypted_secrets
                    where name = 'cron:robo_uc_saldo_token' and decrypted_secret = p_token);
$$;

create or replace function public.fn_disparar_robo_uc_saldo()
returns bigint language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_token text; v_anon text; v_req bigint;
begin
    if not exists (select 1 from robo_uc_saldo_config where ativo) then return null; end if;
    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'cron:robo_uc_saldo_token';
    select decrypted_secret into v_anon from vault.decrypted_secrets where name = 'cron:anon_key';
    if v_token is null or v_anon is null then raise exception 'Segredo do robo da UC saldo ausente no Vault.'; end if;
    select net.http_post(
        url := 'https://abbysvxnnhwvvzhftoms.supabase.co/functions/v1/robo-uc-saldo',
        body := '{"aplicar":true}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_anon,
                                      'x-robo-uc-saldo-token', v_token),
        timeout_milliseconds := 60000) into v_req;
    return v_req;
end $$;

do $$ declare f text; begin
    foreach f in array array['fn_ordem_rateio_usina(uuid)', 'fn_robo_uc_saldo_aplicar(uuid, uuid, uuid[])',
                             'fn_robo_uc_saldo_sincronizar(uuid)', 'fn_validar_token_robo_uc_saldo(text)',
                             'fn_disparar_robo_uc_saldo()', 'fn_robo_uc_saldo_ligar(boolean)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
grant execute on function public.fn_robo_uc_saldo_ligar(boolean) to authenticated;

-- 07:15 em Brasília, depois do acompanhamento das listas (06:47). Desligado, não faz nada.
select cron.schedule('robo-uc-saldo-diario', '15 10 * * *', $c$ select public.fn_disparar_robo_uc_saldo() $c$);
