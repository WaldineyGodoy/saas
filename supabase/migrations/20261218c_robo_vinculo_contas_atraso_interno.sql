-- Robô de vínculo (18/12/2026): fn_tt_contas_em_atraso exige usuário autorizado
-- (fn_tt_autorizado). Chamado pelo robô a partir do pg_cron (sem JWT) ou de um
-- gatilho disparado por quem não é da equipe, devolvia "Sem permissao." e a UC
-- ficava pendente por engano. O corpo vai para uma versão interna, sem portão;
-- a pública continua com o portão. O robô e fn_iniciar_tt_interno usam a interna.

create or replace function public.fn_tt_contas_em_atraso_interno(p_uc_id uuid, p_usina_id uuid)
 returns table(origem text, uc_numero text, titular text, mes_referencia date, vencimento date, valor numeric, status text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_tit_uc uuid; v_tit_ug uuid; v_doc_uc text; v_doc_ug text;
begin
    select titular_fatura_id into v_tit_uc from consumer_units where id = p_uc_id;
    select titular_fatura_id into v_tit_ug from consumer_units where usina_id = p_usina_id and tipo_unidade = 'geradora' limit 1;
    select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_uc from subscribers where id = v_tit_uc;
    select regexp_replace(coalesce(cpf_cnpj, ''), '\D', '', 'g') into v_doc_ug from subscribers where id = v_tit_ug;
    return query
    select case when u.id = p_uc_id then 'UC da troca' when u.usina_id = p_usina_id then 'Usina' else 'Titular' end,
           u.numero_uc::text, s.name::text, i.mes_referencia::date, i.vencimento_concessionaria::date, i.valor_concessionaria::numeric, i.energy_bill_status::text
      from invoices i join consumer_units u on u.id = i.uc_id left join subscribers s on s.id = u.titular_fatura_id
     where ( u.id = p_uc_id or u.usina_id = p_usina_id
           or (u.titular_fatura_id is not null and u.titular_fatura_id in (v_tit_uc, v_tit_ug))
           or (v_doc_ug <> '' and regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g') = v_doc_ug)
           or (v_doc_uc <> '' and regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g') = v_doc_uc) )
       and ( i.energy_bill_status in ('inconsistente', 'contestada', 'atrasada', 'atrasado')
           or (i.energy_bill_status = 'a_vencer' and i.vencimento_concessionaria < current_date) )
     order by i.vencimento_concessionaria, u.numero_uc;
end;
$function$;

create or replace function public.fn_tt_contas_em_atraso(p_uc_id uuid, p_usina_id uuid)
 returns table(origem text, uc_numero text, titular text, mes_referencia date, vencimento date, valor numeric, status text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    return query select * from fn_tt_contas_em_atraso_interno(p_uc_id, p_usina_id);
end;
$function$;

revoke execute on function public.fn_tt_contas_em_atraso_interno(uuid, uuid) from public, anon, authenticated;

-- Troca a chamada nas duas funções do robô (mesmo corpo, só o nome chamado muda).
do $$
declare f oid; d text;
begin
    for f in select p.oid from pg_proc p
              where p.pronamespace = 'public'::regnamespace
                and p.proname in ('fn_iniciar_tt_interno', 'fn_escolher_usina_para_uc')
    loop
        d := pg_get_functiondef(f);
        d := replace(d, 'fn_tt_contas_em_atraso(', 'fn_tt_contas_em_atraso_interno(');
        execute d;
    end loop;
end;
$$;

-- A UC do Ramid ficou "pendente" com "Sem permissao." no 1º teste real: limpa
-- para a próxima tentativa registrar o motivo verdadeiro.
update public.uc_robo_vinculo set motivo = 'Aguardando nova tentativa.' where motivo = 'Sem permissao.';
