-- Plano "somente para contratos" nao barra a UC sombra da troca de titularidade.
--
-- fn_concluir_tt cria a UC sombra (status desligado_por_tt) copiando o plano da
-- UC original, para a conta final do titular antigo continuar sendo cobrada no
-- mesmo contrato. A trava fn_consumer_units_plano_ativo recusava esse INSERT
-- quando o plano esta "somente_contratos": em 08/12/2026 a TT da UC 137114503299
-- (Adelita, "Plano Ultra Connect" antigo) nao concluia.
--
-- "Somente para contratos" quer dizer: contrato existente segue na versao
-- antiga, contrato novo escolhe a ativa. A sombra e' o mesmo contrato, entao
-- herda a versao antiga. Escolher plano para UC nova continua travado.

create or replace function public.fn_consumer_units_plano_ativo()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
DECLARE
    v_plano record;
BEGIN
    -- UC sombra da TT: mesmo contrato da UC original, herda o plano dela.
    IF NEW.status::text = 'desligado_por_tt' THEN
        RETURN NEW;
    END IF;

    IF NEW.plano_assinatura_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.plano_assinatura_id IS DISTINCT FROM OLD.plano_assinatura_id) THEN
        SELECT nome, status INTO v_plano FROM public.planos_assinatura_energia WHERE id = NEW.plano_assinatura_id;
        IF v_plano.status <> 'ativo' THEN
            RAISE EXCEPTION 'O plano "%" esta somente para contratos: escolha a versao ativa.', v_plano.nome
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
