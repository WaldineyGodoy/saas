-- Clara: o endereco da UC passa a trazer o complemento (rua, numero, complemento), porque ha
-- assinantes com mais de uma UC na mesma rua e numero. Tambem deixa de listar em dobro a UC que
-- tem um registro antigo de troca de titularidade. Mesma assinatura de b2w_mcp_assinante.

create or replace function public.b2w_mcp_assinante(p_telefone text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
    v_titulares jsonb;
    v_aviso     jsonb;
begin
    if not exists (select 1 from public.b2w_mcp_assinantes_do_telefone(p_telefone)) then
        return jsonb_build_object('assinante', false);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'titular_id', s.id,
               'primeiro_nome', nullif(split_part(btrim(coalesce(s.name, '')), ' ', 1), ''),
               'status', s.status,
               'cobranca_consolidada', s.billing_mode = 'consolidada',
               'ucs', (select coalesce(jsonb_agg(jsonb_build_object(
                           'uc_id', u.id,
                           'numero_uc', u.numero_uc,
                           'endereco', nullif(btrim(concat_ws(', ', nullif(btrim(u.address ->> 'rua'), ''), nullif(btrim(u.address ->> 'numero'), ''), nullif(btrim(u.address ->> 'complemento'), ''))), ''),
                           'cidade', u.address ->> 'cidade',
                           'concessionaria', u.concessionaria,
                           'status', u.status,
                           'desconto_pct', u.desconto_assinante,
                           'dia_vencimento', u.dia_vencimento,
                           'fatura_atual', public.b2w_mcp_fatura_atual(u.id),
                           'faturas', (select coalesce(jsonb_agg(
                                            public.b2w_mcp_pagamento_da_fatura(i) || jsonb_build_object(
                                                'status', i.status,
                                                'status_asaas', i.asaas_status,
                                                'consumo_kwh', i.consumo_kwh,
                                                'consumo_compensado_kwh', i.consumo_compensado,
                                                'tarifa_concessionaria', i.tarifa_concessionaria,
                                                'desconto_aplicado', i.desconto_aplicado,
                                                'economia', i.economia_reais,
                                                'iluminacao_publica', i.iluminacao_publica,
                                                'outros_lancamentos', i.outros_lancamentos,
                                                'valor_conta_concessionaria', i.valor_concessionaria,
                                                'saldo_kwh', i.saldo_kwh,
                                                'demonstrativo', public.b2w_mcp_demonstrativo(i.id))
                                            order by i.mes_referencia desc), '[]'::jsonb)
                                         from (select * from public.invoices i
                                                where i.uc_id = u.id
                                                  and not coalesce(i.is_placeholder, false)
                                                  and i.status::text not in ('cancelado', 'cancelada', 'sem_faturamento', 'erro')
                                                order by i.mes_referencia desc limit 6) i))
                           order by u.created_at), '[]'::jsonb)
                         from public.consumer_units u
                        where u.subscriber_id = s.id
                          and u.status::text not in ('cancelado')
                          -- registro antigo de troca de titularidade, sem fatura, ao lado da UC atual
                          and not (u.status::text = 'desligado_por_tt'
                                   and exists (select 1 from public.consumer_units x
                                                where x.subscriber_id = u.subscriber_id and x.numero_uc = u.numero_uc
                                                  and x.id <> u.id and x.status::text not in ('cancelado', 'desligado_por_tt'))
                                   and not exists (select 1 from public.invoices f
                                                    where f.uc_id = u.id and not coalesce(f.is_placeholder, false)
                                                      and f.status::text not in ('cancelado', 'cancelada', 'sem_faturamento', 'erro'))))
           ) order by s.created_at), '[]'::jsonb)
      into v_titulares
      from public.b2w_mcp_assinantes_do_telefone(p_telefone) s;

    -- Ultimo aviso da regua para este telefone (7 dias): contexto para responder.
    select jsonb_build_object(
               'gatilho', t.name,
               'entidade', l.entity_type,
               'entidade_id', l.entity_id,
               'enviado_em', to_char(l.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI'))
      into v_aviso
      from public.notification_logs l
      left join public.notification_triggers t on t.id = l.trigger_id
     where l.channel = 'whatsapp' and l.status = 'sent'
       and l.created_at > now() - interval '7 days'
       and coalesce(l.metadata->>'recipient_role', 'self') in ('self', 'subscriber')
       and public.central_mesmo_telefone(l.recipient, p_telefone)
     order by l.created_at desc
     limit 1;

    return jsonb_build_object(
        'assinante', true,
        'primeiro_nome', v_titulares -> 0 ->> 'primeiro_nome',
        'titulares', v_titulares,
        'ultimo_aviso', v_aviso);
end
$$;

revoke all on function public.b2w_mcp_assinante(text) from public, anon, authenticated;
grant execute on function public.b2w_mcp_assinante(text) to service_role;
