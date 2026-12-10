-- 20261210e — Parte de cada usina no repasse ao fornecedor.
--
-- O PIX ao fornecedor sai do saldo dele em 2.1.1, que e um so para todas as
-- usinas. O razao nao diz quanto de cada pagamento foi de cada usina, e o
-- "Amortizado %" por usina (crm_usina_resumo_investidor) tinha de ratear o
-- pagamento pela receita liquida. A partir de agora a tela de pagamento grava
-- a parte de cada usina no momento do PIX, ligada a financial_transfers.
--
-- Pagamentos antigos nao tem parcelas: quem le continua no rateio para eles.
-- So ACRESCENTA: nenhuma tabela, coluna ou funcao existente muda.

CREATE TABLE IF NOT EXISTS public.repasse_usina_parcelas (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    financial_transfer_id uuid NOT NULL REFERENCES public.financial_transfers(id) ON DELETE CASCADE,
    usina_id              uuid NOT NULL REFERENCES public.usinas(id),
    valor                 numeric(14,2) NOT NULL CHECK (valor >= 0),
    -- Mes de referencia do repasse (M; o pagamento sai em M+2). Informativo.
    mes_referencia        date,
    -- unica = fornecedor com uma usina so; saldo_mes = sugestao pelo saldo do
    -- mes aceita sem mudanca; manual = o operador ajustou.
    criterio              text NOT NULL DEFAULT 'manual'
                          CHECK (criterio IN ('unica', 'saldo_mes', 'manual')),
    created_at            timestamptz NOT NULL DEFAULT now(),
    created_by            uuid DEFAULT auth.uid(),
    UNIQUE (financial_transfer_id, usina_id)
);

CREATE INDEX IF NOT EXISTS repasse_usina_parcelas_usina_idx
    ON public.repasse_usina_parcelas (usina_id);

COMMENT ON TABLE public.repasse_usina_parcelas IS
  'Parte de cada usina em um PIX ao fornecedor (financial_transfers). Soma das parcelas = valor do PIX. Gravada so pela RPC fn_registrar_parcelas_repasse. Pagamentos sem parcelas (anteriores a 10/12/2026) continuam rateados pela receita liquida.';

ALTER TABLE public.repasse_usina_parcelas ENABLE ROW LEVEL SECURITY;

-- Leitura: equipe interna (mesma regra de financial_transfers). Escrita so pela RPC.
DROP POLICY IF EXISTS repasse_usina_parcelas_leitura ON public.repasse_usina_parcelas;
CREATE POLICY repasse_usina_parcelas_leitura ON public.repasse_usina_parcelas
    FOR SELECT TO authenticated USING (public.fn_papel_interno());

REVOKE ALL ON public.repasse_usina_parcelas FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.repasse_usina_parcelas FROM authenticated;
GRANT SELECT ON public.repasse_usina_parcelas TO authenticated;

-- Grava (ou regrava) as parcelas de um PIX ao fornecedor.
-- p_parcelas: [{"usina_id": uuid, "valor": numeric}, ...]
-- Recusa: sem papel interno; PIX inexistente ou que nao e a um fornecedor;
-- usina que nao e do fornecedor; usina repetida; valor negativo; soma
-- diferente do valor do PIX (tolerancia de 1 centavo).
CREATE OR REPLACE FUNCTION public.fn_registrar_parcelas_repasse(
    p_transfer uuid,
    p_parcelas jsonb,
    p_mes_referencia date DEFAULT NULL,
    p_criterio text DEFAULT 'manual'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_tr     public.financial_transfers%rowtype;
    v_soma   numeric := 0;
    v_n      int := 0;
    v_distintas int := 0;
    v_fora   int := 0;
    v_neg    int := 0;
BEGIN
    IF NOT public.fn_papel_interno() THEN
        RAISE EXCEPTION 'Sem permissao para registrar o repasse.' USING ERRCODE = '42501';
    END IF;

    IF p_criterio NOT IN ('unica', 'saldo_mes', 'manual') THEN
        RAISE EXCEPTION 'Criterio invalido: %', p_criterio;
    END IF;

    SELECT * INTO v_tr FROM public.financial_transfers WHERE id = p_transfer;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transferencia % nao encontrada.', p_transfer;
    END IF;
    IF v_tr.destination_type <> 'supplier' THEN
        RAISE EXCEPTION 'A transferencia nao e um repasse a fornecedor (destino: %).', v_tr.destination_type;
    END IF;

    IF jsonb_typeof(p_parcelas) <> 'array' OR jsonb_array_length(p_parcelas) = 0 THEN
        RAISE EXCEPTION 'Informe ao menos uma parcela.';
    END IF;

    SELECT count(*),
           count(DISTINCT (e ->> 'usina_id')),
           coalesce(sum(round((e ->> 'valor')::numeric, 2)), 0),
           count(*) FILTER (WHERE (e ->> 'valor')::numeric < 0),
           count(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM public.usinas u
                WHERE u.id = (e ->> 'usina_id')::uuid
                  AND u.supplier_id = v_tr.destination_id))
      INTO v_n, v_distintas, v_soma, v_neg, v_fora
      FROM jsonb_array_elements(p_parcelas) e;

    IF v_distintas <> v_n THEN
        RAISE EXCEPTION 'Usina repetida nas parcelas.';
    END IF;
    IF v_neg > 0 THEN
        RAISE EXCEPTION 'Parcela com valor negativo.';
    END IF;
    IF v_fora > 0 THEN
        RAISE EXCEPTION 'Parcela para usina que nao e deste fornecedor.';
    END IF;
    IF abs(v_soma - v_tr.amount) > 0.01 THEN
        RAISE EXCEPTION 'A soma das parcelas (%) nao fecha com o valor do PIX (%).', v_soma, v_tr.amount;
    END IF;

    DELETE FROM public.repasse_usina_parcelas WHERE financial_transfer_id = p_transfer;

    INSERT INTO public.repasse_usina_parcelas
        (financial_transfer_id, usina_id, valor, mes_referencia, criterio)
    SELECT p_transfer, (e ->> 'usina_id')::uuid, round((e ->> 'valor')::numeric, 2),
           date_trunc('month', p_mes_referencia)::date, p_criterio
      FROM jsonb_array_elements(p_parcelas) e
     WHERE round((e ->> 'valor')::numeric, 2) > 0;

    RETURN jsonb_build_object('ok', true, 'parcelas', v_n, 'total', v_soma);
END;
$fn$;

COMMENT ON FUNCTION public.fn_registrar_parcelas_repasse(uuid, jsonb, date, text) IS
  'Grava a parte de cada usina em um PIX ao fornecedor (repasse_usina_parcelas). Valida papel interno, destino supplier, usinas do fornecedor e soma = valor do PIX. Regrava se chamada de novo para o mesmo PIX.';

REVOKE EXECUTE ON FUNCTION public.fn_registrar_parcelas_repasse(uuid, jsonb, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_registrar_parcelas_repasse(uuid, jsonb, date, text) TO authenticated, service_role;
