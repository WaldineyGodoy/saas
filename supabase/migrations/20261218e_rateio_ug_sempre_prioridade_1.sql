-- A UG é sempre a prioridade 1. UC com tipo_unidade vazio dava NULL em
-- "tipo_unidade = 'geradora'", e NULL vem primeiro no ORDER BY ... DESC.
do $patch$
declare d text; n text;
begin
    d := pg_get_functiondef('public.fn_ordem_rateio_usina(uuid)'::regprocedure);
    n := replace(d, $a$c.tipo_unidade, c.subscriber_id$a$, $b$coalesce(c.tipo_unidade, '') as tipo_unidade, c.subscriber_id$b$);
    n := replace(n, $a$(c.tipo_unidade = 'geradora'$a$, $b$(coalesce(c.tipo_unidade, '') = 'geradora'$b$);
    if position($c$coalesce(c.tipo_unidade, '') as tipo_unidade$c$ in n) = 0
       or position($c$(coalesce(c.tipo_unidade, '') = 'geradora'$c$ in n) = 0 then
        raise exception 'patch de fn_ordem_rateio_usina nao aplicou';
    end if;
    execute n;
end $patch$;

-- Reordena as usinas com UC sem tipo e renova o card "criada" delas.
do $fix$
declare u uuid;
begin
    for u in select distinct usina_id from consumer_units where usina_id is not null and tipo_unidade is null loop
        perform fn_reordenar_prioridade_usina(u);
        if exists (select 1 from rateio_lists where usina_id = u and status = 'criada') then
            perform fn_gerar_lista_rateio_interno(u, 'quinzena');
        end if;
    end loop;
end $fix$;
