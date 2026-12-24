-- Pix Automático: sem lembrete de pagamento para quem está no débito, e QR Code
-- cancelado quando a fatura é paga de outro jeito.

-- Vale enquanto o débito está de pé, inclusive entre uma tentativa e outra. O
-- aviso 'falhou' marca o fim: dali em diante a cobrança volta ao normal.
create or replace function public.fn_fatura_em_debito_automatico(p_invoice uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
    select exists (
        select 1 from public.invoices i
          join public.vw_pix_automatico_debitos d on d.consolidated_invoice_id = i.consolidated_invoice_id
         where i.id = p_invoice and i.status::text in ('a_vencer', 'atrasado')
           and not exists (select 1 from public.pix_automatico_avisos v
                            where v.troca_id = d.troca_id and v.chave = 'falhou'));
$$;

-- A trava fica na entrada da fila de mensagens, e não nas funções que montam os
-- lembretes: elas são compartilhadas por seis tabelas.
create or replace function public.fn_lembrete_ignora_debito()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
    if public.fn_fatura_em_debito_automatico(new.entity_id) then return null; end if;
    return new;
end $$;
drop trigger if exists tr_lembrete_ignora_debito on public.notification_logs;
create trigger tr_lembrete_ignora_debito before insert on public.notification_logs
    for each row when (new.entity_type = 'invoice' and new.trigger_id is not null)
    execute function public.fn_lembrete_ignora_debito();

-- QR ainda não pago de fatura que já foi quitada ou cancelada.
create or replace function public.fn_pix_automatico_qrs_quitados(p_consolidada uuid default null)
returns table (id uuid, asaas_authorization_id text, conciliacao_id text)
language sql stable security definer set search_path = public, pg_temp
as $$
    select a.id, a.asaas_authorization_id, a.conciliacao_id
      from public.pix_automatico_autorizacoes a
      join public.consolidated_invoices c on c.id = a.consolidated_invoice_id
     where a.ambiente = 'production' and a.status = 'CREATED' and a.primeira_paga_em is null
       and a.conciliacao_id is not null
       and c.status in ('paid', 'canceled', 'cancelled')
       and (p_consolidada is null or c.id = p_consolidada);
$$;

do $$ declare f text; begin
    foreach f in array array['fn_fatura_em_debito_automatico(uuid)', 'fn_lembrete_ignora_debito()',
                             'fn_pix_automatico_qrs_quitados(uuid)'] loop
        execute format('revoke all on function public.%s from public, anon, authenticated', f);
        execute format('grant execute on function public.%s to service_role', f);
    end loop;
end $$;
