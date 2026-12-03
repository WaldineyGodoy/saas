-- Lead so vai para "contrato_enviado" quando o contrato foi enviado de verdade
-- (30/11/2026).
--
-- sync_subscriber_to_lead_status copiava "assinante em ativacao" para "lead em
-- contrato_enviado" no momento em que o assinante era criado, houvesse contrato
-- ou nao (Regma: cadastro preparado a mao, nenhum contrato gerado, lead ja em
-- contrato_enviado).
--
-- Regra nova (decidida pelo dono):
--  * Ativacao do assinante = cadastro em preparacao; NAO mexe no lead.
--  * Assinatura pendente do assinante na Autentique -> lead vai para
--    contrato_enviado e fica ali ate assinar.
--  * Assinou -> assinante contrato_assinado -> lead ativacao (inalterado).

CREATE OR REPLACE FUNCTION public.sync_subscriber_to_lead_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_novo_status public.lead_status;
BEGIN
  IF NEW.lead_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD.lead_id IS NOT DISTINCT FROM NEW.lead_id THEN
    RETURN NEW;
  END IF;

  v_novo_status := CASE NEW.status
    WHEN 'ativacao'          THEN
      CASE WHEN EXISTS (SELECT 1 FROM public.signatures g
                         WHERE g.signer_type = 'subscriber'
                           AND g.signer_id = NEW.id
                           AND g.status = 'pending')
           THEN 'contrato_enviado'::public.lead_status
           ELSE NULL
      END
    WHEN 'contrato_assinado' THEN 'ativacao'::public.lead_status
    WHEN 'ativo'             THEN 'ativo'::public.lead_status
    ELSE NULL
  END;

  IF v_novo_status IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.leads
     SET status = v_novo_status,
         updated_at = now()
   WHERE id = NEW.lead_id
     AND status IS DISTINCT FROM v_novo_status;

  RETURN NEW;
END;
$function$;

-- Assinatura pendente do assinante -> lead em contrato_enviado (so avanca).
CREATE OR REPLACE FUNCTION public.fn_trg_sync_lead_por_assinatura()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if new.signer_type = 'supplier' and new.signer_id is not null then
        perform public.fn_sync_lead_do_fornecedor(new.signer_id);
    elsif new.signer_type = 'subscriber' and new.signer_id is not null and new.status = 'pending' then
        update public.leads l
           set status = 'contrato_enviado', updated_at = now()
          from public.subscribers s
         where s.id = new.signer_id
           and l.id = s.lead_id
           and l.status in ('qualificando', 'simulacao', 'indicado', 'negociacao',
                            'sem_interacao', 'reuniao_agendada');
    end if;
    return null;
end;
$function$;

-- Acerto: lead da Regma estava em contrato_enviado sem contrato nenhum.
UPDATE public.leads l
   SET status = 'negociacao', updated_at = now()
  FROM public.subscribers s
 WHERE s.lead_id = l.id
   AND s.name ILIKE 'Regma Patricia%'
   AND l.status = 'contrato_enviado'
   AND NOT EXISTS (SELECT 1 FROM public.signatures g
                    WHERE g.signer_type = 'subscriber' AND g.signer_id = s.id);
