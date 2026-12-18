-- Robô de vínculo de UC + lista de rateio por quinzena (pedido do dono, 18/12/2026).
--
-- 1. Robô de vínculo: quando o assinante vira Contrato Assinado, cada UC dele em
--    Aguardando Conexão (em_ativacao, sem usina, sem TT) vai para a usina de menor
--    usinas.prioridade_vinculo que tenha vaga:
--      - mesma concessionária, UG com titular;
--      - somando a UC, overbook em no máximo 3 meses (perfil de 12 meses, regra
--        de src/lib/capacidade.js, contando UCs em TT para a usina);
--      - usina de autoconsumo remoto com TT barrada por débito do titular da UG
--        fica fora da fila até a quitação.
--    Autoconsumo remoto com titular diferente -> inicia a TT (o robô do portal
--    segue sozinho); senão vincula direto em "Lista de Rateio".
--    UC sem titular da conta: assume o próprio assinante (decisão do dono).
--    Situação e motivo ficam em uc_robo_vinculo (mostrados no modal da UC).
-- 2. Lista por quinzena: a TT concluída não cria mais o card na hora. Todo dia 16
--    e no último dia do mês (pg_cron rateio-quinzena) sai um card por usina com
--    todas as UCs em Lista de Rateio que ainda não estão em card aberto.
--    fn_rateio_processar_agora antecipa o corte (tela Lista de Rateio).

-- ── origem 'quinzena' no card ────────────────────────────────────────────────
alter table public.rateio_lists drop constraint if exists rateio_lists_origem_check;
alter table public.rateio_lists add constraint rateio_lists_origem_check
    check (origem = any (array['manual'::text, 'tt'::text, 'quinzena'::text]));

-- ── estado do robô por UC ────────────────────────────────────────────────────
create table if not exists public.uc_robo_vinculo (
    uc_id         uuid primary key references public.consumer_units(id) on delete cascade,
    situacao      text not null check (situacao in ('pendente', 'tt_iniciada', 'vinculada')),
    usina_id      uuid references public.usinas(id) on delete set null,
    tt_id         uuid references public.uc_transferencias_titularidade(id) on delete set null,
    motivo        text,
    detalhe       jsonb,
    tentativas    int not null default 0,
    origem        text,
    atualizado_em timestamptz not null default now()
);
alter table public.uc_robo_vinculo enable row level security;
drop policy if exists uc_robo_vinculo_leitura on public.uc_robo_vinculo;
create policy uc_robo_vinculo_leitura on public.uc_robo_vinculo
    for select to authenticated using (true);
grant select on public.uc_robo_vinculo to authenticated;

create or replace function public.fn_robo_vinculo_registrar(
    p_uc uuid, p_situacao text, p_usina uuid, p_tt uuid, p_motivo text, p_detalhe jsonb, p_origem text)
returns void language sql security definer set search_path to 'public' as $$
    insert into uc_robo_vinculo (uc_id, situacao, usina_id, tt_id, motivo, detalhe, tentativas, origem, atualizado_em)
    values (p_uc, p_situacao, p_usina, p_tt, p_motivo, p_detalhe, 1, p_origem, now())
    on conflict (uc_id) do update
       set situacao = excluded.situacao, usina_id = excluded.usina_id, tt_id = excluded.tt_id,
           motivo = excluded.motivo, detalhe = excluded.detalhe, origem = excluded.origem,
           tentativas = uc_robo_vinculo.tentativas + 1, atualizado_em = now();
$$;

-- ── fn_iniciar_tt: corpo vai para a versão interna (sem portão), usada pelo robô ──
create or replace function public.fn_iniciar_tt_interno(p_uc_id uuid, p_usina_id uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
    v_uc consumer_units%rowtype; v_usina usinas%rowtype; v_ug consumer_units%rowtype;
    v_doc_a text; v_doc_b text; v_id uuid; v_n int; v_lista text;
begin
    select * into v_uc from consumer_units where id = p_uc_id for update;
    if not found then raise exception 'UC nao encontrada.'; end if;
    select * into v_usina from usinas where id = p_usina_id;
    if not found then raise exception 'Usina nao encontrada.'; end if;
    if v_usina.modalidade::text <> 'auto_consumo_remoto' then
        raise exception 'A usina % nao e de autoconsumo remoto: nao ha troca de titularidade a fazer, vincule a UC direto.', v_usina.name;
    end if;
    if coalesce(v_uc.tipo_unidade, '') = 'geradora' then
        raise exception 'A UC geradora nao passa por troca de titularidade para a propria usina.';
    end if;
    if v_uc.usina_id is not null then
        raise exception 'A UC ja esta vinculada a uma usina. Desvincule antes de iniciar a TT.';
    end if;
    if v_uc.titular_fatura_id is null then
        raise exception 'A UC % esta sem titular da conta de energia (o cedente). Informe-o antes de iniciar a TT.', v_uc.numero_uc;
    end if;
    if v_uc.numero_uc is null or btrim(v_uc.numero_uc) = '' then raise exception 'A UC esta sem numero.'; end if;
    if v_uc.plano_assinatura_id is null then
        raise exception 'Escolha o plano de assinatura da UC antes de iniciar a TT (ela passa a Em Transf. de Titularidade).';
    end if;
    select * into v_ug from consumer_units where usina_id = p_usina_id and tipo_unidade = 'geradora' limit 1;
    if not found then raise exception 'A usina % nao tem unidade geradora cadastrada.', v_usina.name; end if;
    if v_ug.titular_fatura_id is null then
        raise exception 'A UG % da usina % esta sem titular da conta de energia.', v_ug.numero_uc, v_usina.name;
    end if;
    select regexp_replace(coalesce(cpf_cnpj,''), '\D', '', 'g') into v_doc_a from subscribers where id = v_uc.titular_fatura_id;
    select regexp_replace(coalesce(cpf_cnpj,''), '\D', '', 'g') into v_doc_b from subscribers where id = v_ug.titular_fatura_id;
    if v_uc.titular_fatura_id = v_ug.titular_fatura_id or (v_doc_a <> '' and v_doc_a = v_doc_b) then
        raise exception 'A UC ja esta no mesmo titular da UG: nao precisa de TT, vincule direto.';
    end if;

    select count(*),
           string_agg(format('UC %s (%s) %s, venc. %s, %s', a.uc_numero, a.titular,
                             to_char(a.mes_referencia, 'MM/YYYY'), to_char(a.vencimento, 'DD/MM/YYYY'), a.status),
                      '; ' order by a.vencimento)
      into v_n, v_lista
      from fn_tt_contas_em_atraso(p_uc_id, p_usina_id) a;
    if v_n > 0 then
        raise exception 'TT barrada: ha % conta(s) de energia em atraso no CRM para o titular da UG, a usina ou a UC. Regularize antes de iniciar. Contas: %', v_n, v_lista;
    end if;

    insert into uc_transferencias_titularidade
        (uc_id, usina_destino_id, ug_id, cedente_id, cessionario_id, numero_uc_origem, status_uc_anterior, criado_por)
    values
        (v_uc.id, p_usina_id, v_ug.id, v_uc.titular_fatura_id, v_ug.titular_fatura_id, v_uc.numero_uc, v_uc.status::text, auth.uid())
    returning id into v_id;

    update consumer_units set usina_destino_id = p_usina_id, status = 'em_transf_titularidade' where id = v_uc.id;

    perform fn_tt_evento(v_id, 'iniciada',
        jsonb_build_object('usina', v_usina.name, 'ug', v_ug.numero_uc, 'numero_uc_origem', v_uc.numero_uc));
    return v_id;
end;
$function$;

create or replace function public.fn_iniciar_tt(p_uc_id uuid, p_usina_id uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao para iniciar troca de titularidade.'; end if;
    return fn_iniciar_tt_interno(p_uc_id, p_usina_id);
end;
$function$;

-- ── capacidade mensal (espelho de franquiaDoMes / capacidadeMensal) ───────────
create or replace function public.fn_uc_kwh_mes(p_tipo text, p_franquia numeric, p_hist jsonb, p_mes text)
returns numeric language plpgsql immutable as $$
declare v jsonb; t text;
begin
    -- Conta Saldo (beneficiária com franquia <= 1) ignora o perfil.
    if coalesce(p_tipo, '') <> 'geradora' and coalesce(p_franquia, 0) <= 1 then
        return coalesce(p_franquia, 0);
    end if;
    if p_hist is null or jsonb_typeof(p_hist) <> 'object' then return coalesce(p_franquia, 0); end if;
    v := p_hist -> p_mes;
    if v is null or jsonb_typeof(v) = 'null' then return coalesce(p_franquia, 0); end if;
    t := btrim(case when jsonb_typeof(v) = 'object' then coalesce(v ->> 'kwh', '') else v #>> '{}' end);
    if t ~ '^[0-9]+(\.[0-9]+)?$' then return t::numeric; end if;
    return coalesce(p_franquia, 0);
end;
$$;

-- Meses do ano em overbook na usina, contando a UC p_uc_extra (se informada).
-- Ocupam: UCs vinculadas e em TT para a usina, exceto as que liberam a franquia.
create or replace function public.fn_usina_meses_overbook(p_usina uuid, p_uc_extra uuid default null)
returns int language plpgsql stable security definer set search_path to 'public' as $$
declare
    g jsonb; m text; v_ger numeric; v_ocup numeric; n int := 0;
begin
    g := fn_geracao_estimada_mensal(p_usina);
    if g is null then return null; end if;
    for i in 1..12 loop
        m := to_char(i, 'FM00');
        v_ger := nullif(g ->> m, '')::numeric;
        if v_ger is null then return null; end if;
        select coalesce(sum(fn_uc_kwh_mes(c.tipo_unidade, c.franquia, c.historico_consumo, m)), 0)
          into v_ocup
          from consumer_units c
         where (c.usina_id = p_usina
                or (c.usina_id is null and c.usina_destino_id = p_usina)
                or c.id = p_uc_extra)
           and c.status::text not in ('desconectado', 'cancelado', 'cancelado_inadimplente', 'desligado_por_tt');
        if v_ger - v_ocup < 0 then n := n + 1; end if;
    end loop;
    return n;
end;
$$;

-- ── escolha da usina ─────────────────────────────────────────────────────────
-- {usina_id, usina, meses_overbook, descartes: [{usina, motivo}]}; usina_id nulo = nenhuma.
create or replace function public.fn_escolher_usina_para_uc(p_uc_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
    v_uc consumer_units%rowtype; u record; v_ug consumer_units%rowtype;
    v_n int; v_descartes jsonb := '[]'::jsonb; v_doc_uc text; v_doc_ug text;
begin
    select * into v_uc from consumer_units where id = p_uc_id;
    if not found then return jsonb_build_object('usina_id', null, 'descartes', v_descartes); end if;
    select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_uc
      from subscribers where id = coalesce(v_uc.titular_fatura_id, v_uc.subscriber_id);

    for u in
        select * from usinas
         where prioridade_vinculo is not null
           and status::text <> 'cancelada'
           and lower(btrim(coalesce(concessionaria, ''))) = lower(btrim(coalesce(v_uc.concessionaria, '')))
         order by prioridade_vinculo, name
    loop
        select * into v_ug from consumer_units where usina_id = u.id and tipo_unidade = 'geradora' limit 1;
        if not found or v_ug.titular_fatura_id is null then
            v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name, 'motivo', 'sem UG com titular da conta'));
            continue;
        end if;

        select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_ug from subscribers where id = v_ug.titular_fatura_id;
        if u.modalidade::text = 'auto_consumo_remoto'
           and not (v_doc_uc <> '' and v_doc_uc = v_doc_ug)
           and exists (select 1 from uc_transferencias_titularidade t
                        where t.usina_destino_id = u.id and t.status = 'bloqueada_por_debito') then
            v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name,
                'motivo', 'TT barrada por débito do titular da UG; fica fora da fila até a quitação'));
            continue;
        end if;

        v_n := fn_usina_meses_overbook(u.id, p_uc_id);
        if v_n is null then
            v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name, 'motivo', 'sem geração estimada'));
            continue;
        end if;
        if v_n > 3 then
            v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name,
                'motivo', format('com a UC ficaria em overbook em %s meses', v_n)));
            continue;
        end if;

        return jsonb_build_object('usina_id', u.id, 'usina', u.name, 'meses_overbook', v_n, 'descartes', v_descartes);
    end loop;

    return jsonb_build_object('usina_id', null, 'descartes', v_descartes);
end;
$$;

-- ── robô de vínculo ──────────────────────────────────────────────────────────
create or replace function public.fn_robo_vincular_uc_interno(p_uc_id uuid, p_origem text default 'robo')
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
    v_uc consumer_units%rowtype; v_sub subscribers%rowtype; v_usina usinas%rowtype;
    v_esc jsonb; v_ug_tit uuid; v_doc_uc text; v_doc_ug text; v_tt uuid;
    v_assumido boolean := false; v_det jsonb;
begin
    select * into v_uc from consumer_units where id = p_uc_id for update;
    if not found then return jsonb_build_object('ok', false, 'ignorada', true, 'motivo', 'UC não encontrada.'); end if;

    if coalesce(v_uc.tipo_unidade, '') = 'geradora' or v_uc.status::text <> 'em_ativacao'
       or v_uc.usina_id is not null or v_uc.usina_destino_id is not null then
        return jsonb_build_object('ok', false, 'ignorada', true,
            'motivo', 'A UC não está em Aguardando Conexão sem usina.');
    end if;
    if exists (select 1 from uc_transferencias_titularidade
                where uc_id = p_uc_id and status not in ('concluida', 'recusada', 'cancelada')) then
        return jsonb_build_object('ok', false, 'ignorada', true, 'motivo', 'A UC já tem TT em aberto.');
    end if;
    select * into v_sub from subscribers where id = v_uc.subscriber_id;
    if coalesce(v_sub.status::text, '') not in ('contrato_assinado', 'ativo', 'ativo_inadimplente') then
        return jsonb_build_object('ok', false, 'ignorada', true, 'motivo', 'O assinante ainda não assinou o contrato.');
    end if;

    begin
        if v_uc.plano_assinatura_id is null then
            raise exception 'A UC está sem plano de assinatura.';
        end if;

        if v_uc.titular_fatura_id is null then
            update consumer_units set titular_fatura_id = v_uc.subscriber_id where id = v_uc.id;
            v_uc.titular_fatura_id := v_uc.subscriber_id;
            v_assumido := true;
        end if;

        v_esc := fn_escolher_usina_para_uc(p_uc_id);
        if v_esc ->> 'usina_id' is null then
            raise exception 'Nenhuma usina da fila de prioridade tem vaga para a UC.';
        end if;
        select * into v_usina from usinas where id = (v_esc ->> 'usina_id')::uuid;

        select g.titular_fatura_id into v_ug_tit from consumer_units g
         where g.usina_id = v_usina.id and g.tipo_unidade = 'geradora' limit 1;
        select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_uc from subscribers where id = v_uc.titular_fatura_id;
        select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_ug from subscribers where id = v_ug_tit;

        v_det := jsonb_build_object('titular_assumido', v_assumido, 'escolha', v_esc);

        if v_usina.modalidade::text = 'auto_consumo_remoto'
           and v_uc.titular_fatura_id is distinct from v_ug_tit
           and not (v_doc_uc <> '' and v_doc_uc = v_doc_ug) then
            v_tt := fn_iniciar_tt_interno(v_uc.id, v_usina.id);
            perform fn_tt_evento(v_tt, 'robo_vinculo', v_det || jsonb_build_object('origem', p_origem));
            perform fn_robo_vinculo_registrar(v_uc.id, 'tt_iniciada', v_usina.id, v_tt,
                format('TT iniciada para a %s (prioridade %s).', v_usina.name, v_usina.prioridade_vinculo), v_det, p_origem);
            return jsonb_build_object('ok', true, 'acao', 'tt', 'usina', v_usina.name, 'tt_id', v_tt, 'titular_assumido', v_assumido);
        end if;

        -- Vínculo direto: status antes da usina, para o gatilho de vínculo
        -- manter "Lista de Rateio" (senão a usina gerando poria a UC em Ativo).
        update consumer_units set status = 'aguardando_conexao' where id = v_uc.id;
        update consumer_units set usina_id = v_usina.id where id = v_uc.id;
        perform fn_reordenar_prioridade_usina(v_usina.id);
        perform fn_robo_vinculo_registrar(v_uc.id, 'vinculada', v_usina.id, null,
            format('Vinculada à %s (prioridade %s); entra na próxima lista de rateio.', v_usina.name, v_usina.prioridade_vinculo), v_det, p_origem);
        return jsonb_build_object('ok', true, 'acao', 'vinculo', 'usina', v_usina.name, 'titular_assumido', v_assumido);
    exception when others then
        perform fn_robo_vinculo_registrar(v_uc.id, 'pendente', null, null, sqlerrm,
            jsonb_build_object('escolha', v_esc), p_origem);
        return jsonb_build_object('ok', false, 'motivo', sqlerrm);
    end;
end;
$$;

-- UCs do assinante que o robô ainda não tratou com sucesso.
create or replace function public.fn_robo_vincular_assinante(p_subscriber_id uuid, p_origem text default 'assinatura')
returns int language plpgsql security definer set search_path to 'public' as $$
declare v record; n int := 0; r jsonb;
begin
    for v in
        select c.id from consumer_units c
         where c.subscriber_id = p_subscriber_id
           and coalesce(c.tipo_unidade, '') <> 'geradora'
           and c.status::text = 'em_ativacao'
           and c.usina_id is null and c.usina_destino_id is null
           and not exists (select 1 from uc_robo_vinculo rv
                            where rv.uc_id = c.id and rv.situacao in ('tt_iniciada', 'vinculada'))
         order by c.created_at
    loop
        r := fn_robo_vincular_uc_interno(v.id, p_origem);
        if (r ->> 'ok')::boolean then n := n + 1; end if;
    end loop;
    return n;
end;
$$;

-- ── quinzena da lista de rateio ──────────────────────────────────────────────
create or replace function public.fn_rateio_proximo_corte(p_data date default (now() at time zone 'America/Sao_Paulo')::date)
returns date language sql immutable as $$
    select case when extract(day from p_data) <= 16
                then make_date(extract(year from p_data)::int, extract(month from p_data)::int, 16)
                else (date_trunc('month', p_data) + interval '1 month - 1 day')::date end;
$$;

-- Usinas com UC em Lista de Rateio que ainda não está em card Criada/Processando.
create or replace function public.fn_rateio_usinas_em_espera()
returns setof uuid language sql stable security definer set search_path to 'public' as $$
    select distinct c.usina_id
      from consumer_units c
     where c.usina_id is not null
       and c.status::text = 'aguardando_conexao'
       and coalesce(c.tipo_unidade, '') <> 'geradora'
       and not exists (
           select 1 from rateio_lists r, jsonb_array_elements(coalesce(r.ucs_snapshot, '[]'::jsonb)) e
            where r.usina_id = c.usina_id and r.status in ('criada', 'processando')
              and e ->> 'id' = c.id::text);
$$;

create or replace function public.fn_rateio_gerar_espera(p_origem text)
returns int language plpgsql security definer set search_path to 'public' as $$
declare u uuid; n int := 0; v_card uuid;
begin
    for u in select * from fn_rateio_usinas_em_espera() loop
        v_card := fn_gerar_lista_rateio_interno(u, p_origem);
        if v_card is not null then n := n + 1; end if;
    end loop;
    return n;
end;
$$;

-- pg_cron diário nos dias 16 e 28–31; só age no dia 16 e no último dia do mês.
create or replace function public.fn_rateio_corte_quinzena()
returns int language plpgsql security definer set search_path to 'public' as $$
declare v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; n int;
begin
    if v_hoje <> fn_rateio_proximo_corte(v_hoje) then return 0; end if;
    n := fn_rateio_gerar_espera('quinzena');
    insert into robo_execucoes (robo, aplicou, processados, sucesso, detalhe, concluido_em)
    values ('rateio-quinzena', true, n, n, jsonb_build_object('corte', v_hoje), now());
    return n;
end;
$$;

-- Card criado/renovado liga as TTs concluídas cujas UCs entraram nele.
create or replace function public.fn_trg_rateio_liga_tts()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v record;
begin
    for v in
        update uc_transferencias_titularidade t
           set rateio_list_id = new.id
         where t.status = 'concluida' and t.rateio_list_id is null
           and exists (select 1 from jsonb_array_elements(coalesce(new.ucs_snapshot, '[]'::jsonb)) e
                        where e ->> 'id' = t.uc_id::text)
        returning t.id
    loop
        perform fn_tt_evento(v.id, 'lista_rateio', jsonb_build_object('rateio_id', new.id, 'origem', new.origem));
    end loop;
    return null;
end;
$$;

drop trigger if exists trg_rateio_liga_tts on public.rateio_lists;
create trigger trg_rateio_liga_tts
    after insert or update of ucs_snapshot on public.rateio_lists
    for each row execute function public.fn_trg_rateio_liga_tts();

-- ── fn_concluir_tt: a UC espera o corte da quinzena ──────────────────────────
create or replace function public.fn_concluir_tt(p_tt_id uuid, p_numero_uc_novo text default null::text, p_data date default current_date)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
    r          uc_transferencias_titularidade%rowtype;
    v_uc       consumer_units%rowtype;
    v_novo     text := nullif(btrim(coalesce(p_numero_uc_novo, '')), '');
    v_sombra   uuid;
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;

    select * into r from uc_transferencias_titularidade where id = p_tt_id for update;
    if not found then raise exception 'TT nao encontrada.'; end if;
    if r.status in ('concluida','recusada','cancelada') then
        raise exception 'TT ja encerrada (%).', r.status;
    end if;

    select * into v_uc from consumer_units where id = r.uc_id for update;
    if v_uc.usina_id is not null then
        raise exception 'A UC ja esta vinculada a uma usina; a TT nao pode concluir.';
    end if;

    insert into consumer_units
        (subscriber_id, numero_uc, titular_fatura_id, titular_conta, concessionaria,
         tipo_ligacao, tipo_unidade, address, dia_vencimento, dia_leitura,
         plano_assinatura_id, status, franquia, data_desligamento, desligamento_origem,
         acompanhar_conta_ate, usina_id)
    values
        (v_uc.subscriber_id, r.numero_uc_origem, r.cedente_id, v_uc.titular_conta, v_uc.concessionaria,
         v_uc.tipo_ligacao, v_uc.tipo_unidade, v_uc.address, v_uc.dia_vencimento, v_uc.dia_leitura,
         v_uc.plano_assinatura_id, 'desligado_por_tt', 0, p_data, 'concessionaria',
         p_data + 90, null)
    returning id into v_sombra;

    -- titular_conta ("Identificação na Fatura" da B2W) fica como estava; muda só o titular.
    update consumer_units
       set numero_uc               = coalesce(v_novo, numero_uc),
           titular_fatura_id       = r.cessionario_id,
           numero_uc_anterior      = r.numero_uc_origem,
           titular_anterior_id     = r.cedente_id,
           data_troca_titularidade = p_data,
           status                  = 'aguardando_conexao'
     where id = v_uc.id;

    update consumer_units
       set usina_id = r.usina_destino_id, usina_destino_id = null
     where id = v_uc.id;

    perform fn_reordenar_prioridade_usina(r.usina_destino_id);

    update uc_transferencias_titularidade
       set status = 'concluida', numero_uc_destino = coalesce(v_novo, v_uc.numero_uc),
           data_conclusao = p_data, concluida_em = now(), atualizado_em = now(), erro = null
     where id = r.id;

    perform fn_tt_evento(r.id, 'concluida', jsonb_build_object(
        'numero_uc_origem', r.numero_uc_origem,
        'numero_uc_destino', coalesce(v_novo, v_uc.numero_uc),
        'uc_sombra_id', v_sombra));

    -- Desde 18/12/2026 a lista de rateio sai por quinzena (fn_rateio_corte_quinzena),
    -- juntando todas as UCs do período num card só por usina.
    perform fn_tt_evento(r.id, 'aguarda_quinzena', jsonb_build_object(
        'corte', fn_rateio_proximo_corte((now() at time zone 'America/Sao_Paulo')::date)));

    return v_sombra;
end;
$function$;

-- ── permissões (parte A) ─────────────────────────────────────────────────────
revoke execute on function public.fn_iniciar_tt_interno(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.fn_robo_vincular_uc_interno(uuid, text) from public, anon, authenticated;
revoke execute on function public.fn_robo_vincular_assinante(uuid, text) from public, anon, authenticated;
revoke execute on function public.fn_robo_vinculo_registrar(uuid, text, uuid, uuid, text, jsonb, text) from public, anon, authenticated;
revoke execute on function public.fn_rateio_gerar_espera(text) from public, anon, authenticated;
revoke execute on function public.fn_rateio_corte_quinzena() from public, anon, authenticated;
revoke execute on function public.fn_escolher_usina_para_uc(uuid) from public, anon;
revoke execute on function public.fn_usina_meses_overbook(uuid, uuid) from public, anon;
revoke execute on function public.fn_rateio_usinas_em_espera() from public, anon;
grant execute on function public.fn_escolher_usina_para_uc(uuid) to authenticated;
grant execute on function public.fn_usina_meses_overbook(uuid, uuid) to authenticated;
grant execute on function public.fn_rateio_usinas_em_espera() to authenticated;
grant execute on function public.fn_rateio_proximo_corte(date) to authenticated;
