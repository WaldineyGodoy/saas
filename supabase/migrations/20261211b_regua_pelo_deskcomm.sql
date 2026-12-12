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
               and coalesce(entity_type in ('invoice', 'consumer_unit', 'subscriber'), false)
               and coalesce('self' = any(recipient_types), false)));

comment on column public.notification_triggers.enviar_por is
    'evolution = API da Evolution (padrao); deskcomm = numero principal do Deskcomm, resposta cai na Clara · Assinantes.';

CREATE OR REPLACE FUNCTION public.fn_dispatch_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault', 'net', 'pg_temp'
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
    BEGIN
      PERFORM ponte_deskcomm.fn_chamar_funcao('aviso-assinante', jsonb_build_object('log_id', NEW.id));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'aviso-assinante: chamada falhou para o log % (%); a varredura tenta de novo', NEW.id, SQLERRM;
    END;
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
     where id = p_log and status in ('pending', 'retry');
end $$;
revoke all on function public.aviso_assinante_marcar(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.aviso_assinante_marcar(uuid, text, jsonb) to service_role;

-- Reserva o log por 2 min antes de enviar (evita envio concorrente: webhook + varredura).
create or replace function public.aviso_assinante_reservar(p_log uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
    update public.notification_logs
       set metadata = coalesce(metadata, '{}') || jsonb_build_object('reservado_em', now()),
           updated_at = now()
     where id = p_log
       and status in ('pending', 'retry')
       and coalesce((metadata ->> 'reservado_em')::timestamptz, '-infinity'::timestamptz) < now() - interval '2 minutes';
    return found;
end $$;
revoke all on function public.aviso_assinante_reservar(uuid) from public, anon, authenticated;
grant execute on function public.aviso_assinante_reservar(uuid) to service_role;

-- Varredura dos avisos em retry (e pending esquecido) a cada 10 min.
select cron.unschedule(jobid) from cron.job where jobname = 'aviso-assinante-varrer';
select cron.schedule('aviso-assinante-varrer', '5-59/10 * * * *',
    $$select ponte_deskcomm.fn_chamar_funcao('aviso-assinante', '{"varrer": true}'::jsonb)$$);
