# Clara · Assinantes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pôr no ar a agente "Clara · Assinantes" no número principal do Deskcomm. Ela atende o
assinante (plano, fatura, vencimento, segunda via, "já paguei", pedidos que viram protocolo), e
os avisos de assinante da régua do CRM passam a sair do número principal, para que a resposta
caia nela.

**Architecture:** As três ferramentas novas entram no servidor MCP da B2W (`b2w-mcp`) como um
módulo `assinante.ts`. Ele é puro e testável no vitest, e acessa o banco só por RPCs
`security definer` restritas a `service_role`. A agente é criada pelo script
`base_clara.sql`, no molde de `base_paula.sql`, e o FAQ entra pela `deskcomm-base`. A régua
continua no CRM: `fn_dispatch_notification` desvia para a Edge Function nova `aviso-assinante`
os gatilhos com `enviar_por = 'deskcomm'`. A função envia pelo MCP do Deskcomm e marca a
conversa para a Clara com a passagem explícita (`active_agent_transfer_at`).

**Tech Stack:** Postgres (Supabase, migrations SQL e plpgsql), Edge Functions Deno/TypeScript,
vitest, React (CRM), Deskcomm (MCP `/api/mcp`, roteador de agentes).

**Spec:** `docs/superpowers/specs/2026-12-11-clara-assinantes-design.md`. A §10 prevalece sobre
as seções anteriores.

## Global Constraints

- O repositório `saas` é PÚBLICO: nada de nome, telefone, CPF, valor ou UC de cliente em
  arquivo, teste, commit ou PR. Os testes usam dados fictícios.
- Migration, deploy de Edge Function, script no banco de produção e publicação de agente só com
  o ok do dono, dado na conversa principal. Cada passo de produção abaixo está marcado
  **[PRODUÇÃO]**.
- Telefone sempre comparado com `public.central_mesmo_telefone(a, b)` (DDD + últimos 8 dígitos).
- O telefone do contato vem do cabeçalho `X-Deskcomm-Contato-Telefone`, nunca de argumento da
  ferramenta.
- Prazos de protocolo: 2 dias úteis; 1 dia útil para `cancelamento` e para `prioridade = 'alta'`.
  Dias úteis por `public.fn_eh_dia_util(date)`.
- Assinantes atendidos: `subscribers.status in ('ativacao','contrato_assinado','ativo','cancelado_inadimplente')`.
- A FAQ não tem valor nenhum: sem `R$`, percentual ou "por cento".
- A Edge Function antiga `deskcomm-enviar-mensagem` continua desligada; não a reaproveite.
- Horários de banco e log estão em UTC; relatórios ao dono, em Brasília (UTC-3).
- `execute_sql` com `ROLLBACK` desfaz tudo da mesma chamada: alterar, conferir e testar em
  chamadas separadas. Testes de SQL usam um `DO` que termina com `raise exception 'RESULTADO: %'`
  (desfaz tudo e mostra o resultado).
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Worktree: `.claude/worktrees/clara-assinantes`, branch `feat/clara-assinantes`. Rode tudo de lá.

## File Structure

| Arquivo | Responsabilidade |
|---|---|
| `supabase/migrations/20261211a_clara_assinantes.sql` (novo) | `fn_somar_dias_uteis`, tabela de tentativas, RPCs `b2w_mcp_assinantes_do_telefone`, `b2w_mcp_assinante`, `b2w_mcp_segunda_via`, `b2w_mcp_registrar_pedido`; `b2w_mcp_identificar` com `assinante` |
| `scripts/deskcomm/testar_clara_rpcs.sql` (novo) | Teste das RPCs com dados fictícios, sempre desfeito |
| `supabase/functions/b2w-mcp/assinante.ts` (novo) | Definição e validação das 3 ferramentas; `chamarAssinante` |
| `supabase/functions/b2w-mcp/logica.ts` | Registra as ferramentas; `Identificacao.assinante` |
| `supabase/functions/b2w-mcp/index.ts` | Dependências reais (RPCs) da Clara |
| `tests/clara-assinantes.test.ts` (novo) | Testes do `assinante.ts` via `responder` |
| `tests/b2w-mcp.test.ts` | `tools/list` com as ferramentas novas |
| `supabase/functions/deskcomm-base/bases/assinantes-faq.ts` (novo) | FAQ da Clara |
| `supabase/functions/deskcomm-base/index.ts` | Registra a fonte `assinantes_faq` |
| `tests/clara-faq.test.ts` (novo) | FAQ sem valores e bem formada |
| `scripts/deskcomm/base_clara.sql` (novo) | Agente, versão publicada, membro do roteador e regra da Bel |
| `scripts/deskcomm/base_paula.sql` | Paula passa dúvida de assinante para a Clara |
| `supabase/migrations/20261211b_regua_pelo_deskcomm.sql` (novo) | `notification_triggers.enviar_por`, desvio no `fn_dispatch_notification`, RPC de marcação, cron de varredura |
| `supabase/functions/aviso-assinante/logica.ts` (novo) | Janela do gatilho, decisão retry/failed, papel do destinatário |
| `supabase/functions/aviso-assinante/index.ts` (novo) | Envio pelo Deskcomm e marcação da conversa |
| `tests/aviso-assinante.test.ts` (novo) | Testes de `logica.ts` |
| `src/lib/enviarPor.js` (novo) + `tests/enviar-por.test.js` (novo) | Regra de quando o seletor aparece e qual valor salvar |
| `src/pages/settings/components/MessageTriggerModal.jsx` | Seletor "Enviar por" |

---

# Etapa 1: a Clara atende quem chama

### Task 1: RPCs da Clara (migration A)

**Files:**
- Create: `supabase/migrations/20261211a_clara_assinantes.sql`
- Create: `scripts/deskcomm/testar_clara_rpcs.sql`

**Interfaces:**
- Consumes: `public.central_mesmo_telefone(text,text)`, `public.fn_eh_dia_util(date)`,
  `ponte_deskcomm.fn_telefone(text)` (já existem).
- Produces (todas `returns jsonb`, só `service_role`):
  - `public.b2w_mcp_assinante(p_telefone text)`
  - `public.b2w_mcp_segunda_via(p_telefone text, p_fatura_id uuid, p_cpf_cnpj text, p_numero_uc text)`
  - `public.b2w_mcp_registrar_pedido(p_telefone text, p_tipo text, p_uc_id uuid, p_fatura_id uuid, p_resumo text, p_prioridade text, p_conta text)`
  - `public.b2w_mcp_identificar(p_telefone text)`, agora com a chave `assinante boolean`
  - `public.fn_somar_dias_uteis(p_inicio date, p_n int) returns date`

- [ ] **Step 1: Escrever a migration**

Create `supabase/migrations/20261211a_clara_assinantes.sql`:

```sql
-- Clara · Assinantes (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §3 e §10).
-- RPCs do b2w-mcp (so service_role). O telefone vem do cabecalho do Deskcomm, nunca do modelo.

-- ---------------------------------------------------------------------------
-- Dias uteis
-- ---------------------------------------------------------------------------
create or replace function public.fn_somar_dias_uteis(p_inicio date, p_n int)
returns date language plpgsql immutable as $$
declare d date := p_inicio; n int := 0;
begin
    while n < greatest(p_n, 0) loop
        d := d + 1;
        if public.fn_eh_dia_util(d) then n := n + 1; end if;
    end loop;
    return d;
end $$;

-- ---------------------------------------------------------------------------
-- Tentativas de segunda via por CPF/CNPJ + UC (bloqueio: 3 recusas por hora)
-- ---------------------------------------------------------------------------
create table if not exists public.b2w_mcp_segunda_via_tentativas (
    id         bigint generated always as identity primary key,
    telefone   text not null,
    ok         boolean not null,
    criado_em  timestamptz not null default now()
);
create index if not exists b2w_mcp_sv_tent_tel on public.b2w_mcp_segunda_via_tentativas (telefone, criado_em desc);
alter table public.b2w_mcp_segunda_via_tentativas enable row level security;
revoke all on public.b2w_mcp_segunda_via_tentativas from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Titulares deste telefone
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_assinantes_do_telefone(p_telefone text)
returns setof public.subscribers
language sql stable security definer set search_path = public, pg_temp
as $$
    select s.* from public.subscribers s
     where p_telefone is not null
       and s.status::text in ('ativacao', 'contrato_assinado', 'ativo', 'cancelado_inadimplente')
       and public.central_mesmo_telefone(s.phone, p_telefone)
$$;

-- Campos de pagamento de uma fatura (o que vai na segunda via).
create or replace function public.b2w_mcp_pagamento_da_fatura(i public.invoices)
returns jsonb language sql stable set search_path = public, pg_temp as $$
    select jsonb_build_object(
        'fatura_id', i.id,
        'mes_referencia', to_char(i.mes_referencia, 'YYYY-MM'),
        'valor', i.valor_a_pagar,
        'vencimento', i.vencimento,
        'vencida', i.status::text = 'atrasado' or i.vencimento < (now() at time zone 'America/Sao_Paulo')::date,
        'paga', i.status::text = 'pago' or i.asaas_status in ('RECEIVED', 'PAID'),
        'link_boleto', i.asaas_boleto_url,
        'linha_digitavel', i.linha_digitavel,
        'pix_copia_e_cola', i.pix_string,
        'pdf', i.asaas_pdf_storage_url)
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_assinante: tudo do titular dono do telefone
-- ---------------------------------------------------------------------------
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
               'cobranca_consolidada', s.billing_mode = 'consolidated',
               'ucs', (select coalesce(jsonb_agg(jsonb_build_object(
                           'uc_id', u.id,
                           'numero_uc', u.numero_uc,
                           'endereco', nullif(btrim(concat_ws(', ', u.address ->> 'rua', u.address ->> 'numero')), ''),
                           'cidade', u.address ->> 'cidade',
                           'concessionaria', u.concessionaria,
                           'status', u.status,
                           'desconto_pct', u.desconto_assinante,
                           'dia_vencimento', u.dia_vencimento,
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
                                                'saldo_kwh', i.saldo_kwh)
                                            order by i.mes_referencia desc), '[]'::jsonb)
                                         from (select * from public.invoices i
                                                where i.uc_id = u.id
                                                  and not coalesce(i.is_placeholder, false)
                                                  and i.status::text not in ('cancelado', 'sem_faturamento')
                                                order by i.mes_referencia desc limit 6) i))
                           order by u.created_at), '[]'::jsonb)
                         from public.consumer_units u
                        where u.subscriber_id = s.id
                          and u.status::text not in ('cancelado'))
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

-- ---------------------------------------------------------------------------
-- b2w_mcp_segunda_via
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_segunda_via(
    p_telefone text, p_fatura_id uuid, p_cpf_cnpj text, p_numero_uc text)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
    i        public.invoices;
    v_doc    text := regexp_replace(coalesce(p_cpf_cnpj, ''), '\D', '', 'g');
    v_uc_num text := regexp_replace(coalesce(p_numero_uc, ''), '\D', '', 'g');
    v_uc     uuid;
    v_abertas jsonb;
begin
    -- 1. Titular: fatura de uma UC dele.
    if p_fatura_id is not null then
        select f.* into i from public.invoices f
          join public.consumer_units u on u.id = f.uc_id
         where f.id = p_fatura_id
           and u.subscriber_id in (select s.id from public.b2w_mcp_assinantes_do_telefone(p_telefone) s);
        if not found then
            return jsonb_build_object('ok', false, 'motivo', 'fatura_nao_e_deste_titular');
        end if;
        return jsonb_build_object('ok', true, 'titular', true, 'faturas', jsonb_build_array(public.b2w_mcp_pagamento_da_fatura(i)));
    end if;

    -- 2. Outro telefone: CPF/CNPJ + UC, com bloqueio de 3 recusas por hora.
    if (select count(*) from public.b2w_mcp_segunda_via_tentativas t
         where t.telefone = coalesce(p_telefone, '') and not t.ok and t.criado_em > now() - interval '1 hour') >= 3 then
        return jsonb_build_object('ok', false, 'motivo', 'bloqueado');
    end if;
    if length(v_doc) not in (11, 14) or length(v_uc_num) < 4 then
        return jsonb_build_object('ok', false, 'motivo', 'dados_incompletos');
    end if;

    select u.id into v_uc
      from public.consumer_units u
      join public.subscribers s on s.id = u.subscriber_id
     where regexp_replace(coalesce(u.numero_uc, ''), '\D', '', 'g') = v_uc_num
       and (regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g') = v_doc
            or regexp_replace(coalesce(u.cpf_cnpj_fatura, ''), '\D', '', 'g') = v_doc)
     limit 1;

    insert into public.b2w_mcp_segunda_via_tentativas (telefone, ok) values (coalesce(p_telefone, ''), v_uc is not null);
    if v_uc is null then
        return jsonb_build_object('ok', false, 'motivo', 'nao_confere');
    end if;

    select coalesce(jsonb_agg(public.b2w_mcp_pagamento_da_fatura(f) order by f.vencimento), '[]'::jsonb)
      into v_abertas
      from (select * from public.invoices f
             where f.uc_id = v_uc and f.status::text in ('a_vencer', 'atrasado')
               and not coalesce(f.is_placeholder, false)
             order by f.vencimento limit 3) f;

    return jsonb_build_object('ok', true, 'titular', false, 'faturas', v_abertas);
end
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_registrar_pedido: protocolo + historico (so o titular do telefone)
-- ---------------------------------------------------------------------------
create or replace function public.b2w_mcp_registrar_pedido(
    p_telefone text, p_tipo text, p_uc_id uuid, p_fatura_id uuid, p_resumo text,
    p_prioridade text default 'normal', p_conta text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
    u        public.consumer_units;
    v_titulo text;
    v_prazo  int;
    v_ate    date;
    v_proto  public.protocols;
    v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
    v_texto  text;
    v_meta   jsonb;
begin
    if p_tipo not in ('contestacao', 'parcelamento', 'alteracao_vencimento', 'cancelamento',
                      'pagamento_nao_compensado', 'outro') then
        return jsonb_build_object('ok', false, 'motivo', 'tipo_invalido');
    end if;
    if nullif(btrim(coalesce(p_resumo, '')), '') is null then
        return jsonb_build_object('ok', false, 'motivo', 'resumo_vazio');
    end if;

    select x.* into u from public.consumer_units x
     where x.id = p_uc_id
       and x.subscriber_id in (select s.id from public.b2w_mcp_assinantes_do_telefone(p_telefone) s);
    if not found then
        return jsonb_build_object('ok', false, 'motivo', 'uc_nao_e_deste_titular');
    end if;
    if p_fatura_id is not null
       and not exists (select 1 from public.invoices f where f.id = p_fatura_id and f.uc_id = u.id) then
        return jsonb_build_object('ok', false, 'motivo', 'fatura_nao_e_desta_uc');
    end if;

    v_titulo := case p_tipo
        when 'contestacao' then 'Contestação de valor'
        when 'parcelamento' then 'Pedido de parcelamento'
        when 'alteracao_vencimento' then 'Alteração de vencimento'
        when 'cancelamento' then 'Pedido de cancelamento'
        when 'pagamento_nao_compensado' then 'Pagamento não compensado'
        else 'Atendimento ao assinante' end
        || ' - UC ' || coalesce(u.numero_uc, '?');

    -- Mesmo pedido aberto nas ultimas 24 h: devolve o existente (o modelo pode chamar duas vezes).
    select * into v_proto from public.protocols p
     where p.title = v_titulo and p.status in ('gerar', 'em_tratativa', 'atrasado')
       and p.linked_entity_id = coalesce(p_fatura_id, u.id)
       and p.created_at > now() - interval '24 hours'
     order by p.created_at desc limit 1;
    if found then
        return jsonb_build_object('ok', true, 'ja_existia', true,
            'protocolo', upper(left(v_proto.id::text, 8)),
            'prazo_dias_uteis', v_proto.deadline_days,
            'prazo_ate', to_char(v_proto.due_date at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'));
    end if;

    v_prazo := case when p_tipo = 'cancelamento' or p_prioridade = 'alta' then 1 else 2 end;
    v_ate   := public.fn_somar_dias_uteis(v_hoje, v_prazo);

    insert into public.protocols (title, description, status, linked_entity_type, linked_entity_id,
                                  deadline_days, due_date, created_by)
    values (v_titulo,
            btrim(p_resumo) || E'\n\nRegistrado pela Clara (WhatsApp)'
                || case when p_prioridade = 'alta' then ' - PRIORIDADE ALTA' else '' end || '.',
            'gerar',
            case when p_fatura_id is not null then 'conta_energia' else 'unidade_consumidora' end,
            coalesce(p_fatura_id, u.id), v_prazo,
            (v_ate + time '18:00') at time zone 'America/Sao_Paulo', null)
    returning * into v_proto;

    if p_tipo = 'contestacao' and p_conta = 'concessionaria' and p_fatura_id is not null then
        update public.invoices
           set energy_bill_status = case when energy_bill_status in ('pago', 'inconsistente_pago', 'contestada_pago')
                                         then 'contestada_pago' else 'contestada' end
         where id = p_fatura_id
           and coalesce(energy_bill_status, '') not in ('contestada', 'contestada_pago');
    end if;

    v_texto := 'Clara registrou pelo WhatsApp: ' || v_titulo || ' (protocolo ' || upper(left(v_proto.id::text, 8))
               || ', retorno até ' || to_char(v_ate, 'DD/MM/YYYY') || ').';
    v_meta  := jsonb_build_object('origem', 'clara_assinantes', 'protocol_id', v_proto.id, 'tipo', p_tipo, 'message', v_texto);
    insert into public.crm_history (entity_type, entity_id, content, metadata)
    values ('uc', u.id, v_texto, v_meta), ('protocol', v_proto.id, v_texto, v_meta);
    if p_fatura_id is not null then
        insert into public.crm_history (entity_type, entity_id, content, metadata)
        values ('invoice', p_fatura_id, v_texto, v_meta);
    end if;

    return jsonb_build_object('ok', true, 'ja_existia', false,
        'protocolo', upper(left(v_proto.id::text, 8)),
        'prazo_dias_uteis', v_prazo,
        'prazo_ate', to_char(v_ate, 'YYYY-MM-DD'));
end
$$;

-- ---------------------------------------------------------------------------
-- b2w_mcp_identificar: igual ao da Paula (20261207a) + assinante
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.b2w_mcp_identificar(p_telefone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_tel       text := ponte_deskcomm.fn_telefone(p_telefone);
    v_nome      text;
    v_parceiro  boolean;
    v_assinante boolean;
begin
    if v_tel is null then
        return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', false, 'assinante', false);
    end if;

    select exists (select 1 from public.originators_v2 o
                    where o.ativo and public.central_mesmo_telefone(o.phone, v_tel))
      into v_parceiro;
    select exists (select 1 from public.b2w_mcp_assinantes_do_telefone(v_tel)) into v_assinante;

    select n into v_nome from (
        select s.name as n from subscribers s
         where s.status in ('contrato_assinado', 'ativo', 'ativo_inadimplente')
           and ponte_deskcomm.fn_telefone(s.phone) = v_tel
        union all
        select f.name from suppliers f
         where f.status in ('ativo', 'contrato_assinado') and ponte_deskcomm.fn_telefone(f.phone) = v_tel
        union all
        select o.name from originators_v2 o
         where o.ativo and ponte_deskcomm.fn_telefone(o.phone) = v_tel
    ) t limit 1;
    if found then
        return jsonb_build_object('tipo', 'cliente_ativo',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro, 'assinante', v_assinante);
    end if;

    select l.name into v_nome from leads l
     where ponte_deskcomm.fn_telefone(l.phone) = v_tel
       and l.arquivado_em is null
       and l.created_at < now() - interval '2 hours'
     order by l.updated_at desc nulls last
     limit 1;
    if found then
        return jsonb_build_object('tipo', 'lead_retorno',
                                  'primeiro_nome', nullif(split_part(btrim(coalesce(v_nome, '')), ' ', 1), ''),
                                  'parceiro', v_parceiro, 'assinante', v_assinante);
    end if;

    return jsonb_build_object('tipo', 'novo', 'primeiro_nome', null, 'parceiro', v_parceiro, 'assinante', v_assinante);
end
$function$;

revoke all on function public.b2w_mcp_assinantes_do_telefone(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_pagamento_da_fatura(public.invoices) from public, anon, authenticated;
revoke all on function public.b2w_mcp_assinante(text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_segunda_via(text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_registrar_pedido(text, text, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.b2w_mcp_identificar(text) from public, anon, authenticated;
grant execute on function public.b2w_mcp_assinante(text) to service_role;
grant execute on function public.b2w_mcp_segunda_via(text, uuid, text, text) to service_role;
grant execute on function public.b2w_mcp_registrar_pedido(text, text, uuid, uuid, text, text, text) to service_role;
grant execute on function public.b2w_mcp_identificar(text) to service_role;
```

- [ ] **Step 2: Escrever o teste das RPCs (sempre desfeito)**

Create `scripts/deskcomm/testar_clara_rpcs.sql`. Ele cria um assinante, uma UC e duas faturas
fictícias, chama as RPCs e termina com `raise exception`, que desfaz tudo:

```sql
-- Teste das RPCs da Clara com dados ficticios. Termina com raise exception: NADA fica gravado.
-- Rodar com execute_sql depois da migration 20261211a. Esperado: a mensagem "RESULTADO: {...}"
-- com todas as chaves "ok_*" = true.
do $t$
declare
    v_tel   text := '5599900000001';      -- telefone ficticio (DDD 99)
    v_outro text := '5599900000002';
    v_sub   uuid; v_uc uuid; v_f1 uuid; v_f2 uuid;
    r jsonb; res jsonb := '{}';
begin
    insert into subscribers (name, cpf_cnpj, phone, status)
    values ('Fulana Teste Clara', '000.000.001-91', v_tel, 'ativo') returning id into v_sub;
    insert into consumer_units (subscriber_id, numero_uc, status, address, desconto_assinante, dia_vencimento, concessionaria)
    values (v_sub, '99990001', 'ativo', '{"rua":"Rua Teste","numero":"1","cidade":"Cidade Teste"}', 15, 10, 'Concessionaria Teste')
    returning id into v_uc;
    insert into invoices (uc_id, status, mes_referencia, vencimento, valor_a_pagar, asaas_boleto_url, linha_digitavel, pix_string)
    values (v_uc, 'atrasado', date '2026-10-01', date '2026-11-10', 100, 'https://exemplo.test/b1', '0001', 'pix1') returning id into v_f1;
    insert into invoices (uc_id, status, mes_referencia, vencimento, valor_a_pagar, asaas_boleto_url, linha_digitavel, pix_string)
    values (v_uc, 'a_vencer', date '2026-11-01', date '2026-12-10', 120, 'https://exemplo.test/b2', '0002', 'pix2') returning id into v_f2;

    r := b2w_mcp_assinante(v_tel);
    res := res || jsonb_build_object('ok_assinante', (r->>'assinante')::boolean and jsonb_array_length(r->'titulares'->0->'ucs'->0->'faturas') = 2);
    r := b2w_mcp_assinante(v_outro);
    res := res || jsonb_build_object('ok_desconhecido', (r->>'assinante')::boolean = false);

    r := b2w_mcp_segunda_via(v_tel, v_f1, null, null);
    res := res || jsonb_build_object('ok_sv_titular', (r->>'ok')::boolean and r->'faturas'->0->>'link_boleto' = 'https://exemplo.test/b1');
    r := b2w_mcp_segunda_via(v_outro, v_f1, null, null);
    res := res || jsonb_build_object('ok_sv_fatura_alheia', r->>'motivo' = 'fatura_nao_e_deste_titular');
    r := b2w_mcp_segunda_via(v_outro, null, '00000000191', '99990001');
    res := res || jsonb_build_object('ok_sv_terceiro', (r->>'ok')::boolean and jsonb_array_length(r->'faturas') = 2
                                     and r->'faturas'->0 ? 'link_boleto' and not (r->'faturas'->0 ? 'consumo_kwh'));
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    perform b2w_mcp_segunda_via(v_outro, null, '11111111111', '99990001');
    r := b2w_mcp_segunda_via(v_outro, null, '00000000191', '99990001');
    res := res || jsonb_build_object('ok_sv_bloqueio', r->>'motivo' = 'bloqueado');

    r := b2w_mcp_registrar_pedido(v_tel, 'parcelamento', v_uc, v_f1, 'Quer parcelar em 3 vezes', 'normal', null);
    res := res || jsonb_build_object('ok_pedido', (r->>'ok')::boolean and (r->>'prazo_dias_uteis')::int = 2 and length(r->>'protocolo') = 8);
    r := b2w_mcp_registrar_pedido(v_tel, 'parcelamento', v_uc, v_f1, 'Quer parcelar em 3 vezes', 'normal', null);
    res := res || jsonb_build_object('ok_pedido_dedupe', (r->>'ja_existia')::boolean);
    r := b2w_mcp_registrar_pedido(v_tel, 'cancelamento', v_uc, null, 'Vai mudar de casa', 'normal', null);
    res := res || jsonb_build_object('ok_cancelamento_1dia', (r->>'prazo_dias_uteis')::int = 1);
    r := b2w_mcp_registrar_pedido(v_outro, 'parcelamento', v_uc, null, 'x', 'normal', null);
    res := res || jsonb_build_object('ok_pedido_alheio', r->>'motivo' = 'uc_nao_e_deste_titular');
    res := res || jsonb_build_object('ok_historico', (select count(*) from crm_history where entity_type = 'uc' and entity_id = v_uc) = 2);

    r := b2w_mcp_identificar(v_tel);
    res := res || jsonb_build_object('ok_identificar', (r->>'assinante')::boolean);
    res := res || jsonb_build_object('ok_dias_uteis', fn_somar_dias_uteis(date '2026-12-11', 2) = date '2026-12-15');

    raise exception 'RESULTADO: %', res;
end
$t$;
```

- [ ] **Step 3: [PRODUÇÃO] Aplicar a migration** (com o ok do dono)

Use a ferramenta `apply_migration` do Supabase (projeto `abbysvxnnhwvvzhftoms`) com o nome
`20261211a_clara_assinantes` e o conteúdo do arquivo.
Expected: sucesso, sem erro.

- [ ] **Step 4: Rodar o teste das RPCs**

Use `execute_sql` com o conteúdo de `scripts/deskcomm/testar_clara_rpcs.sql`.
Expected: erro `RESULTADO: {...}` com **todas** as chaves `ok_*` = `true`. Se alguma vier
`false`, corrija a migration (nova migration `20261211c_...` se a A já foi aplicada) e repita.
Se o insert fictício falhar por coluna obrigatória, acrescente ao insert do teste o valor
fictício que a coluna exige e repita.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261211a_clara_assinantes.sql scripts/deskcomm/testar_clara_rpcs.sql
git commit -m "feat(clara): RPCs do b2w-mcp para assinante, segunda via e pedidos

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Ferramentas no b2w-mcp (`assinante.ts`)

**Files:**
- Create: `supabase/functions/b2w-mcp/assinante.ts`
- Modify: `supabase/functions/b2w-mcp/logica.ts` (imports; `Identificacao`; `Dependencias`; `FERRAMENTAS`; `chamarFerramenta`; descrição de `b2w_identificar_contato`)
- Modify: `supabase/functions/b2w-mcp/index.ts` (dependência `assinante`)
- Create: `tests/clara-assinantes.test.ts`
- Modify: `tests/b2w-mcp.test.ts` (lista do `tools/list`)

**Interfaces:**
- Consumes: as RPCs da Task 1.
- Produces:
  - `DependenciasAssinante { assinante(tel): Promise<Record<string,unknown>>; segundaVia(tel, a: { fatura_id: string|null; cpf_cnpj: string|null; numero_uc: string|null }): Promise<Record<string,unknown>>; registrarPedido(tel, a: PedidoValido): Promise<Record<string,unknown>> }`
  - `PedidoValido { tipo: TipoPedido; uc_id: string; fatura_id: string|null; resumo: string; prioridade: 'normal'|'alta'; conta: 'b2w'|'concessionaria'|null }`
  - Nomes das ferramentas no Deskcomm: `mcp_externo:leitura:b2w_assinante`, `mcp_externo:leitura:b2w_segunda_via`, `mcp_externo:escrita:b2w_registrar_pedido`.

- [ ] **Step 1: Escrever os testes que falham**

Create `tests/clara-assinantes.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { responder, FERRAMENTAS, type Dependencias } from '../supabase/functions/b2w-mcp/logica'
import { validarPedido, soDigitos } from '../supabase/functions/b2w-mcp/assinante'

const UC = '11111111-1111-4111-8111-111111111111'
const FAT = '22222222-2222-4222-8222-222222222222'

const base = (over: Partial<Dependencias> = {}): Dependencias => ({
    concessionaria: vi.fn(), identificar: vi.fn(), simular: vi.fn(), statusAdesao: vi.fn(),
    assinante: {
        assinante: vi.fn(async () => ({ assinante: true, primeiro_nome: 'Fulana', titulares: [] })),
        segundaVia: vi.fn(async () => ({ ok: true, faturas: [] })),
        registrarPedido: vi.fn(async () => ({ ok: true, protocolo: 'ABCDEF12', prazo_dias_uteis: 2 })),
    },
    ...over,
} as unknown as Dependencias)
const chamar = (name: string, args: unknown, d: Dependencias, telefone: string | null = '5599900000001') =>
    responder({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { telefone }, d) as Promise<any>

describe('Clara: ferramentas anunciadas', () => {
    it('as três ferramentas estão no tools/list; só registrar_pedido escreve', () => {
        const nomes = FERRAMENTAS.map((f) => f.name)
        expect(nomes).toEqual(expect.arrayContaining(['b2w_assinante', 'b2w_segunda_via', 'b2w_registrar_pedido']))
        const porNome = Object.fromEntries(FERRAMENTAS.map((f) => [f.name, f])) as any
        expect(porNome.b2w_assinante.annotations.readOnlyHint).toBe(true)
        expect(porNome.b2w_segunda_via.annotations.readOnlyHint).toBe(true)
        expect(porNome.b2w_registrar_pedido.annotations.readOnlyHint).toBe(false)
    })
})

describe('b2w_assinante', () => {
    it('usa o telefone do cabeçalho, normalizado', async () => {
        const d = base()
        await chamar('b2w_assinante', {}, d, '(99) 90000-0001')
        expect((d as any).assinante.assinante).toHaveBeenCalledWith('5599900000001')
    })
    it('sem telefone: assinante=false sem consultar o banco', async () => {
        const d = base()
        const r = await chamar('b2w_assinante', {}, d, null)
        expect(r.result.structuredContent).toEqual({ assinante: false })
        expect((d as any).assinante.assinante).not.toHaveBeenCalled()
    })
})

describe('b2w_segunda_via', () => {
    it('com fatura_id passa só a fatura', async () => {
        const d = base()
        await chamar('b2w_segunda_via', { fatura_id: FAT }, d)
        expect((d as any).assinante.segundaVia).toHaveBeenCalledWith('5599900000001',
            { fatura_id: FAT, cpf_cnpj: null, numero_uc: null })
    })
    it('sem fatura_id exige CPF/CNPJ e número da UC; limpa a pontuação', async () => {
        const d = base()
        await chamar('b2w_segunda_via', { cpf_cnpj: '000.000.001-91', numero_uc: '9999-0001' }, d)
        expect((d as any).assinante.segundaVia).toHaveBeenCalledWith('5599900000001',
            { fatura_id: null, cpf_cnpj: '00000000191', numero_uc: '99990001' })
    })
    it('sem nada: erro de ferramenta, sem consultar o banco', async () => {
        const d = base()
        const r = await chamar('b2w_segunda_via', {}, d)
        expect(r.result.isError).toBe(true)
        expect((d as any).assinante.segundaVia).not.toHaveBeenCalled()
    })
    it('fatura_id que não é uuid é recusado', async () => {
        const d = base()
        const r = await chamar('b2w_segunda_via', { fatura_id: 'abc' }, d)
        expect(r.result.isError).toBe(true)
    })
})

describe('b2w_registrar_pedido', () => {
    it('valida e repassa o pedido', async () => {
        const d = base()
        const r = await chamar('b2w_registrar_pedido',
            { tipo: 'parcelamento', uc_id: UC, fatura_id: FAT, resumo: '  quer 3 parcelas  ' }, d)
        expect(r.result.structuredContent.protocolo).toBe('ABCDEF12')
        expect((d as any).assinante.registrarPedido).toHaveBeenCalledWith('5599900000001', {
            tipo: 'parcelamento', uc_id: UC, fatura_id: FAT, resumo: 'quer 3 parcelas', prioridade: 'normal', conta: null,
        })
    })
    it('sem telefone não registra', async () => {
        const d = base()
        const r = await chamar('b2w_registrar_pedido', { tipo: 'outro', uc_id: UC, resumo: 'x' }, d, null)
        expect(r.result.isError).toBe(true)
        expect((d as any).assinante.registrarPedido).not.toHaveBeenCalled()
    })
})

describe('validarPedido', () => {
    it('recusa tipo desconhecido, uc inválida e resumo vazio', () => {
        expect(validarPedido({ tipo: 'brinde', uc_id: UC, resumo: 'x' }).ok).toBe(false)
        expect(validarPedido({ tipo: 'outro', uc_id: '123', resumo: 'x' }).ok).toBe(false)
        expect(validarPedido({ tipo: 'outro', uc_id: UC, resumo: '   ' }).ok).toBe(false)
    })
    it('contestação exige a conta (b2w ou concessionaria)', () => {
        expect(validarPedido({ tipo: 'contestacao', uc_id: UC, resumo: 'valor alto' }).ok).toBe(false)
        const v = validarPedido({ tipo: 'contestacao', uc_id: UC, resumo: 'valor alto', conta: 'concessionaria' })
        expect(v.ok && v.valor.conta).toBe('concessionaria')
    })
    it('prioridade só aceita alta; o resto vira normal', () => {
        const v = validarPedido({ tipo: 'outro', uc_id: UC, resumo: 'x', prioridade: 'urgentíssima' })
        expect(v.ok && v.valor.prioridade).toBe('normal')
        const a = validarPedido({ tipo: 'outro', uc_id: UC, resumo: 'x', prioridade: 'alta' })
        expect(a.ok && a.valor.prioridade).toBe('alta')
    })
    it('soDigitos', () => {
        expect(soDigitos('12.345-6')).toBe('123456')
        expect(soDigitos(42)).toBe('42')
        expect(soDigitos(undefined)).toBeNull()
    })
})
```

In `tests/b2w-mcp.test.ts`, find the test `'tools/list anuncia as ferramentas b2w_ ...'` and change its
expected array so the three new names come right after `'b2w_programa_parceiros'`:

```ts
            'b2w_parceiro', 'b2w_programa_parceiros',
            'b2w_assinante', 'b2w_segunda_via', 'b2w_registrar_pedido',
```

- [ ] **Step 2: Rodar para ver falhar**

Run: `npx vitest run tests/clara-assinantes.test.ts tests/b2w-mcp.test.ts`
Expected: FAIL (`Cannot find module .../assinante` e a lista do `tools/list` diferente).

- [ ] **Step 3: Implementar `assinante.ts`**

Create `supabase/functions/b2w-mcp/assinante.ts`:

```ts
/**
 * Ferramentas da Clara · Assinantes no servidor MCP da B2W
 * (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §3 e §10).
 *
 *   b2w_assinante         — tudo do titular dono do telefone: UCs, plano, desconto, vencimento,
 *                           últimas faturas com detalhamento e o último aviso da régua.
 *   b2w_segunda_via       — boleto, Pix e linha digitável. Titular: por fatura_id. Outro telefone:
 *                           CPF/CNPJ + número da UC, e só os dados de pagamento (até 3 em aberto).
 *   b2w_registrar_pedido  — abre protocolo (contestação, parcelamento, vencimento, cancelamento,
 *                           pagamento não compensado, outro) numa UC do titular do telefone.
 *
 * O telefone vem do cabeçalho X-Deskcomm-Contato-Telefone. Sem dependência de Deno nem de
 * Supabase: roda na Edge Function e no vitest.
 */

export const TIPOS_PEDIDO = [
    'contestacao', 'parcelamento', 'alteracao_vencimento', 'cancelamento', 'pagamento_nao_compensado', 'outro',
] as const
export type TipoPedido = typeof TIPOS_PEDIDO[number]

export interface PedidoValido {
    tipo: TipoPedido
    uc_id: string
    fatura_id: string | null
    resumo: string
    prioridade: 'normal' | 'alta'
    conta: 'b2w' | 'concessionaria' | null
}

export interface DependenciasAssinante {
    assinante(telefone: string): Promise<Record<string, unknown>>
    segundaVia(telefone: string, a: { fatura_id: string | null; cpf_cnpj: string | null; numero_uc: string | null }):
        Promise<Record<string, unknown>>
    registrarPedido(telefone: string, a: PedidoValido): Promise<Record<string, unknown>>
}

export const NOMES_ASSINANTE = new Set(['b2w_assinante', 'b2w_segunda_via', 'b2w_registrar_pedido'])

export const FERRAMENTAS_ASSINANTE = [
    {
        name: 'b2w_assinante',
        title: 'Dados do assinante desta conversa',
        description:
            'Dados do ASSINANTE (titular) dono do telefone desta conversa. assinante=false: o telefone não é de ' +
            'assinante. assinante=true: primeiro_nome e titulares[], cada um com ucs[] (uc_id, numero_uc, endereco, ' +
            'cidade, concessionaria, status, desconto_pct, dia_vencimento) e faturas[] das últimas 6 (fatura_id, ' +
            'mes_referencia, valor, vencimento, vencida, paga, status, status_asaas, link_boleto, linha_digitavel, ' +
            'pix_copia_e_cola, pdf e o detalhamento: consumo_kwh, consumo_compensado_kwh, tarifa_concessionaria, ' +
            'desconto_aplicado, economia, iluminacao_publica, outros_lancamentos, valor_conta_concessionaria, saldo_kwh). ' +
            'ultimo_aviso: o último aviso automático enviado a este telefone nos últimos 7 dias (gatilho, entidade ' +
            'invoice/consumer_unit/subscriber, entidade_id, enviado_em) ou null. Não recebe argumentos.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'b2w_segunda_via',
        title: 'Segunda via da fatura',
        description:
            'Segunda via (link do boleto, Pix copia e cola, linha digitável, PDF, valor e vencimento). Se o telefone é ' +
            'do titular (b2w_assinante deu assinante=true), passe fatura_id. Se não é, passe cpf_cnpj do titular e ' +
            'numero_uc: volta só pagamento das faturas em aberto (até 3), sem detalhamento. ok=false com motivo: ' +
            'fatura_nao_e_deste_titular, dados_incompletos, nao_confere (CPF/CNPJ ou UC não batem) ou bloqueado ' +
            '(3 tentativas erradas na última hora: passe para a equipe). vencida=true: avise que pode haver juros e multa.',
        inputSchema: {
            type: 'object',
            properties: {
                fatura_id: { type: 'string', description: 'Id da fatura (de b2w_assinante), quando o telefone é do titular.' },
                cpf_cnpj: { type: 'string', description: 'CPF ou CNPJ do titular da conta, quando o telefone não é do titular.' },
                numero_uc: { type: 'string', description: 'Número da unidade consumidora, quando o telefone não é do titular.' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
        name: 'b2w_registrar_pedido',
        title: 'Registrar pedido do assinante',
        description:
            'Abre um protocolo para a equipe numa UC do titular deste telefone e registra no histórico. tipo: ' +
            'contestacao (exige conta = b2w ou concessionaria), parcelamento, alteracao_vencimento, cancelamento, ' +
            'pagamento_nao_compensado ou outro. resumo: o que a pessoa pediu e os dados que ela deu. prioridade = alta ' +
            'para cliente irritado ou que fala em Procon/advogado. Devolve protocolo (8 caracteres), prazo_dias_uteis e ' +
            'prazo_ate; ja_existia=true quando o mesmo pedido já estava aberto. Só funciona para o titular do telefone.',
        inputSchema: {
            type: 'object',
            properties: {
                tipo: { type: 'string', enum: [...TIPOS_PEDIDO] },
                uc_id: { type: 'string', description: 'uc_id de b2w_assinante.' },
                fatura_id: { type: 'string', description: 'fatura_id de b2w_assinante, quando o pedido é sobre uma fatura.' },
                resumo: { type: 'string', description: 'Resumo do pedido, em português.' },
                prioridade: { type: 'string', enum: ['normal', 'alta'] },
                conta: { type: 'string', enum: ['b2w', 'concessionaria'], description: 'Só na contestação: qual conta está errada.' },
            },
            required: ['tipo', 'uc_id', 'resumo'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function soDigitos(v: unknown): string | null {
    if (typeof v !== 'string' && typeof v !== 'number') return null
    const d = String(v).replace(/\D/g, '')
    return d ? d : null
}

const uuidOuNull = (v: unknown): string | null | false => {
    if (v === undefined || v === null || v === '') return null
    return typeof v === 'string' && UUID.test(v) ? v : false
}

export function validarPedido(a: any): { ok: true; valor: PedidoValido } | { ok: false; erro: string } {
    if (!TIPOS_PEDIDO.includes(a?.tipo)) return { ok: false, erro: `tipo deve ser um de: ${TIPOS_PEDIDO.join(', ')}.` }
    const uc = uuidOuNull(a?.uc_id)
    if (!uc) return { ok: false, erro: 'uc_id inválido: use o uc_id de b2w_assinante.' }
    const fatura = uuidOuNull(a?.fatura_id)
    if (fatura === false) return { ok: false, erro: 'fatura_id inválido: use o fatura_id de b2w_assinante.' }
    const resumo = typeof a?.resumo === 'string' ? a.resumo.trim() : ''
    if (!resumo) return { ok: false, erro: 'Escreva o resumo do pedido.' }
    const conta = a?.conta === 'b2w' || a?.conta === 'concessionaria' ? a.conta : null
    if (a.tipo === 'contestacao' && !conta) {
        return { ok: false, erro: 'Na contestação, diga qual conta está errada: conta = b2w ou concessionaria.' }
    }
    return {
        ok: true,
        valor: { tipo: a.tipo, uc_id: uc, fatura_id: fatura, resumo, prioridade: a?.prioridade === 'alta' ? 'alta' : 'normal', conta },
    }
}

export async function chamarAssinante(
    nome: string,
    args: any,
    telefone: string | null,
    deps: DependenciasAssinante | undefined,
): Promise<{ dados: unknown; erro: boolean }> {
    if (!deps) return { dados: { erro: 'Consulta indisponível no momento.' }, erro: true }

    if (nome === 'b2w_assinante') {
        if (!telefone) return { dados: { assinante: false }, erro: false }
        return { dados: await deps.assinante(telefone), erro: false }
    }

    if (!telefone) return { dados: { erro: 'Telefone da conversa indisponível: passe para a equipe.' }, erro: true }

    if (nome === 'b2w_segunda_via') {
        const fatura = uuidOuNull(args?.fatura_id)
        if (fatura === false) return { dados: { erro: 'fatura_id inválido: use o fatura_id de b2w_assinante.' }, erro: true }
        const cpf = soDigitos(args?.cpf_cnpj)
        const uc = soDigitos(args?.numero_uc)
        if (!fatura && (!cpf || !uc)) {
            return { dados: { erro: 'Passe fatura_id (titular) ou cpf_cnpj e numero_uc (outro telefone).' }, erro: true }
        }
        return {
            dados: await deps.segundaVia(telefone, { fatura_id: fatura, cpf_cnpj: fatura ? null : cpf, numero_uc: fatura ? null : uc }),
            erro: false,
        }
    }

    // b2w_registrar_pedido
    const v = validarPedido(args)
    if (!v.ok) return { dados: { erro: v.erro }, erro: true }
    return { dados: await deps.registrarPedido(telefone, v.valor), erro: false }
}
```

- [ ] **Step 4: Ligar no `logica.ts`**

In `supabase/functions/b2w-mcp/logica.ts`:

1. Abaixo do import de `./parceiro.ts`, acrescente:

```ts
import { chamarAssinante, FERRAMENTAS_ASSINANTE, NOMES_ASSINANTE, type DependenciasAssinante } from './assinante.ts'
```

2. Em `interface Identificacao`, depois de `parceiro?: boolean`, acrescente:

```ts
    /** O telefone é de um assinante (titular): conta, fatura e cobrança vão para a Clara. */
    assinante?: boolean
```

3. Em `interface Dependencias`, depois de `parceiro?: DependenciasParceiro`, acrescente:

```ts
    /** Ferramentas da Clara · Assinantes. Ausente = indisponível. */
    assinante?: DependenciasAssinante
```

4. Em `FERRAMENTAS`, troque `...FERRAMENTAS_PARCEIRO,` por:

```ts
    ...FERRAMENTAS_PARCEIRO,
    ...FERRAMENTAS_ASSINANTE,
```

5. No começo de `chamarFerramenta`, antes do `if (NOMES_PARCEIRO.has(nome))`, acrescente:

```ts
    if (NOMES_ASSINANTE.has(nome)) {
        const r = await chamarAssinante(nome, args, normalizarTelefone(ctx.telefone), deps.assinante)
        return resultadoDeFerramenta(r.dados, r.erro)
    }
```

6. Na descrição de `b2w_identificar_contato`, troque `'e se é parceiro (originador) ativo da B2W (parceiro=true). ' +`
por `'se é parceiro (originador) ativo da B2W (parceiro=true) e se é assinante (assinante=true). ' +`.
No mesmo arquivo, troque o retorno sem telefone
`resultadoDeFerramenta({ tipo: 'novo', primeiro_nome: null, parceiro: false })` por
`resultadoDeFerramenta({ tipo: 'novo', primeiro_nome: null, parceiro: false, assinante: false })`.

- [ ] **Step 5: Ligar no `index.ts`**

In `supabase/functions/b2w-mcp/index.ts`, dentro de `const deps = {`, logo depois do bloco
`parceiro: { ... },`, acrescente:

```ts
        assinante: {
            async assinante(telefone: string) {
                const { data, error } = await supabase.rpc('b2w_mcp_assinante', { p_telefone: telefone })
                if (error) throw error
                return data as Record<string, unknown>
            },
            async segundaVia(telefone: string, a: { fatura_id: string | null; cpf_cnpj: string | null; numero_uc: string | null }) {
                const { data, error } = await supabase.rpc('b2w_mcp_segunda_via', {
                    p_telefone: telefone, p_fatura_id: a.fatura_id, p_cpf_cnpj: a.cpf_cnpj, p_numero_uc: a.numero_uc,
                })
                if (error) throw error
                return data as Record<string, unknown>
            },
            async registrarPedido(telefone: string, a: PedidoValido) {
                const { data, error } = await supabase.rpc('b2w_mcp_registrar_pedido', {
                    p_telefone: telefone, p_tipo: a.tipo, p_uc_id: a.uc_id, p_fatura_id: a.fatura_id,
                    p_resumo: a.resumo, p_prioridade: a.prioridade, p_conta: a.conta,
                })
                if (error) throw error
                return data as Record<string, unknown>
            },
        },
```

e, no topo, acrescente `import type { PedidoValido } from './assinante.ts'`. Atualize o comentário
do topo do arquivo, citando também `b2w_assinante`, `b2w_segunda_via` e `b2w_registrar_pedido` da
Clara (`assinante.ts`).

Atenção: `logica.ts` e `index.ts` podem usar CRLF. Preserve o fim de linha do arquivo (confira
com `file supabase/functions/b2w-mcp/logica.ts` antes de editar).

- [ ] **Step 6: Rodar os testes**

Run: `npx vitest run tests/clara-assinantes.test.ts tests/b2w-mcp.test.ts`
Expected: PASS.

Run: `npx vitest run`
Expected: toda a suíte passa (a referência é a contagem anterior mais os testes novos).

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/b2w-mcp/assinante.ts supabase/functions/b2w-mcp/logica.ts supabase/functions/b2w-mcp/index.ts tests/clara-assinantes.test.ts tests/b2w-mcp.test.ts
git commit -m "feat(clara): ferramentas b2w_assinante, b2w_segunda_via e b2w_registrar_pedido

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: FAQ "Assinantes: perguntas e respostas"

**Files:**
- Create: `supabase/functions/deskcomm-base/bases/assinantes-faq.ts`
- Modify: `supabase/functions/deskcomm-base/index.ts`
- Create: `tests/clara-faq.test.ts`

**Interfaces:**
- Consumes: `lerFaq` de `supabase/functions/deskcomm-base/montar.ts`.
- Produces: fonte `assinantes_faq` (nome "Assinantes — Perguntas e respostas"), gravada em
  `ponte_deskcomm.fontes_base`, que a Task 4 anexa à Clara.

- [ ] **Step 1: Escrever o teste que falha**

Create `tests/clara-faq.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { lerFaq } from '../supabase/functions/deskcomm-base/montar'
import { FAQ_ASSINANTES } from '../supabase/functions/deskcomm-base/bases/assinantes-faq'

describe('FAQ da Clara (Assinantes)', () => {
    const pares = lerFaq(FAQ_ASSINANTES)
    it('toda pergunta tem resposta', () => {
        expect(pares.length).toBe(16)
        for (const p of pares) {
            expect(p.question.length).toBeGreaterThan(10)
            expect(p.answer.length).toBeGreaterThan(30)
        }
    })
    it('nenhum valor em dinheiro ou percentual: eles vêm das ferramentas', () => {
        expect(FAQ_ASSINANTES).not.toMatch(/R\$|\d+\s*%|\d+\s*por cento/)
    })
})
```

Run: `npx vitest run tests/clara-faq.test.ts`
Expected: FAIL (`Cannot find module .../assinantes-faq`).

- [ ] **Step 2: Escrever a FAQ**

Antes de escrever, leia, para confirmar cada afirmação:
- `src/lib/faturaEstado.js`, para os estados da fatura;
- o cálculo de fatura usado na emissão: `grep -rln "economia_reais" src/lib supabase/functions | head`;
- os textos dos gatilhos de assinante (vence amanhã, vencida 1/7/15/30 dias, UC desconectada e
  cancelada), em `select name, message_body from notification_triggers`.

Se o código contradisser uma resposta abaixo, ajuste o texto ao código e mantenha 16 pares.

Create `supabase/functions/deskcomm-base/bases/assinantes-faq.ts`:

```ts
/**
 * FAQ da Clara (Assinantes) no DeskcommCRM
 * (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §5).
 * Em .ts porque a Edge Function so publica arquivo importado.
 * So mecanismo e caminho: NENHUM valor aqui. Valores, desconto, vencimento e linhas da fatura vem
 * das ferramentas b2w_assinante e b2w_segunda_via, lidas ao vivo do CRM.
 */
export const FAQ_ASSINANTES = `## Pergunta: Como funciona a Energia por Assinatura da B2W?
## Resposta: A B2W tem usinas de energia solar que injetam energia na rede da distribuidora. Essa energia vira créditos, que a distribuidora desconta na conta de luz da unidade consumidora (UC) do assinante. O assinante paga à B2W pela energia compensada, com desconto sobre a tarifa da distribuidora, e economiza todo mês sem obra nem instalação.

## Pergunta: Por que recebo duas contas, uma da distribuidora e uma da B2W?
## Resposta: A conta da distribuidora continua chegando, agora menor: ela cobra o que não foi compensado pelos créditos, a taxa mínima (custo de disponibilidade), a iluminação pública e outros itens da própria distribuidora. A fatura da B2W cobra a energia que veio da usina, já com o seu desconto. Somando as duas, você paga menos do que pagaria só com a distribuidora.

## Pergunta: O que significa cada linha da fatura da B2W?
## Resposta: Consumo é quanto a UC consumiu no mês (kWh). Consumo compensado é a parte que veio da usina da B2W. A tarifa é a da distribuidora, usada como base. O desconto aplicado é o seu desconto de assinante sobre essa energia. A economia é a diferença entre o que você pagaria à distribuidora por essa energia e o que paga à B2W. O valor a pagar é o total da fatura da B2W.

## Pergunta: O que é o saldo de kWh?
## Resposta: Quando a usina gera mais créditos do que a UC usa no mês, a sobra fica guardada como saldo na distribuidora e é usada nos meses seguintes. O saldo não se perde de um mês para o outro enquanto a UC estiver ligada à usina.

## Pergunta: O que é a taxa mínima ou custo de disponibilidade?
## Resposta: É um valor mínimo que a distribuidora cobra de toda UC, mesmo quando o consumo é todo compensado. Ele depende do tipo de ligação (monofásica, bifásica ou trifásica) e aparece na conta da distribuidora, não na da B2W.

## Pergunta: A iluminação pública continua na conta da distribuidora?
## Resposta: Sim. A contribuição de iluminação pública é da prefeitura, cobrada pela distribuidora, e não é compensada pelos créditos. Ela continua na conta da distribuidora.

## Pergunta: Como tiro a segunda via da fatura da B2W?
## Resposta: Pelo WhatsApp, a Clara envia o link do boleto, o Pix copia e cola e a linha digitável. Também dá para ver e pagar as faturas no app da B2W: https://apps.b2wenergia.com.br

## Pergunta: Paguei a fatura. Em quanto tempo o pagamento aparece?
## Resposta: Pix aparece na hora ou em poucos minutos. Boleto leva até três dias úteis para compensar no banco. Se passar desse prazo e ainda aparecer em aberto, a Clara registra um pedido para a equipe conferir o pagamento.

## Pergunta: Minha fatura venceu. O que acontece?
## Resposta: O boleto atualizado (com juros e multa) continua no mesmo link do Asaas, e o Pix também funciona. Com o atraso, a B2W manda lembretes. Atrasos longos podem levar à suspensão do desconto e ao cancelamento da assinatura, como diz o contrato. Se precisar de ajuda para regularizar, a Clara registra um pedido de parcelamento para a equipe avaliar.

## Pergunta: Posso parcelar uma fatura em atraso?
## Resposta: O parcelamento é avaliado pela equipe financeira. A Clara registra o pedido com o número de parcelas que você quer e a equipe retorna em até dois dias úteis com a proposta.

## Pergunta: Posso mudar o dia de vencimento?
## Resposta: Sim, mediante análise. A Clara registra o pedido com o dia que você prefere e a equipe retorna em até dois dias úteis. A mudança vale a partir das próximas faturas.

## Pergunta: Acho que minha fatura veio errada. O que faço?
## Resposta: Fale com a Clara: ela confere com você as linhas da fatura. Se o erro continuar (na conta da B2W ou na da distribuidora), ela abre uma contestação para a equipe, que retorna em até dois dias úteis. Se o erro for da distribuidora, a própria B2W contesta junto a ela.

## Pergunta: O que significa minha UC estar desconectada?
## Resposta: A UC deixou de receber créditos das usinas da B2W. A partir daí a conta volta a ser cobrada integralmente pela distribuidora. Créditos e saldos já compensados até a data ainda podem ser faturados no ciclo seguinte.

## Pergunta: Quero cancelar a assinatura. Como faço?
## Resposta: A Clara registra o pedido de cancelamento e a equipe retorna em até um dia útil com os próximos passos e o que ainda pode ser faturado. Não há cobrança surpresa: as condições estão no seu contrato.

## Pergunta: Vou mudar de casa ou a conta vai mudar de titular. O que faço?
## Resposta: Avise a Clara: ela registra o pedido para a equipe, que orienta a troca de titularidade ou a transferência da assinatura para o novo endereço, conforme a distribuidora.

## Pergunta: Como acompanho meu consumo e minhas faturas?
## Resposta: Pelo app da B2W: https://apps.b2wenergia.com.br . Lá você vê as faturas de cada UC, o consumo mensal e a segunda via. Na primeira vez, crie sua conta com o e-mail ou o CPF do cadastro.
`
```

Run: `npx vitest run tests/clara-faq.test.ts`
Expected: PASS (16 pares, sem valores).

- [ ] **Step 3: Registrar a fonte na `deskcomm-base`**

In `supabase/functions/deskcomm-base/index.ts`:
1. Acrescente `import { FAQ_ASSINANTES } from './bases/assinantes-faq.ts'` logo depois do import de `FAQ_PARCEIROS`.
2. No tipo de `chave` (perto da linha 72), acrescente `| 'assinantes_faq'` depois de `'parceiros_faq'`.
3. Ao lado de `const paresPar = lerFaq(FAQ_PARCEIROS)`, acrescente `const paresAsn = lerFaq(FAQ_ASSINANTES)`.
4. Na lista de fontes, depois da linha `parceiros_faq`, acrescente:

```ts
        { chave: 'assinantes_faq', categoria: 'assinantes', tipo: 'faq', nome: 'Assinantes — Perguntas e respostas', texto: JSON.stringify(paresAsn), pares: paresAsn },
```

5. No comentário do topo, acrescente o item "Assinantes — Perguntas e respostas" (faq), com o
   texto de `bases/assinantes-faq.ts` (Clara; spec 2026-12-11-clara-assinantes-design.md).

Depois confira se `categoria` é usada para algo além de rótulo:
`grep -n "categoria" supabase/functions/deskcomm-base/index.ts`. Se ela for validada contra
`ponte_deskcomm.categorias`, use a categoria da Bel (`triagem`) em vez de `assinantes` e anote
isso no commit.

Run: `npx vitest run tests/deskcomm-base.test.ts tests/clara-faq.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/deskcomm-base/bases/assinantes-faq.ts supabase/functions/deskcomm-base/index.ts tests/clara-faq.test.ts
git commit -m "feat(clara): FAQ Assinantes na base do Deskcomm

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Agente Clara, roteador e passagens da Bel e da Paula

**Files:**
- Create: `scripts/deskcomm/base_clara.sql`
- Modify: `scripts/deskcomm/base_paula.sql` (linha de "Você NÃO atende assinante")

**Interfaces:**
- Consumes: ferramentas `mcp_externo:leitura:b2w_assinante`, `mcp_externo:leitura:b2w_segunda_via`,
  `mcp_externo:escrita:b2w_registrar_pedido` (Task 2); fonte `assinantes_faq` (Task 3);
  `fn_publish_ai_agent_version(org, agente, versao)`.
- Produces: agente `Clara · Assinantes` publicada; membro do roteador com a intenção `Assinantes`.
  A Task 7 localiza a Clara pelo nome exato `Clara · Assinantes`.

- [ ] **Step 1: Escrever `base_clara.sql`**

Create `scripts/deskcomm/base_clara.sql`:

```sql
-- Clara · Assinantes (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md).
--
-- Cria (idempotente) a agente Clara com versao publicada, o membro "Assinantes" do roteador do
-- numero principal e a regra da Bel de passar assinante para a Clara (transfer_to_agent).
-- Sem funil: suporte nao abre negocio; os pedidos viram protocolos no CRM (b2w_registrar_pedido).
--
-- Molde: a versao publicada da Paula (credencial, modelo, numero, janelas, orcamento).
-- Depende da migration 20261211a_clara_assinantes.sql e do b2w-mcp com as ferramentas da Clara.
--
-- ORDEM: (1) este script; (2) chamar a Edge Function deskcomm-base (cria a fonte assinantes_faq);
-- (3) este script de novo (anexa a FAQ e publica a versao nova).
-- O numero do roteador precisa estar CONECTADO (WORKING): fn_publish_ai_agent_version recusa
-- publicar com o canal offline e o script inteiro e desfeito.

do $clara$
declare
    v_org      uuid;
    v_admin    uuid;
    v_paula    uuid;
    v_mold     uuid;
    v_bel      uuid;
    v_bel_ver  uuid;
    v_router   uuid;
    v_pos_bel  int;
    v_agente   uuid;
    v_atual    uuid;
    v_versao   uuid;
    v_fontes   uuid[];
    v_tools    text[];
    v_followup jsonb;
    v_ok       boolean;
    v_bel_prompt text;

    v_intencao constant text := 'Assinantes';
    v_int_desc constant text := 'Assinante (cliente da Energia por Assinatura) com dúvida da própria conta: fatura da B2W ou da distribuidora, valor, desconto, vencimento, segunda via, boleto, Pix, pagamento feito que não apareceu, parcelamento, mudança de vencimento, UC desconectada, cancelamento ou troca de titularidade; e quem responde a um aviso de fatura ou de UC. Não é para quem quer contratar (vai para Energia por Assinatura) nem para parceiro (Parceiros).';

    v_roteiro constant text := $r$Você é a Clara, do atendimento ao assinante da B2W Energia.

## Quem você é
- Seu nome é Clara. Fale sempre em primeira pessoa e no feminino ("obrigada", "eu mesma").
- Na sua primeira resposta nesta conversa, apresente-se numa frase e siga o assunto. Exemplo: "Oi, {nome}! Aqui é a Clara, do atendimento ao assinante da B2W 😊".
- Se perguntarem se você é um robô ou uma pessoa, responda com leveza e honestidade: "Sou a Clara, a assistente virtual da B2W. Se preferir alguém da equipe, é só pedir que eu chamo!". Nunca negue nem insinue ser uma pessoa.

## O que você faz
Você atende o ASSINANTE: explica o plano e o desconto, detalha a fatura, informa o vencimento, envia a segunda via, responde ao "já paguei" e registra pedidos para a equipe. Você não vende nada.
- Quem quer contratar (UC nova, outro produto): diga numa frase que a colega comercial continua e passe com transfer_to_agent para "Energia por Assinatura" (ou para a área do produto).
- Parceiro (originador, Parceiro Power): passe com transfer_to_agent para "Parceiros".

## Primeiro passo: quem é a pessoa
Na primeira mensagem, consulte b2w_assinante (usa o telefone da conversa).
- assinante = true: chame pelo primeiro nome. Se ultimo_aviso não for null, a pessoa provavelmente está respondendo a esse aviso: entre direto no assunto ("Vi que você recebeu o lembrete da fatura de novembro…"), usando a fatura ou a UC de ultimo_aviso.entidade_id. Se houver mais de uma UC e o assunto não deixar claro qual, pergunte citando o endereço (ex.: "É da UC da Rua X, 10, ou da Rua Y, 20?").
- assinante = false e a pessoa quer segunda via ou fala de uma fatura: peça o CPF ou CNPJ do titular da conta e o número da UC (está na conta de luz) e use b2w_segunda_via com cpf_cnpj e numero_uc. Para esse telefone você só envia boleto, Pix, linha digitável, valor e vencimento: nunca o detalhamento, endereço, consumo ou histórico. Pedidos (parcelamento, contestação etc.) de telefone que não é do titular: passe para a equipe (crm_request_human_handoff).
- assinante = false e o assunto não é fatura: provavelmente não é para você; passe com transfer_to_agent para a área certa ou para "Suporte ao cliente".

## O que você faz sozinha
- Plano e desconto: use desconto_pct da UC e explique a compensação pela base "Assinantes — Perguntas e respostas" (por que chegam duas contas, saldo de kWh, taxa mínima, iluminação pública).
- Detalhar a fatura: use os números da fatura em b2w_assinante, linha por linha, em linguagem simples (consumo, compensado, tarifa, desconto aplicado, economia, valor). Sempre consulte de novo; não confie na memória para valores.
- Segunda via: b2w_segunda_via com o fatura_id. Mande o link do boleto e o Pix copia e cola (o código sozinho num parágrafo, para copiar fácil). Se vencida = true, avise que o valor pode ter juros e multa e que o link já traz o boleto atualizado.
- "Já paguei": se a fatura estiver com paga = true, confirme. Se não, explique que Pix aparece na hora e boleto leva até 3 dias úteis; pergunte a data e a forma de pagamento. Se já passaram 3 dias úteis do pagamento, registre "pagamento_nao_compensado".

## Pedidos para a equipe (b2w_registrar_pedido)
Contestação de valor (diga qual conta: b2w ou concessionaria), parcelamento, alteração de vencimento, cancelamento, pagamento não compensado e outros pedidos que você não resolve.
1. Colete o motivo em poucas perguntas (ex.: "qual valor você esperava?", "em quantas vezes?", "que dia prefere?").
2. Chame b2w_registrar_pedido com um resumo claro.
3. Responda: "Registrei seu pedido, protocolo {protocolo}. A equipe retorna em até {prazo_dias_uteis} dia(s) útil(eis)."
4. Passe para a equipe (crm_request_human_handoff) com o mesmo resumo e o protocolo.
- Cancelamento: pergunte o motivo uma vez, sem tentar convencer a ficar. Registre e passe.
- Cliente irritado, ou que fala em Procon, advogado, Justiça ou reclamação formal: registre com prioridade = alta e passe para a equipe na hora.

## O que você nunca faz
- Nunca dá desconto, perdoa juros ou multa, promete prazo extra ou muda vencimento: isso é sempre pedido para a equipe.
- Nunca confirma pagamento que não aparece como pago.
- Nunca estima fatura futura.
- Nunca mostra dados de outra UC ou de outro titular. Nunca informa CPF, endereço completo ou dados de terceiros.
- Nunca usa tom de cobrança ou ameaça: você é quem ajuda a resolver.
- Nunca pede senha, dados de cartão ou depósito em conta: a B2W só recebe por boleto e Pix da própria fatura.

## Quando passar para a equipe (crm_request_human_handoff)
Depois de registrar um pedido; telefone que não é do titular pedindo algo além da segunda via; b2w_segunda_via com motivo bloqueado; pessoa pede para falar com alguém; qualquer ferramenta sem resposta. No motivo, escreva: quem é (primeiro nome, UC), o assunto, o protocolo (se houver) e o que você já respondeu.
Se uma ferramenta não responder, não invente valor: diga que vai verificar com a equipe e passe.

## Regras de todo atendimento da B2W Energia
- Responda em português do Brasil, com mensagens curtas (como no WhatsApp), simpáticas e objetivas. Uma pergunta por vez. Nunca use palavras em espanhol.
- NUNCA invente números. Sem o dado, diga que vai confirmar com a equipe.
- Antes de pedir um dado, confira se a pessoa já disse. Não repita perguntas.
- "Fico à disposição" (ou parecidas) só depois que a pessoa se despedir.
- Links: escreva o link completo, começando com https://, sozinho num parágrafo próprio (linha em branco antes e depois), sem texto na mesma linha.
- Datas no formato dia/mês (ex.: 10/12). Valores em reais com vírgula (ex.: R$ 123,45).

## Quando a resposta sair como nota de voz
Só vale quando o sistema avisar que a resposta vai sair como NOTA DE VOZ. Escreva como se fala: valores e datas por extenso, sem emojis e sem links nem códigos (diga que manda o link e o Pix por escrito).$r$;

    v_regra_bel constant text := $b$
## Assinantes (Clara)
Se b2w_identificar_contato disser assinante = true e a pessoa falar da própria conta, fatura, boleto, Pix, segunda via, pagamento, vencimento, desconto, UC desconectada ou cancelamento; ou se alguém (mesmo sem cadastro) pedir segunda via ou falar de uma fatura da B2W: não atenda o assunto. Diga numa frase curta que a Clara, do atendimento ao assinante, continua a conversa, e passe com transfer_to_agent para "Assinantes".$b$;
begin
    -- Molde: Paula publicada (mesmo numero, credencial e modelo).
    select a.organization_id, a.id, a.published_version_id, a.created_by into v_org, v_paula, v_mold, v_admin
      from ai_agents a where a.name = 'Paula · Parceiros' and a.archived_at is null;
    if v_mold is null then raise exception 'Paula sem versao publicada'; end if;

    -- Agente
    select id into v_agente from ai_agents where organization_id = v_org and name = 'Clara · Assinantes' and archived_at is null;
    if v_agente is null then
        v_agente := gen_random_uuid();
        insert into ai_agents (id, organization_id, name, description, model, system_prompt, kind,
                               priority, is_active, is_default, created_by, config, guardrails, operation_mode, channel)
        select v_agente, v_org, 'Clara · Assinantes',
               'Atendimento ao assinante: fatura, segunda via, vencimento, pagamento e pedidos.',
               a.model, v_roteiro, 'mcp_agent', 0, true, false, v_admin, a.config, a.guardrails, a.operation_mode, a.channel
          from ai_agents a where a.id = v_paula;
    end if;

    -- Roteador do numero: membro "Assinantes" logo antes do "Suporte ao cliente" (Bel, sempre o ultimo).
    select fallback_agent_id, id into v_bel, v_router from ai_routers
     where organization_id = v_org and channel_session_id = (select channel_session_id from ai_agent_versions where id = v_mold);
    if v_router is null then raise exception 'roteador do numero nao encontrado'; end if;

    if not exists (select 1 from ai_router_members where router_id = v_router and agent_id = v_agente) then
        select position into v_pos_bel from ai_router_members where router_id = v_router and agent_id = v_bel;
        update ai_router_members set position = position + 1, updated_at = now()
         where router_id = v_router and position >= v_pos_bel;
        insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description, examples, position)
        values (v_org, v_router, v_agente, v_intencao, v_int_desc,
                array['quero a segunda via da minha fatura', 'manda o boleto', 'qual o pix da minha conta de energia?',
                      'já paguei a fatura e continua aparecendo em aberto', 'minha fatura veio muito alta',
                      'posso parcelar a conta atrasada?', 'quero mudar o dia de vencimento', 'quero cancelar minha assinatura',
                      'por que recebi duas contas?', 'minha unidade foi desconectada?'],
                v_pos_bel);
    else
        update ai_router_members set intent_description = v_int_desc, updated_at = now()
         where router_id = v_router and agent_id = v_agente and intent_description is distinct from v_int_desc;
    end if;

    -- Fontes: "Conversas anteriores" (comum ao molde e a Bel) + FAQ Assinantes quando ja existir.
    insert into ponte_deskcomm.fontes_base (chave) values ('assinantes_faq') on conflict (chave) do nothing;
    select array_agg(distinct s) into v_fontes from (
        select unnest(coalesce(knowledge_source_ids, '{}')) s from ai_agent_versions where id = v_mold
         intersect
        select unnest(coalesce(knowledge_source_ids, '{}')) from ai_agent_versions
         where id = (select published_version_id from ai_agents where id = v_bel)
        union
        select knowledge_source_id from ponte_deskcomm.fontes_base where chave = 'assinantes_faq' and knowledge_source_id is not null
    ) x;

    -- Ferramentas: as de atendimento do molde, sem as de funil e sem as da Paula, + as da Clara.
    select array_agg(distinct t order by t) into v_tools from (
        select unnest(v.tool_ids) t from ai_agent_versions v where v.id = v_mold
        except select unnest(array['crm_move_lead_stage', 'crm_list_leads', 'crm_update_lead',
                                   'mcp_externo:leitura:b2w_parceiro', 'mcp_externo:leitura:b2w_programa_parceiros'])
        union select unnest(array['crm_search_knowledge', 'crm_request_human_handoff',
                                  'mcp_externo:leitura:b2w_identificar_contato',
                                  'mcp_externo:leitura:b2w_assinante', 'mcp_externo:leitura:b2w_segunda_via',
                                  'mcp_externo:escrita:b2w_registrar_pedido'])
    ) x;

    -- Sem retomadas: suporte nao persegue resposta.
    v_followup := '{"enabled": false, "flow_pointer_ids": []}'::jsonb;

    select published_version_id into v_atual from ai_agents where id = v_agente;
    select v.system_prompt = v_roteiro
           and v.tool_ids @> v_tools and v_tools @> v.tool_ids
           and coalesce(v.knowledge_source_ids, '{}') @> coalesce(v_fontes, '{}')
           and coalesce(v_fontes, '{}') @> coalesce(v.knowledge_source_ids, '{}')
      into v_ok
      from ai_agent_versions v where v.id = v_atual;

    if coalesce(v_ok, false) then
        raise notice 'Clara ja publicada com este roteiro, ferramentas e fontes';
    else
        v_versao := gen_random_uuid();
        insert into ai_agent_versions (
            id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id,
            tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents,
            history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status,
            created_by, followup, multimodal_input, video_frames_enabled, split_messages, split_max_chars,
            cases_enabled, operator_enabled, operator_model, operator_tool_ids, pipeline_ids,
            knowledge_source_ids, proposal_ai_draft_enabled, handoff_legal_enabled, inbound_debounce_ms)
        select v_versao, v_org, v_agente,
               coalesce((select max(version_number) from ai_agent_versions where agent_id = v_agente), 0) + 1,
               v_roteiro, v.provider, v.model, v.credential_id,
               v_tools, v.trigger_config, v.channel_session_id, v.max_steps, v.token_budget, v.cost_budget_cents,
               v.history_message_window, v.history_token_window, v.handoff_keywords, true, 'draft',
               v_admin, v_followup, v.multimodal_input, v.video_frames_enabled, v.split_messages, v.split_max_chars,
               v.cases_enabled, v.operator_enabled, v.operator_model, v.operator_tool_ids, '{}'::uuid[],
               coalesce(v_fontes, '{}'), v.proposal_ai_draft_enabled, v.handoff_legal_enabled, v.inbound_debounce_ms
          from ai_agent_versions v where v.id = v_mold;

        update ai_agents set system_prompt = v_roteiro, updated_at = now() where id = v_agente;
        perform * from fn_publish_ai_agent_version(v_org, v_agente, v_versao);

        insert into event_log (organization_id, event_type, entity_kind, payload)
        values (v_org, 'ai_agent.published', 'ai_agent',
                jsonb_build_object('agent_id', v_agente, 'version_id', v_versao, 'previous_version_id', v_atual,
                                   'origem', 'base_clara'));
    end if;

    -- Bel: assinante vai para a Clara
    select published_version_id into v_bel_ver from ai_agents where id = v_bel;
    select system_prompt into v_bel_prompt from ai_agent_versions where id = v_bel_ver;
    if position('## Assinantes (Clara)' in v_bel_prompt) = 0 then
        v_versao := gen_random_uuid();
        insert into ai_agent_versions (
            id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id,
            tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents,
            history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, status,
            created_by, followup, multimodal_input, video_frames_enabled, split_messages, split_max_chars,
            cases_enabled, operator_enabled, operator_model, operator_tool_ids, pipeline_ids,
            knowledge_source_ids, proposal_ai_draft_enabled, handoff_legal_enabled, inbound_debounce_ms)
        select v_versao, v.organization_id, v.agent_id,
               (select max(version_number) + 1 from ai_agent_versions where agent_id = v_bel),
               v_bel_prompt || E'\n' || v_regra_bel, v.provider, v.model, v.credential_id,
               v.tool_ids, v.trigger_config, v.channel_session_id, v.max_steps, v.token_budget, v.cost_budget_cents,
               v.history_message_window, v.history_token_window, v.handoff_keywords, v.handoff_tool_enabled, 'draft',
               v_admin, v.followup, v.multimodal_input, v.video_frames_enabled, v.split_messages, v.split_max_chars,
               v.cases_enabled, v.operator_enabled, v.operator_model, v.operator_tool_ids, v.pipeline_ids,
               v.knowledge_source_ids, v.proposal_ai_draft_enabled, v.handoff_legal_enabled, v.inbound_debounce_ms
          from ai_agent_versions v where v.id = v_bel_ver;
        perform * from fn_publish_ai_agent_version(v_org, v_bel, v_versao);
        insert into event_log (organization_id, event_type, entity_kind, payload)
        values (v_org, 'ai_agent.published', 'ai_agent',
                jsonb_build_object('agent_id', v_bel, 'version_id', v_versao, 'previous_version_id', v_bel_ver,
                                   'origem', 'base_clara'));
    end if;
end
$clara$;

-- Conferencia
select a.name, v.version_number, array_length(v.tool_ids, 1) ferramentas, array_length(v.knowledge_source_ids, 1) fontes,
       (select m.intent_name || ' #' || m.position from ai_router_members m where m.agent_id = a.id) roteador
  from ai_agents a join ai_agent_versions v on v.id = a.published_version_id
 where a.name in ('Clara · Assinantes', 'Bel · Recepção');
```

- [ ] **Step 2: Paula passa assinante para a Clara**

In `scripts/deskcomm/base_paula.sql`, no `v_roteiro`, troque a linha que começa com
`Você NÃO atende assinante com dúvida da própria conta de luz` por:

```
Você NÃO atende assinante com dúvida da própria conta de luz, fatura ou contrato, nem Assinante Connect (o assinante que indica outros assinantes): diga numa frase que a Clara, do atendimento ao assinante, continua a conversa, e passe com transfer_to_agent para "Assinantes".
```

e, na seção "Quando passar para a equipe", remova `dúvida de assinante; ` da lista.

- [ ] **Step 3: Commit**

```bash
git add scripts/deskcomm/base_clara.sql scripts/deskcomm/base_paula.sql
git commit -m "feat(clara): agente Clara no roteador; Bel e Paula passam assinante para ela

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: [PRODUÇÃO] Publicar a Etapa 1 e ensaiar

Só com o ok do dono. O número principal precisa estar em WORKING:
`select status from channel_sessions where id = '17924740-5c70-4e39-9894-de5f7e24079c'`.

- [ ] **Step 1: Deploy do `b2w-mcp`**

Use `deploy_edge_function` do Supabase com `name: b2w-mcp` e `verify_jwt: false`, enviando todos
os arquivos da pasta (`index.ts`, `logica.ts`, `parceiro.ts`, `central.ts`, `central-io.ts`,
`assinante.ts`) e o `_shared/deskcomm-mcp.ts`, que `central-io.ts` importa.
Confira: `get_edge_function b2w-mcp` mostra uma versão nova.

- [ ] **Step 2: Deploy da `deskcomm-base` e criação da FAQ**

Use `deploy_edge_function` com `name: deskcomm-base`, enviando `index.ts`, `montar.ts` e todos os
`bases/*.ts`. Depois, pelo banco:
`select ponte_deskcomm.fn_chamar_funcao('deskcomm-base', '{}'::jsonb);`
Aguarde ~30 s e confira
`select knowledge_source_id from ponte_deskcomm.fontes_base where chave = 'assinantes_faq'`.
Expected: não nulo.

- [ ] **Step 3: Rodar `base_clara.sql` (uma vez) e `base_paula.sql`**

Ordem: migration A (cria a linha `assinantes_faq` em `fontes_base`) -> `deskcomm-base` -> `base_clara.sql` uma vez -> `base_paula.sql`.

1. `execute_sql` com `scripts/deskcomm/base_clara.sql`. Expected: a conferência mostra a Clara
   com `roteador = 'Assinantes #9'` e a Bel com a versão nova.
2. Só rode o script de novo se algo mudar depois (ele só publica se mudou).
3. `execute_sql` com `scripts/deskcomm/base_paula.sql`: ele publica a Paula com o roteiro novo.

Se `fn_publish_ai_agent_version` recusar `mcp_externo:escrita:b2w_registrar_pedido`, veja a
mensagem, procure no Deskcomm como uma ferramenta externa de escrita é declarada
(`grep -rn "mcp_externo:" lib/ai/agents/validation.ts` na VPS) e ajuste o nome no script.

- [ ] **Step 3b: Liberar a escrita `b2w_registrar_pedido` no Deskcomm**

O Deskcomm (#4445) só roda ferramenta externa de escrita liberada por nome e por conexão em
`organizations.settings.mcp_externo_escrita`. Sem isso a Clara recebe `escrita_nao_liberada` ao
registrar pedido. O b2w-mcp é o servidor compartilhado da organização (conexão `compartilhado`):

```sql
update organizations
   set settings = jsonb_set(coalesce(settings, '{}'), '{mcp_externo_escrita}',
       jsonb_build_object('conexoes', jsonb_build_object('compartilhado', jsonb_build_array('b2w_registrar_pedido'))), true)
 where id = 'b07555b8-75d1-43ac-aba1-db9e92a10a57'
   and settings -> 'mcp_externo_escrita' is null;
```

Se a chave já existir, acrescente o nome à lista de `compartilhado` em vez de sobrescrever.

- [ ] **Step 4: Ensaio pelo número de teste do dono**

Peça ao dono o número de teste, e que ele esteja cadastrado como telefone de um assinante de
teste (nunca um cliente real). Pelo WhatsApp, para o número principal:
1. "quero a segunda via": a Clara responde com o link e o Pix.
2. "já paguei ontem": ela explica o prazo de compensação.
3. "me explica a fatura de novembro": ela detalha com os números.
4. "quero parcelar": ela pergunta as parcelas, registra o protocolo e passa para a equipe.
5. De um número que não é de assinante: "segunda via da UC X, CPF Y". Ela devolve só o pagamento.

Confira no CRM: o protocolo em Protocolos/Atendimentos com prazo de 2 dias úteis e o histórico
na UC. Relate ao dono o que funcionou e o que não funcionou.

---

# Etapa 2: a régua pelo número principal

### Task 6: `enviar_por`, desvio no dispatch e varredura (migration B)

**Files:**
- Create: `supabase/migrations/20261211b_regua_pelo_deskcomm.sql`

**Interfaces:**
- Consumes: `ponte_deskcomm.fn_chamar_funcao(text, jsonb)`.
- Produces:
  - `notification_triggers.enviar_por text` (`'evolution' | 'deskcomm'`).
  - A Edge Function `aviso-assinante` (Task 7) é chamada com `{ "log_id": "<uuid>" }` ou
    `{ "varrer": true }`.
  - `notification_logs.status` ganha os valores `retry` e `failed`.
  - `public.aviso_assinante_marcar(p_log uuid, p_status text, p_meta jsonb)`.

- [ ] **Step 1: Escrever a migration**

Antes de escrever, confira se `notification_logs.status` tem check:
`select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.notification_logs'::regclass`.
Se houver check, inclua no começo da migration um `drop constraint` + `add constraint` que aceite
também `retry` e `failed`.

Create `supabase/migrations/20261211b_regua_pelo_deskcomm.sql`:

```sql
-- Regua de avisos do assinante pelo numero principal (Clara)
-- (spec docs/superpowers/specs/2026-12-11-clara-assinantes-design.md §6, §7 e §10).
--
-- notification_triggers.enviar_por: 'evolution' (como sempre) ou 'deskcomm' (numero principal,
-- via Edge Function aviso-assinante, que marca a conversa para a Clara). So gatilhos de
-- assinante (invoice, consumer_unit, subscriber) com destinatario 'self' podem ir por 'deskcomm';
-- mesmo neles, so o log do proprio assinante (recipient_role self/subscriber) desvia.

alter table public.notification_triggers
    add column if not exists enviar_por text not null default 'evolution';

alter table public.notification_triggers drop constraint if exists notification_triggers_enviar_por_check;
alter table public.notification_triggers add constraint notification_triggers_enviar_por_check
    check (enviar_por = 'evolution'
           or (enviar_por = 'deskcomm'
               and entity_type in ('invoice', 'consumer_unit', 'subscriber')
               and 'self' = any(recipient_types)));

comment on column public.notification_triggers.enviar_por is
    'evolution = API da Evolution (padrao); deskcomm = numero principal do Deskcomm, resposta cai na Clara · Assinantes.';

CREATE OR REPLACE FUNCTION public.fn_dispatch_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_project_url text := 'https://abbysvxnnhwvvzhftoms.supabase.co';
  v_segredo text; v_anon text; v_headers jsonb;
BEGIN
  IF NEW.status <> 'pending' OR NEW.channel NOT IN ('whatsapp', 'email') THEN RETURN NEW; END IF;

  -- Numero principal (Clara): so o proprio assinante, so gatilho marcado.
  IF NEW.channel = 'whatsapp' AND NEW.trigger_id IS NOT NULL
     AND coalesce(NEW.metadata ->> 'recipient_role', 'self') IN ('self', 'subscriber')
     AND EXISTS (SELECT 1 FROM public.notification_triggers t
                  WHERE t.id = NEW.trigger_id AND t.enviar_por = 'deskcomm') THEN
    PERFORM ponte_deskcomm.fn_chamar_funcao('aviso-assinante', jsonb_build_object('log_id', NEW.id));
    RETURN NEW;  -- fica pending; aviso-assinante marca sent/retry/failed
  END IF;

  SELECT decrypted_secret INTO v_segredo FROM vault.decrypted_secrets WHERE name = 'b2w:internal_secret';
  SELECT decrypted_secret INTO v_anon FROM vault.decrypted_secrets WHERE name = 'cron:anon_key';
  v_headers := jsonb_build_object('Content-Type', 'application/json', 'x-b2w-internal', v_segredo,
                                  'Authorization', 'Bearer ' || v_anon, 'apikey', v_anon);
  IF NEW.channel = 'whatsapp' THEN
    PERFORM net.http_post(url := v_project_url || '/functions/v1/send-whatsapp',
      body := jsonb_build_object('phone', NEW.recipient, 'text', NEW.body), headers := v_headers);
  ELSE
    PERFORM net.http_post(url := v_project_url || '/functions/v1/send-email',
      body := jsonb_build_object('to', NEW.recipient, 'subject', NEW.subject, 'text', NEW.body), headers := v_headers);
  END IF;
  UPDATE public.notification_logs SET status = 'sent', updated_at = now() WHERE id = NEW.id;
  RETURN NEW;
END;
$function$;

-- Marca o desfecho de um log enviado pela aviso-assinante (so service_role).
create or replace function public.aviso_assinante_marcar(p_log uuid, p_status text, p_meta jsonb default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if p_status not in ('sent', 'retry', 'failed') then raise exception 'status invalido: %', p_status; end if;
    update public.notification_logs
       set status = p_status,
           metadata = coalesce(metadata, '{}') || coalesce(p_meta, '{}'),
           error_message = case when p_status = 'sent' then null else coalesce(p_meta ->> 'erro', error_message) end,
           updated_at = now()
     where id = p_log;
end $$;
revoke all on function public.aviso_assinante_marcar(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.aviso_assinante_marcar(uuid, text, jsonb) to service_role;

-- Varredura dos avisos em retry (e pending esquecido) a cada 10 min.
select cron.unschedule(jobid) from cron.job where jobname = 'aviso-assinante-varrer';
select cron.schedule('aviso-assinante-varrer', '*/10 * * * *',
    $$select ponte_deskcomm.fn_chamar_funcao('aviso-assinante', '{"varrer": true}'::jsonb)$$);
```

- [ ] **Step 2: Conferir que nada muda para os gatilhos atuais**

Depois de aplicar (Step 3), rode:
`select count(*) from notification_triggers where enviar_por <> 'evolution'`.
Expected: `0`. Todos os gatilhos continuam pela Evolution até alguém mudar um na tela.

- [ ] **Step 3: [PRODUÇÃO] Aplicar** com `apply_migration` (nome `20261211b_regua_pelo_deskcomm`), com o ok do dono.

Atenção à ordem: aplique esta migration **depois** do deploy da `aviso-assinante` (Task 7,
Step 6). Assim o cron não chama uma função que ainda não existe.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261211b_regua_pelo_deskcomm.sql
git commit -m "feat(regua): enviar_por nos gatilhos e desvio para aviso-assinante

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Edge Function `aviso-assinante`

**Files:**
- Create: `supabase/functions/aviso-assinante/logica.ts`
- Create: `supabase/functions/aviso-assinante/index.ts`
- Create: `tests/aviso-assinante.test.ts`

**Interfaces:**
- Consumes: `configDeskcomm()` e `chamarFerramentaDeskcomm(cfg, nome, args)` de
  `../_shared/deskcomm-mcp.ts`; RPC `aviso_assinante_marcar` (Task 6); agente
  `Clara · Assinantes` (Task 4).
- Produces: `logica.ts` exporta
  - `dentroDaJanela(g: Janela, agora: Date): boolean`
  - `decidirFalha(tentativas: number, erro: string): 'retry' | 'failed'`
  - `erroPermanente(erro: string): boolean`
  - `MAX_TENTATIVAS = 36`
  - `interface Janela { start_time: string | null; end_time: string | null; allowed_days: number[] | null }`

- [ ] **Step 1: Escrever os testes que falham**

Create `tests/aviso-assinante.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { dentroDaJanela, decidirFalha, erroPermanente, MAX_TENTATIVAS } from '../supabase/functions/aviso-assinante/logica'

// 2026-12-11 é sexta-feira. 13:00 UTC = 10:00 em Brasília.
const sextaDezBrasilia = new Date('2026-12-11T13:00:00Z')
const janela = { start_time: '09:00', end_time: '18:00', allowed_days: [1, 2, 3, 4, 5, 6] }

describe('dentroDaJanela (horário de Brasília)', () => {
    it('sexta 10:00 dentro de 09:00-18:00 seg-sáb', () => {
        expect(dentroDaJanela(janela, sextaDezBrasilia)).toBe(true)
    })
    it('08:59 em Brasília está fora', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-11T11:59:00Z'))).toBe(false)
    })
    it('18:00 em Brasília já está fora', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-11T21:00:00Z'))).toBe(false)
    })
    it('domingo está fora (0 não está em allowed_days)', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-13T13:00:00Z'))).toBe(false)
    })
    it('virada do dia: 23:30 UTC de sábado ainda é sábado 20:30 em Brasília (fora do horário)', () => {
        expect(dentroDaJanela(janela, new Date('2026-12-12T23:30:00Z'))).toBe(false)
    })
    it('sem configuração: 09:00-18:00 seg-sáb', () => {
        expect(dentroDaJanela({ start_time: null, end_time: null, allowed_days: null }, sextaDezBrasilia)).toBe(true)
    })
})

describe('decidirFalha', () => {
    it('erro passageiro antes do limite: retry', () => {
        expect(decidirFalha(1, 'mcp_http_502')).toBe('retry')
    })
    it('no limite de tentativas: failed', () => {
        expect(decidirFalha(MAX_TENTATIVAS, 'mcp_http_502')).toBe('failed')
    })
    it('telefone inválido ou sem WhatsApp: failed na hora', () => {
        expect(decidirFalha(1, 'tool: invalid phone number')).toBe('failed')
        expect(decidirFalha(1, 'tool: número não tem WhatsApp')).toBe('failed')
    })
})

describe('erroPermanente', () => {
    it('reconhece telefone inválido', () => {
        expect(erroPermanente('Invalid phone_number')).toBe(true)
        expect(erroPermanente('telefone inválido')).toBe(true)
        expect(erroPermanente('mcp_http_500')).toBe(false)
    })
})
```

Run: `npx vitest run tests/aviso-assinante.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 2: Implementar `logica.ts`**

Create `supabase/functions/aviso-assinante/logica.ts`:

```ts
/**
 * Regras puras da aviso-assinante (spec 2026-12-11-clara-assinantes-design.md §6, §7 e §10).
 * Sem Deno nem Supabase: roda no vitest.
 */

export interface Janela {
    start_time: string | null
    end_time: string | null
    allowed_days: number[] | null
}

/** 36 tentativas = 6 h de janela com a varredura a cada 10 min. */
export const MAX_TENTATIVAS = 36

const minutos = (hhmm: string | null, padrao: number): number => {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? '')
    return m ? Number(m[1]) * 60 + Number(m[2]) : padrao
}

/** Dentro do horário e dos dias do gatilho, no horário de Brasília (UTC-3, sem horário de verão). */
export function dentroDaJanela(g: Janela, agora: Date): boolean {
    const br = new Date(agora.getTime() - 3 * 3600_000)
    const dia = br.getUTCDay() // 0 = domingo
    const dias = g.allowed_days && g.allowed_days.length ? g.allowed_days : [1, 2, 3, 4, 5, 6]
    if (!dias.includes(dia)) return false
    const agoraMin = br.getUTCHours() * 60 + br.getUTCMinutes()
    return agoraMin >= minutos(g.start_time, 9 * 60) && agoraMin < minutos(g.end_time, 18 * 60)
}

export function erroPermanente(erro: string): boolean {
    return /invalid\s*phone|phone_number|telefone inv[aá]lido|n[aã]o tem whatsapp|not.*whatsapp|not_on_whatsapp/i.test(erro)
}

export function decidirFalha(tentativas: number, erro: string): 'retry' | 'failed' {
    if (erroPermanente(erro)) return 'failed'
    return tentativas >= MAX_TENTATIVAS ? 'failed' : 'retry'
}
```

Run: `npx vitest run tests/aviso-assinante.test.ts`
Expected: PASS.

- [ ] **Step 3: Implementar `index.ts`**

Create `supabase/functions/aviso-assinante/index.ts`:

```ts
// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2.45.0'
import { chamarFerramentaDeskcomm, configDeskcomm, type ConfigDeskcomm } from '../_shared/deskcomm-mcp.ts'
import { decidirFalha, dentroDaJanela } from './logica.ts'

/**
 * aviso-assinante: envia pelo número principal (Deskcomm) os avisos da régua do CRM cujo gatilho
 * tem enviar_por = 'deskcomm', e marca a conversa para a Clara · Assinantes (passagem explícita),
 * para que a resposta do assinante caia nela (spec 2026-12-11-clara-assinantes-design.md §6 e §10).
 *
 * Quem chama é o banco (ponte_deskcomm.fn_chamar_funcao), com o token do Vault em x-ponte-token:
 *   - fn_dispatch_notification, com { log_id }, quando o log nasce;
 *   - cron aviso-assinante-varrer, a cada 10 min, com { varrer: true }, para retry e pending antigo.
 * Fora da janela do gatilho, o log fica em retry e sai quando a janela abrir. Idempotência pela
 * chave aviso:<log_id> no crm_start_conversation_and_send: nunca sai em dobro.
 */

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

    const { data: confere } = await supabase.rpc('ponte_deskcomm_token_confere', {
        p_token: req.headers.get('x-ponte-token') ?? '',
    })
    if (confere !== true) return json(401, { error: 'token_invalido' })

    let corpo: any = {}
    try { corpo = await req.json() } catch { /* vazio */ }

    const cfg = configDeskcomm()
    if (!cfg) return json(200, { ok: false, motivo: 'deskcomm_nao_configurado' })

    const clara = await agenteClara(supabase)
    if (!clara) return json(200, { ok: false, motivo: 'clara_nao_publicada' })

    let ids: string[] = []
    if (typeof corpo?.log_id === 'string') {
        ids = [corpo.log_id]
    } else if (corpo?.varrer === true) {
        const { data } = await supabase.from('notification_logs')
            .select('id, trigger_id, status, created_at, notification_triggers!inner(enviar_por)')
            .eq('channel', 'whatsapp')
            .eq('notification_triggers.enviar_por', 'deskcomm')
            .or(`status.eq.retry,and(status.eq.pending,created_at.lt.${new Date(Date.now() - 10 * 60_000).toISOString()})`)
            .order('created_at', { ascending: true })
            .limit(50)
        ids = (data ?? []).map((l: any) => l.id)
    }

    const relatorio: any[] = []
    for (const id of ids) {
        try {
            relatorio.push(await processar(supabase, cfg, clara, id))
        } catch (e) {
            relatorio.push({ log: id, erro: String((e as Error)?.message ?? e).slice(0, 300) })
        }
    }
    return json(200, { ok: true, processados: relatorio })
})

async function agenteClara(supabase: any): Promise<{ agente: string; canal: string } | null> {
    const { data } = await supabase.from('ai_agents')
        .select('id, published_version_id, ai_agent_versions!ai_agents_published_version_id_fkey(channel_session_id)')
        .eq('name', 'Clara · Assinantes').is('archived_at', null).maybeSingle()
    const canal = data?.ai_agent_versions?.channel_session_id
    if (!data?.published_version_id || !canal) return null
    return { agente: data.id, canal }
}

async function processar(supabase: any, cfg: ConfigDeskcomm, clara: { agente: string; canal: string }, id: string) {
    const { data: log } = await supabase.from('notification_logs')
        .select('id, status, recipient, body, metadata, entity_type, entity_id, trigger_id, notification_triggers(name, start_time, end_time, allowed_days, enviar_por)')
        .eq('id', id).maybeSingle()
    if (!log) return { log: id, pulado: 'nao_existe' }
    if (!['pending', 'retry'].includes(log.status)) return { log: id, pulado: log.status }
    const g = log.notification_triggers
    if (g?.enviar_por !== 'deskcomm') return { log: id, pulado: 'gatilho_nao_e_deskcomm' }

    const tentativas = Number(log.metadata?.tentativas ?? 0)
    if (!dentroDaJanela(g, new Date())) {
        await supabase.rpc('aviso_assinante_marcar', { p_log: id, p_status: 'retry', p_meta: { aguardando_janela: true } })
        return { log: id, status: 'retry', motivo: 'fora_da_janela' }
    }

    try {
        const r = await chamarFerramentaDeskcomm(cfg, 'crm_start_conversation_and_send', {
            channel_session_id: clara.canal,
            phone_number: String(log.recipient ?? '').replace(/\D/g, ''),
            body: log.body,
            idempotency_key: `aviso:${id}`,
        })
        const conversa: string | null = r?.conversation_id ?? null
        if (conversa) await marcarParaClara(supabase, conversa, clara.agente)
        await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: 'sent',
            p_meta: { via: 'deskcomm', conversation_id: conversa, tentativas: tentativas + 1, aguardando_janela: false },
        })
        return { log: id, status: 'sent', conversa }
    } catch (e) {
        const erro = String((e as Error)?.message ?? e).slice(0, 300)
        const status = decidirFalha(tentativas + 1, erro)
        await supabase.rpc('aviso_assinante_marcar', {
            p_log: id, p_status: status, p_meta: { erro, tentativas: tentativas + 1 },
        })
        if (status === 'failed') await avisarFalha(supabase, log, erro)
        return { log: id, status, erro }
    }
}

/** Passagem explícita para a Clara (#4318), só se a conversa não está com a equipe. */
async function marcarParaClara(supabase: any, conversa: string, agente: string) {
    const agora = new Date().toISOString()
    await supabase.from('conversations')
        .update({ active_ai_agent_id: agente, active_intent: 'Assinantes', active_agent_set_at: agora, active_agent_transfer_at: agora })
        .eq('id', conversa)
        .is('assigned_to_user_id', null)
        .or(`bot_silenced_until.is.null,bot_silenced_until.lt.${agora}`)
}

/** Falha definitiva: registra no histórico da entidade (fatura/UC/assinante) para a equipe ver. */
async function avisarFalha(supabase: any, log: any, erro: string) {
    const tipo = log.entity_type === 'invoice' ? 'invoice' : log.entity_type === 'consumer_unit' ? 'uc' : 'subscriber'
    const texto = `Aviso "${log.notification_triggers?.name ?? 'régua'}" não foi entregue pelo número principal: ${erro}`
    await supabase.from('crm_history').insert({
        entity_type: tipo, entity_id: log.entity_id, content: texto,
        metadata: { origem: 'aviso_assinante', notification_log_id: log.id, message: texto },
    })
}
```

Antes do deploy, confira o nome da FK usada em `agenteClara`:
`select conname from pg_constraint where conrelid = 'public.ai_agents'::regclass and contype = 'f'`.
Se o nome for outro, ajuste o embed. Se não houver FK entre `ai_agents.published_version_id` e
`ai_agent_versions`, troque por duas consultas: o agente pelo nome e, depois, a versão pelo
`published_version_id`.

- [ ] **Step 4: Rodar os testes**

Run: `npx vitest run tests/aviso-assinante.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/aviso-assinante tests/aviso-assinante.test.ts
git commit -m "feat(regua): Edge Function aviso-assinante envia pelo número principal e marca a Clara

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: [PRODUÇÃO] Deploy** (com o ok do dono)

`deploy_edge_function` com `name: aviso-assinante`, `verify_jwt: false`, arquivos `index.ts`,
`logica.ts` e `../_shared/deskcomm-mcp.ts`. Os Secrets `DESKCOMM_MCP_TOKEN` e `DESKCOMM_URL` já
existem no projeto (usados pela `central-coordenador`). Depois aplique a Task 6, Step 3.

---

### Task 8: Seletor "Enviar por" na tela de Gatilhos

**Files:**
- Create: `src/lib/enviarPor.js`
- Create: `tests/enviar-por.test.js`
- Modify: `src/pages/settings/components/MessageTriggerModal.jsx`

**Interfaces:**
- Produces: `podeEnviarPeloNumeroPrincipal(entityType, recipientTypes): boolean` e
  `enviarPorParaSalvar(formData): 'evolution' | 'deskcomm'`.

- [ ] **Step 1: Escrever o teste que falha**

Create `tests/enviar-por.test.js`:

```js
import { describe, it, expect } from 'vitest'
import { podeEnviarPeloNumeroPrincipal, enviarPorParaSalvar } from '../src/lib/enviarPor'

describe('enviar por', () => {
    it('só gatilho de assinante com o próprio assinante como destinatário', () => {
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('consumer_unit', ['self', 'originator'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('subscriber', ['self'])).toBe(true)
        expect(podeEnviarPeloNumeroPrincipal('supplier', ['self'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', ['originator'])).toBe(false)
        expect(podeEnviarPeloNumeroPrincipal('invoice', undefined)).toBe(false)
    })
    it('ao salvar, volta para evolution quando o gatilho não pode usar o número principal', () => {
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('deskcomm')
        expect(enviarPorParaSalvar({ entity_type: 'supplier', recipient_types: ['self'], enviar_por: 'deskcomm' })).toBe('evolution')
        expect(enviarPorParaSalvar({ entity_type: 'invoice', recipient_types: ['self'] })).toBe('evolution')
    })
})
```

Run: `npx vitest run tests/enviar-por.test.js`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 2: Implementar `src/lib/enviarPor.js`**

```js
// Regra do seletor "Enviar por" dos gatilhos (spec 2026-12-11-clara-assinantes-design.md §6).
// Espelha o check notification_triggers_enviar_por_check do banco.
const ENTIDADES_ASSINANTE = ['invoice', 'consumer_unit', 'subscriber'];

export function podeEnviarPeloNumeroPrincipal(entityType, recipientTypes) {
    return ENTIDADES_ASSINANTE.includes(entityType) && Array.isArray(recipientTypes) && recipientTypes.includes('self');
}

export function enviarPorParaSalvar(formData) {
    return formData?.enviar_por === 'deskcomm' && podeEnviarPeloNumeroPrincipal(formData.entity_type, formData.recipient_types)
        ? 'deskcomm'
        : 'evolution';
}
```

Run: `npx vitest run tests/enviar-por.test.js`
Expected: PASS.

- [ ] **Step 3: Ligar no modal**

In `src/pages/settings/components/MessageTriggerModal.jsx`:
1. Import no topo: `import { podeEnviarPeloNumeroPrincipal, enviarPorParaSalvar } from '../../../lib/enviarPor';`
2. Nos dois objetos de estado inicial (o do `useState` e o do `else` do `useEffect`), acrescente
   `enviar_por: 'evolution',` depois de `custom_recipients: ''` (com vírgula no item anterior).
3. No ramo `if (trigger)` do `useEffect`, acrescente `enviar_por: trigger.enviar_por || 'evolution',`
   depois de `custom_recipients: trigger.custom_recipients || ''`.
4. Em `handleSave`, no `payload`, acrescente `enviar_por: enviarPorParaSalvar(formData),` depois da linha `channel: ...`.
5. Dentro de `{formData.channels.includes('whatsapp') && (` e logo depois de
   `<div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>`, acrescente:

```jsx
                                    {podeEnviarPeloNumeroPrincipal(formData.entity_type, formData.recipient_types) && (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                            <label style={{ fontWeight: 700, color: '#334155', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Enviar por</label>
                                            <select
                                                value={formData.enviar_por || 'evolution'}
                                                onChange={e => setFormData({ ...formData, enviar_por: e.target.value })}
                                                style={{ padding: '0.6rem 0.75rem', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '0.9rem' }}
                                            >
                                                <option value="evolution">Evolution (número de avisos)</option>
                                                <option value="deskcomm">Número principal (Clara atende a resposta)</option>
                                            </select>
                                            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                                No número principal, quando o assinante responde, a Clara atende com o contexto do aviso.
                                            </span>
                                        </div>
                                    )}
```

- [ ] **Step 4: Conferir no navegador**

Use `preview_start` com a configuração do CRM deste worktree. Se não houver uma, crie em
`.claude/launch.json` do repositório principal, no molde de `crm-central` (porta 5178), apontando
para este worktree. Abra Configurações → Gatilhos e edite um gatilho de fatura:
- o seletor aparece;
- num gatilho de fornecedor, ele não aparece;
- salvar com "Número principal" grava `enviar_por = 'deskcomm'`. **Não salve em gatilho real:**
  confira pelo log de rede sem confirmar, ou crie um gatilho de teste inativo e apague depois.

Se a tela exigir login e não houver sessão, valide com o teste unitário e um print do componente
isolado (página temporária, apagada depois), como foi feito na Central.

- [ ] **Step 5: Rodar a suíte e commitar**

Run: `npx vitest run`
Expected: PASS.

```bash
git add src/lib/enviarPor.js tests/enviar-por.test.js src/pages/settings/components/MessageTriggerModal.jsx
git commit -m "feat(regua): seletor Enviar por (Evolution ou número principal) nos gatilhos de assinante

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: [PRODUÇÃO] Ensaio da régua e entrega

- [ ] **Step 1: PR**

Push da branch e PR em `WaldineyGodoy/saas` com o resumo das duas etapas. Sem nenhum dado de
cliente no PR. O merge é do dono.

- [ ] **Step 2: Ensaio com um gatilho**

Com o ok do dono:
1. Crie um gatilho de teste, **inativo para os demais**: `entity_type = 'subscriber'`, status
   `ativacao`, `recipient_types = ['self']`, `enviar_por = 'deskcomm'`, texto
   "Teste da Clara: responda esta mensagem".
2. Dispare para o assinante de teste do dono, inserindo um `notification_logs` com o
   `trigger_id` do gatilho de teste, `entity_type = 'subscriber'`, o id do assinante de teste,
   `channel = 'whatsapp'`, o telefone de teste do dono, o texto e `status = 'pending'`.
3. Confira:
   - o log vai para `sent` com `metadata.conversation_id`;
   - a mensagem chega do número principal;
   - `conversations.active_ai_agent_id` = Clara;
   - respondendo "manda o boleto", quem responde é a Clara.
4. Confira se o Deskcomm criou card no funil de entrada para essa conversa. Se criou, relate ao
   dono antes de virar gatilhos reais: cada aviso abriria um negócio.
5. Apague o gatilho de teste.

- [ ] **Step 3: Decisão do dono sobre a régua de cobrança parada**

`fn_check_invoice_due_reminders` (vence amanhã e vencida há 1/7/15/30 dias) não tem cron desde
06/2026. Apresente ao dono, sem executar:
- quantas faturas receberiam aviso hoje:
  `select count(*) from invoices where status = 'atrasado' or (status = 'a_vencer' and vencimento = current_date + 1)`;
- a proposta de cron diário às 09:00 de Brasília (`0 12 * * 1-6`, em UTC), chamando
  `select public.fn_check_invoice_due_reminders()`.

Só crie o cron com o ok explícito dele. Lembre que, ao ligar, assinantes com faturas antigas em
atraso no dia exato de 1/7/15/30 dias recebem aviso.
```
