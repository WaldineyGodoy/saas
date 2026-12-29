-- UC saldo no fim da fila do rateio (exceção aprovada pelo dono em 29/12/2026 à regra
-- de 19/10/2026, "maior conta primeiro").
--
-- A UC com saldo remanescente guarda a sobra do mês. Ela só gasta esse crédito quando
-- falta energia do mês para ela, então precisa ser a última: no overbook é a única
-- descoberta e cobre a falta com o próprio saldo. Depois dela fica só a conta saldo sem
-- franquia contratada (franquia <= 1), depósito antigo de crédito.
--
-- Vale para rateio por prioridade. Mesma ordem de src/lib/estrategiaSaldo.js.
-- Nada muda em lista já gerada nem em consumer_units: a função só é usada pela próxima
-- lista e pela próxima reordenação (TT concluída, vínculo, cancelamento).

create or replace function public.fn_ordem_rateio_usina(p_usina_id uuid)
returns table (uc_id uuid, ordem integer)
language sql
stable
security definer
set search_path to 'public'
as $function$
    with base as (
        select c.id, coalesce(c.tipo_unidade, '') as tipo_unidade, c.subscriber_id, c.numero_uc,
               coalesce(c.franquia, 0) as f,
               (coalesce(c.tipo_unidade, '') = 'geradora'
                or c.status::text in ('ativo', 'em_atraso', 'aguardando_conexao')) as elegivel,
               case
                   when coalesce(c.tipo_unidade, '') = 'geradora' then 0
                   when coalesce(u.rateio_type, 'prioridade') = 'porcentagem' then 0
                   when coalesce(c.franquia, 0) <= 1 then 2
                   when coalesce(c.saldo_remanescente, false) then 1
                   else 0
               end as fim_da_fila
          from consumer_units c
          join usinas u on u.id = c.usina_id
         where c.usina_id = p_usina_id
    ), assinante as (
        select subscriber_id, max(f) as maior, sum(f) as total
          from base where elegivel group by subscriber_id
    )
    select b.id,
           (row_number() over (
               order by (b.tipo_unidade = 'geradora') desc,
                        b.elegivel desc,
                        b.fim_da_fila,
                        a.maior desc nulls last, a.total desc nulls last, b.subscriber_id,
                        b.f desc, b.numero_uc))::int
      from base b
      left join assinante a on a.subscriber_id is not distinct from b.subscriber_id;
$function$;

revoke all on function public.fn_ordem_rateio_usina(uuid) from public, anon, authenticated;
