-- ============================================================================
-- Migration: Ativar RLS e restringir ct4_licenses exclusivamente a service_role
-- Data: 2026-12-22
-- Origem: correcao-urgente-supabase-rls-control4-hq-22-12
--
-- Contexto:
--   A tabela public.ct4_licenses estava com RLS desabilitado e GRANT ALL para
--   anon/authenticated, expondo colunas sensíveis (license_key, customer_email,
--   customer_name, hotmart_transaction, machine_ids).
--   O acesso é exclusivamente server-side via SUPABASE_SERVICE_ROLE_KEY
--   (api/_handlers/license.js e api/webhook-ativacao.js no repo ct4).
-- ============================================================================

ALTER TABLE public.ct4_licenses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ct4_licenses FROM anon, authenticated;
GRANT ALL ON TABLE public.ct4_licenses TO service_role;

DROP POLICY IF EXISTS "ct4_licenses_service_role_all" ON public.ct4_licenses;
CREATE POLICY "ct4_licenses_service_role_all"
  ON public.ct4_licenses
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
