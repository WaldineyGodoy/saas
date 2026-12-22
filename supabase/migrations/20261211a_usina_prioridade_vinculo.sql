-- Prioridade da usina para o vínculo automático de UCs beneficiárias.
--
-- 1 = maior prioridade, 1000 = menor. Definida pelo administrador na aba
-- Geral da usina. O robô de vínculo (a construir) tenta a usina de menor
-- número que tenha energia disponível para a UC; a usina "cheia" (overbook
-- em mais de 3 meses) é pulada, e a seguinte passa a ser a primeira da fila.
-- O número gravado não muda sozinho: a "promoção" é só na hora de escolher.
--
-- Nulo = usina fora da fila automática.
--
-- Não confundir com a prioridade da UC dentro do rateio da usina
-- (consumer_units.prioridade / lista de rateio): esta é a ordem
-- ENTRE usinas.

alter table public.usinas
    add column if not exists prioridade_vinculo smallint;

alter table public.usinas
    drop constraint if exists usinas_prioridade_vinculo_faixa;

alter table public.usinas
    add constraint usinas_prioridade_vinculo_faixa
    check (prioridade_vinculo is null or prioridade_vinculo between 1 and 1000);

comment on column public.usinas.prioridade_vinculo is
    'Ordem da usina no vínculo automático de UCs (1 = maior prioridade, 1000 = menor; nulo = fora da fila). Definida pelo administrador.';

create index if not exists usinas_prioridade_vinculo_idx
    on public.usinas (prioridade_vinculo)
    where prioridade_vinculo is not null;
