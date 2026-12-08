-- Paula · Parceiros (spec docs/superpowers/specs/2026-12-07-paula-parceiros-design.md).
--
-- 1. ponte_deskcomm.categorias.espelha_lead: categoria cujo card NAO vira lead no CRM B2W
--    (quem quer ser parceiro nao e lead de energia). fn_card_para_lead passa a respeitar.
-- 2. RPCs do b2w-mcp (so service_role): b2w_mcp_parceiro e b2w_mcp_programa_parceiros;
--    b2w_mcp_identificar ganha o campo parceiro.
-- 3. Ponte do funil Parceiros: card de quem ja e originador ativo nasce NAO comercial;
--    originador novo (ou com telefone/e-mail corrigido) leva o card aberto para "Cadastrado".
--
-- Telefone: mesma regra da central (mesmo DDD e 8 ultimos digitos), que tolera o nono digito
-- e os formatos mistos de originators_v2.phone.

-- ---------------------------------------------------------------------------
-- 1. Categoria sem espelho em leads
-- ---------------------------------------------------------------------------
alter table ponte_deskcomm.categorias
    add column if not exists espelha_lead boolean not null default true;

comment on column ponte_deskcomm.categorias.espelha_lead is
    'false = o card do funil desta categoria nao cria nem atualiza lead no CRM B2W (fn_card_para_lead). Ex.: Parceiros.';

CREATE OR REPLACE FUNCTION ponte_deskcomm.fn_card_para_lead()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'ponte_deskcomm', 'pg_temp'
AS $function$
declare
  v_cat      ponte_deskcomm.categorias%rowtype;
  v_contato  record;
  v_fone     text;
  v_status   public.lead_status;
  v_lead_id  uuid;
begin
  if coalesce(current_setting('ponte.origem', true), '') = 'b2w' then
    return new;
  end if;

  begin
    select * into v_cat from ponte_deskcomm.categorias
     where pipeline_id = new.pipeline_id and ativa;
    if not found then
      return new;
    end if;

    -- Categoria sem espelho (Parceiros): o card vive so no Deskcomm.
    if not v_cat.espelha_lead then
      return new;
    end if;

    if new.status = 'lost' and new.lost_reason = 'moved_to_another_pipeline' then
      return new;
    end if;

    select c.name, c.display_name, c.email, c.phone_number, c.is_personal, c.is_anonymized, c.tags
      into v_contato
      from contacts c where c.id = new.contact_id;
    if not found or v_contato.is_personal or v_contato.is_anonymized
       or 'nao_lead' = any(coalesce(v_contato.tags, '{}')) then
      return new;
    end if;

    v_fone   := ponte_deskcomm.fn_telefone(v_contato.phone_number);
    v_status := ponte_deskcomm.fn_status_da_etapa(new.stage_id);

    select b2w_lead_id into v_lead_id from ponte_deskcomm.vinculos
     where deskcomm_lead_id = new.id;

    if v_lead_id is null and v_fone is not null then
      select l.id into v_lead_id from leads l
       where ponte_deskcomm.fn_telefone(l.phone) = v_fone
         and l.arquivado_em is null
       order by l.updated_at desc nulls last
       limit 1;
    end if;

    perform set_config('ponte.origem', 'deskcomm', true);

    if v_lead_id is null then
      insert into leads (name, phone, email, status, tags)
      values (
        coalesce(nullif(trim(v_contato.name), ''), nullif(trim(v_contato.display_name), ''), new.title),
        v_fone,
        v_contato.email,
        coalesce(v_status, 'sem_interacao'),
        case when v_cat.tag_b2w is null then '{}'::text[] else array[v_cat.tag_b2w] end
      )
      returning id into v_lead_id;
    else
      update leads l set
        tags   = case when v_cat.tag_b2w is null or v_cat.tag_b2w = any(coalesce(l.tags, '{}')) then l.tags
                      else array_append(coalesce(l.tags, '{}'), v_cat.tag_b2w) end,
        status = case when l.status in ('ativacao', 'ativo', 'pago') then l.status
                      else coalesce(v_status, l.status) end,
        email  = coalesce(l.email, v_contato.email),
        updated_at = now()
      where l.id = v_lead_id
        and (tg_op = 'INSERT'
             or new.stage_id is distinct from old.stage_id
             or new.pipeline_id is distinct from old.pipeline_id
             or (v_cat.tag_b2w is not null and not (v_cat.tag_b2w = any(coalesce(l.tags, '{}')))));
    end if;

    insert into ponte_deskcomm.vinculos (deskcomm_lead_id, b2w_lead_id, contact_id, organization_id, categoria)
    values (new.id, v_lead_id, new.contact_id, new.organization_id, v_cat.slug)
    on conflict (deskcomm_lead_id) do update
      set b2w_lead_id = excluded.b2w_lead_id,
          categoria   = excluded.categoria,
          atualizado_em = now();

    perform set_config('ponte.origem', '', true);
  exception when others then
    perform set_config('ponte.origem', '', true);
    insert into ponte_deskcomm.erros (onde, ref_id, sqlstate, mensagem)
    values ('fn_card_para_lead', new.id, sqlstate, sqlerrm);
  end;

  return new;
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. RPCs do b2w-mcp
-- ---------------------------------------------------------------------------

-- Originadores ATIVOS e inativos com este telefone (DDD + 8 ultimos digitos).
create or replace function public.b2w_mcp_parceiros_do_telefone(p_telefone text)
returns setof public.originators_v2
language sql stable security definer set search_path = public, pg_temp
as $$
    select o.* from public.originators_v2 o
     where p_telefone is not null and public.central_mesmo_telefone(o.phone, p_telefone)
$$;

create or replace function public.b2w_mcp_parceiro(p_telefone text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
    v_n      int;
    o        public.originators_v2;
    v_plano  public.planos_originador;
    v_led    jsonb;
    v_rede   jsonb;
    v_ind    jsonb;
    v_assin  int;
    v_boleto boolean;
    v_link   text;
begin
    select count(*) into v_n from public.b2w_mcp_parceiros_do_telefone(p_telefone);
    if v_n = 0 then
        return jsonb_build_object('encontrado', false);
    elsif v_n > 1 then
        return jsonb_build_object('encontrado', false, 'motivo', 'varios_cadastros');
    end if;

    select * into o from public.b2w_mcp_parceiros_do_telefone(p_telefone);

    select * into v_plano from public.planos_originador
     where id = o.plano_originador_id;
    if not found then
        select * into v_plano from public.planos_originador where padrao order by created_at limit 1;
    end if;

    -- Comissoes: razao, conta 2.1.2 (Comissoes a Pagar). Credito (negativo) = comissao lancada;
    -- debito (positivo) = pagamento. Sem descricao: ela pode trazer nome de cliente.
    with e as (
        select le.amount, le.created_at
          from public.ledger_entries le
          join public.ledger_accounts a on a.id = le.account_id and a.code = '2.1.2'
         where le.reference_type = 'originator' and le.reference_id = o.id
           and not coalesce(le.is_sandbox, false)
    )
    select jsonb_build_object(
        'acumulado', coalesce(round(sum(-amount) filter (where amount < 0), 2), 0),
        'pago',      coalesce(round(sum(amount)  filter (where amount > 0), 2), 0),
        'a_receber', coalesce(round(-sum(amount), 2), 0),
        'ultimos',   coalesce((select jsonb_agg(jsonb_build_object(
                                   'data', to_char(x.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
                                   'valor', round(abs(x.amount), 2),
                                   'tipo', case when x.amount < 0 then 'comissao' else 'pagamento' end)
                                   order by x.created_at desc)
                                 from (select * from e order by created_at desc limit 5) x), '[]'::jsonb))
      into v_led
      from e;

    -- Rede: parceiros diretos (primeiro nome, cargo, ativo).
    select coalesce(jsonb_agg(jsonb_build_object(
               'primeiro_nome', nullif(split_part(btrim(coalesce(p.name, '')), ' ', 1), ''),
               'cargo', p.cargo, 'ativo', p.ativo) order by p.created_at), '[]'::jsonb)
      into v_rede
      from public.originators_v2 p where p.lider_id = o.id;

    -- Indicacoes em andamento (primeiro nome e etapa) e assinantes ativos (so a contagem).
    select coalesce(jsonb_agg(jsonb_build_object(
               'primeiro_nome', nullif(split_part(btrim(coalesce(l.name, '')), ' ', 1), ''),
               'etapa', l.status) order by l.updated_at desc nulls last), '[]'::jsonb)
      into v_ind
      from (select * from public.leads l
             where l.originator_id = o.id and l.arquivado_em is null
               and l.status::text not in ('ativo', 'negocio_perdido')
             order by l.updated_at desc nulls last limit 30) l;

    select count(*) into v_assin from public.subscribers s
     where s.originator_id = o.id and s.status in ('ativo', 'ativo_inadimplente');

    select exists (select 1 from public.originador_licenca_cobrancas c
                    where c.originator_id = o.id and c.status in ('pendente', 'vencido'))
      into v_boleto;

    v_link := coalesce(nullif(o.short_url, ''),
                       'https://b2wenergia.com.br/convite/?name='
                       || replace(replace(regexp_replace(btrim(coalesce(o.name, '')), '\s+', ' ', 'g'), '%', '%25'), ' ', '%20')
                       || '&id=' || o.id);

    return jsonb_build_object(
        'encontrado', true,
        'primeiro_nome', nullif(split_part(btrim(coalesce(o.name, '')), ' ', 1), ''),
        'ativo', coalesce(o.ativo, false),
        'cargo', o.cargo,
        'plano', v_plano.nome,
        'licenca', jsonb_build_object(
            'situacao', o.licenca_status,
            'vencimento', o.licenca_vencimento,
            'preco_pago', coalesce(o.licenca_preco, o.licenca_valor),
            'preco_renovacao', (v_plano.licenca_config ->> o.cargo)::numeric,
            'boleto_em_aberto', v_boleto),
        'links', jsonb_build_object(
            'indicar_cliente', v_link,
            'convidar_parceiro', 'https://apps.b2wenergia.com.br/p/' || o.id),
        'comissoes', v_led,
        'rede', jsonb_build_object(
            'parceiros', v_rede,
            'indicacoes_em_andamento', v_ind,
            'assinantes_ativos', v_assin)
    );
end
$$;

create or replace function public.b2w_mcp_programa_parceiros()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
    select jsonb_build_object('planos', coalesce(jsonb_agg(jsonb_build_object(
               'nome', p.nome, 'descricao', p.descricao, 'padrao', p.padrao,
               'tipo_recompensa', p.tipo_recompensa,
               'start_config', p.start_config, 'recorrente_config', p.recorrente_config,
               'licenca_config', p.licenca_config) order by p.padrao desc, p.nome), '[]'::jsonb))
      from public.planos_originador p
     where p.status = 'ativo'
$$;

-- b2w_mcp_identificar: mesmo resultado de antes + parceiro (originador ativo neste telefone).
CREATE OR REPLACE FUNCTION public.b2w_mcp_identificar(p_telefone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_tel      text := ponte_deskcomm.fn_telefone(p_telefone);
    v_nome     text;
    v_parceiro boolean;
begin
    if v_tel is null then
        return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', false);
    end if;

    select exists (select 1 from public.originators_v2 o
                    where o.ativo and public.central_mesmo_telefone(o.phone, v_tel))
      into v_parceiro;

    select n into v_nome from (
        select s.name as n from subscribers s
         where s.status in ('contrato_assinado', 'ativo', 'ativo_inadimplente')
           and ponte_deskcomm.fn_telefone(s.phone) = v_tel
        union all
        select f.name from suppliers f
         where f.status in ('ativo', 'contrato_assinado') and ponte_deskcomm.fn_telefone(f.phone) = v_tel
        union all
        select o.name from originators_v2 o
         where o.ativo and ponte_deskcomm.fn_telefone(o.phone) = v_tel
    ) t limit 1;
    if found then
        return jsonb_build_object('tipo', 'cliente_ativo',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro);
    end if;

    select l.name into v_nome from leads l
     where ponte_deskcomm.fn_telefone(l.phone) = v_tel
       and l.arquivado_em is null
       and l.created_at < now() - interval '2 hours'
     order by l.updated_at desc nulls last
     limit 1;
    if found then
        return jsonb_build_object('tipo', 'lead_retorno',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro);
    end if;

    return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', v_parceiro);
end
$function$;

revoke all on function public.b2w_mcp_parceiros_do_telefone(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_parceiro(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_programa_parceiros() from public, anon, authenticated;
revoke all on function public.b2w_mcp_identificar(text) from public, anon, authenticated;
grant execute on function public.b2w_mcp_parceiros_do_telefone(text) to service_role;
grant execute on function public.b2w_mcp_parceiro(text) to service_role;
grant execute on function public.b2w_mcp_programa_parceiros() to service_role;
grant execute on function public.b2w_mcp_identificar(text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Ponte do funil Parceiros (categoria slug 'parceiros')
-- ---------------------------------------------------------------------------

-- Card que entra no funil Parceiros para quem ja e originador ativo = suporte, nao venda.
create or replace function ponte_deskcomm.fn_parceiro_card_nao_comercial()
returns trigger
language plpgsql security definer set search_path = public, ponte_deskcomm, pg_temp
as $$
begin
    begin
        if new.nao_comercial_em is null
           and new.pipeline_id = (select pipeline_id from ponte_deskcomm.categorias where slug = 'parceiros')
           and (tg_op = 'INSERT' or new.pipeline_id is distinct from old.pipeline_id)
           and exists (select 1 from contacts c
                         join originators_v2 o on o.ativo and central_mesmo_telefone(o.phone, c.phone_number)
                        where c.id = new.contact_id) then
            new.nao_comercial_em     := now();
            new.nao_comercial_motivo := 'Suporte a parceiro já cadastrado';
        end if;
    exception when others then
        insert into ponte_deskcomm.erros (onde, ref_id, sqlstate, mensagem)
        values ('fn_parceiro_card_nao_comercial', new.id, sqlstate, sqlerrm);
    end;
    return new;
end
$$;

drop trigger if exists trg_ponte_parceiro_nao_comercial on public.crm_leads;
create trigger trg_ponte_parceiro_nao_comercial
    before insert or update of pipeline_id on public.crm_leads
    for each row execute function ponte_deskcomm.fn_parceiro_card_nao_comercial();

-- Originador novo (ou telefone/e-mail corrigido): o card aberto do funil Parceiros com o mesmo
-- celular ou e-mail vai para "Cadastrado" (etapa de ganho).
create or replace function ponte_deskcomm.fn_parceiro_cadastrado()
returns trigger
language plpgsql security definer set search_path = public, ponte_deskcomm, pg_temp
as $$
declare
    v_pipe uuid := (select pipeline_id from ponte_deskcomm.categorias where slug = 'parceiros');
    v_won  uuid;
begin
    if v_pipe is null then return new; end if;
    begin
        select id into v_won from crm_stages
         where pipeline_id = v_pipe and is_won and not is_archived order by position limit 1;
        if v_won is null then return new; end if;

        update crm_leads l
           set stage_id = v_won, status = 'won', closed_at = now(),
               stage_changed_at = now(), updated_at = now()
          from contacts c
         where c.id = l.contact_id
           and l.pipeline_id = v_pipe and l.status = 'open' and l.nao_comercial_em is null
           and (central_mesmo_telefone(c.phone_number, new.phone)
                or (nullif(btrim(new.email), '') is not null
                    and lower(btrim(c.email)) = lower(btrim(new.email))));
    exception when others then
        insert into ponte_deskcomm.erros (onde, ref_id, sqlstate, mensagem)
        values ('fn_parceiro_cadastrado', new.id, sqlstate, sqlerrm);
    end;
    return new;
end
$$;

drop trigger if exists trg_ponte_parceiro_cadastrado on public.originators_v2;
create trigger trg_ponte_parceiro_cadastrado
    after insert or update of phone, email on public.originators_v2
    for each row execute function ponte_deskcomm.fn_parceiro_cadastrado();

revoke all on function ponte_deskcomm.fn_parceiro_card_nao_comercial() from public, anon, authenticated;
revoke all on function ponte_deskcomm.fn_parceiro_cadastrado() from public, anon, authenticated;
