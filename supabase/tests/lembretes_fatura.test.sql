-- Lembretes de fatura. Rodar depois das migrações 20261224e e 20261224f.
-- Sucesso = erro SANDBOX_OK (tudo desfeito, nada é enviado).
begin;
set local lock_timeout = '3s';
alter table public.notification_logs disable trigger trg_dispatch_notification;
do $$
declare
    c record; v uuid[]; n int; t text; h date := '2026-12-24'; r record; d int; saidas text := '';
begin
    -- Uma cobrança consolidada com mais de uma UC, ainda a vencer.
    select i.consolidated_invoice_id id, array_agg(i.id) ids into c from public.invoices i
      join public.consolidated_invoices k on k.id = i.consolidated_invoice_id
     where i.status = 'a_vencer' and k.asaas_boleto_url is not null and i.asaas_payment_id is not null
     group by 1 having count(*) > 1 limit 1;
    if c.id is null then raise exception 'sem cobrança consolidada para o teste'; end if;
    v := c.ids;

    -- Vence sexta 05/02/2027: um só aviso na véspera, com tudo preenchido.
    update public.consolidated_invoices set due_date = '2027-02-05' where id = c.id;
    select count(*), max(l.texto) into n, t from public.fn_lembretes_fatura('2027-02-04') l where l.invoice_id = any (v);
    if n <> 1 then raise exception 'véspera: esperava 1 aviso, veio %', n; end if;
    if t like '%{{%' or t not like '%05/02/2027%' or t not like '%https://%' then raise exception 'texto incompleto: %', t; end if;
    select count(*) into n from public.fn_lembretes_fatura('2027-02-03') l where l.invoice_id = any (v);
    if n <> 0 then raise exception 'saiu dois dias antes'; end if;

    -- Vence segunda: o aviso sai no sábado, porque domingo não tem envio.
    update public.consolidated_invoices set due_date = '2027-02-15' where id = c.id;
    select count(*) into n from public.fn_lembretes_fatura('2027-02-13') l where l.invoice_id = any (v);
    if n <> 1 then raise exception 'sábado: esperava 1, veio %', n; end if;
    select count(*) into n from public.fn_lembretes_fatura('2027-02-14') l where l.invoice_id = any (v);
    if n <> 0 then raise exception 'enviou no domingo'; end if;

    -- Virar 'atrasado' funciona e não dispara nada na hora.
    update public.consolidated_invoices set due_date = '2027-03-05' where id = c.id;
    select count(*) into n from public.notification_logs;
    update public.invoices set status = 'atrasado' where id = any (v);
    if (select count(*) from public.notification_logs) <> n then raise exception 'a mudança de status disparou aviso'; end if;

    -- 45 dias seguidos: cada aviso uma vez, um por vez.
    for d in 0..45 loop
        for r in select * from public.fn_lembretes_fatura('2027-03-05'::date + d) l where l.invoice_id = any (v) loop
            saidas := saidas || d || ' ';
            insert into public.notification_logs (trigger_id, entity_type, entity_id, channel, recipient, body, status, created_at)
            values (r.trigger_id, 'invoice', r.invoice_id, 'whatsapp', 'teste', r.texto, 'teste', '2027-03-05'::date + d);
        end loop;
    end loop;
    if saidas <> '1 7 15 31 ' then raise exception 'dias errados: %', saidas; end if;

    -- Uma parte paga: a cobrança inteira sai da lista.
    delete from public.notification_logs where recipient = 'teste';
    set local session_replication_role = replica;
    update public.invoices set status = 'pago' where id = v[1];
    set local session_replication_role = origin;
    select count(*) into n from public.fn_lembretes_fatura('2027-03-06') l where l.invoice_id = any (v);
    if n <> 0 then raise exception 'avisou cobrança paga'; end if;
    raise exception 'SANDBOX_OK dias=%', saidas;
end $$;
rollback;
