-- Lembrete de assinatura (Clara), antes de ligar para todos (dono, 29/12/2026):
--   * dois cadastros com o mesmo telefone geram uma conversa so;
--   * empresa recebe a saudacao sem nome.
-- O modo e as listas (somente/nunca) ficam so no banco (repositorio publico).

create or replace function public.lembrete_assinatura_mensagens(p_assinante uuid, p_numero int)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_nome text;
    v_orig text;
    v_docs text;
    v_app  constant text := 'https://apps.b2wenergia.com.br/guiadousuario/assinantes/';
begin
    -- Empresa (CNPJ): saudacao sem nome, para nao sair "Oi, Mercantil!".
    select case when length(regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g')) = 14 then ''
                else initcap(split_part(btrim(coalesce(s.name, '')), ' ', 1)) end, btrim(regexp_replace(coalesce(o.name, ''), '\s+', ' ', 'g'))
      into v_nome, v_orig
      from public.subscribers s left join public.originators_v2 o on o.id = s.originator_id
     where s.id = p_assinante;
    if not found then return null; end if;

    -- Pessoa: dois primeiros nomes. Empresa: nome inteiro.
    if v_orig !~* '\m(ltda|me|eireli|s/?a|epp)\M\.?$' then
        v_orig := initcap(btrim(split_part(v_orig, ' ', 1) || ' ' || split_part(v_orig, ' ', 2)));
    end if;

    select string_agg(case documento when 'Procuração' then 'na procuração' else 'no contrato' end, ' e ' order by documento)
      into v_docs from public.assinante_documentos_pendentes(p_assinante);
    if v_docs is null then return null; end if;

    if p_numero = 1 then
        return to_jsonb(array_remove(array[
            format('Oi%s! Aqui é a Clara, do atendimento ao assinante da B2W Energia 😊', coalesce(', ' || nullif(v_nome, ''), '')),
            case when v_orig <> '' then format('%s te indicou para receber o benefício do desconto na sua conta de energia.', v_orig) end,
            format('Seu cadastro está quase pronto. Só falta a sua assinatura %s para seguirmos com a ativação do seu desconto na conta de luz.', v_docs),
            'Ficou alguma dúvida antes de assinar?',
            E'Posso te mandar o link para você assinar? Você pode assinar pelo link ou pelo nosso aplicativo:\n\n' || v_app
        ], null));
    elsif p_numero = 2 then
        return to_jsonb(array[
            format('Oi%s! É a Clara, da B2W Energia. Passando para lembrar que ainda falta a sua assinatura %s para ativarmos o seu desconto.', coalesce(', ' || nullif(v_nome, ''), ''), v_docs),
            'Quer que eu te mande o link agora? Se tiver alguma dúvida, é só me perguntar por aqui.'
        ]);
    end if;
    return to_jsonb(array[
        format('Oi%s! É a Clara, da B2W Energia. Seu cadastro continua guardado, esperando só a sua assinatura %s.', coalesce(', ' || nullif(v_nome, ''), ''), v_docs),
        'Este é o meu último lembrete. Quando quiser continuar, é só me responder aqui que eu te mando o link.'
    ]);
end $$;

create or replace function public.lembrete_assinatura_situacao()
returns table (assinante_id uuid, telefone text, documentos int, enviado_em timestamptz, lembretes int, proximo int, motivo text)
language sql stable security definer set search_path = public, pg_temp as $$
    with cfg as (select * from public.lembrete_assinatura_config),
    base as (
        select s.id, s.phone, s.created_at,
               length(regexp_replace(coalesce(s.cpf_cnpj, ''), '\D', '', 'g')) = 14 as empresa, d.n, d.desde, l.enviados, l.tentados, l.ultimo, l.aberto
          from public.subscribers s
         cross join lateral (select count(*)::int n, max(p.enviado_em) desde
                               from public.assinante_documentos_pendentes(s.id) p) d
         cross join lateral (select count(*) filter (where nl.status = 'sent')::int enviados,
                                    count(*)::int tentados,
                                    max(nl.created_at) filter (where nl.status = 'sent') ultimo,
                                    coalesce(bool_or(nl.status in ('pending', 'retry')), false) aberto
                               from public.notification_logs nl
                              where nl.trigger_id = (select trigger_id from cfg)
                                and nl.entity_id = s.id and nl.created_at > d.desde) l
         where s.status::text = 'ativacao' and d.n > 0)
    select b.id, b.phone, b.n, b.desde, b.enviados, b.enviados + 1,
           case
               when cfg.modo = 'desligado' then 'rotina_desligada'
               when b.id = any (cfg.nunca) then 'na_lista_nunca'
               when cfg.modo = 'teste' and not b.id = any (cfg.somente) then 'fora_do_teste'
               when length(regexp_replace(coalesce(b.phone, ''), '\D', '', 'g')) not between 10 and 13 then 'telefone_invalido'
               -- Uma conversa por telefone: fala pela pessoa fisica, depois pelo cadastro mais antigo.
               when exists (select 1 from base x
                             where x.id <> b.id and not x.id = any (cfg.nunca)
                               and (cfg.modo <> 'teste' or x.id = any (cfg.somente))
                               and public.central_mesmo_telefone(x.phone, b.phone)
                               and (x.empresa, x.created_at, x.id) < (b.empresa, b.created_at, b.id)) then 'outro_cadastro_mesmo_telefone'
               when b.aberto then 'lembrete_na_fila'
               when b.enviados >= 3 then 'tres_lembretes_enviados'
               when b.tentados >= 6 then 'muitas_falhas'
               when b.enviados = 0 and b.desde > now() - interval '2 days' then 'documento_recente'
               when b.enviados = 1 and b.ultimo > now() - interval '3 days' then 'aguardando_intervalo'
               when b.enviados = 2 and b.ultimo > now() - interval '5 days' then 'aguardando_intervalo'
               when exists (select 1 from public.contacts c
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and (c.is_blocked or c.is_personal or c.ai_opt_out or c.force_human)) then 'contato_bloqueado_ou_com_equipe'
               when exists (select 1 from public.contacts c join public.conversations v on v.contact_id = c.id
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and (v.assigned_to_user_id is not null or v.contato_trava_humano
                                    or v.bot_silenced_until > now()
                                    or v.last_inbound_at > now() - interval '1 day')) then 'em_conversa'
               when exists (select 1 from public.contacts c join public.followup_enrollments e on e.contact_id = c.id
                             where public.central_mesmo_telefone(c.phone_number, b.phone)
                               and e.status in ('active', 'waiting_reply', 'paused_handoff', 'paused_manual')) then 'em_retomada_de_outro_agente'
           end
      from base b cross join cfg
$$;
