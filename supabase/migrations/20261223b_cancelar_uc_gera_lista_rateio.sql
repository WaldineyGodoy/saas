-- A concessionária só mantém os créditos das UCs da última lista de rateio.
-- Cancelar uma UC vinculada à usina tem de gerar (ou atualizar) a lista da usina
-- sem ela, para a UC parar de receber créditos (dono, 23/12/2026).
create or replace function fn_cancelar_ucs_assinante(p_subscriber_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    r record; t record; v_n int := 0; v_tts int := 0;
    v_com_lista uuid[] := '{}'; v_so_reserva uuid[] := '{}'; v_listas jsonb := '[]'::jsonb;
    v_card uuid; v_corte date; v_nome text;
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    select name into v_nome from subscribers where id = p_subscriber_id;
    if not found then raise exception 'Assinante nao encontrado.'; end if;

    for r in select * from fn_ucs_abertas_do_assinante(p_subscriber_id) loop
        for t in select tt.id from uc_transferencias_titularidade tt
                  where tt.uc_id = r.id and tt.status not in ('concluida', 'recusada', 'cancelada') loop
            perform fn_tt_encerrar(t.id, 'cancelada', 'Assinante cancelado: UC cancelada junto.');
            v_tts := v_tts + 1;
        end loop;

        update consumer_units set status = 'cancelado' where id = r.id;
        update consumer_units set usina_id = null, usina_destino_id = null where id = r.id;
        delete from uc_robo_vinculo where uc_id = r.id;
        insert into crm_history (entity_type, entity_id, content, metadata)
        values ('subscriber', p_subscriber_id, format('UC %s cancelada junto com o assinante%s.', r.numero_uc,
                    case when r.usina is not null then ' e desvinculada da usina ' || r.usina else '' end),
                jsonb_build_object('uc_id', r.id, 'usina_id', coalesce(r.usina_id, r.usina_destino_id)));
        if r.usina_id is not null then
            v_com_lista := v_com_lista || r.usina_id;
        elsif r.usina_destino_id is not null then
            v_so_reserva := v_so_reserva || r.usina_destino_id;
        end if;
        v_n := v_n + 1;
    end loop;

    -- UC que estava na usina: a Cosern só a retira com uma nova lista de rateio.
    for r in select distinct u as usina_id from unnest(v_com_lista) u loop
        perform fn_reordenar_prioridade_usina(r.usina_id);
        v_card := fn_gerar_lista_rateio_interno(r.usina_id, 'quinzena');
        select data_corte into v_corte from rateio_lists where id = v_card;
        v_listas := v_listas || jsonb_build_array(jsonb_build_object(
            'usina', (select name from usinas where id = r.usina_id),
            'situacao', case when v_card is null then 'pendente' else 'card' end,
            'corte', v_corte));
    end loop;
    -- UC que só estava reservada por TT: não consta em lista; só renova card em espera.
    for r in select distinct u as usina_id from unnest(v_so_reserva) u loop
        perform fn_reordenar_prioridade_usina(r.usina_id);
        if exists (select 1 from rateio_lists where usina_id = r.usina_id and status = 'criada') then
            perform fn_gerar_lista_rateio_interno(r.usina_id, 'quinzena');
        end if;
    end loop;

    return jsonb_build_object('ucs_canceladas', v_n, 'tts_canceladas', v_tts, 'listas', v_listas);
end $$;
revoke execute on function fn_cancelar_ucs_assinante(uuid) from public, anon;
grant execute on function fn_cancelar_ucs_assinante(uuid) to authenticated;
