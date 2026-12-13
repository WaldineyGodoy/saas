-- Completa a lista do vigia (20261213a) com as outras 11 funções que as migrações
-- já liberavam ao anon e que caíram juntas. Todas só leem dados.
-- Aplicada em produção em 13/12/2026 com autorização do dono.

create or replace function public.fn_garantir_acesso_publico()
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
    c_funcoes constant text[] := array[
        -- robô saj-monitor (confere MONITOR_TOKEN por dentro)
        'public.fn_monitor_registrar(text,text,jsonb)',
        -- site e adesão pública
        'public.fn_registrar_lead_publico(jsonb,text,text)',
        'public.fn_criar_assinante_publico(text,text,text,text,text,text,text,text,text,text,text,text,text,uuid,jsonb,integer,text,text,text,text)',
        'public.fn_lead_adesao(uuid)',
        'public.fn_onboarding_estado(uuid)',
        'public.fn_desconto_plano_vigente(text)',
        'public.fn_desconto_assinante_municipio(text,text)',
        -- link de indicação e link do Líder
        'public.fn_indicador_publico(text)',
        'public.fn_lider_publico(text)',
        'public.fn_lider_valido(uuid)',
        -- recarga e eletropostos
        'public.fn_recarga_publica(uuid)',
        'public.fn_recarga_status(uuid)',
        'public.fn_eletroposto_publico(uuid)',
        'public.fn_eletropostos_publicos()',
        -- usadas dentro das policies de RLS (visitante recebe false)
        'public.fn_papel_interno()',
        'public.fn_eh_admin()',
        'public.check_user_is_admin(uuid)'
    ];
    v_sig text;
    v_oid regprocedure;
    v_n integer := 0;
begin
    foreach v_sig in array c_funcoes loop
        v_oid := to_regprocedure(v_sig);
        if v_oid is null then
            raise warning 'acesso publico: % nao existe (assinatura mudou?)', v_sig;
            continue;
        end if;
        if not has_function_privilege('anon', v_oid, 'EXECUTE') then
            execute format('grant execute on function %s to anon', v_oid);
            insert into acesso_publico_reparos (funcao) values (v_oid::text);
            v_n := v_n + 1;
        end if;
    end loop;
    return v_n;
end $$;

revoke all on function public.fn_garantir_acesso_publico() from public, anon, authenticated;

select public.fn_garantir_acesso_publico();
