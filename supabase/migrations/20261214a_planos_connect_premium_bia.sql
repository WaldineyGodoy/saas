-- 20261214a — Bia: plano Connect por padrão, Premium sob condição
--
-- Desde 24/11/2026 (20261124a) a Cosern tem dois planos ativos. A regra "um
-- único plano vigente" (fn_desconto_plano_vigente) passou a devolver NULL e, com
-- ela, o simulador da Bia ficou sem desconto, a base "Assinatura: cobertura"
-- virou "não disponível em nenhuma região" e a adesão pelo WhatsApp gravaria a
-- UC sem plano, com o desconto do município.
--
-- Decisão do dono (14/12/2026): a Bia apresenta o Connect; o Premium só quando
-- o cliente disser que viu desconto maior em outro lugar ou achar o do Connect
-- baixo. Connect = plano com recompensa recorrente (indicação); Premium = plano
-- de desconto fixo, sem indicação. O papel sai de tipo_recompensa, para uma nova
-- versão do plano continuar valendo sem mexer aqui.
--
-- fn_desconto_plano_vigente NÃO muda: o site e a adesão pública dependem dela.

create or replace function ponte_deskcomm.fn_plano_assinatura(p_concessionaria text, p_papel text)
returns uuid language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
    -- Só responde se houver exatamente um: com dois do mesmo papel ninguém adivinha.
    select (array_agg(p.id))[1]
      from planos_assinatura_energia p
     where p.ativo and p.status = 'ativo'
       and p.tipo_recompensa = case p_papel when 'connect' then 'recorrente' when 'premium' then 'start' end
       and exists (select 1 from planos_distribuidoras d
                    where d.plano_id = p.id
                      and lower(btrim(d.concessionaria)) = lower(btrim(coalesce(p_concessionaria, ''))))
    having count(*) = 1
$$;
revoke all on function ponte_deskcomm.fn_plano_assinatura(text, text) from public, anon, authenticated;

-- Plano da adesão pelo WhatsApp. NULL = não há como saber: a função não cria o contrato.
create or replace function public.ponte_deskcomm_plano_adesao(p_concessionaria text, p_papel text)
returns uuid language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
    select ponte_deskcomm.fn_plano_assinatura(p_concessionaria, p_papel)
$$;
revoke all on function public.ponte_deskcomm_plano_adesao(text, text) from public, anon, authenticated;
grant execute on function public.ponte_deskcomm_plano_adesao(text, text) to service_role;

-- Base da Bia: uma linha por distribuidora, com o Connect e, à parte, o desconto do Premium.
drop function if exists public.ponte_deskcomm_assinatura_cobertura();
create function public.ponte_deskcomm_assinatura_cobertura()
returns table(concessionaria text, ufs text, desconto_pct numeric, tarifa numeric,
              credito_indicacao_100kwh numeric, pct_indicacao numeric, premium_desconto_pct numeric)
language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
    select d.concessionaria,
           (select string_agg(distinct upper(btrim(c."UF")), ', ' order by upper(btrim(c."UF")))
              from "Concessionaria" c where btrim(c."Concessionaria") = d.concessionaria),
           p.desconto_assinante,
           (select max(c."Tarifa Concessionaria") from "Concessionaria" c
             where btrim(c."Concessionaria") = d.concessionaria),
           round((p.recorrente_config->'lastro_tarifario'->>'base_calculo_liquida')::numeric
                 * coalesce((p.recorrente_config->'regras_multinivel'->'assinante_conect'->'niveis'->>'L1')::numeric, 0), 2),
           coalesce((p.recorrente_config->'regras_multinivel'->'assinante_conect'->'niveis'->>'L1')::numeric, 0),
           (select pr.desconto_assinante from planos_assinatura_energia pr
             where pr.id = ponte_deskcomm.fn_plano_assinatura(d.concessionaria, 'premium'))
      from (select distinct concessionaria from planos_distribuidoras) d
      join planos_assinatura_energia p on p.id = ponte_deskcomm.fn_plano_assinatura(d.concessionaria, 'connect')
     order by d.concessionaria
$$;
revoke all on function public.ponte_deskcomm_assinatura_cobertura() from public, anon, authenticated;
grant execute on function public.ponte_deskcomm_assinatura_cobertura() to service_role;

-- Simulador: só muda a origem do desconto e acrescenta plano_premium. O corpo é
-- trocado sobre a versão em produção; se ela não for a esperada, nada é alterado.
do $mig$
declare
    v_def text := pg_get_functiondef('public.b2w_mcp_simular_assinatura(text,text,numeric,numeric,text)'::regprocedure);
    v_ant text;
begin
    if position('plano_premium' in v_def) > 0 then raise notice 'simulador ja atualizado'; return; end if;

    v_ant := v_def;
    v_def := replace(v_def, 'v_desc := public.fn_desconto_plano_vigente(v_conc);',
        'select p.desconto_assinante into v_desc from planos_assinatura_energia p where p.id = ponte_deskcomm.fn_plano_assinatura(v_conc, ''connect'');
    select p.desconto_assinante into v_premium from planos_assinatura_energia p where p.id = ponte_deskcomm.fn_plano_assinatura(v_conc, ''premium'');');
    if v_def = v_ant then raise exception 'simulador: linha do desconto nao encontrada'; end if;

    v_ant := v_def;
    v_def := replace(v_def, '    v_desc     numeric;', '    v_desc     numeric;
    v_premium  numeric;');
    if v_def = v_ant then raise exception 'simulador: declaracao nao encontrada'; end if;

    v_ant := v_def;
    v_def := replace(v_def, '''desconto_pct'', v_desc,', '''plano'', case when v_desc is not null then ''Connect'' end,
        ''desconto_pct'', v_desc,
        ''plano_premium'', case when v_premium is not null then jsonb_build_object(
            ''desconto_pct'', v_premium,
            ''economia_mensal'', case when v_kwh is not null then round(v_kwh * v_tarifa * v_premium / 100, 2) end,
            ''economia_anual'', case when v_kwh is not null then round(v_kwh * v_tarifa * v_premium / 100 * 12, 2) end) end,');
    if v_def = v_ant then raise exception 'simulador: retorno nao encontrado'; end if;

    execute v_def;
end $mig$;
