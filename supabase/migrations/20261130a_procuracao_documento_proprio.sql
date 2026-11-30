-- Procuração do assinante vira documento próprio na Autentique (30/11/2026).
--
-- Até aqui ela era a última folha do Termo de Adesão. O envio pelo CRM
-- passa a criar dois documentos, cada um com o seu link: o contrato
-- (document_type 'adesao') e a procuração ('procuracao'). O
-- autentique-webhook só promove o assinante pelo contrato.

alter table public.signatures drop constraint if exists signatures_document_type_check;
alter table public.signatures add constraint signatures_document_type_check
    check (document_type is null or document_type = any (array[
        'adesao', 'gestao', 'compra_venda', 'arrendamento', 'om',
        'transferencia_titularidade', 'originacao', 'nda', 'procuracao'
    ]));
