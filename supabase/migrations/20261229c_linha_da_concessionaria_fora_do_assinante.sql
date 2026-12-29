-- invoices.linha_digitavel é a linha da conta da CONCESSIONÁRIA (48 dígitos),
-- que quem paga é a B2W. A Clara e o app entregavam essa linha ao assinante
-- como se fosse a do boleto dele. A coluna pix_string nunca foi preenchida.
--
-- As chaves continuam, vazias: o app publicado esconde os botões quando elas
-- vêm nulas. O link do boleto abre a página com o Pix e a linha certos.

create or replace function public.b2w_mcp_pagamento_da_fatura(i invoices)
 returns jsonb
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
    select jsonb_build_object(
        'fatura_id', i.id,
        'mes_referencia', to_char(i.mes_referencia, 'YYYY-MM'),
        'valor', i.valor_a_pagar,
        'vencimento', i.vencimento,
        'vencida', i.status::text = 'atrasado' or (i.status::text = 'a_vencer' and i.vencimento < (now() at time zone 'America/Sao_Paulo')::date),
        'paga', i.status::text in ('pago', 'confirmado') or coalesce(i.asaas_status in ('RECEIVED', 'PAID', 'CONFIRMED', 'RECEIVED_IN_CASH'), false),
        'link_boleto', i.asaas_boleto_url,
        'linha_digitavel', null,
        'pix_copia_e_cola', null,
        'como_pagar', 'Envie o link_boleto: ele abre o boleto com o QR Code Pix, a linha digitável e o código de barras.',
        'pdf', i.asaas_pdf_storage_url)
$function$;

create or replace function public.app_uc_detalhe(p_uc uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
    select jsonb_build_object(
        'uc', to_jsonb(u) - 'portal_credentials' - 'portal_password_secret_id',
        'faturas', coalesce((
            select jsonb_agg(to_jsonb(f) order by f.mes_referencia desc)
              from (select i.id, i.mes_referencia, i.vencimento, i.status,
                           i.consumo_kwh, i.consumo_compensado, i.compensado_proprio_kwh, i.energia_injetada,
                           i.valor_concessionaria, i.economia_reais, i.valor_a_pagar,
                           i.desconto_aplicado, i.asaas_boleto_url,
                           i.asaas_pdf_storage_url, null::text as linha_digitavel, null::text as pix_string,
                           i.te_apurado, i.tusd_apurado, i.iluminacao_publica,
                           i.outros_lancamentos, i.parcelamento, i.parcelamento_repassado,
                           i.tarifa_minima, i.consumo_reais
                      from invoices i
                     where i.uc_id = u.id
                       and i.status::text not in ('cancelado', 'cancelada')
                       and coalesce(i.is_placeholder, false) = false
                     order by i.mes_referencia desc nulls last
                     limit 6) f), '[]'::jsonb)
    )
    from consumer_units u
    where u.id = p_uc and u.subscriber_id = fn_app_subscriber_id();
$function$;
