-- UC em atraso continua ativa: está no rateio e recebendo energia.
--
-- Sem isto, nos primeiros 14 dias de atraso o assinante caía para 'ativacao',
-- como quem ainda não começou. Não aparecia porque a mudança da fatura para
-- 'atrasado' falhava; com a 20261224e ela passou a funcionar.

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
        EXISTS(SELECT 1 FROM public.consumer_units WHERE subscriber_id = p_subscriber_id AND status IN ('ativo', 'em_atraso'))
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
