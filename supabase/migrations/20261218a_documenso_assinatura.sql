-- Assinatura eletrônica com dois provedores: Autentique (o de sempre) e
-- Documenso (auto-hospedado em docs.b2wenergia.com.br, alternativa).
--
-- 1. signatures.provedor: de qual provedor é cada documento. Tudo o que já
--    existe é Autentique. O id do Documenso vai em autentique_doc_id com o
--    prefixo 'documenso:' (a coluna é UNIQUE e o resto do sistema já casa
--    assinatura por ela); o nome da coluna ficou histórico.
-- 2. integrations_config:
--    - documenso_api: endpoint da API v2, token da API (api_key) e segredo do
--      webhook (secret_key). Nasce inativo e sem chave: a equipe preenche em
--      Configurações > Assinatura Eletrônica.
--    - assinatura_eletronica: qual provedor cada fluxo usa.
--        variables.provedor_crm     -> envios feitos pelo CRM
--        variables.provedor_adesao  -> adesão do assinante (site, app, WhatsApp)
--                                      e termo aditivo de nova UC pelo app
--      Os dois começam em 'autentique': nada muda até alguém trocar na tela.

ALTER TABLE public.signatures
    ADD COLUMN IF NOT EXISTS provedor text NOT NULL DEFAULT 'autentique';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'signatures_provedor_check') THEN
        ALTER TABLE public.signatures
            ADD CONSTRAINT signatures_provedor_check CHECK (provedor IN ('autentique', 'documenso'));
    END IF;
END $$;

COMMENT ON COLUMN public.signatures.provedor IS
    'Provedor de assinatura: autentique ou documenso. Documento do Documenso guarda o id em autentique_doc_id como documenso:<id>.';

INSERT INTO public.integrations_config (service_name, endpoint_url, environment, is_active, variables)
VALUES ('documenso_api', 'https://docs.b2wenergia.com.br/api/v2', 'production', false, '{}'::jsonb)
ON CONFLICT (service_name) DO NOTHING;

INSERT INTO public.integrations_config (service_name, environment, is_active, variables)
VALUES ('assinatura_eletronica', 'production', true,
        '{"provedor_crm": "autentique", "provedor_adesao": "autentique"}'::jsonb)
ON CONFLICT (service_name) DO NOTHING;
