-- Lembretes de assinatura da Clara citam so o contrato.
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

    -- So o contrato e citado (pedido do dono, 29/12/2026); a procuracao so se a pessoa perguntar.
    select case when bool_or(documento is distinct from 'Procuração') then 'no contrato'
                when count(*) > 0 then 'no documento que ficou faltando' end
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
