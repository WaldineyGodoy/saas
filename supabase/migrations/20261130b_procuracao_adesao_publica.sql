-- Procuração como documento próprio também na adesão pública (30/11/2026).
--
-- O onboarding-finalizar passa a criar DOIS documentos na Autentique: o
-- Contrato de Adesão (document_type 'adesao') e a Procuração ('procuracao').
-- Quem lê `signatures` do assinante para saber do CONTRATO tem de ignorar a
-- procuração — ela também fica 'pending' e depois 'signed'.
--
-- 1. ponte_deskcomm.adesoes guarda o link da procuração (adesão pelo WhatsApp:
--    a Bia entrega os dois links na conversa).
-- 2. ponte_deskcomm_adesao_salvar aceita 'procuracao_link'.
-- 3. b2w_mcp_status_adesao devolve 'link_procuracao'; 'assinado' passa a olhar
--    só o contrato.
-- 4. fn_onboarding_estado: 'enviado' só por contrato pendente (antes, uma
--    procuração pendente sozinha já marcava 'enviado'); devolve
--    'procuracao_link' para a página pública mostrar o botão.

alter table ponte_deskcomm.adesoes add column if not exists procuracao_link text;

create or replace function public.ponte_deskcomm_adesao_salvar(p_card uuid, p_patch jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
    k text;
begin
    insert into ponte_deskcomm.adesoes (card_id) values (p_card) on conflict do nothing;
    update ponte_deskcomm.adesoes a set
        conta_lida          = case when p_patch ? 'conta_lida' then p_patch->'conta_lida' else a.conta_lida end,
        status              = coalesce(p_patch->>'status', a.status),
        subscriber_id       = coalesce((p_patch->>'subscriber_id')::uuid, a.subscriber_id),
        onboarding_token    = coalesce(p_patch->>'onboarding_token', a.onboarding_token),
        signature_link      = coalesce(p_patch->>'signature_link', a.signature_link),
        procuracao_link     = coalesce(p_patch->>'procuracao_link', a.procuracao_link),
        documentos_copiados = coalesce((p_patch->>'documentos_copiados')::boolean, a.documentos_copiados),
        atualizado_em       = now()
     where a.card_id = p_card;
    foreach k in array array['conta', 'documento', 'validacao', 'criacao'] loop
        if p_patch ? ('erros_' || k) then
            update ponte_deskcomm.adesoes set erros = erros || jsonb_build_object(k, p_patch->('erros_' || k))
             where card_id = p_card;
        end if;
    end loop;
end
$function$;

create or replace function public.b2w_mcp_status_adesao(p_telefone text)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
    with ct as (
        select c.id from contacts c
         where ponte_deskcomm.fn_telefone(c.phone_number) = ponte_deskcomm.fn_telefone(p_telefone)
         order by c.updated_at desc nulls last limit 1),
    card as (
        select cl.* from crm_leads cl where cl.id = ponte_deskcomm.fn_card_assinatura((select id from ct)))
    select coalesce((
        select jsonb_build_object(
            'etapa', card.custom_fields->>'adesao_etapa',
            'status', coalesce(a.status, 'coletando'),
            'conta', case when a.conta_lida is null then null else jsonb_build_object(
                'titular', a.conta_lida->>'titular',
                'endereco', a.conta_lida->'endereco'->>'completo',
                'numero_cliente', a.conta_lida->>'numeroUc',
                'consumo_kwh', (a.conta_lida->>'mediaKwh')::numeric) end,
            'cpf_mascarado', case when length(public.fn_so_digitos(card.custom_fields->>'adesao_cpf')) = 11
                then '***.' || substr(public.fn_so_digitos(card.custom_fields->>'adesao_cpf'), 4, 3) || '.'
                     || substr(public.fn_so_digitos(card.custom_fields->>'adesao_cpf'), 7, 3) || '-**' end,
            'erros', coalesce((select jsonb_agg(distinct e) from jsonb_each(coalesce(a.erros, '{}'::jsonb)) x,
                                      jsonb_array_elements_text(x.value) e), '[]'::jsonb),
            'link_assinatura', a.signature_link,
            'link_procuracao', a.procuracao_link,
            'assinado', exists (select 1 from signatures s
                                 where s.signer_id = a.subscriber_id and s.status = 'signed'
                                   and coalesce(s.document_type, 'adesao') = 'adesao'))
          from card left join ponte_deskcomm.adesoes a on a.card_id = card.id),
        jsonb_build_object('etapa', null))
$function$;

create or replace function public.fn_onboarding_estado(p_token uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
DECLARE v_sub uuid := public.fn_onboarding_assinante_por_token(p_token); s record; v_falt jsonb; v_etapa text;
BEGIN
  IF v_sub IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM subscribers WHERE id = v_sub;
  v_falt := public.fn_onboarding_documentos_faltantes(v_sub);
  v_etapa := CASE
    WHEN s.status <> 'ativacao' THEN 'assinado'
    WHEN jsonb_array_length(v_falt) > 0 THEN 'documentos'
    WHEN EXISTS (SELECT 1 FROM signatures g WHERE g.signer_id = v_sub AND g.signer_type = 'subscriber' AND g.status = 'pending'
                   AND g.short_url IS NOT NULL AND coalesce(g.document_type, 'adesao') = 'adesao') THEN 'enviado'
    ELSE 'contrato' END;
  RETURN jsonb_build_object('etapa', v_etapa,
    'subscriber', jsonb_build_object('id', s.id, 'name', s.name, 'cpf_cnpj', s.cpf_cnpj, 'email', s.email, 'phone', s.phone,
      'cep', s.cep, 'rua', s.rua, 'numero', s.numero, 'complemento', s.complemento, 'bairro', s.bairro, 'cidade', s.cidade, 'uf', s.uf,
      'representante_nome', s.representante_nome, 'representante_cpf', s.representante_cpf),
    'ucs', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'numero_uc', numero_uc, 'titular_conta', titular_conta,
      'concessionaria', concessionaria, 'franquia', franquia, 'desconto_assinante', desconto_assinante, 'dia_vencimento', dia_vencimento,
      'cidade', address->>'cidade', 'uf', address->>'uf', 'cep', address->>'cep')
      ORDER BY created_at), '[]'::jsonb) FROM consumer_units WHERE subscriber_id = v_sub),
    'faltantes', v_falt,
    'signature_link', s.signature_link,
    'procuracao_link', (SELECT g.short_url FROM signatures g
                         WHERE g.signer_id = v_sub AND g.signer_type = 'subscriber' AND g.status = 'pending'
                           AND g.document_type = 'procuracao' AND g.short_url IS NOT NULL
                         ORDER BY g.created_at DESC LIMIT 1));
END;
$function$;
