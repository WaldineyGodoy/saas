-- Lista de Rateio visível enquanto espera o corte, e nova tentativa automática
-- de TT barrada por dia de faturamento (dono, 18/12/2026).

alter table rateio_lists add column if not exists data_corte date;
alter table rateio_lists add column if not exists liberada_em timestamptz;
comment on column rateio_lists.data_corte is 'Card "criada" acumulando UCs até esta data (lista por quinzena).';
comment on column rateio_lists.liberada_em is 'Quando o card deixou de esperar o corte (cron da quinzena ou "Processar lista agora").';

-- Card novo (menos o manual) nasce esperando o corte; o manual libera o que existir.
do $patch$
declare d text; n text;
begin
    d := pg_get_functiondef('public.fn_gerar_lista_rateio_interno(uuid,text)'::regprocedure);
    n := replace(d, $a$rateio_type, status, status_dates, origem)$a$,
                    $b$rateio_type, status, status_dates, origem, data_corte)$b$);
    n := replace(n, $a$'criada', jsonb_build_object('criada_at', now()), p_origem)$a$,
                    $b$'criada', jsonb_build_object('criada_at', now()), p_origem,
             case when p_origem = 'manual' then null
                  else fn_rateio_proximo_corte((now() at time zone 'America/Sao_Paulo')::date) end)$b$);
    n := replace(n, $a$               updated_at = now()
         where id = v_card_id;$a$,
                    $b$               liberada_em = case when p_origem = 'manual' then now() else liberada_em end,
               updated_at = now()
         where id = v_card_id;$b$);
    if (length(n) - length(replace(n, 'data_corte', ''))) = 0 or position('liberada_em = case' in n) = 0 then
        raise exception 'patch de fn_gerar_lista_rateio_interno nao aplicou';
    end if;
    execute n;

    -- TT concluída entra na hora no card "criada" da usina.
    d := pg_get_functiondef((select oid from pg_proc where proname = 'fn_concluir_tt' and pronamespace = 'public'::regnamespace));
    n := regexp_replace(d, $a$(perform fn_tt_evento\(r\.id, 'aguarda_quinzena'[^;]*;)$a$,
                        $b$\1
    perform fn_gerar_lista_rateio_interno(r.usina_destino_id, 'quinzena');$b$);
    if n = d then raise exception 'patch de fn_concluir_tt nao aplicou'; end if;
    execute n;

    d := pg_get_functiondef('public.fn_robo_vincular_uc_interno(uuid,text)'::regprocedure);
    n := replace(d, $a$perform fn_reordenar_prioridade_usina(v_usina.id);$a$,
                    $b$perform fn_reordenar_prioridade_usina(v_usina.id);
        perform fn_gerar_lista_rateio_interno(v_usina.id, 'quinzena');$b$);
    if n = d then raise exception 'patch do robo nao aplicou'; end if;
    execute n;
end $patch$;

create or replace function fn_rateio_liberar(p_ate date)
returns integer language plpgsql security definer set search_path = public as $$
declare n int;
begin
    update rateio_lists set liberada_em = now(), updated_at = now()
     where status = 'criada' and data_corte is not null and liberada_em is null
       and (p_ate is null or data_corte <= p_ate);
    get diagnostics n = row_count;
    return n;
end $$;
revoke execute on function fn_rateio_liberar(date) from public, anon, authenticated;

create or replace function fn_rateio_corte_quinzena()
returns integer language plpgsql security definer set search_path = public as $$
declare v_hoje date := (now() at time zone 'America/Sao_Paulo')::date; n int; l int;
begin
    if v_hoje <> fn_rateio_proximo_corte(v_hoje) then return 0; end if;
    n := fn_rateio_gerar_espera('quinzena');
    l := fn_rateio_liberar(v_hoje);
    insert into robo_execucoes (robo, aplicou, processados, sucesso, detalhe, concluido_em)
    values ('rateio-quinzena', true, l, l, jsonb_build_object('corte', v_hoje, 'cards_novos', n), now());
    return l;
end $$;

create or replace function fn_rateio_processar_agora()
returns integer language plpgsql security definer set search_path = public as $$
declare n int;
begin
    if not fn_rateio_autorizado() then raise exception 'Sem permissao.'; end if;
    n := fn_rateio_liberar(null);
    return n + fn_rateio_gerar_espera('manual');
end $$;

-- TT parada em "dia de faturamento" volta à fila sozinha na data que o portal deu.
-- Débito continua só com pedido de pessoa (decisão de 12/10/2026).
create or replace function fn_tt_retentar_agendadas(p_hoje date default (now() at time zone 'America/Sao_Paulo')::date)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
    for r in
        select id, erro, to_date(substring(erro from 'a partir de (\d{2}/\d{2}/\d{4})'), 'DD/MM/YYYY') as quando
          from uc_transferencias_titularidade
         where status = 'erro' and erro ~ 'dia de faturamento.*a partir de \d{2}/\d{2}/\d{4}'
         for update
    loop
        if r.quando > p_hoje then continue; end if;
        update uc_transferencias_titularidade set status = 'a_iniciar', erro = null, atualizado_em = now() where id = r.id;
        perform fn_tt_evento(r.id, 'nova_tentativa', jsonb_build_object('automatica', true, 'motivo_anterior', r.erro));
        n := n + 1;
    end loop;
    if n > 0 then
        insert into robo_execucoes (robo, aplicou, processados, sucesso, detalhe, concluido_em)
        values ('tt-retentativa', true, n, n, jsonb_build_object('dia', p_hoje), now());
    end if;
    return n;
end $$;
revoke execute on function fn_tt_retentar_agendadas(date) from public, anon, authenticated;

select cron.schedule('tt-retentativa-agendada', '0 11 * * *', $$select public.fn_tt_retentar_agendadas()$$);
