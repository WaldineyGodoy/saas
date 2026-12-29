-- Conversa atendida pela Clara (Assinantes) nao recebe retomada automatica de lead.
-- As retomadas por silencio escolhem o contato pela etiqueta de funil (bel, bia:inicio...),
-- e a etiqueta continua no contato depois que a Clara assume a conversa.
-- A inscricao nasce cancelada (em vez de recusada) para a varredura nao tentar de novo a cada minuto.

create or replace function ponte_deskcomm.fn_conversa_da_clara(p_agente uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (select 1 from public.ai_agents a where a.id = p_agente and a.name = 'Clara · Assinantes');
$$;

create or replace function ponte_deskcomm.fn_retomada_fora_da_clara()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.status in ('active', 'waiting_reply')
       and exists (select 1 from public.conversations c
                    where c.id = new.conversation_id and ponte_deskcomm.fn_conversa_da_clara(c.active_ai_agent_id))
       and exists (select 1 from public.followup_flow_pointers p
                    where p.id = new.pointer_id and p.trigger_config ->> 'kind' = 'silence') then
        new.status := 'cancelled';
        new.cancel_reason := 'Conversa com a Clara: sem retomada de lead';
        new.next_eval_at := null;
        new.completed_at := now();
    end if;
    return new;
end $$;

-- Retomada que ja estava em andamento quando a Clara assume.
create or replace function ponte_deskcomm.fn_clara_assume_encerra_retomada()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if ponte_deskcomm.fn_conversa_da_clara(new.active_ai_agent_id) then
        update public.followup_enrollments e
           set status = 'cancelled', cancel_reason = 'Conversa com a Clara: sem retomada de lead',
               next_eval_at = null, claimed_until = null, completed_at = now(), updated_at = now()
         where e.conversation_id = new.id
           and e.status in ('active', 'waiting_reply', 'paused_handoff', 'paused_manual')
           and exists (select 1 from public.followup_flow_pointers p
                        where p.id = e.pointer_id and p.trigger_config ->> 'kind' = 'silence');
    end if;
    return null;
exception when others then
    -- Nunca derruba a atualizacao da conversa.
    insert into ponte_deskcomm.erros (onde, ref_id, sqlstate, mensagem)
    values ('fn_clara_assume_encerra_retomada', new.id, sqlstate, sqlerrm);
    return null;
end $$;

revoke all on function ponte_deskcomm.fn_conversa_da_clara(uuid) from public;
revoke all on function ponte_deskcomm.fn_retomada_fora_da_clara() from public;
revoke all on function ponte_deskcomm.fn_clara_assume_encerra_retomada() from public;

drop trigger if exists trg_ponte_retomada_fora_da_clara on public.followup_enrollments;
create trigger trg_ponte_retomada_fora_da_clara
    before insert on public.followup_enrollments
    for each row execute function ponte_deskcomm.fn_retomada_fora_da_clara();

drop trigger if exists trg_ponte_clara_assume_encerra_retomada on public.conversations;
create trigger trg_ponte_clara_assume_encerra_retomada
    after update of active_ai_agent_id on public.conversations
    for each row when (new.active_ai_agent_id is distinct from old.active_ai_agent_id)
    execute function ponte_deskcomm.fn_clara_assume_encerra_retomada();
