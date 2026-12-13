-- Devolve e vigia o EXECUTE do anon nas funções que dependem dele.
--
-- O EXECUTE do anon já caiu ao menos três vezes por fora das migrações deste
-- repositório (07/11, 13/11 e 08/12/2026). Em 08/12 a queda coincidiu com a
-- aplicação do esquema do Deskcomm neste mesmo banco. Cada queda para, em
-- silêncio, o robô saj-monitor e o cadastro de lead / adesão do site.
--
-- fn_garantir_acesso_publico roda a cada 5 min, devolve o que faltar e anota em
-- acesso_publico_reparos. A lista é fixa no código: para incluir ou TIRAR uma
-- função do acesso anônimo, altere a lista (só revogar não basta, o vigia devolve).

create table if not exists public.acesso_publico_reparos (
    id bigint generated always as identity primary key,
    reparado_em timestamptz not null default now(),
    funcao text not null
);
alter table public.acesso_publico_reparos enable row level security;
revoke all on public.acesso_publico_reparos from public, anon, authenticated;
comment on table public.acesso_publico_reparos is
  'Cada linha é uma vez em que o anon tinha perdido o EXECUTE e o vigia devolveu.';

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
        'public.fn_desconto_plano_vigente(text)'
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

select cron.schedule('vigia-acesso-publico', '*/5 * * * *', 'select public.fn_garantir_acesso_publico()');
