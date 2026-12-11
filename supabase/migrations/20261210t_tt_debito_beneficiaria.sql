-- TT suspensa por débito na UC cedente (a beneficiária) — regra do dono, 10/12/2026.
--
-- Visto em 09/12/2026 (UCs 126376203246 e 66126503278 → UFV José Viana): no passo
-- 2 de 8, depois de Pesquisar, o portal da Neoenergia abre "A Unidade Consumidora
-- possui débito no valor total de R$ X" e pede "Reconheço o débito ... e assumo
-- regularizar" ou "Não reconheço ... e não desejo assumir". É débito da UC que sai
-- (cedente), não do titular da UG — o caso de 'bloqueada_por_debito'.
--
-- Regra: o cessionário NÃO reconhece a dívida da cedente. A TT fica suspensa no
-- status próprio 'debito_beneficiaria' ("Débito na Beneficiária") e o valor vai
-- para o histórico (evento 'debito_beneficiaria'). Só uma pessoa a retoma, pelo
-- "Tentar de novo" do painel, depois que a cedente quitar.

alter table public.uc_transferencias_titularidade
    drop constraint if exists uc_transferencias_titularidade_status_check;
alter table public.uc_transferencias_titularidade
    add constraint uc_transferencias_titularidade_status_check
    check (status = any (array['a_iniciar', 'em_execucao', 'bloqueada_por_debito', 'debito_beneficiaria',
                               'protocolada', 'em_analise', 'concluida', 'recusada', 'cancelada', 'erro']));

create or replace function public.fn_tt_registrar_debito_beneficiaria(p_tt_id uuid, p_valor numeric, p_detalhe text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    -- 'erro' entra também: corrige as TTs que o robô antigo deixou em erro
    -- por não reconhecer o aviso.
    update uc_transferencias_titularidade
       set status = 'debito_beneficiaria', debito_valor = p_valor, debito_detalhe = p_detalhe,
           debito_reportado_em = now(), erro = null, atualizado_em = now()
     where id = p_tt_id and status in ('a_iniciar', 'em_execucao', 'erro');
    if not found then raise exception 'TT nao esta em um estado que aceite reportar debito na beneficiaria.'; end if;
    perform fn_tt_evento(p_tt_id, 'debito_beneficiaria', jsonb_build_object('valor', p_valor, 'detalhe', p_detalhe));
end;
$$;

revoke all on function public.fn_tt_registrar_debito_beneficiaria(uuid, numeric, text) from public, anon;
grant execute on function public.fn_tt_registrar_debito_beneficiaria(uuid, numeric, text) to authenticated, service_role;

-- "Tentar de novo" passa a valer também para o débito na beneficiária.
create or replace function public.fn_tt_retentar(p_tt_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_status text; v_quitacao boolean;
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    select status into v_status from uc_transferencias_titularidade where id = p_tt_id for update;
    if v_status is null then raise exception 'TT nao encontrada.'; end if;
    if v_status not in ('bloqueada_por_debito', 'debito_beneficiaria', 'erro') then
        raise exception 'Nova tentativa so vale para TT bloqueada por debito ou com erro (esta esta %).', v_status;
    end if;
    v_quitacao := v_status in ('bloqueada_por_debito', 'debito_beneficiaria');
    update uc_transferencias_titularidade
       set status = 'a_iniciar',
           quitacao_informada_em = case when v_quitacao then now() else quitacao_informada_em end,
           quitacao_informada_por = case when v_quitacao then auth.uid() else quitacao_informada_por end,
           erro = null, atualizado_em = now()
     where id = p_tt_id;
    perform fn_tt_evento(p_tt_id,
        case v_status when 'bloqueada_por_debito' then 'quitacao_informada'
                      when 'debito_beneficiaria' then 'quitacao_beneficiaria_informada'
                      else 'nova_tentativa' end);
end;
$$;
