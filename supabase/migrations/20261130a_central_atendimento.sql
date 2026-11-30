-- Central de atendimento: agente que aciona a distribuidora pelo WhatsApp
-- (spec docs/superpowers/specs/2026-11-30-central-atendimento-distribuidora-design.md).
--
-- Tudo nasce DESLIGADO: central_config.ativo = false e roteiros com ativo = false.
-- Nada sai para a distribuidora até o dono ligar (linha das centrais conectada,
-- WhatsApp oficial do roteiro preenchido e agente publicado na conexão).

-- ---------------------------------------------------------------------------
-- Configuração (linha única)
-- ---------------------------------------------------------------------------
create table if not exists public.central_config (
  id               smallint primary key default 1 check (id = 1),
  ativo            boolean not null default false,
  -- conexão de WhatsApp do Deskcomm só para as centrais (channel_sessions.id)
  channel_session_id uuid,
  -- CNPJs (só dígitos) em que o agente fala em primeira pessoa (Associação)
  cnpjs_associacao text[] not null default '{}',
  atualizado_em    timestamptz not null default now()
);
insert into public.central_config (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Roteiro por central (distribuidora): número, horário, dicas de menu
-- ---------------------------------------------------------------------------
create table if not exists public.central_roteiros (
  id              uuid primary key default gen_random_uuid(),
  nome            text not null,
  -- nomes de consumer_units.concessionaria que este roteiro atende (sem acento/caixa)
  concessionarias text[] not null default '{}',
  whatsapp        text,                       -- WhatsApp oficial, só dígitos com 55
  dias_semana     smallint[] not null default '{1,2,3,4,5}', -- 0=domingo … 6=sábado
  hora_inicio     time not null default '08:00',
  hora_fim        time not null default '17:30',
  limite_dia      integer not null default 20 check (limite_dia between 1 and 200),
  dicas_menu      text,                       -- ex.: "2 = Conta; 5 = Reclamação" (dica; vale o menu da tela)
  ativo           boolean not null default false,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);

insert into public.central_roteiros (nome, concessionarias, dicas_menu)
select 'Neoenergia Cosern', array['neoenergia cosern', 'cosern'],
       'Dicas iniciais (confira sempre o menu que aparecer): procure as opções de conta/fatura, '
       || 'reclamação/contestação e consulta de protocolo; se não houver, "outros assuntos" ou "falar com atendente".'
where not exists (select 1 from public.central_roteiros where nome = 'Neoenergia Cosern');

-- ---------------------------------------------------------------------------
-- Tarefas e eventos
-- ---------------------------------------------------------------------------
create table if not exists public.central_tarefas (
  id                      uuid primary key default gen_random_uuid(),
  protocol_id             uuid not null references public.protocols(id) on delete cascade,
  consumer_unit_id        uuid not null references public.consumer_units(id) on delete cascade,
  invoice_id              uuid references public.invoices(id) on delete set null,
  roteiro_id              uuid not null references public.central_roteiros(id),
  tipo                    text not null check (tipo in ('consulta', 'reclamacao', 'acompanhar')),
  contexto                text not null check (length(btrim(contexto)) between 5 and 2000),
  status                  text not null default 'na_fila'
                          check (status in ('na_fila', 'conversando', 'aguardando', 'precisa_equipe',
                                            'registrado', 'encerrado', 'cancelado')),
  motivo_equipe           text,
  resumo                  text,
  protocolo_distribuidora text,
  prazo_dias              integer,
  conversation_id         uuid,   -- conversations.id do Deskcomm (mesmo banco)
  contact_id              uuid,   -- contacts.id do Deskcomm
  recomecos               integer not null default 0,
  lembretes               integer not null default 0,
  erro                    text,
  iniciada_em             timestamptz,
  encerrada_em            timestamptz,
  created_by              uuid default auth.uid(),
  criado_em               timestamptz not null default now(),
  atualizado_em           timestamptz not null default now()
);

create index if not exists central_tarefas_fila_idx
  on public.central_tarefas (roteiro_id, criado_em) where status = 'na_fila';
create index if not exists central_tarefas_protocolo_idx on public.central_tarefas (protocol_id);
create index if not exists central_tarefas_uc_idx on public.central_tarefas (consumer_unit_id);
-- Uma conversa com a distribuidora é uma só: no máximo UMA tarefa em curso por roteiro.
create unique index if not exists central_tarefas_uma_em_curso
  on public.central_tarefas (roteiro_id)
  where status in ('conversando', 'aguardando', 'precisa_equipe');

create table if not exists public.central_tarefa_eventos (
  id         bigserial primary key,
  tarefa_id  uuid not null references public.central_tarefas(id) on delete cascade,
  tipo       text not null,
  detalhe    jsonb not null default '{}',
  criado_em  timestamptz not null default now()
);
create index if not exists central_tarefa_eventos_tarefa_idx on public.central_tarefa_eventos (tarefa_id, criado_em);

-- ---------------------------------------------------------------------------
-- RLS: só a equipe interna (mesma regra de protocols)
-- ---------------------------------------------------------------------------
alter table public.central_config          enable row level security;
alter table public.central_roteiros        enable row level security;
alter table public.central_tarefas         enable row level security;
alter table public.central_tarefa_eventos  enable row level security;

drop policy if exists central_config_interno on public.central_config;
create policy central_config_interno on public.central_config
  for all using (public.fn_papel_interno()) with check (public.fn_papel_interno());
drop policy if exists central_roteiros_interno on public.central_roteiros;
create policy central_roteiros_interno on public.central_roteiros
  for all using (public.fn_papel_interno()) with check (public.fn_papel_interno());
-- Tarefas: a equipe lê e cancela; criar é pela RPC central_acionar.
drop policy if exists central_tarefas_leitura on public.central_tarefas;
create policy central_tarefas_leitura on public.central_tarefas
  for select using (public.fn_papel_interno());
drop policy if exists central_tarefas_edicao on public.central_tarefas;
create policy central_tarefas_edicao on public.central_tarefas
  for update using (public.fn_papel_interno()) with check (public.fn_papel_interno());
drop policy if exists central_eventos_leitura on public.central_tarefa_eventos;
create policy central_eventos_leitura on public.central_tarefa_eventos
  for select using (public.fn_papel_interno());

-- ---------------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------------
create or replace function public.central_sem_acento(p text)
returns text language sql immutable as $$
  select lower(btrim(regexp_replace(translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
    'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'), '\s+', ' ', 'g')))
$$;

-- Mesmo telefone: DDD + 8 últimos dígitos (o 9º dígito do celular varia entre cadastros).
create or replace function public.central_mesmo_telefone(a text, b text)
returns boolean language sql immutable as $$
  with d as (
    select regexp_replace(coalesce(a, ''), '\D', '', 'g') as x,
           regexp_replace(coalesce(b, ''), '\D', '', 'g') as y
  ), n as (
    select case when length(x) between 10 and 11 then '55' || x else x end as x,
           case when length(y) between 10 and 11 then '55' || y else y end as y
    from d
  )
  select length(x) >= 12 and length(y) >= 12
     and substr(x, 3, 2) = substr(y, 3, 2)
     and right(x, 8) = right(y, 8)
  from n
$$;

create or replace function public.central_roteiro_da_uc(p_consumer_unit_id uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select r.id
    from public.consumer_units u
    join public.central_roteiros r
      on public.central_sem_acento(u.concessionaria) = any (
           select public.central_sem_acento(c) from unnest(r.concessionarias) c)
   where u.id = p_consumer_unit_id
   order by r.ativo desc, r.criado_em
   limit 1
$$;

create or replace function public.central_evento(p_tarefa uuid, p_tipo text, p_detalhe jsonb default '{}')
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.central_tarefa_eventos (tarefa_id, tipo, detalhe) values (p_tarefa, p_tipo, coalesce(p_detalhe, '{}'));
  update public.central_tarefas set atualizado_em = now() where id = p_tarefa;
$$;

-- Linha no histórico da UC, do protocolo e (se houver) da conta.
create or replace function public.central_historico(p_tarefa uuid, p_texto text, p_meta jsonb default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t public.central_tarefas;
  v_meta jsonb;
begin
  select * into t from public.central_tarefas where id = p_tarefa;
  if not found then return; end if;
  v_meta := coalesce(p_meta, '{}') || jsonb_build_object(
    'central_tarefa_id', t.id, 'protocol_id', t.protocol_id, 'origem', 'central_distribuidora', 'message', p_texto);
  insert into public.crm_history (entity_type, entity_id, content, metadata, created_by)
  values ('uc', t.consumer_unit_id, p_texto, v_meta, t.created_by),
         ('protocol', t.protocol_id, p_texto, v_meta, t.created_by);
  if t.invoice_id is not null then
    insert into public.crm_history (entity_type, entity_id, content, metadata, created_by)
    values ('invoice', t.invoice_id, p_texto, v_meta, t.created_by);
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- RPC da tela: acionar a distribuidora
-- ---------------------------------------------------------------------------
-- p_protocol_id null => cria o protocolo (ligado à conta quando houver, senão à UC).
-- p_tipo 'acompanhar' com p_protocol_id => cria um SUB-protocolo encadeado.
create or replace function public.central_acionar(
  p_consumer_unit_id uuid,
  p_tipo             text,
  p_contexto         text,
  p_protocol_id      uuid default null,
  p_invoice_id       uuid default null
) returns public.central_tarefas
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_roteiro  uuid;
  v_uc       public.consumer_units;
  v_inv      public.invoices;
  v_proto    public.protocols;
  v_pai      public.protocols;
  v_titulo   text;
  v_tarefa   public.central_tarefas;
  v_rotulo   text;
begin
  if not public.fn_papel_interno() then
    raise exception 'Sem permissão para acionar a distribuidora.' using errcode = '42501';
  end if;
  if p_tipo not in ('consulta', 'reclamacao', 'acompanhar') then
    raise exception 'Tipo inválido: %', p_tipo using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_contexto, ''))) < 5 then
    raise exception 'Descreva o pedido em pelo menos uma frase.' using errcode = '22023';
  end if;

  select * into v_uc from public.consumer_units where id = p_consumer_unit_id;
  if not found then raise exception 'UC não encontrada.' using errcode = 'P0002'; end if;
  if coalesce(btrim(v_uc.numero_uc), '') = '' then
    raise exception 'A UC não tem número cadastrado.' using errcode = '22023';
  end if;

  v_roteiro := public.central_roteiro_da_uc(p_consumer_unit_id);
  if v_roteiro is null then
    raise exception 'Ainda não há roteiro de central para a distribuidora "%".', v_uc.concessionaria
      using errcode = '22023';
  end if;

  if p_invoice_id is not null then
    select * into v_inv from public.invoices where id = p_invoice_id and uc_id = p_consumer_unit_id;
    if not found then raise exception 'A conta não é desta UC.' using errcode = '22023'; end if;
  end if;

  if p_protocol_id is not null then
    select * into v_pai from public.protocols where id = p_protocol_id;
    if not found then raise exception 'Protocolo não encontrado.' using errcode = 'P0002'; end if;
    if exists (select 1 from public.central_tarefas
                where protocol_id = p_protocol_id
                  and status in ('na_fila', 'conversando', 'aguardando', 'precisa_equipe')) then
      raise exception 'Este protocolo já tem um atendimento com a distribuidora em andamento.' using errcode = '23505';
    end if;
  end if;

  v_rotulo := case p_tipo when 'consulta' then 'Consulta' when 'reclamacao' then 'Reclamação' else 'Acompanhamento' end;

  if p_protocol_id is not null and p_tipo = 'acompanhar' then
    -- Acompanhar = sub-protocolo encadeado ao protocolo (raiz da cadeia).
    insert into public.protocols (title, description, status, linked_entity_type, linked_entity_id,
                                  parent_protocol_id, created_by)
    values ('Acompanhamento na distribuidora - ' || coalesce(v_pai.title, 'protocolo'),
            btrim(p_contexto), 'gerar', v_pai.linked_entity_type, v_pai.linked_entity_id,
            coalesce(v_pai.parent_protocol_id, v_pai.id), auth.uid())
    returning * into v_proto;
  elsif p_protocol_id is not null then
    v_proto := v_pai;
  else
    v_titulo := v_rotulo || ' na distribuidora - UC ' || v_uc.numero_uc
      || case when v_inv.id is not null and v_inv.mes_referencia is not null
              then ' - Ref ' || to_char(v_inv.mes_referencia, 'MM/YYYY') else '' end;
    insert into public.protocols (title, description, status, linked_entity_type, linked_entity_id, created_by)
    values (v_titulo, btrim(p_contexto), 'gerar',
            case when v_inv.id is not null then 'conta_energia' else 'unidade_consumidora' end,
            coalesce(v_inv.id, v_uc.id), auth.uid())
    returning * into v_proto;
  end if;

  insert into public.central_tarefas (protocol_id, consumer_unit_id, invoice_id, roteiro_id, tipo, contexto)
  values (v_proto.id, v_uc.id, coalesce(p_invoice_id, case when v_proto.linked_entity_type = 'conta_energia'
                                                           then v_proto.linked_entity_id end),
          v_roteiro, p_tipo, btrim(p_contexto))
  returning * into v_tarefa;

  perform public.central_evento(v_tarefa.id, 'criada', jsonb_build_object('tipo', p_tipo));
  perform public.central_historico(v_tarefa.id,
    v_rotulo || ' enviada ao agente da central da distribuidora (na fila): ' || btrim(p_contexto));

  -- Acorda o coordenador agora (sem segredo no Vault, o cron de 5 em 5 min pega).
  perform ponte_deskcomm.fn_chamar_funcao('central-coordenador', jsonb_build_object('motivo', 'nova_tarefa'));
  return v_tarefa;
end
$$;

revoke all on function public.central_acionar(uuid, text, text, uuid, uuid) from public, anon;
grant execute on function public.central_acionar(uuid, text, text, uuid, uuid) to authenticated;

-- Cancelar pela tela (só o que ainda não terminou).
create or replace function public.central_cancelar(p_tarefa uuid, p_motivo text default null)
returns public.central_tarefas
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.central_tarefas;
begin
  if not public.fn_papel_interno() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.central_tarefas
     set status = 'cancelado', encerrada_em = now(), atualizado_em = now(),
         motivo_equipe = coalesce(nullif(btrim(p_motivo), ''), motivo_equipe)
   where id = p_tarefa and status in ('na_fila', 'conversando', 'aguardando', 'precisa_equipe')
  returning * into v;
  if not found then raise exception 'Tarefa não encontrada ou já encerrada.' using errcode = 'P0002'; end if;
  perform public.central_evento(v.id, 'cancelada', jsonb_build_object('motivo', p_motivo));
  perform public.central_historico(v.id, 'Atendimento com a distribuidora cancelado pela equipe'
    || coalesce(': ' || nullif(btrim(p_motivo), ''), '') || '.');
  perform ponte_deskcomm.fn_chamar_funcao('central-coordenador', jsonb_build_object('motivo', 'fila_livre'));
  return v;
end
$$;
revoke all on function public.central_cancelar(uuid, text) from public, anon;
grant execute on function public.central_cancelar(uuid, text) to authenticated;

-- Devolver ao agente uma tarefa que estava com a equipe.
create or replace function public.central_devolver(p_tarefa uuid, p_orientacao text default null)
returns public.central_tarefas
language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.central_tarefas;
begin
  if not public.fn_papel_interno() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  update public.central_tarefas
     set status = 'conversando', motivo_equipe = null, atualizado_em = now(),
         contexto = case when nullif(btrim(p_orientacao), '') is null then contexto
                         else left(contexto || E'\nOrientação da equipe: ' || btrim(p_orientacao), 2000) end
   where id = p_tarefa and status = 'precisa_equipe'
  returning * into v;
  if not found then raise exception 'A tarefa não está com a equipe.' using errcode = 'P0002'; end if;
  if v.conversation_id is not null then
    update public.conversations set bot_silenced_until = null where id = v.conversation_id;
  end if;
  perform public.central_evento(v.id, 'devolvida', jsonb_build_object('orientacao', p_orientacao));
  perform public.central_historico(v.id, 'Atendimento devolvido ao agente da central'
    || coalesce(' com a orientação: ' || nullif(btrim(p_orientacao), ''), '') || '.');
  return v;
end
$$;
revoke all on function public.central_devolver(uuid, text) from public, anon;
grant execute on function public.central_devolver(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Contexto que o agente lê (service_role; o b2w-mcp chama pelo telefone)
-- ---------------------------------------------------------------------------
create or replace function public.central_tarefa_do_telefone(p_telefone text)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select t.id
    from public.central_tarefas t
    join public.central_roteiros r on r.id = t.roteiro_id
   where t.status in ('conversando', 'aguardando', 'precisa_equipe')
     and public.central_mesmo_telefone(r.whatsapp, p_telefone)
   order by t.iniciada_em desc nulls last
   limit 1
$$;

create or replace function public.central_contexto(p_tarefa uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  t   public.central_tarefas;
  u   public.consumer_units;
  r   public.central_roteiros;
  inv public.invoices;
  p   public.protocols;
  pai public.protocols;
  cfg public.central_config;
  v_doc text;
  v_docs jsonb;
begin
  select * into t from public.central_tarefas where id = p_tarefa;
  if not found then return null; end if;
  select * into u from public.consumer_units where id = t.consumer_unit_id;
  select * into r from public.central_roteiros where id = t.roteiro_id;
  select * into p from public.protocols where id = t.protocol_id;
  select * into cfg from public.central_config where id = 1;
  if p.parent_protocol_id is not null then
    select * into pai from public.protocols where id = p.parent_protocol_id;
  end if;
  if t.invoice_id is not null then
    select * into inv from public.invoices where id = t.invoice_id;
  end if;
  v_doc := regexp_replace(coalesce(u.cpf_cnpj_fatura, ''), '\D', '', 'g');

  v_docs := jsonb_build_object(
    'conta', (t.invoice_id is not null and nullif(inv.concessionaria_pdf_url, '') is not null)
             or exists (select 1 from public.subscriber_documents d
                         where d.consumer_unit_id = u.id and d.tipo = 'conta_energia'),
    'procuracao', exists (select 1 from public.subscriber_documents d
                           where d.tipo = 'procuracao'
                             and (d.consumer_unit_id = u.id or (d.consumer_unit_id is null and d.subscriber_id = u.subscriber_id))),
    'identidade', exists (select 1 from public.subscriber_documents d
                           where d.tipo = 'identidade' and d.subscriber_id = u.subscriber_id),
    'contrato_social', exists (select 1 from public.subscriber_documents d
                                where d.tipo = 'contrato_social' and d.subscriber_id = u.subscriber_id)
  );

  return jsonb_strip_nulls(jsonb_build_object(
    'tipo', t.tipo,
    'pedido', t.contexto,
    'distribuidora', r.nome,
    'dicas_menu', r.dicas_menu,
    'falar_como', case when v_doc <> '' and v_doc = any (cfg.cnpjs_associacao)
                       then 'associacao_primeira_pessoa' else 'b2w_procuradora' end,
    'uc', jsonb_build_object('numero', u.numero_uc, 'titular', u.titular_conta,
                             'cpf_cnpj_titular', nullif(v_doc, '')),
    'conta', case when t.invoice_id is null then null else jsonb_build_object(
               'mes_referencia', to_char(inv.mes_referencia, 'MM/YYYY'),
               'vencimento', to_char(inv.vencimento_concessionaria, 'DD/MM/YYYY'),
               'valor_reais', inv.valor_concessionaria,
               'consumo_kwh', inv.consumo_kwh,
               'consumo_compensado_kwh', inv.consumo_compensado,
               'data_leitura', to_char(inv.data_leitura, 'DD/MM/YYYY')) end,
    'protocolo_anterior', case when pai.id is null then null
                               else nullif(pai.protocol_number, '') end,
    'protocolo_ja_registrado', t.protocolo_distribuidora,
    'documentos_disponiveis', v_docs,
    'status', t.status
  ));
end
$$;

revoke all on function public.central_tarefa_do_telefone(text) from public, anon, authenticated;
revoke all on function public.central_contexto(uuid) from public, anon, authenticated;
grant execute on function public.central_tarefa_do_telefone(text) to service_role;
grant execute on function public.central_contexto(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Ações do agente (service_role; o b2w-mcp chama)
-- ---------------------------------------------------------------------------
create or replace function public.central_registrar_protocolo(p_tarefa uuid, p_numero text, p_prazo_dias integer,
                                                             p_observacao text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t public.central_tarefas;
  v_num text := btrim(coalesce(p_numero, ''));
begin
  if v_num = '' or length(v_num) > 60 then
    return jsonb_build_object('erro', 'Informe o número do protocolo como a distribuidora escreveu.');
  end if;
  update public.central_tarefas
     set protocolo_distribuidora = v_num,
         prazo_dias = coalesce(p_prazo_dias, prazo_dias),
         atualizado_em = now()
   where id = p_tarefa
  returning * into t;
  if not found then return jsonb_build_object('erro', 'Tarefa não encontrada.'); end if;

  -- O protocolo do CRM recebe o número e o prazo e vai para Em Tratativa
  -- (quando ainda está em Gerar). A automação da tela que marca a conta como
  -- Contestada mora no front; aqui a conta é marcada direto, com a mesma regra.
  update public.protocols
     set protocol_number = v_num,
         deadline_days = coalesce(p_prazo_dias, deadline_days),
         due_date = case when p_prazo_dias is not null then now() + make_interval(days => p_prazo_dias) else due_date end,
         status = case when status in ('gerar', 'atrasado') then 'em_tratativa' else status end,
         updated_at = now()
   where id = t.protocol_id;

  if t.tipo = 'reclamacao' and t.invoice_id is not null then
    update public.invoices
       set energy_bill_status = case when energy_bill_status in ('pago', 'inconsistente_pago', 'contestada_pago')
                                     then 'contestada_pago' else 'contestada' end
     where id = t.invoice_id
       and coalesce(energy_bill_status, '') not in ('contestada', 'contestada_pago');
  end if;

  perform public.central_evento(t.id, 'protocolo', jsonb_build_object('numero', v_num, 'prazo_dias', p_prazo_dias));
  perform public.central_historico(t.id, 'Distribuidora informou o protocolo ' || v_num
    || coalesce(', prazo de ' || p_prazo_dias || ' dias', '')
    || coalesce(' (' || nullif(btrim(p_observacao), '') || ')', '') || '.');
  return jsonb_build_object('ok', true, 'protocolo', v_num, 'prazo_dias', p_prazo_dias);
end
$$;

create or replace function public.central_pedir_ajuda(p_tarefa uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.central_tarefas;
begin
  update public.central_tarefas
     set status = 'precisa_equipe', motivo_equipe = left(btrim(coalesce(p_motivo, 'sem motivo')), 500),
         atualizado_em = now()
   where id = p_tarefa and status in ('conversando', 'aguardando')
  returning * into t;
  if not found then return jsonb_build_object('erro', 'A tarefa não está em andamento.'); end if;
  perform public.central_evento(t.id, 'ajuda', jsonb_build_object('motivo', t.motivo_equipe));
  perform public.central_historico(t.id, 'O agente da central precisa da equipe: ' || t.motivo_equipe);
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.central_concluir(p_tarefa uuid, p_resumo text, p_resolvido boolean default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.central_tarefas;
begin
  if length(btrim(coalesce(p_resumo, ''))) < 10 then
    return jsonb_build_object('erro', 'Escreva o resumo: o que foi pedido, o que a distribuidora respondeu e o próximo passo.');
  end if;
  update public.central_tarefas
     set status = case when protocolo_distribuidora is not null then 'registrado' else 'encerrado' end,
         resumo = left(btrim(p_resumo), 3000), encerrada_em = now(), atualizado_em = now()
   where id = p_tarefa and status in ('conversando', 'aguardando')
  returning * into t;
  if not found then return jsonb_build_object('erro', 'A tarefa não está em andamento.'); end if;

  -- Consulta resolvida sem contestação: o protocolo de consulta pode ser concluído.
  -- Reclamação/contestação fica Em Tratativa para a equipe conferir (decisão do dono).
  if t.tipo = 'consulta' and p_resolvido is true then
    update public.protocols set status = 'concluida', updated_at = now()
     where id = t.protocol_id and status in ('gerar', 'em_tratativa', 'atrasado');
  end if;

  perform public.central_evento(t.id, 'concluida', jsonb_build_object('resolvido', p_resolvido));
  perform public.central_historico(t.id, 'Atendimento na distribuidora encerrado pelo agente. Resumo: ' || t.resumo);
  perform ponte_deskcomm.fn_chamar_funcao('central-coordenador', jsonb_build_object('motivo', 'fila_livre'));
  return jsonb_build_object('ok', true, 'status', t.status);
end
$$;

revoke all on function public.central_registrar_protocolo(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.central_pedir_ajuda(uuid, text) from public, anon, authenticated;
revoke all on function public.central_concluir(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.central_evento(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.central_historico(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.central_registrar_protocolo(uuid, text, integer, text) to service_role;
grant execute on function public.central_pedir_ajuda(uuid, text) to service_role;
grant execute on function public.central_concluir(uuid, text, boolean) to service_role;
grant execute on function public.central_evento(uuid, text, jsonb) to service_role;
grant execute on function public.central_historico(uuid, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Cron do coordenador (5 em 5 min). Desligado na prática enquanto
-- central_config.ativo = false: o coordenador responde "desligado" e sai.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'central-coordenador') then
    perform cron.unschedule('central-coordenador');
  end if;
  perform cron.schedule('central-coordenador', '*/5 * * * *',
    $cron$ select ponte_deskcomm.fn_chamar_funcao('central-coordenador', '{"motivo":"cron"}'::jsonb) $cron$);
end
$$;
