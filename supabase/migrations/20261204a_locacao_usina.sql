-- Contrato de locação da usina (04/12/2026).
--
-- A usina passa a ter um quarto contrato, além de compra e venda,
-- arrendamento e O&M: a locação do investidor à Associação. O envio pela
-- Autentique grava document_type = 'locacao' em signatures, e o CHECK
-- atual o recusaria depois de o documento já existir na Autentique.

alter table public.signatures drop constraint if exists signatures_document_type_check;
alter table public.signatures add constraint signatures_document_type_check
    check (document_type is null or document_type = any (array[
        'adesao', 'gestao', 'compra_venda', 'arrendamento', 'om',
        'transferencia_titularidade', 'originacao', 'nda', 'procuracao',
        'locacao'
    ]));
