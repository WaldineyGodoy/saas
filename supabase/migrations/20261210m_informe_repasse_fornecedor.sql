-- 20261210m — Informe de rendimentos ao fornecedor (WhatsApp), por usina e ciclo.
--
-- Pedido do dono (10/12/2026). Primeira etapa: botão "Enviar informe" na usina,
-- com prévia antes de mandar. O envio automático ao confirmar o PIX no Asaas
-- fica para depois de o modelo estar validado.
--
-- Conta (arredondada LINHA A LINHA, como o informe que o fornecedor lê):
--   bruta        = injetado × tarifa
--   desconto     = desconto% × bruta            (plano da usina; padrão 20%)
--   apos_desc    = bruta − desconto
--   fio_b_total  = injetado × Fio B
--   apos_fio_b   = apos_desc − fio_b_total
--   honorarios   = gestão% × apos_fio_b         (usinas.gestao_percentual; padrão 10%)
--   subtotal     = apos_fio_b − honorarios
--   saldo        = subtotal − despesas
-- Se o PIX informado for diferente do saldo, entra a linha "Ajuste" e o saldo
-- da mensagem passa a ser exatamente o valor do PIX.
--
-- Ciclo: o pagamento do dia P cobre a injeção da UG do mês
-- (mês de P − usinas.repasse_defasagem_meses). Bom Jesus I = 2 (paga no dia 10
-- do 2º mês após a leitura), Bom Jesus II = 1 (dia 10 do mês seguinte).
--
-- Despesas: as do MÊS ANTERIOR AO PAGAMENTO (em 10/12 entram as de novembro;
-- as de outubro já saíram no PIX de 10/11). Energia = conta da UG desse mês
-- (valor_concessionaria); arrendamento, internet, água e manutenção =
-- usinas.service_values. NUNCA o custo do mês do ciclo: na Bom Jesus I isso
-- descontaria duas vezes.
--
-- Tarifa e Fio B: tabela da concessionária (fn_tarifa_referencia) pela
-- concessionária e UF da UG — a mesma fonte do cadastro da UC.
--
-- Registro em informe_repasse_envios: um envio real por usina e ciclo
-- (índice único); envios de teste ficam no histórico e não travam o real.
-- Só ACRESCENTA: nenhuma função ou tabela existente muda.

-- 1. Defasagem do pagamento na usina -------------------------------------------
ALTER TABLE public.usinas
    ADD COLUMN IF NOT EXISTS repasse_defasagem_meses smallint NOT NULL DEFAULT 2
        CHECK (repasse_defasagem_meses BETWEEN 0 AND 6);

COMMENT ON COLUMN public.usinas.repasse_defasagem_meses IS
  'Meses entre a leitura da UG (mês de referência da injeção) e o PIX do repasse ao fornecedor. 2 = paga no dia 10 do 2º mês após a leitura (M+2); 1 = no mês seguinte (M+1).';

UPDATE public.usinas SET repasse_defasagem_meses = 1
 WHERE id = '7c49ff51-c04b-4135-8a90-3a257d2efe94';   -- UFV Bom Jesus II

-- 2. Histórico de envios -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.informe_repasse_envios (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    usina_id            uuid NOT NULL REFERENCES public.usinas(id),
    ref_mes             date NOT NULL,          -- mês da injeção (1º dia)
    pagamento_em        date NOT NULL,
    saldo               numeric(14,2) NOT NULL, -- saldo da mensagem (= PIX, se informado)
    valor_pix           numeric(14,2),
    ajuste              numeric(14,2) NOT NULL DEFAULT 0,
    destinatario        text NOT NULL,
    teste               boolean NOT NULL DEFAULT false,
    mensagem            text NOT NULL,
    calculo             jsonb NOT NULL,
    notification_log_id uuid REFERENCES public.notification_logs(id),
    enviado_por         uuid DEFAULT auth.uid(),
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS informe_repasse_envios_unico
    ON public.informe_repasse_envios (usina_id, ref_mes) WHERE NOT teste;

CREATE INDEX IF NOT EXISTS informe_repasse_envios_usina_idx
    ON public.informe_repasse_envios (usina_id, created_at DESC);

ALTER TABLE public.informe_repasse_envios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS informe_repasse_envios_leitura ON public.informe_repasse_envios;
CREATE POLICY informe_repasse_envios_leitura ON public.informe_repasse_envios
    FOR SELECT TO authenticated USING (public.fn_papel_interno());

REVOKE ALL ON public.informe_repasse_envios FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.informe_repasse_envios FROM authenticated;
GRANT SELECT ON public.informe_repasse_envios TO authenticated;

-- 3. Modelo editável (Central de Notificações > Repasse ao fornecedor) ---------
-- entity_type 'informe_repasse' nunca é argumento de fn_process_notification_triggers:
-- o modelo só sai pelo botão. Uma linha em branco entre todas as linhas.
INSERT INTO public.notification_triggers
    (name, entity_type, trigger_status, trigger_event, channel, channels,
     message_body, is_active, recipient_types, custom_recipients, delay_type, delay_minutes, delay_days)
SELECT 'Informe de rendimentos', 'informe_repasse', 'manual', '', 'whatsapp', '["whatsapp"]'::jsonb,
       array_to_string(ARRAY[
        '*INFORME DE RENDIMENTOS | {{usina}} | Ref: {{ref}}*',
        '☀️ *Geração e Compensação:*',
        '* Injetado: {{injetado}} kWh',
        '* Leitura da usina: {{leitura_ini}} a {{leitura_fim}}',
        '* Compensado: {{injetado}} kWh × R$ {{tarifa}} = R$ {{bruta}}',
        '📉 *Desconto ao Assinante ({{desconto_pct}}%):*',
        '* {{desconto_pct}}% de R$ {{bruta}} = R$ {{desconto}}',
        '* 💰 Receita após desconto: R$ {{apos_desconto}}',
        '🔌 *Custo Fio B:*',
        '* {{injetado}} kWh × R$ {{fio_b}} = R$ {{fio_b_total}}',
        '* 💸 Após Fio B: R$ {{apos_fio_b}}',
        '🤝 *Honorários B2W Energia ({{honorarios_pct}}% pós Fio B):*',
        '* {{honorarios_pct}}% de R$ {{apos_fio_b}} = R$ {{honorarios}}',
        '* ⚙️ Após honorários (Subtotal Operacional): R$ {{subtotal}}',
        '🏢 *Despesas Administrativas:*',
        '* Arrendamento: R$ {{arrendamento}}',
        '* Energia: R$ {{energia}}',
        '* Internet: R$ {{internet}}',
        '* Água: R$ {{agua}}',
        '* Manutenção: R$ {{manutencao}}',
        '* 🧾 Total despesas: R$ {{total_despesas}}',
        '📊 *Resumo Final*',
        '* Receita Bruta: R$ {{bruta}}',
        '* Receita após Desconto: R$ {{apos_desconto}}',
        '* Após Fio B: R$ {{apos_fio_b}}',
        '* Após Honorários: R$ {{subtotal}}',
        '* Despesas: R$ {{total_despesas}}',
        '{{linha_ajuste}}',
        '✨ *Saldo Final Líquido: R$ {{saldo}}*'
       ], E'\n\n'),
       true, ARRAY['supplier'], '', 'immediate', 0, 0
WHERE NOT EXISTS (SELECT 1 FROM public.notification_triggers WHERE entity_type = 'informe_repasse');

-- 4. Formatação pt-BR ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_num_br(p_valor numeric, p_casas int DEFAULT 2)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $fn$
    SELECT translate(
             to_char(round(coalesce(p_valor, 0), p_casas),
                     'FM999,999,999,990' || CASE WHEN p_casas > 0 THEN '.' || repeat('0', p_casas) ELSE '' END),
             ',.', '.,');
$fn$;

-- 5. Monta o informe (prévia) --------------------------------------------------
-- p_valor_pix: valor do PIX, se já se sabe; diferente do saldo => linha Ajuste.
-- p_despesas: sobrescreve despesas ({"arrendamento":..,"energia":..,"internet":..,
--             "agua":..,"manutencao":..}); o que não vier usa a regra padrão.
CREATE OR REPLACE FUNCTION public.fn_informe_repasse(
    p_usina uuid,
    p_pagamento date,
    p_valor_pix numeric DEFAULT NULL,
    p_despesas jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    u            public.usinas%rowtype;
    v_ug         public.consumer_units%rowtype;
    v_fornecedor record;
    v_ref        date;
    v_mes_desp   date;
    v_inj        numeric;
    v_leit_ini   date;
    v_leit_fim   date;
    v_tarifa     numeric;
    v_fio_b      numeric;
    v_desc_pct   numeric;
    v_gest_pct   numeric;
    v_bruta      numeric;
    v_desconto   numeric;
    v_apos_desc  numeric;
    v_fio_total  numeric;
    v_apos_fio   numeric;
    v_honor      numeric;
    v_subtotal   numeric;
    v_arrend     numeric;
    v_energia    numeric;
    v_energia_origem text;
    v_internet   numeric;
    v_agua       numeric;
    v_manut      numeric;
    v_desp       numeric;
    v_saldo_calc numeric;
    v_ajuste     numeric := 0;
    v_saldo      numeric;
    v_sv         jsonb;
    v_meses      text[] := ARRAY['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho',
                                 'Agosto','Setembro','Outubro','Novembro','Dezembro'];
    v_modelo     text;
    v_msg        text;
    v_vars       jsonb;
    v_k          text;
    v_avisos     text[] := ARRAY[]::text[];
    v_envio      record;
BEGIN
    IF NOT public.fn_papel_interno() THEN
        RAISE EXCEPTION 'Sem permissão para o informe de repasse.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO u FROM public.usinas WHERE id = p_usina;
    IF NOT FOUND THEN RAISE EXCEPTION 'Usina não encontrada.'; END IF;
    IF p_pagamento IS NULL THEN RAISE EXCEPTION 'Informe a data do pagamento.'; END IF;

    SELECT * INTO v_ug FROM public.consumer_units
     WHERE usina_id = u.id AND tipo_unidade = 'geradora'
     ORDER BY (status = 'ativo') DESC, created_at
     LIMIT 1;
    IF v_ug.id IS NULL THEN RAISE EXCEPTION 'A usina % não tem UC geradora.', u.name; END IF;

    SELECT s.id, s.name, s.phone INTO v_fornecedor FROM public.suppliers s WHERE s.id = u.supplier_id;

    v_ref      := (date_trunc('month', p_pagamento) - make_interval(months => u.repasse_defasagem_meses))::date;
    v_mes_desp := (date_trunc('month', p_pagamento) - interval '1 month')::date;

    -- Injeção e leitura: conta da UG do mês do ciclo.
    SELECT i.energia_injetada, i.data_leitura_anterior, i.data_leitura
      INTO v_inj, v_leit_ini, v_leit_fim
      FROM public.invoices i
     WHERE i.uc_id = v_ug.id AND i.mes_referencia = v_ref AND coalesce(i.is_placeholder, false) = false
     ORDER BY i.created_at DESC LIMIT 1;
    IF v_inj IS NULL THEN
        RAISE EXCEPTION 'Sem conta da UG (%) com energia injetada em %/%.',
            v_ug.numero_uc, to_char(v_ref, 'MM'), to_char(v_ref, 'YYYY');
    END IF;

    SELECT t.tarifa_concessionaria, t.fio_b
      INTO v_tarifa, v_fio_b
      FROM public.fn_tarifa_referencia(v_ug.concessionaria, coalesce(v_ug.address->>'uf', 'RN'), NULL) t;
    IF coalesce(v_tarifa, 0) = 0 OR v_fio_b IS NULL THEN
        RAISE EXCEPTION 'Sem tarifa/Fio B da concessionária % na tabela.', v_ug.concessionaria;
    END IF;

    SELECT p.desconto_pct INTO v_desc_pct FROM public.planos_usina p WHERE p.id = u.plano_usina_id;
    v_desc_pct := coalesce(v_desc_pct, 20);
    v_gest_pct := coalesce(nullif(u.gestao_percentual::text, '')::numeric, 10);

    v_bruta     := round(v_inj * v_tarifa, 2);
    v_desconto  := round(v_bruta * v_desc_pct / 100, 2);
    v_apos_desc := v_bruta - v_desconto;
    v_fio_total := round(v_inj * v_fio_b, 2);
    v_apos_fio  := v_apos_desc - v_fio_total;
    v_honor     := round(v_apos_fio * v_gest_pct / 100, 2);
    v_subtotal  := v_apos_fio - v_honor;

    -- Despesas do mês anterior ao pagamento.
    v_sv := coalesce(u.service_values, '{}'::jsonb);
    SELECT i.valor_concessionaria INTO v_energia
      FROM public.invoices i
     WHERE i.uc_id = v_ug.id AND i.mes_referencia = v_mes_desp AND coalesce(i.is_placeholder, false) = false
     ORDER BY i.created_at DESC LIMIT 1;
    IF v_energia IS NOT NULL THEN
        v_energia_origem := 'conta da UG';
    ELSE
        v_energia := coalesce((v_sv->>'Energia')::numeric, 0);
        v_energia_origem := 'cadastro da usina';
        v_avisos := v_avisos || format('Sem conta da UG de %s/%s: energia pelo valor do cadastro da usina.',
                                       to_char(v_mes_desp, 'MM'), to_char(v_mes_desp, 'YYYY'));
    END IF;
    v_arrend   := coalesce((v_sv->>'Arrendamento')::numeric, 0);
    v_internet := coalesce((v_sv->>'Internet')::numeric, 0);
    v_agua     := coalesce((v_sv->>'Água')::numeric, 0);
    v_manut    := coalesce((v_sv->>'Manutenção')::numeric, 0);

    IF p_despesas IS NOT NULL THEN
        v_arrend   := coalesce((p_despesas->>'arrendamento')::numeric, v_arrend);
        IF p_despesas ? 'energia' THEN
            v_energia := (p_despesas->>'energia')::numeric; v_energia_origem := 'informado';
        END IF;
        v_internet := coalesce((p_despesas->>'internet')::numeric, v_internet);
        v_agua     := coalesce((p_despesas->>'agua')::numeric, v_agua);
        v_manut    := coalesce((p_despesas->>'manutencao')::numeric, v_manut);
    END IF;
    v_arrend := round(v_arrend, 2); v_energia := round(v_energia, 2); v_internet := round(v_internet, 2);
    v_agua := round(v_agua, 2); v_manut := round(v_manut, 2);
    v_desp := v_arrend + v_energia + v_internet + v_agua + v_manut;

    v_saldo_calc := v_subtotal - v_desp;
    v_saldo := v_saldo_calc;
    IF p_valor_pix IS NOT NULL AND round(p_valor_pix, 2) <> v_saldo_calc THEN
        v_ajuste := round(p_valor_pix, 2) - v_saldo_calc;
        v_saldo  := round(p_valor_pix, 2);
    END IF;

    IF v_saldo <= 0 THEN
        v_avisos := v_avisos || 'Saldo zero ou negativo: confira antes de enviar.';
    END IF;
    IF coalesce(v_fornecedor.phone, '') = '' THEN
        v_avisos := v_avisos || 'Fornecedor sem WhatsApp cadastrado.';
    END IF;

    v_vars := jsonb_build_object(
        'usina',          regexp_replace(u.name, '^\s*UFV\s+', '', 'i'),
        'ref',            v_meses[extract(month FROM v_ref)::int] || '/' || to_char(v_ref, 'YY'),
        'pagamento',      to_char(p_pagamento, 'DD/MM/YYYY'),
        'fornecedor',     coalesce(v_fornecedor.name, ''),
        'injetado',       public.fn_num_br(v_inj, 2),
        'leitura_ini',    coalesce(to_char(v_leit_ini, 'DD/MM'), '—'),
        'leitura_fim',    coalesce(to_char(v_leit_fim, 'DD/MM'), '—'),
        'tarifa',         public.fn_num_br(v_tarifa, 4),
        'fio_b',          public.fn_num_br(v_fio_b, 4),
        'bruta',          public.fn_num_br(v_bruta),
        'desconto_pct',   public.fn_num_br(v_desc_pct, CASE WHEN v_desc_pct = trunc(v_desc_pct) THEN 0 ELSE 2 END),
        'desconto',       public.fn_num_br(v_desconto),
        'apos_desconto',  public.fn_num_br(v_apos_desc),
        'fio_b_total',    public.fn_num_br(v_fio_total),
        'apos_fio_b',     public.fn_num_br(v_apos_fio),
        'honorarios_pct', public.fn_num_br(v_gest_pct, CASE WHEN v_gest_pct = trunc(v_gest_pct) THEN 0 ELSE 2 END),
        'honorarios',     public.fn_num_br(v_honor),
        'subtotal',       public.fn_num_br(v_subtotal),
        'arrendamento',   public.fn_num_br(v_arrend),
        'energia',        public.fn_num_br(v_energia),
        'internet',       public.fn_num_br(v_internet),
        'agua',           public.fn_num_br(v_agua),
        'manutencao',     public.fn_num_br(v_manut),
        'total_despesas', public.fn_num_br(v_desp),
        'ajuste',         public.fn_num_br(v_ajuste),
        'linha_ajuste',   CASE WHEN v_ajuste <> 0 THEN '* Ajuste: R$ ' || public.fn_num_br(v_ajuste) ELSE '' END,
        'saldo',          public.fn_num_br(v_saldo)
    );

    SELECT message_body INTO v_modelo FROM public.notification_triggers
     WHERE entity_type = 'informe_repasse' ORDER BY created_at LIMIT 1;
    v_msg := coalesce(v_modelo, '');
    IF v_ajuste = 0 THEN
        -- some a linha do ajuste e a linha em branco que a acompanha
        v_msg := regexp_replace(v_msg, '\{\{\s*linha_ajuste\s*\}\}\n\n', '', 'g');
        v_msg := regexp_replace(v_msg, '\n\n\{\{\s*linha_ajuste\s*\}\}', '', 'g');
    END IF;
    FOR v_k IN SELECT jsonb_object_keys(v_vars) LOOP
        v_msg := replace(v_msg, '{{' || v_k || '}}', v_vars->>v_k);
        v_msg := replace(v_msg, '{' || v_k || '}', v_vars->>v_k);
    END LOOP;

    SELECT e.created_at, e.destinatario INTO v_envio
      FROM public.informe_repasse_envios e
     WHERE e.usina_id = u.id AND e.ref_mes = v_ref AND NOT e.teste;

    RETURN jsonb_build_object(
        'usina_id', u.id, 'usina', u.name,
        'ug', v_ug.numero_uc,
        'fornecedor', v_fornecedor.name, 'telefone', v_fornecedor.phone,
        'pagamento_em', p_pagamento, 'ref_mes', v_ref, 'mes_despesas', v_mes_desp,
        'defasagem_meses', u.repasse_defasagem_meses,
        'valores', jsonb_build_object(
            'injetado', v_inj, 'leitura_ini', v_leit_ini, 'leitura_fim', v_leit_fim,
            'tarifa', v_tarifa, 'fio_b', v_fio_b, 'desconto_pct', v_desc_pct, 'honorarios_pct', v_gest_pct,
            'bruta', v_bruta, 'desconto', v_desconto, 'apos_desconto', v_apos_desc,
            'fio_b_total', v_fio_total, 'apos_fio_b', v_apos_fio, 'honorarios', v_honor,
            'subtotal', v_subtotal,
            'arrendamento', v_arrend, 'energia', v_energia, 'energia_origem', v_energia_origem,
            'internet', v_internet, 'agua', v_agua, 'manutencao', v_manut,
            'total_despesas', v_desp, 'saldo_calculado', v_saldo_calc,
            'valor_pix', p_valor_pix, 'ajuste', v_ajuste, 'saldo', v_saldo),
        'variaveis', v_vars,
        'mensagem', v_msg,
        'modelo_ativo', coalesce((SELECT is_active FROM public.notification_triggers
                                   WHERE entity_type = 'informe_repasse' ORDER BY created_at LIMIT 1), false),
        'ja_enviado', v_envio.created_at IS NOT NULL,
        'enviado_em', v_envio.created_at,
        'avisos', to_jsonb(v_avisos)
    );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_informe_repasse(uuid, date, numeric, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_informe_repasse(uuid, date, numeric, jsonb) TO authenticated;

-- 6. Envia -----------------------------------------------------------------------
-- p_telefone_teste preenchido => manda SÓ para esse número, marcado como teste
-- (não trava o envio real). Sem ele => manda ao WhatsApp do fornecedor, uma vez
-- por usina e ciclo. O envio sai pela fila notification_logs (fn_dispatch_notification).
CREATE OR REPLACE FUNCTION public.fn_enviar_informe_repasse(
    p_usina uuid,
    p_pagamento date,
    p_valor_pix numeric DEFAULT NULL,
    p_despesas jsonb DEFAULT NULL,
    p_telefone_teste text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_inf     jsonb;
    v_teste   boolean := nullif(trim(coalesce(p_telefone_teste, '')), '') IS NOT NULL;
    v_dest    text;
    v_trigger uuid;
    v_log     uuid;
    v_envio   uuid;
BEGIN
    v_inf := public.fn_informe_repasse(p_usina, p_pagamento, p_valor_pix, p_despesas);

    SELECT id INTO v_trigger FROM public.notification_triggers
     WHERE entity_type = 'informe_repasse' ORDER BY created_at LIMIT 1;

    IF v_teste THEN
        v_dest := regexp_replace(p_telefone_teste, '\D', '', 'g');
        IF length(v_dest) < 10 THEN RAISE EXCEPTION 'Número de teste inválido.'; END IF;
    ELSE
        IF NOT (v_inf->>'modelo_ativo')::boolean THEN
            RAISE EXCEPTION 'O modelo "Informe de rendimentos" está desligado na Central de Notificações.';
        END IF;
        IF (v_inf->>'ja_enviado')::boolean THEN
            RAISE EXCEPTION 'O informe desta usina para o ciclo % já foi enviado em %.',
                to_char((v_inf->>'ref_mes')::date, 'MM/YYYY'),
                to_char((v_inf->>'enviado_em')::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI');
        END IF;
        v_dest := nullif(v_inf->>'telefone', '');
        IF v_dest IS NULL THEN RAISE EXCEPTION 'Fornecedor sem WhatsApp cadastrado.'; END IF;
    END IF;

    INSERT INTO public.notification_logs
        (trigger_id, entity_type, entity_id, channel, recipient, body, status, metadata)
    VALUES (v_trigger, 'informe_repasse', p_usina, 'whatsapp', v_dest, v_inf->>'mensagem', 'pending',
            jsonb_build_object('recipient_role', CASE WHEN v_teste THEN 'teste' ELSE 'supplier' END,
                               'ref_mes', v_inf->>'ref_mes', 'pagamento_em', p_pagamento))
    RETURNING id INTO v_log;

    INSERT INTO public.informe_repasse_envios
        (usina_id, ref_mes, pagamento_em, saldo, valor_pix, ajuste, destinatario, teste,
         mensagem, calculo, notification_log_id)
    VALUES (p_usina, (v_inf->>'ref_mes')::date, p_pagamento,
            (v_inf->'valores'->>'saldo')::numeric, p_valor_pix,
            (v_inf->'valores'->>'ajuste')::numeric, v_dest, v_teste,
            v_inf->>'mensagem', v_inf->'valores', v_log)
    RETURNING id INTO v_envio;

    RETURN jsonb_build_object('envio_id', v_envio, 'notification_log_id', v_log,
                              'destinatario', v_dest, 'teste', v_teste);
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_enviar_informe_repasse(uuid, date, numeric, jsonb, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.fn_enviar_informe_repasse(uuid, date, numeric, jsonb, text) TO authenticated;
