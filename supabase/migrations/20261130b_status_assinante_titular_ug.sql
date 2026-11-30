-- Status do assinante que e' titular de UG (30/11/2026).
--
-- fn_recalculate_subscriber_status so olhava as UCs consumidoras
-- (consumer_units.subscriber_id). O titular de uma UG esta ligado por
-- titular_fatura_id e nao tem UC consumidora, entao ficava em "ativacao" para
-- sempre, mesmo com a usina gerando (Bennaya, JSI Energia).
--
-- Regra nova: titular de UG cuja UG esta "ativo" conta como assinante ativo.
-- UG ainda "vinculado" (usina em pre-operacao) continua em ativacao.
-- Nao gera cobranca: o emissor trabalha com faturas das UCs beneficiarias.

CREATE OR REPLACE FUNCTION public.fn_recalculate_subscriber_status(p_subscriber_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_max_delay INT;
    v_has_active BOOLEAN;
    v_all_cancelled BOOLEAN;
    v_new_status public.subscriber_status;
    v_current_status public.subscriber_status;
BEGIN
    -- Get current status
    SELECT status INTO v_current_status FROM public.subscribers WHERE id = p_subscriber_id;

    -- 1. Check for max delay on 'atrasado' invoices
    SELECT MAX(CURRENT_DATE - i.vencimento)
    INTO v_max_delay
    FROM public.invoices i
    JOIN public.consumer_units cu ON i.uc_id = cu.id
    WHERE cu.subscriber_id = p_subscriber_id
    AND i.status = 'atrasado';

    -- 2. Check UC statuses (consumidoras e UG da qual e' titular)
    SELECT
        EXISTS(SELECT 1 FROM public.consumer_units WHERE subscriber_id = p_subscriber_id AND status = 'ativo')
        OR EXISTS(SELECT 1 FROM public.consumer_units
                  WHERE titular_fatura_id = p_subscriber_id
                    AND tipo_unidade = 'geradora'
                    AND status = 'ativo'),
        NOT EXISTS(SELECT 1 FROM public.consumer_units WHERE subscriber_id = p_subscriber_id AND status != 'cancelado')
    INTO v_has_active, v_all_cancelled;

    -- 3. Determine new status based on priority
    IF v_max_delay >= 60 THEN
        v_new_status := 'cancelado_inadimplente';
    ELSIF v_max_delay >= 15 THEN
        v_new_status := 'ativo_inadimplente';
    ELSIF v_has_active THEN
        v_new_status := 'ativo';
    ELSIF v_all_cancelled AND EXISTS(SELECT 1 FROM public.consumer_units WHERE subscriber_id = p_subscriber_id) THEN
        v_new_status := 'cancelado';
    ELSE
        -- Default to 'ativacao' if it was previously in one of the auto-calculated states but no longer qualifies
        -- But preserve 'ativacao', 'transferido' if they were already there.
        IF v_current_status IN ('ativo', 'cancelado', 'ativo_inadimplente', 'cancelado_inadimplente') THEN
            v_new_status := 'ativacao';
        ELSE
            v_new_status := v_current_status;
        END IF;
    END IF;

    -- 4. Update if different and not a terminal/special state like 'transferido'
    IF v_new_status IS NOT NULL AND v_current_status IS DISTINCT FROM 'transferido' AND v_new_status IS DISTINCT FROM v_current_status THEN
        UPDATE public.subscribers SET status = v_new_status WHERE id = p_subscriber_id;
    END IF;
END;
$function$;

-- Gatilho: mudou a UG (status ou titular) -> recalcula o titular.
CREATE OR REPLACE FUNCTION public.fn_trigger_titular_ug_recalculate()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP <> 'DELETE' AND NEW.tipo_unidade = 'geradora' AND NEW.titular_fatura_id IS NOT NULL THEN
        PERFORM public.fn_recalculate_subscriber_status(NEW.titular_fatura_id);
    END IF;

    IF TG_OP <> 'INSERT' AND OLD.tipo_unidade = 'geradora' AND OLD.titular_fatura_id IS NOT NULL
       AND (TG_OP = 'DELETE' OR OLD.titular_fatura_id IS DISTINCT FROM NEW.titular_fatura_id) THEN
        PERFORM public.fn_recalculate_subscriber_status(OLD.titular_fatura_id);
    END IF;

    RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS tr_recalculate_titular_ug_on_uc_change ON public.consumer_units;
CREATE TRIGGER tr_recalculate_titular_ug_on_uc_change
    AFTER INSERT OR DELETE OR UPDATE OF status, titular_fatura_id, tipo_unidade ON public.consumer_units
    FOR EACH ROW EXECUTE FUNCTION public.fn_trigger_titular_ug_recalculate();

-- Acerto dos que ja existem.
SELECT public.fn_recalculate_subscriber_status(titular_fatura_id)
FROM (
    SELECT DISTINCT titular_fatura_id
    FROM public.consumer_units
    WHERE tipo_unidade = 'geradora' AND titular_fatura_id IS NOT NULL
) t;
