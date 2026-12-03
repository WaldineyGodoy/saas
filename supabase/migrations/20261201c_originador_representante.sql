-- Representante legal do originador pessoa juridica (CNPJ).
-- O contrato qualifica a empresa como "neste ato representada por <nome>, CPF <cpf>";
-- sem estes campos o contrato saia com lacunas. CPF so com digitos.
alter table public.originators_v2
  add column if not exists representante_nome text,
  add column if not exists representante_cpf text;
