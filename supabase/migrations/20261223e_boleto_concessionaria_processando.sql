-- Boleto da conta de energia: "Processando Pagto" até a Asaas confirmar.
--
-- O boleto enviado à Asaas (POST /bill) espera autorização no app. Até aqui o
-- CRM não guardava o identificador dele: não havia como mostrar o pagamento em
-- andamento, impedir um segundo envio ou dar baixa quando ele concluísse.
--
--   boleto_concessionaria_status:
--     enviando          -> conta travada por pay-asaas-bill
--     PENDING e outros  -> status que a Asaas informou, em andamento
--     PAID              -> pago
--     falhou            -> recusado/cancelado; liberada para novo pagamento

alter table public.invoices
    add column if not exists boleto_concessionaria_id          text,
    add column if not exists boleto_concessionaria_status      text,
    add column if not exists boleto_concessionaria_enviado_em  timestamptz,
    add column if not exists boleto_concessionaria_enviado_por uuid;

create unique index if not exists invoices_boleto_concessionaria_id_idx
    on public.invoices (boleto_concessionaria_id) where boleto_concessionaria_id is not null;

-- Um pagamento por vez: Pix e boleto não convivem na mesma conta.
create or replace function public.fn_pagamento_concessionaria_exclusivo()
returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $$
begin
    if new.boleto_concessionaria_status = 'enviando'
       and old.boleto_concessionaria_status is distinct from 'enviando' then
        if old.energy_bill_status in ('pago', 'inconsistente_pago', 'contestada_pago') then
            raise exception 'Esta conta já está marcada como paga.';
        end if;
        if old.pix_concessionaria_transacao_id is not null or old.pix_concessionaria_status = 'enviando' then
            raise exception 'Já há um Pix desta conta em andamento na Asaas.';
        end if;
    end if;

    if new.pix_concessionaria_status = 'enviando'
       and old.pix_concessionaria_status is distinct from 'enviando'
       and coalesce(old.boleto_concessionaria_status, 'falhou') <> 'falhou' then
        raise exception 'Já há um boleto desta conta em andamento na Asaas.';
    end if;
    return new;
end;
$$;

drop trigger if exists tr_pagamento_concessionaria_exclusivo on public.invoices;
create trigger tr_pagamento_concessionaria_exclusivo
    before update of boleto_concessionaria_status, pix_concessionaria_status on public.invoices
    for each row execute function public.fn_pagamento_concessionaria_exclusivo();

-- Aplica o que a Asaas informou sobre o boleto. Chamada pelo webhook, pelo
-- cron e por pay-asaas-bill; o mesmo aviso duas vezes não lança de novo.
create or replace function public.fn_conciliar_boleto_concessionaria(p_bill jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
    v_inv    record;
    v_id     text := p_bill->>'id';
    v_status text := upper(coalesce(p_bill->>'status', ''));
    v_valor  numeric := (p_bill->>'value')::numeric;
    v_linha  text := regexp_replace(coalesce(p_bill->>'identificationField', ''), '\D', '', 'g');
    v_falha  boolean := v_status in ('FAILED', 'CANCELLED', 'REFUNDED');
    v_ja     boolean;
begin
    if v_id is null or v_status = '' then
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    -- Pelo identificador. A linha digitável só vale para o envio que ficou sem
    -- resposta; ali um aviso de falha pode ser de tentativa antiga.
    select * into v_inv from invoices where boleto_concessionaria_id = v_id for update;
    if not found and v_linha <> '' and not v_falha then
        select * into v_inv from invoices
         where boleto_concessionaria_status = 'enviando' and boleto_concessionaria_id is null
           and regexp_replace(coalesce(linha_digitavel, ''), '\D', '', 'g') = v_linha
         order by boleto_concessionaria_enviado_em desc
         limit 1 for update;
    end if;
    if v_inv.id is null then
        return jsonb_build_object('resultado', 'ignorado');
    end if;

    if v_status = 'PAID' then
        if v_inv.boleto_concessionaria_status = 'PAID' then
            return jsonb_build_object('resultado', 'ja_conciliado', 'conta', v_inv.id);
        end if;

        if v_valor is null or v_inv.valor_concessionaria is null
           or abs(v_valor - v_inv.valor_concessionaria) > 0.02 then
            update invoices set boleto_concessionaria_status = 'PAID', boleto_concessionaria_id = v_id where id = v_inv.id;
            insert into crm_history (entity_type, entity_id, content, metadata)
            values ('invoice', v_inv.id,
                    format('Boleto da concessionária pago na Asaas com valor %s, diferente da conta (%s). Baixa no razão NÃO lançada: conferir.',
                           v_valor, v_inv.valor_concessionaria),
                    jsonb_build_object('asaas_bill_id', v_id, 'valor_pago', v_valor));
            return jsonb_build_object('resultado', 'divergente', 'conta', v_inv.id);
        end if;

        select exists (select 1 from ledger_entries
                        where reference_type = 'invoice' and reference_id = v_inv.id
                          and description = 'Pagamento Conta Energia (Banco)') into v_ja;
        if not v_ja then
            perform liquidate_concessionaria_payment(v_inv.id, v_valor);
        end if;

        update invoices
           set boleto_concessionaria_status = 'PAID', boleto_concessionaria_id = v_id, energy_bill_status = 'pago'
         where id = v_inv.id;
        insert into crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', v_inv.id,
                case when v_ja then 'Boleto da concessionária pago na Asaas. Baixa no razão já existia.'
                     else 'Boleto da concessionária pago na Asaas. Conta marcada como paga e baixa lançada no razão.' end,
                jsonb_build_object('asaas_bill_id', v_id, 'valor', v_valor, 'status_anterior', v_inv.energy_bill_status));
        return jsonb_build_object('resultado', 'pago', 'conta', v_inv.id);
    end if;

    if v_falha then
        if v_inv.boleto_concessionaria_status = 'falhou'
           or (v_inv.boleto_concessionaria_status = 'PAID' and v_status <> 'REFUNDED') then
            return jsonb_build_object('resultado', 'ignorado');
        end if;
        update invoices set boleto_concessionaria_status = 'falhou' where id = v_inv.id;
        insert into crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', v_inv.id,
                format('Boleto da concessionária não concluído na Asaas (%s).%s', v_status,
                       case when v_inv.energy_bill_status = 'pago'
                            then ' ATENÇÃO: a conta está marcada como paga no CRM; conferir.'
                            else ' Conta liberada para novo pagamento.' end),
                jsonb_build_object('asaas_bill_id', v_id, 'status', v_status, 'motivos', p_bill->'failReasons'));
        return jsonb_build_object('resultado', 'falhou', 'conta', v_inv.id);
    end if;

    -- Em andamento. Aviso atrasado não reabre boleto já encerrado.
    if v_inv.boleto_concessionaria_status in ('PAID', 'falhou') then
        return jsonb_build_object('resultado', 'ignorado');
    end if;
    update invoices set boleto_concessionaria_status = v_status, boleto_concessionaria_id = v_id
     where id = v_inv.id;
    return jsonb_build_object('resultado', 'pendente', 'conta', v_inv.id);
end;
$$;

revoke all on function public.fn_conciliar_boleto_concessionaria(jsonb) from public, anon, authenticated;
grant execute on function public.fn_conciliar_boleto_concessionaria(jsonb) to service_role;

-- O cron de 10 minutos do Pix passa a acordar também por boleto pendente.
create or replace function public.fn_disparar_conciliador_pix()
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare
    v_token text;
    v_anon  text;
    v_req   bigint;
begin
    if not exists (
        select 1 from public.invoices
         where (pix_concessionaria_transacao_id is not null
                and coalesce(pix_concessionaria_status, '') not in ('DONE', 'falhou'))
            or (boleto_concessionaria_status is not null
                and boleto_concessionaria_status not in ('PAID', 'falhou'))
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
