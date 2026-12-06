-- Conciliação do Pix pago à concessionária (pagar-conta-pix).
--
-- O Pix nasce quase sempre em AWAITING_CRITICAL_ACTION_AUTHORIZATION: o
-- dinheiro só sai quando alguém autoriza no app da Asaas. Até aqui nada
-- fechava o ciclo, e a conta era marcada 'pago' na mão, o que pula a baixa
-- no razão (liquidate_concessionaria_payment).
--
-- Esta migração cria:
--   1. fn_conciliar_pix_concessionaria: aplica o status que a Asaas informou.
--      DONE -> conta paga + baixa no razão (uma vez só) + histórico.
--      REFUSED/CANCELLED/ERROR -> libera a conta para novo pagamento.
--   2. Token do robô no Vault e o disparo agendado da Edge Function
--      conciliar-pix-concessionaria, que consulta a Asaas e chama (1).

-- 1. ----------------------------------------------------------------------
create or replace function public.fn_conciliar_pix_concessionaria(
    p_invoice_id uuid,
    p_transacao_id text,
    p_status text,
    p_valor numeric
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inv record;
    v_ja_liquidada boolean;
begin
    if not public.fn_chamador_interno() then
        raise exception 'Sem permissao.' using errcode = '42501';
    end if;

    select id, valor_concessionaria, energy_bill_status,
           pix_concessionaria_status, pix_concessionaria_transacao_id
      into v_inv
      from public.invoices
     where id = p_invoice_id
       for update;

    if not found then
        raise exception 'Conta % nao encontrada.', p_invoice_id;
    end if;

    -- A transação informada tem de ser a que está gravada na conta.
    if v_inv.pix_concessionaria_transacao_id is distinct from p_transacao_id then
        return 'ignorado: transacao nao confere';
    end if;

    if p_status = 'DONE' then
        if v_inv.pix_concessionaria_status = 'DONE' then
            return 'ja_conciliado';
        end if;

        -- Valor pago tem de bater com a conta (mesma tolerância do pagamento).
        if p_valor is null or abs(p_valor - v_inv.valor_concessionaria) > 0.02 then
            update public.invoices
               set pix_concessionaria_status = 'DONE'
             where id = p_invoice_id;
            insert into public.crm_history (entity_type, entity_id, content, metadata)
            values ('invoice', p_invoice_id,
                    format('Pix à concessionária concluído na Asaas com valor %s, diferente da conta (%s). Baixa no razão NÃO lançada: conferir.',
                           p_valor, v_inv.valor_concessionaria),
                    jsonb_build_object('pix_transacao_id', p_transacao_id, 'valor_pago', p_valor));
            return 'divergente';
        end if;

        select exists (
            select 1 from public.ledger_entries
             where reference_type = 'invoice'
               and reference_id = p_invoice_id
               and description = 'Pagamento Conta Energia (Banco)'
        ) into v_ja_liquidada;

        if not v_ja_liquidada then
            perform public.liquidate_concessionaria_payment(p_invoice_id, p_valor);
        end if;

        update public.invoices
           set pix_concessionaria_status = 'DONE',
               energy_bill_status = 'pago'
         where id = p_invoice_id;

        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', p_invoice_id,
                case when v_ja_liquidada
                     then 'Pix à concessionária concluído na Asaas. Baixa no razão já existia.'
                     else 'Pix à concessionária concluído na Asaas. Conta marcada como paga e baixa lançada no razão.'
                end,
                jsonb_build_object('pix_transacao_id', p_transacao_id, 'valor', p_valor,
                                   'status_anterior', v_inv.energy_bill_status));
        return 'pago';
    end if;

    if p_status in ('REFUSED', 'CANCELLED', 'ERROR', 'FAILED') then
        -- Libera a conta: o botão de Pix volta a aparecer.
        update public.invoices
           set pix_concessionaria_status = 'falhou',
               pix_concessionaria_transacao_id = null,
               pix_concessionaria_pago_em = null,
               pix_concessionaria_pago_por = null
         where id = p_invoice_id;

        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', p_invoice_id,
                format('Pix à concessionária não concluído na Asaas (%s). Conta liberada para novo pagamento.%s',
                       p_status,
                       case when v_inv.energy_bill_status = 'pago'
                            then ' ATENÇÃO: a conta está marcada como paga no CRM; conferir.' else '' end),
                jsonb_build_object('pix_transacao_id', p_transacao_id, 'status', p_status));
        return 'falhou';
    end if;

    -- Ainda em andamento: só registra o status atual.
    update public.invoices
       set pix_concessionaria_status = p_status
     where id = p_invoice_id
       and pix_concessionaria_status is distinct from p_status;
    return 'pendente';
end;
$$;

revoke all on function public.fn_conciliar_pix_concessionaria(uuid, text, text, numeric) from public, anon, authenticated;
grant execute on function public.fn_conciliar_pix_concessionaria(uuid, text, text, numeric) to service_role;

-- 2. ----------------------------------------------------------------------
do $$
begin
    if not exists (select 1 from vault.secrets where name = 'cron:conciliador_pix_token') then
        perform vault.create_secret(
            encode(extensions.gen_random_bytes(32), 'hex'),
            'cron:conciliador_pix_token',
            'Token do cron que chama a Edge Function conciliar-pix-concessionaria.'
        );
    end if;
end $$;

create or replace function public.fn_validar_token_conciliador_pix(p_token text)
returns boolean
language sql
security definer
set search_path = public
as $$
    select exists (
        select 1 from vault.decrypted_secrets
         where name = 'cron:conciliador_pix_token'
           and decrypted_secret = p_token
    );
$$;

revoke all on function public.fn_validar_token_conciliador_pix(text) from public, anon, authenticated;
grant execute on function public.fn_validar_token_conciliador_pix(text) to service_role;

create or replace function public.fn_disparar_conciliador_pix()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
    v_token text;
    v_anon  text;
    v_req   bigint;
begin
    -- Sem Pix pendente, não chama nada.
    if not exists (
        select 1 from public.invoices
         where pix_concessionaria_transacao_id is not null
           and coalesce(pix_concessionaria_status, '') not in ('DONE', 'falhou')
    ) then
        return null;
    end if;

    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'cron:conciliador_pix_token';
    select decrypted_secret into v_anon  from vault.decrypted_secrets where name = 'cron:anon_key';
    if v_token is null then
        raise exception 'Segredo cron:conciliador_pix_token ausente no Vault.';
    end if;

    select net.http_post(
        url     := 'https://abbysvxnnhwvvzhftoms.supabase.co/functions/v1/conciliar-pix-concessionaria',
        body    := '{}'::jsonb,
        headers := jsonb_build_object(
            'Content-Type',             'application/json',
            'Authorization',            'Bearer ' || v_anon,
            'x-conciliador-token',      v_token
        ),
        timeout_milliseconds := 60000
    ) into v_req;
    return v_req;
end;
$$;

revoke all on function public.fn_disparar_conciliador_pix() from public, anon, authenticated;

select cron.schedule('conciliar-pix-concessionaria', '*/10 * * * *',
                     $c$ select public.fn_disparar_conciliador_pix() $c$);
