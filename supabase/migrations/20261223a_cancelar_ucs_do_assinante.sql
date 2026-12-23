-- Cancelar as UCs de um assinante cancelado (dono, 23/12/2026): a UC passa a
-- 'cancelado' e sai da usina (e da reserva de TT). A tela pergunta antes se o
-- dono quer cancelar ou transferir as UCs a outro assinante.
create or replace function fn_ucs_abertas_do_assinante(p_subscriber_id uuid)
returns table (id uuid, numero_uc text, status text, usina_id uuid, usina_destino_id uuid, usina text)
language sql stable security definer set search_path = public as $$
    select c.id, c.numero_uc, c.status::text, c.usina_id, c.usina_destino_id,
           (select u.name from usinas u where u.id = coalesce(c.usina_id, c.usina_destino_id))
      from consumer_units c
     where c.subscriber_id = p_subscriber_id
       and coalesce(c.tipo_unidade, '') <> 'geradora'
       and c.status::text not in ('cancelado', 'cancelado_inadimplente', 'desconectado', 'desligado_por_tt')
     order by c.numero_uc;
$$;
revoke execute on function fn_ucs_abertas_do_assinante(uuid) from public, anon;
grant execute on function fn_ucs_abertas_do_assinante(uuid) to authenticated;

create or replace function fn_cancelar_ucs_assinante(p_subscriber_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    r record; t record; v_n int := 0; v_tts int := 0; v_enviadas jsonb := '[]'::jsonb;
    v_usinas uuid[] := '{}'; v_nome text;
begin
    if not fn_tt_autorizado() then raise exception 'Sem permissao.'; end if;
    select name into v_nome from subscribers where id = p_subscriber_id;
    if not found then raise exception 'Assinante nao encontrado.'; end if;

    for r in select * from fn_ucs_abertas_do_assinante(p_subscriber_id) loop
        -- TT em aberto: cancela (a UC volta ao status anterior e depois é cancelada).
        for t in select tt.id from uc_transferencias_titularidade tt
                  where tt.uc_id = r.id and tt.status not in ('concluida', 'recusada', 'cancelada') loop
            perform fn_tt_encerrar(t.id, 'cancelada', 'Assinante cancelado: UC cancelada junto.');
            v_tts := v_tts + 1;
        end loop;

        -- Lista já enviada à concessionária: o CRM não desfaz o que a Cosern recebeu.
        if r.usina_id is not null and exists (
            select 1 from rateio_lists l, jsonb_array_elements(coalesce(l.ucs_snapshot, '[]'::jsonb)) e
             where l.usina_id = r.usina_id and l.status = 'processando' and e ->> 'id' = r.id::text) then
            v_enviadas := v_enviadas || jsonb_build_array(jsonb_build_object('uc', r.numero_uc, 'usina', r.usina));
        end if;

        -- Status antes da usina, como nos demais fluxos (gatilho de vínculo).
        update consumer_units set status = 'cancelado' where id = r.id;
        update consumer_units set usina_id = null, usina_destino_id = null where id = r.id;
        delete from uc_robo_vinculo where uc_id = r.id;
        insert into crm_history (entity_type, entity_id, content, metadata)
        values ('subscriber', p_subscriber_id, format('UC %s cancelada junto com o assinante%s.', r.numero_uc,
                    case when r.usina is not null then ' e desvinculada da usina ' || r.usina else '' end),
                jsonb_build_object('uc_id', r.id, 'usina_id', coalesce(r.usina_id, r.usina_destino_id)));
        if coalesce(r.usina_id, r.usina_destino_id) is not null then
            v_usinas := v_usinas || coalesce(r.usina_id, r.usina_destino_id);
        end if;
        v_n := v_n + 1;
    end loop;

    -- Usinas que perderam UC: prioridades refeitas e card "criada" renovado.
    for r in select distinct u as usina_id from unnest(v_usinas) u loop
        perform fn_reordenar_prioridade_usina(r.usina_id);
        if exists (select 1 from rateio_lists where usina_id = r.usina_id and status = 'criada') then
            perform fn_gerar_lista_rateio_interno(r.usina_id, 'quinzena');
        end if;
    end loop;

    return jsonb_build_object('ucs_canceladas', v_n, 'tts_canceladas', v_tts, 'listas_ja_enviadas', v_enviadas);
end $$;
revoke execute on function fn_cancelar_ucs_assinante(uuid) from public, anon;
grant execute on function fn_cancelar_ucs_assinante(uuid) to authenticated;
