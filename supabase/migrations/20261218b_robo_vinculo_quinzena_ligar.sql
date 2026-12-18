-- Robô de vínculo + quinzena da lista de rateio, parte B (18/12/2026): liga o
-- que a parte A (20261218a) deixou pronto: gatilho na assinatura, varredura
-- diária, botões e os pg_cron robo-vinculo e rateio-quinzena.
--
-- Ajuste da escolha (teste de 18/12): usina de autoconsumo remoto com conta de
-- energia em atraso no CRM (fn_tt_contas_em_atraso: UG, usina ou a própria UC)
-- barra a TT; o robô pula para a próxima prioridade e registra o motivo.

create or replace function public.fn_escolher_usina_para_uc(p_uc_id uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
    v_uc consumer_units%rowtype; u record; v_ug consumer_units%rowtype;
    v_n int; v_descartes jsonb := '[]'::jsonb; v_doc_uc text; v_doc_ug text;
    v_atraso int; v_lista text;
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
        if u.modalidade::text = 'auto_consumo_remoto' and not (v_doc_uc <> '' and v_doc_uc = v_doc_ug) then
            if exists (select 1 from uc_transferencias_titularidade t
                        where t.usina_destino_id = u.id and t.status = 'bloqueada_por_debito') then
                v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name,
                    'motivo', 'TT barrada por débito do titular da UG; fica fora da fila até a quitação'));
                continue;
            end if;
            select count(*), string_agg(format('UC %s %s', a.uc_numero, to_char(a.mes_referencia, 'MM/YYYY')), ', ' order by a.vencimento)
              into v_atraso, v_lista
              from fn_tt_contas_em_atraso(p_uc_id, u.id) a;
            if v_atraso > 0 then
                v_descartes := v_descartes || jsonb_build_array(jsonb_build_object('usina', u.name,
                    'motivo', format('%s conta(s) de energia em atraso no CRM (%s)', v_atraso, v_lista)));
                continue;
            end if;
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

-- Botão "Vincular automaticamente" no modal da UC.
create or replace function public.fn_robo_vincular_uc(p_uc_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    return fn_robo_vincular_uc_interno(p_uc_id, 'manual');
end;
$$;

-- Varredura diária: tentativas que ficaram pendentes + UCs novas (cadastradas a
-- partir de hoje) de quem já assinou. UCs antigas sem registro não são tocadas.
create or replace function public.fn_robo_vincular_pendentes()
returns int language plpgsql security definer set search_path to 'public' as $$
declare v record; n int := 0; t int := 0; r jsonb;
begin
    for v in
        select c.id from consumer_units c
          join subscribers s on s.id = c.subscriber_id
          left join uc_robo_vinculo rv on rv.uc_id = c.id
         where coalesce(c.tipo_unidade, '') <> 'geradora'
           and c.status::text = 'em_ativacao'
           and c.usina_id is null and c.usina_destino_id is null
           and s.status::text in ('contrato_assinado', 'ativo', 'ativo_inadimplente')
           and (rv.situacao = 'pendente' or (rv.uc_id is null and c.created_at >= timestamptz '2026-12-18 00:00-03'))
         order by c.created_at
    loop
        t := t + 1;
        r := fn_robo_vincular_uc_interno(v.id, 'varredura');
        if (r ->> 'ok')::boolean then n := n + 1; end if;
    end loop;
    insert into robo_execucoes (robo, aplicou, processados, sucesso, falha, detalhe, concluido_em)
    values ('robo-vinculo', true, t, n, t - n, jsonb_build_object('origem', 'pg_cron'), now());
    return n;
end;
$$;

-- Gatilho: assinante virou Contrato Assinado.
create or replace function public.fn_trg_robo_vinculo_assinante()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
    begin
        perform fn_robo_vincular_assinante(new.id, 'assinatura');
    exception when others then
        raise warning 'robo de vinculo falhou para o assinante % (%): a varredura diaria tenta de novo.', new.id, sqlerrm;
    end;
    return null;
end;
$$;

drop trigger if exists trg_robo_vinculo_assinante on public.subscribers;
create trigger trg_robo_vinculo_assinante
    after update of status on public.subscribers
    for each row
    when (new.status::text = 'contrato_assinado' and old.status is distinct from new.status)
    execute function public.fn_trg_robo_vinculo_assinante();

-- Botão "Processar lista agora": antecipa o corte para todas as usinas.
create or replace function public.fn_rateio_processar_agora()
returns int language plpgsql security definer set search_path to 'public' as $$
begin
    if not fn_rateio_autorizado() then raise exception 'Sem permissao.'; end if;
    return fn_rateio_gerar_espera('manual');
end;
$$;

-- ── permissões ───────────────────────────────────────────────────────────────
revoke execute on function public.fn_robo_vincular_pendentes() from public, anon, authenticated;
revoke execute on function public.fn_robo_vincular_uc(uuid) from public, anon;
revoke execute on function public.fn_rateio_processar_agora() from public, anon;
grant execute on function public.fn_robo_vincular_uc(uuid) to authenticated;
grant execute on function public.fn_rateio_processar_agora() to authenticated;

-- ── agendamentos ─────────────────────────────────────────────────────────────
select cron.unschedule(jobid) from cron.job where jobname in ('robo-vinculo', 'rateio-quinzena');
select cron.schedule('robo-vinculo', '30 11 * * *', $$ select public.fn_robo_vincular_pendentes() $$);
select cron.schedule('rateio-quinzena', '0 12 16,28,29,30,31 * *', $$ select public.fn_rateio_corte_quinzena() $$);
