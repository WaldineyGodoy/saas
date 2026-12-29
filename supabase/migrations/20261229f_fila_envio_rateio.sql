-- Fila de envio da lista de rateio ao portal da distribuidora.
-- O script que preenche o portal roda no computador da equipe (o login tem captcha) e fala
-- com o CRM pela Edge Function rateio-envio. Aqui fica a trava contra envio em dobro: a
-- solicitação ganha protocolo no portal ANTES do envio, e o protocolo é gravado na hora.
--
-- Nasce DESLIGADO: desligado, o banco recusa começar e recusa enviar.

alter table public.rateio_lists add column if not exists envio_status text;
alter table public.rateio_lists add column if not exists envio_protocolo text;
alter table public.rateio_lists add column if not exists envio_motivo text;
alter table public.rateio_lists add column if not exists envio_em timestamptz;
alter table public.rateio_lists add column if not exists envio_snapshot jsonb;
alter table public.rateio_lists drop constraint if exists rateio_lists_envio_status_check;
alter table public.rateio_lists add constraint rateio_lists_envio_status_check
    check (envio_status is null or envio_status in ('preparando', 'solicitada', 'enviando', 'parado', 'enviado'));
comment on column public.rateio_lists.envio_status is
    'Etapa do envio pelo script: preparando (nada criado no portal), solicitada (tem protocolo, falta enviar), enviando, parado (ver envio_motivo), enviado.';
comment on column public.rateio_lists.envio_protocolo is 'Solicitacao aberta no portal, ainda sem confirmacao de envio. Com ele preenchido, nunca se abre outra.';
comment on column public.rateio_lists.envio_snapshot is 'Retrato da lista que o script levou ao portal.';

create table if not exists public.rateio_envio_config (
    id         boolean primary key default true check (id),
    ativo      boolean not null default false,
    chave_hash text,
    updated_at timestamptz not null default now(),
    updated_by uuid
);
comment on column public.rateio_envio_config.chave_hash is 'SHA-256 da chave do script. A chave so existe no computador que envia.';
insert into public.rateio_envio_config (id) values (true) on conflict do nothing;
alter table public.rateio_envio_config enable row level security;
revoke all on public.rateio_envio_config from anon, authenticated;
grant select (id, ativo, updated_at) on public.rateio_envio_config to authenticated;
grant all on public.rateio_envio_config to service_role;
drop policy if exists rateio_envio_config_interno on public.rateio_envio_config;
create policy rateio_envio_config_interno on public.rateio_envio_config
    for select to authenticated using (public.fn_papel_interno());

create or replace function public.fn_rateio_envio_ligar(p_ativo boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if not coalesce(public.fn_papel_interno(), false) then raise exception 'Sem permissao.'; end if;
    update rateio_envio_config
       set ativo = coalesce(p_ativo, false), updated_at = now(), updated_by = auth.uid()
     where id;
    return coalesce(p_ativo, false);
end $$;

create or replace function public.fn_validar_chave_rateio_envio(p_chave text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
    select exists (select 1 from rateio_envio_config
                    where chave_hash is not null and length(p_chave) >= 32
                      and chave_hash = encode(sha256(convert_to(p_chave, 'UTF8')), 'hex'));
$$;

-- Listas prontas para enviar: card Criada, já liberado do corte, sem outra lista da mesma
-- usina em processamento. Só Cosern: é o único portal que o script conhece.
create or replace function public.fn_rateio_fila_envio()
returns table (
    id uuid, usina_id uuid, usina text, rateio_type text, criada_em timestamptz, ucs jsonb,
    titular_nome text, titular_doc text, titular_telefone text, titular_email text,
    envio_status text, envio_protocolo text, envio_motivo text, envio_em timestamptz, lista_mudou boolean
)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
    if not fn_rateio_autorizado() then raise exception 'Sem permissao.'; end if;
    return query
    select l.id, l.usina_id, l.usina_name, coalesce(l.rateio_type, 'prioridade'), l.created_at, l.ucs_snapshot,
           t.name, t.cpf_cnpj, t.phone, t.email,
           l.envio_status, l.envio_protocolo, l.envio_motivo, l.envio_em,
           l.envio_protocolo is not null and l.envio_snapshot is distinct from l.ucs_snapshot
      from rateio_lists l
      left join lateral (
          select s.name, s.cpf_cnpj, s.phone, s.email
            from consumer_units g join subscribers s on s.id = g.titular_fatura_id
           where g.usina_id = l.usina_id and g.tipo_unidade = 'geradora'
           order by g.created_at limit 1) t on true
     where l.status = 'criada'
       and l.concessionaria ilike '%cosern%'
       and (l.data_corte is null or l.liberada_em is not null)
       and not exists (select 1 from rateio_lists p where p.usina_id = l.usina_id and p.status = 'processando')
     order by l.created_at;
end $$;

-- Cada etapa do envio. Tudo sob a trava da linha do card.
create or replace function public.fn_rateio_envio_marcar(
    p_rateio_id uuid, p_etapa text, p_protocolo text default null, p_motivo text default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
    r       rateio_lists%rowtype;
    v_proto text := nullif(btrim(p_protocolo), '');
    v_hoje  date := (now() at time zone 'America/Sao_Paulo')::date;
begin
    if not fn_rateio_autorizado() then raise exception 'Sem permissao.'; end if;
    select * into r from rateio_lists where id = p_rateio_id for update;
    if not found then raise exception 'Lista de rateio nao encontrada.'; end if;

    -- Repetir o aviso de envio (a resposta se perdeu no caminho) não é erro.
    if p_etapa = 'enviado' and r.status in ('processando', 'concluida') and r.protocolo = v_proto then return; end if;
    if r.status <> 'criada' then raise exception 'A lista nao esta mais em Criada (esta %).', r.status; end if;
    -- 'solicitada' fica de fora: o protocolo já existe no portal e precisa ser gravado.
    if p_etapa in ('preparando', 'enviando') and not exists (select 1 from rateio_envio_config where ativo) then
        raise exception 'Envio ao portal desligado no CRM.';
    end if;

    if p_etapa = 'preparando' then
        if r.envio_protocolo is not null then raise exception 'Ja ha a solicitacao % aberta no portal.', r.envio_protocolo; end if;
        if r.data_corte is not null and r.liberada_em is null then raise exception 'A lista ainda espera o corte da quinzena.'; end if;
        if exists (select 1 from rateio_lists where usina_id = r.usina_id and status = 'processando') then
            raise exception 'Ha lista em processamento na distribuidora.';
        end if;
        update rateio_lists
           set envio_status = 'preparando', envio_snapshot = ucs_snapshot, envio_motivo = null, envio_em = now()
         where id = p_rateio_id;
        return;   -- nada mudou no portal: não vira evento
    elsif p_etapa = 'solicitada' then
        if v_proto is null then raise exception 'Protocolo vazio.'; end if;
        if r.envio_protocolo is not null and r.envio_protocolo <> v_proto then
            raise exception 'Ja ha a solicitacao % aberta no portal.', r.envio_protocolo;
        end if;
        if r.envio_status is distinct from 'preparando' and r.envio_protocolo is null then raise exception 'Envio nao iniciado.'; end if;
        update rateio_lists set envio_status = 'solicitada', envio_protocolo = v_proto, envio_motivo = null, envio_em = now()
         where id = p_rateio_id;
    elsif p_etapa in ('enviando', 'enviado') then
        if v_proto is null or r.envio_protocolo is distinct from v_proto then
            raise exception 'O protocolo % nao e o da solicitacao aberta para esta lista.', coalesce(v_proto, '(vazio)');
        end if;
        if p_etapa = 'enviando' then
            if r.envio_snapshot is distinct from r.ucs_snapshot then raise exception 'A lista mudou no CRM depois de ir ao portal.'; end if;
            update rateio_lists set envio_status = 'enviando', envio_motivo = null, envio_em = now() where id = p_rateio_id;
        else
            -- Se o cadastro mudou no meio do envio, o card guarda o que a distribuidora
            -- recebeu e a mudança vira o próximo card.
            if r.envio_snapshot is distinct from r.ucs_snapshot then
                update usinas set lista_rateio_pendente = true where id = r.usina_id;
            end if;
            update rateio_lists
               set envio_status = 'enviado', envio_motivo = null, envio_em = now(),
                   ucs_snapshot = envio_snapshot, qtd_ucs = jsonb_array_length(envio_snapshot)
             where id = p_rateio_id;
            perform fn_rateio_registrar_protocolo(p_rateio_id, v_proto, v_hoje);
            return;
        end if;
    elsif p_etapa = 'parado' then
        update rateio_lists set envio_status = 'parado', envio_motivo = left(coalesce(p_motivo, 'Sem motivo informado.'), 500), envio_em = now()
         where id = p_rateio_id;
    elsif p_etapa = 'descartada' then
        -- A solicitação foi cancelada no portal por uma pessoa: libera abrir outra.
        if v_proto is null or r.envio_protocolo is distinct from v_proto then raise exception 'Informe o protocolo descartado.'; end if;
        update rateio_lists set envio_status = null, envio_protocolo = null, envio_snapshot = null, envio_motivo = null, envio_em = now()
         where id = p_rateio_id;
    else
        raise exception 'Etapa desconhecida: %.', p_etapa;
    end if;
    perform fn_rateio_evento(p_rateio_id, 'envio_' || p_etapa,
        jsonb_strip_nulls(jsonb_build_object('protocolo', coalesce(v_proto, r.envio_protocolo), 'motivo', p_motivo)));
end $$;

do $$ declare f text; begin
    foreach f in array array['fn_rateio_envio_ligar(boolean)', 'fn_validar_chave_rateio_envio(text)', 'fn_rateio_fila_envio()',
                             'fn_rateio_envio_marcar(uuid, text, text, text)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
grant execute on function public.fn_rateio_envio_ligar(boolean) to authenticated;
grant execute on function public.fn_rateio_fila_envio() to authenticated;
