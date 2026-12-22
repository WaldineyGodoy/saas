-- UC com geração própria no imóvel + UC ainda não conectada à usina.
--
-- 1) A conta da concessionária compensa energia de duas origens: a usina (oUC)
--    e a geração instalada na própria UC (mUC). Só a da usina é cobrada.
--      consumo_compensado      = energia da usina (cobrança, repasse, recompensa)
--      compensado_proprio_kwh  = geração própria; null = não lido
--    O Fio B que a concessionária cobra sobre a geração própria é custo do
--    assinante e vai na tarifa_minima, sem desconto.
-- 2) UC que ainda não recebe energia da usina não gera cobrança: a fatura
--    nasce com antes_da_conexao = true, fica sem cálculo e fora da emissão.
--    Se vier crédito da usina, a própria conta prova a conexão e a trava sai.

alter table public.consumer_units add column if not exists geracao_propria boolean not null default false;
alter table public.invoices
    add column if not exists compensado_proprio_kwh numeric,
    add column if not exists tusd_compensado_proprio_unit numeric,
    add column if not exists antes_da_conexao boolean not null default false;

comment on column public.consumer_units.geracao_propria is 'Ha usina do proprio assinante instalada neste imovel (linhas mUC na conta). Essa energia nao e cobrada.';
comment on column public.invoices.consumo_compensado is 'kWh compensados com credito da usina (oUC). A geracao propria fica em compensado_proprio_kwh. Em UC geradora e o total.';
comment on column public.invoices.compensado_proprio_kwh is 'kWh compensados com geracao da propria UC (mUC). Nao e cobrado. Null = nao lido.';
comment on column public.invoices.antes_da_conexao is 'Conta de UC ainda nao conectada a usina: nao calcula nem emite. Falso libera a cobranca.';

-- ------------------------------------------------ UC conectada?
create or replace function public.fn_uc_aguarda_conexao(p_uc_id uuid)
returns boolean language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
    select coalesce((
        select coalesce(cu.tipo_unidade::text, 'beneficiaria') <> 'geradora'
           and (cu.status::text in ('em_ativacao', 'ativacao', 'aguardando_conexao')
                or (cu.usina_id is null
                    and cu.status::text in ('ativo', 'em_atraso', 'vinculado', 'em_transf_titularidade')))
          from public.consumer_units cu where cu.id = p_uc_id), false);
$$;
revoke all on function public.fn_uc_aguarda_conexao(uuid) from public, anon, authenticated;
grant execute on function public.fn_uc_aguarda_conexao(uuid) to service_role;

-- Avalia no momento em que a conta chega (valor deixa de ser vazio). Depois
-- disso não reavalia: assim a liberação feita à mão fica valendo.
create or replace function public.fn_invoice_antes_da_conexao()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp'
as $$
begin
    if coalesce(new.consumo_compensado, 0) > 0 then
        new.antes_da_conexao := false;
        return new;
    end if;

    if new.asaas_payment_id is not null or new.consolidated_invoice_id is not null
       or new.status::text not in ('sem_faturamento', 'ag_emissao_boleto') then
        return new;
    end if;

    if coalesce(new.valor_concessionaria, 0) > 0
       and (tg_op = 'INSERT' or coalesce(old.valor_concessionaria, 0) <= 0)
       and public.fn_uc_aguarda_conexao(new.uc_id) then
        new.antes_da_conexao := true;
        new.valor_a_pagar := 0;
        new.economia_reais := 0;
    end if;
    return new;
end;
$$;

drop trigger if exists tr_invoice_antes_da_conexao on public.invoices;
create trigger tr_invoice_antes_da_conexao
    before insert or update of valor_concessionaria, consumo_compensado on public.invoices
    for each row execute function public.fn_invoice_antes_da_conexao();

-- ------------------------------------------------ fatos pendentes
create or replace function public.fn_fatura_fatos_pendentes(p_invoice_id uuid)
returns text language sql stable security definer set search_path to 'public', 'pg_temp'
as $function$
    select case
        when i.id is null                            then 'fatura inexistente'
        when i.antes_da_conexao                      then 'UC ainda nao conectada a usina: conta nao e cobrada do assinante'
        when i.valor_concessionaria is null          then 'valor da conta ausente'
        when i.consumo_kwh is null                   then 'consumo (kWh) nao lido'
        when i.consumo_compensado is null            then 'compensado (kWh) nao lido'
        when cu.geracao_propria
         and i.compensado_proprio_kwh is null        then 'geracao propria (kWh) nao lida'
        when i.consumo_compensado > 0
         and i.compensado_proprio_kwh > 0
         and (i.tusd_compensado_proprio_unit is null or i.tusd_consumo_unit is null)
                                                     then 'tarifa da geracao propria nao lida'
        when i.consumo_compensado = 0
         and i.valor_concessionaria <= 0             then 'valor da conta ausente'
        when i.iluminacao_publica is null            then 'iluminacao publica nao lida'
        when i.outros_lancamentos is null            then 'outros lancamentos nao lidos'
    end
      from (select 1) um
      left join public.invoices i on i.id = p_invoice_id
      left join public.consumer_units cu on cu.id = i.uc_id;
$function$;

-- ------------------------------------------------ funções grandes: troca pontual
-- Cada troca tem de casar exatamente uma vez; senão a migração inteira volta.
do $patch$
declare
    t record; d text; feitos int := 0;
begin
    for t in select * from (values
        -- cálculo
        (1, 'public.fn_calcular_fatura_nucleo(uuid,boolean)',
         $a$i.valor_concessionaria, i.asaas_payment_id, i.abatimento_indicacao,$a$,
         $b$i.valor_concessionaria, i.asaas_payment_id, i.abatimento_indicacao,
           coalesce(i.compensado_proprio_kwh, 0) as proprio_kwh,
           coalesce(public.fn_fio_b_apurado(i.tusd_consumo_unit, i.tusd_compensado_proprio_unit), 0) as proprio_fio_b,$b$),
        (2, 'public.fn_calcular_fatura_nucleo(uuid,boolean)',
         $a$tarifa_minima := round(greatest(0, (coalesce(f.consumo_kwh, 0) - coalesce(f.consumo_compensado, 0)) * v_tarifa), 2);$a$,
         $b$-- Geracao propria (20261222a): o kWh sai da cobranca; fica so o Fio B dela.
        tarifa_minima := round(greatest(0, (coalesce(f.consumo_kwh, 0) - coalesce(f.consumo_compensado, 0) - f.proprio_kwh) * v_tarifa)
                               + f.proprio_kwh * f.proprio_fio_b, 2);$b$),
        -- demonstrativo
        (3, 'public.fn_demonstrativo_fatura(uuid)',
         $a$            coalesce(i.consumo_reais, 0)        as consumo_reais,$a$,
         $b$            coalesce(i.compensado_proprio_kwh, 0) as compensado_proprio_kwh,
            coalesce(i.consumo_reais, 0)        as consumo_reais,$b$),
        (4, 'public.fn_demonstrativo_fatura(uuid)',
         $a$greatest(0, b.consumo_kwh - b.compensado_kwh)$a$,
         $b$greatest(0, b.consumo_kwh - b.compensado_kwh - b.compensado_proprio_kwh)$b$),
        (5, 'public.fn_demonstrativo_fatura(uuid)',
         $a$            c.nao_compensado_kwh,$a$,
         $b$            c.compensado_proprio_kwh,
            c.nao_compensado_kwh,$b$),
        -- auditoria
        (6, 'public.fn_auditar_fatura(uuid)',
         $a$cu.data_desligamento, cu.nao_faturavel$a$,
         $b$cu.data_desligamento, cu.nao_faturavel,
           cu.geracao_propria, i.compensado_proprio_kwh, i.antes_da_conexao$b$),
        (7, 'public.fn_auditar_fatura(uuid)',
         $a$    if v_periodo = 'pos_desligamento' then$a$,
         $b$    -- 20261222a: conta de UC que ainda nao recebe energia da usina.
    if f.antes_da_conexao then
        codigo := 'uc_nao_conectada'; severidade := 'bloqueio';
        mensagem := format('UC %s ainda nao estava conectada a usina quando esta conta chegou: ela nao gera cobranca ao assinante. Se a B2W pagou esta conta e ela deve ser repassada, libere a cobranca no resumo da fatura.', f.numero_uc);
        return next; return;
    end if;

    -- 20261222a: geracao da propria UC sem a marcacao no cadastro.
    if f.tipo_unidade is distinct from 'geradora' and coalesce(f.compensado_proprio_kwh, 0) > 0
       and not coalesce(f.geracao_propria, false) then
        codigo := 'geracao_propria_nao_marcada'; severidade := 'bloqueio';
        mensagem := format('A conta da UC %s compensou %s kWh de geracao propria no imovel, mas o cadastro nao tem essa marcacao. Conferir e marcar "Geracao propria no imovel" na UC (Faturas e Contas de Energia).',
                           f.numero_uc, round(f.compensado_proprio_kwh)); return next;
    end if;

    if v_periodo = 'pos_desligamento' then$b$),
        -- fila de emissão: a conta retida não conta como pendência do ciclo
        (8, 'public.fn_fila_emissao_faturas(integer)',
         $a$          and i.status::text <> 'cancelado'
$a$,
         $b$          and i.status::text <> 'cancelado'
          and not i.antes_da_conexao
$b$),
        (9, 'public.fn_fila_emissao_faturas(integer)',
         $a$        where coalesce(cu.nao_faturavel, false) = false
          and coalesce(cu.tipo_unidade, 'beneficiaria') <> 'geradora'
          and (cu.status::text in$a$,
         $b$        where coalesce(cu.nao_faturavel, false) = false
          and coalesce(cu.tipo_unidade, 'beneficiaria') <> 'geradora'
          and not exists (select 1 from invoices h
                           where h.uc_id = cu.id and h.mes_referencia = c.mes_referencia
                             and h.antes_da_conexao and h.status::text <> 'cancelado')
          and (cu.status::text in$b$),
        -- app do assinante
        (10, 'public.app_uc_detalhe(uuid)',
         $a$i.consumo_kwh, i.consumo_compensado, i.energia_injetada,$a$,
         $b$i.consumo_kwh, i.consumo_compensado, i.compensado_proprio_kwh, i.energia_injetada,$b$)
    ) v(ordem, funcao, de, para) order by ordem
    loop
        d := pg_get_functiondef(t.funcao::regprocedure);
        if (length(d) - length(replace(d, t.de, ''))) / length(t.de) <> 1 then
            raise exception 'troca % em % nao casou uma unica vez', t.ordem, t.funcao;
        end if;
        execute replace(d, t.de, t.para);
        feitos := feitos + 1;
    end loop;
    if feitos <> 10 then raise exception 'esperava 10 trocas, fez %', feitos; end if;
end $patch$;

-- A ponte recalcula também quando muda a geração própria ou a trava.
drop trigger if exists tr_ponte_calculo_fatura on public.invoices;
create trigger tr_ponte_calculo_fatura
    after insert or update of consumo_kwh, consumo_compensado, iluminacao_publica, outros_lancamentos,
        parcelamento, parcelamento_repassado, valor_concessionaria, te_apurado, tusd_apurado, status,
        compensado_proprio_kwh, tusd_compensado_proprio_unit, antes_da_conexao
    on public.invoices for each row execute function public.fn_ponte_calculo_fatura();
