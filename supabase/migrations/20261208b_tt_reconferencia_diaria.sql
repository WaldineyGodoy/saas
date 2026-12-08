-- Reconferência diária das TTs protocoladas.
--
-- Em 07/12/2026 o robô protocolou duas TTs da UFV Bom Jesus II, mas logo
-- depois do envio a UC ainda não aparecia na lista da UG: gravou só
-- 'protocolada' e ninguém voltou a conferir. O dono conferiu no portal à mão.
--
-- Agora: uma vez por dia, se houver TT 'protocolada' ou 'em_analise', o banco
-- dispara o workflow da TT; o robô (tt_filler.js --reconferir) entra com a
-- credencial da UG e só LÊ a lista de UCs. Achou a UC -> fn_concluir_tt.
-- Não achou -> fn_tt_registrar_reconferencia, que anota a tentativa e, passado
-- o prazo, abre um alerta para conferência humana. Nenhum clique de envio.

alter table public.uc_transferencias_titularidade
    add column if not exists reconferida_em timestamptz,
    add column if not exists reconferencias integer not null default 0,
    add column if not exists reconferencia_alerta_em timestamptz,
    add column if not exists reconferencia_alerta text;

comment on column public.uc_transferencias_titularidade.reconferida_em is
    'Última vez que o robô procurou a UC na lista da UG depois do protocolo.';
comment on column public.uc_transferencias_titularidade.reconferencia_alerta_em is
    'Quando a reconferência pediu conferência humana (prazo vencido ou número antigo).';

-- ------------------------------------------------------------------ registro
-- p_motivo: 'nao_consta' (procurou e não achou), 'numero_antigo' (número de
-- 9-10 dígitos muda na TT; depois do envio não há como achar o novo sozinho)
-- ou 'erro' (login/portal falhou; p_detalhe traz a mensagem).
create or replace function public.fn_tt_registrar_reconferencia(
    p_tt_id      uuid,
    p_motivo     text,
    p_detalhe    text default null,
    p_prazo_dias integer default 15
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    r        uc_transferencias_titularidade%rowtype;
    v_alerta text;
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    if p_motivo not in ('nao_consta', 'numero_antigo', 'erro') then
        raise exception 'Motivo de reconferencia invalido: %.', p_motivo;
    end if;

    select * into r from uc_transferencias_titularidade where id = p_tt_id for update;
    if not found or r.status not in ('protocolada', 'em_analise') then
        return;   -- já concluída/encerrada por outra via: nada a anotar
    end if;

    update uc_transferencias_titularidade
       set reconferida_em = now(), reconferencias = reconferencias + 1
     where id = p_tt_id;

    if p_motivo = 'numero_antigo' then
        v_alerta := 'Numero antigo (9-10 digitos) muda na TT: o robo nao consegue achar o numero novo depois do envio. Confira no portal e use "Registrar conclusao" com o numero novo.';
    elsif coalesce(r.solicitada_em, r.atualizado_em) < now() - make_interval(days => p_prazo_dias) then
        v_alerta := format('A UC nao apareceu na lista da UG em %s dias desde o protocolo %s. Confira no portal: concluida (Registrar conclusao) ou recusada (Registrar recusa).',
                           p_prazo_dias, coalesce(r.protocolo, '-'));
    end if;

    if p_motivo = 'erro' then
        perform fn_tt_evento(p_tt_id, 'reconferencia_erro', jsonb_build_object('erro', left(coalesce(p_detalhe, ''), 500)));
    end if;

    if v_alerta is not null and r.reconferencia_alerta_em is null then
        update uc_transferencias_titularidade
           set reconferencia_alerta_em = now(), reconferencia_alerta = v_alerta
         where id = p_tt_id;
        perform fn_tt_evento(p_tt_id, 'reconferencia_alerta', jsonb_build_object('motivo', p_motivo, 'alerta', v_alerta));
    end if;
end;
$$;

revoke all on function public.fn_tt_registrar_reconferencia(uuid, text, text, integer) from public, anon;
grant execute on function public.fn_tt_registrar_reconferencia(uuid, text, text, integer) to authenticated, service_role;

-- ------------------------------------------------------------------ disparo diário
create or replace function public.fn_tt_reconferir_disparo()
returns bigint
language plpgsql
security definer
set search_path = public
as $fn$
begin
    if exists (select 1 from uc_transferencias_titularidade
                where status in ('protocolada', 'em_analise')) then
        return public.fn_disparar_tt('reconferencia diaria');
    end if;
    return null;
end;
$fn$;

revoke execute on function public.fn_tt_reconferir_disparo() from public, anon, authenticated;

select cron.unschedule('tt-reconferir')
where exists (select 1 from cron.job where jobname = 'tt-reconferir');

-- 11:40 UTC = 08:40 em Brasília, horário comercial do portal.
select cron.schedule(
    'tt-reconferir',
    '40 11 * * *',
    $cron$ select public.fn_tt_reconferir_disparo() $cron$
);
