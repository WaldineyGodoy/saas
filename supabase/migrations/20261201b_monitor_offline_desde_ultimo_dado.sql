-- "Offline desde" passa a ser a hora do último dado que a SAJ recebeu da usina.
--
-- Antes, offline_desde guardava a primeira coleta em que o inversor apareceu
-- offline e só zerava quando uma coleta o visse online. Com o robô sem gravar
-- de 07/11 a 01/12/2026, o valor de 06/11 18:20 (pôr do sol) sobreviveu e o
-- alerta de 01/12 saiu dizendo "sem comunicar desde 06/11", quando o último
-- dado era de 01/12 11:15.
--
-- Regra nova, para inversor offline:
--   - o dado mais recente da usina (dados_em do pacote) depois do offline_desde
--     guardado prova que ele comunicou depois disso: vale o dados_em;
--   - sem offline_desde guardado: vale o dados_em (hora real da queda), ou a
--     coleta, se a usina não trouxe dados_em;
--   - nunca depois da coleta atual.
-- Inversor online continua zerando o campo.

create or replace function public.fn_monitor_registrar(p_token text, p_fabricante text, p_pacote jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
    v_coletado timestamptz := coalesce((p_pacote->>'coletado_em')::timestamptz, now());
    v_erros text[] := array(select jsonb_array_elements_text(coalesce(p_pacote->'erros', '[]')));
    v_disp int; v_plantas int; v_leituras int; v_alarmes int;
begin
    if p_token is null or not exists (select 1 from vault.decrypted_secrets where name = 'monitor:' || lower(p_fabricante) || '_token' and decrypted_secret = p_token) then
        raise exception 'token do monitor invalido' using errcode = '42501';
    end if;
    insert into monitor_dispositivos as d (fabricante, device_sn, plant_id, plant_nome, modelo, online, alarme, visto_em, offline_desde)
    select p_fabricante, x->>'device_sn', x->>'plant_id', x->>'plant_nome', x->>'modelo', (x->>'online')::boolean, (x->>'alarme')::boolean, v_coletado,
           case when (x->>'online')::boolean then null
                else least(v_coletado, coalesce(
                    (select (y->>'dados_em')::timestamptz from jsonb_array_elements(coalesce(p_pacote->'plantas', '[]')) y
                      where y->>'plant_id' = x->>'plant_id' and y->>'dados_em' is not null limit 1),
                    v_coletado)) end
    from jsonb_array_elements(coalesce(p_pacote->'dispositivos', '[]')) x where x->>'device_sn' is not null
    on conflict (fabricante, device_sn) do update set plant_id = excluded.plant_id, plant_nome = excluded.plant_nome, modelo = excluded.modelo, online = excluded.online, alarme = excluded.alarme, visto_em = excluded.visto_em,
        offline_desde = case when excluded.online then null
                             when d.offline_desde is null then excluded.offline_desde
                             else greatest(d.offline_desde, excluded.offline_desde) end;
    get diagnostics v_disp = row_count;
    insert into monitor_plantas as p (fabricante, plant_id, nome, potencia_atual, status_inversor, energia_hoje_kwh, energia_mes_kwh, energia_ano_kwh, energia_total_kwh, dados_em, coletado_em, dados)
    select p_fabricante, x->>'plant_id', x->>'nome', (x->>'potencia_atual')::numeric, (x->>'status_inversor')::int, (x->>'energia_hoje_kwh')::numeric, (x->>'energia_mes_kwh')::numeric, (x->>'energia_ano_kwh')::numeric, (x->>'energia_total_kwh')::numeric, (x->>'dados_em')::timestamptz, v_coletado, x->'dados'
    from jsonb_array_elements(coalesce(p_pacote->'plantas', '[]')) x where x->>'plant_id' is not null
    on conflict (fabricante, plant_id) do update set nome = coalesce(excluded.nome, p.nome), potencia_atual = coalesce(excluded.potencia_atual, p.potencia_atual), status_inversor = coalesce(excluded.status_inversor, p.status_inversor), energia_hoje_kwh = coalesce(excluded.energia_hoje_kwh, p.energia_hoje_kwh), energia_mes_kwh = coalesce(excluded.energia_mes_kwh, p.energia_mes_kwh), energia_ano_kwh = coalesce(excluded.energia_ano_kwh, p.energia_ano_kwh), energia_total_kwh = coalesce(excluded.energia_total_kwh, p.energia_total_kwh), dados_em = coalesce(excluded.dados_em, p.dados_em), coletado_em = excluded.coletado_em, dados = coalesce(excluded.dados, p.dados);
    get diagnostics v_plantas = row_count;
    insert into monitor_leituras (fabricante, plant_id, lido_em, potencia_atual, energia_hoje_kwh)
    select p_fabricante, x->>'plant_id', (x->>'dados_em')::timestamptz, (x->>'potencia_atual')::numeric, (x->>'energia_hoje_kwh')::numeric
    from jsonb_array_elements(coalesce(p_pacote->'plantas', '[]')) x where x->>'plant_id' is not null and x->>'dados_em' is not null on conflict do nothing;
    get diagnostics v_leituras = row_count;
    insert into monitor_geracao_diaria as g (fabricante, plant_id, dia, energia_kwh)
    select p_fabricante, x->>'plant_id', ((x->>'dados_em')::timestamptz at time zone 'America/Fortaleza')::date, (x->>'energia_hoje_kwh')::numeric
    from jsonb_array_elements(coalesce(p_pacote->'plantas', '[]')) x where x->>'plant_id' is not null and x->>'dados_em' is not null and x->>'energia_hoje_kwh' is not null
    on conflict (fabricante, plant_id, dia) do update set energia_kwh = greatest(g.energia_kwh, excluded.energia_kwh), atualizado_em = now();
    insert into monitor_alarmes as a (fabricante, device_sn, codigo, inicio, plant_id, nome, nivel, estado, visto_em)
    select p_fabricante, x->>'device_sn', x->>'codigo', (x->>'inicio')::timestamptz, (select d.plant_id from monitor_dispositivos d where d.fabricante = p_fabricante and d.device_sn = x->>'device_sn'), x->>'nome', (x->>'nivel')::int, (x->>'estado')::int, v_coletado
    from jsonb_array_elements(coalesce(p_pacote->'alarmes', '[]')) x where x->>'device_sn' is not null and x->>'codigo' is not null and x->>'inicio' is not null
    on conflict (fabricante, device_sn, codigo, inicio) do update set nome = excluded.nome, nivel = excluded.nivel, estado = excluded.estado, visto_em = excluded.visto_em;
    get diagnostics v_alarmes = row_count;
    perform fn_monitor_sincronizar_plantas();
    insert into robo_execucoes (robo, iniciado_em, concluido_em, aplicou, processados, sucesso, falha, erro, detalhe)
    values ('monitor-' || lower(p_fabricante), v_coletado, now(), true, v_disp, v_plantas, coalesce(array_length(v_erros, 1), 0), nullif(array_to_string(v_erros, ' | '), ''), jsonb_build_object('dispositivos', v_disp, 'plantas', v_plantas, 'leituras', v_leituras, 'alarmes', v_alarmes));
    return jsonb_build_object('dispositivos', v_disp, 'plantas', v_plantas, 'leituras', v_leituras, 'alarmes', v_alarmes);
end $function$;

-- create or replace preserva os privilégios; reafirmados porque o do anon já sumiu uma vez.
revoke all on function public.fn_monitor_registrar(text, text, jsonb) from public;
grant execute on function public.fn_monitor_registrar(text, text, jsonb) to anon, authenticated;

-- Corrige o registro atual da Bom Jesus I: último dado da SAJ em 01/12/2026 11:15 (local).
update monitor_dispositivos d
   set offline_desde = p.dados_em
  from monitor_plantas p
 where p.fabricante = d.fabricante and p.plant_id = d.plant_id
   and not d.online and p.dados_em is not null and d.offline_desde < p.dados_em;

-- E o alerta offline aberto, porque a mensagem de "normalizado" calcula a duração por ele.
update monitor_alertas a
   set desde = d.offline_desde
  from monitor_dispositivos d
 where a.tipo = 'offline' and a.fechado_em is null
   and d.fabricante = a.fabricante and d.device_sn = a.chave
   and d.offline_desde is not null and a.desde < d.offline_desde;
