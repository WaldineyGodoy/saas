-- 20261210n — Pagamento PIX no informe e "Saque" só para a equipe (dono, 10/12/2026).
--
-- A mensagem "Saque" (financial_transfer, status pending) sai quando a B2W faz
-- o PIX ao fornecedor, mas dizia "Recebemos a sua solicitação de resgate" — o
-- fornecedor não pediu nada. Decisão do dono: substituir pelo informe.
--   1. O informe ganha no fim o bloco "Pagamento via PIX" (valor = saldo, chave
--      e tipo do cadastro do fornecedor, data do PIX) com o aviso de segurança.
--   2. O gatilho "Saque" deixa de ir ao fornecedor (recipient_types vazio) e
--      continua para os números internos da lista (custom_recipients).
-- fn_informe_repasse: só acrescenta as variáveis {{pix_chave}} e {{pix_tipo}}
-- e o aviso de fornecedor sem chave PIX; a conta não muda.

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

    SELECT s.id, s.name, s.phone, s.pix_key, s.pix_key_type INTO v_fornecedor FROM public.suppliers s WHERE s.id = u.supplier_id;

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
    IF coalesce(v_fornecedor.pix_key, '') = '' THEN
        v_avisos := v_avisos || 'Fornecedor sem chave PIX cadastrada.';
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
        'saldo',          public.fn_num_br(v_saldo),
        'pix_chave',      coalesce(nullif(v_fornecedor.pix_key, ''), '—'),
        'pix_tipo',       CASE lower(coalesce(v_fornecedor.pix_key_type, ''))
                              WHEN 'aleatoria' THEN 'aleatória'
                              WHEN 'cpf' THEN 'CPF'
                              WHEN 'cnpj' THEN 'CNPJ'
                              WHEN 'email' THEN 'e-mail'
                              WHEN 'telefone' THEN 'telefone'
                              ELSE coalesce(v_fornecedor.pix_key_type, '')
                          END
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

-- Bloco de pagamento no fim do modelo (só se ainda não tiver).
UPDATE public.notification_triggers
   SET message_body = message_body || E'\n\n' || array_to_string(ARRAY[
        '💸 *Pagamento via PIX:*',
        '* Valor: R$ {{saldo}}',
        '* Chave PIX ({{pix_tipo}}): {{pix_chave}}',
        '* Data: {{pagamento}}',
        '⚠️ Não reconhece este pagamento? Fale com a gente imediatamente.'
       ], E'\n\n'),
       updated_at = now()
 WHERE entity_type = 'informe_repasse'
   AND message_body NOT LIKE '%Pagamento via PIX%';

-- "Saque": fornecedor sai, equipe interna fica.
UPDATE public.notification_triggers
   SET recipient_types = '{}'::text[],
       updated_at = now()
 WHERE id = 'ca9a9a7d-0c80-46e1-9b8d-825faaf861aa'
   AND entity_type = 'financial_transfer';
