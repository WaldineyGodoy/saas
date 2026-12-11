-- 20261211b: pagamento PIX ao originador baixa o saldo DELE.
--
-- handle_transfer_ledger lancava o pagamento na 2.1.2 com
-- reference_type 'payout_originator' e reference_id = id da transferencia.
-- O saldo do originador (view_originator_balances, extrato da aba Rede,
-- card do Kanban, painel do app) agrupa a 2.1.2 por reference_id = id do
-- originador: o pagamento nunca abatia o saldo. Nenhum lancamento
-- 'payout_originator' existia ate hoje (conferido em 11/12/2026), entao nao
-- ha historico a corrigir.
--
-- Agora, para destination_type 'originator', as duas pernas (2.1.2 e banco)
-- saem com reference_type 'originator' e reference_id = destination_id; o id
-- da transferencia vai em external_id da perna do banco. Fornecedor, usina e
-- arrendante seguem exatamente como antes.

CREATE OR REPLACE FUNCTION public.handle_transfer_ledger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
    v_transaction_id uuid;
    v_account_bank uuid;
    v_account_liab uuid;
    v_account_code text;
    v_is_sandbox boolean;
    v_ref_type text;
    v_ref_id uuid;
    v_bank_ext text;
BEGIN
    IF NEW.destination_type = 'arrendante' THEN
        RETURN NEW;
    END IF;

    SELECT (environment = 'sandbox') INTO v_is_sandbox
    FROM public.integrations_config
    WHERE service_name = 'financial_api';

    v_is_sandbox := COALESCE(v_is_sandbox, false);

    IF NEW.destination_type IN ('usina', 'supplier') THEN
        v_account_code := '2.1.1';
    ELSIF NEW.destination_type = 'originator' THEN
        v_account_code := '2.1.2';
    ELSE
        v_account_code := '2.1.0';
    END IF;

    IF NEW.destination_type = 'originator' THEN
        v_ref_type := 'originator';
        v_ref_id := NEW.destination_id;
        v_bank_ext := 'transfer:' || NEW.id::text;
    ELSE
        v_ref_type := 'payout_' || NEW.destination_type;
        v_ref_id := NEW.id;
        v_bank_ext := NULL;
    END IF;

    IF NEW.status = 'completed' AND (OLD.status IS NULL OR OLD.status <> 'completed') THEN
        v_transaction_id := gen_random_uuid();

        SELECT id INTO v_account_liab FROM public.ledger_accounts WHERE code = v_account_code;
        SELECT id INTO v_account_bank FROM public.ledger_accounts WHERE code = '1.1.1.01';

        INSERT INTO public.ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id, is_sandbox)
        VALUES (v_transaction_id, v_account_liab, NEW.amount, 'Pagamento Transferência/PIX', v_ref_type, v_ref_id, NEW.asaas_transfer_id, v_is_sandbox);

        INSERT INTO public.ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id, is_sandbox)
        VALUES (v_transaction_id, v_account_bank, -NEW.amount, 'Saída Banco Asaas', v_ref_type, v_ref_id, v_bank_ext, v_is_sandbox);

    ELSIF NEW.status IN ('failed', 'reversed') AND OLD.status = 'completed' THEN
        v_transaction_id := gen_random_uuid();

        SELECT id INTO v_account_liab FROM public.ledger_accounts WHERE code = v_account_code;
        SELECT id INTO v_account_bank FROM public.ledger_accounts WHERE code = '1.1.1.01';

        INSERT INTO public.ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id, is_sandbox)
        VALUES (v_transaction_id, v_account_liab, -NEW.amount, 'Estorno Transferência Falha', v_ref_type, v_ref_id, NEW.asaas_transfer_id, v_is_sandbox);

        INSERT INTO public.ledger_entries (transaction_id, account_id, amount, description, reference_type, reference_id, external_id, is_sandbox)
        VALUES (v_transaction_id, v_account_bank, NEW.amount, 'Estorno Saída Banco Asaas', v_ref_type, v_ref_id, v_bank_ext, v_is_sandbox);
    END IF;

    RETURN NEW;
END;
$function$;
