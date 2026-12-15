-- ============================================================================
-- Migration: Restringir hq_shared_docs exclusivamente à role service_role
-- Data: 2026-12-15
-- Origem: instrucao-rls-final-service-role
--
-- Pré-condição cumprida:
--   SUPABASE_SERVICE_ROLE_KEY real (sb_secret_..., role=service_role)
--   provisionada no Vercel (control4-hq) e em _orchestrator/.env.
--   Front-end SPA (control4-hq/src) não acessa hq_shared_docs diretamente;
--   apenas /api/doc/<slug> (server-side) e scripts com service_role.
-- ============================================================================

ALTER TABLE public.hq_shared_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "Authenticated write hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "service_role_all_hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "hq_shared_docs_all" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "hq_shared_docs_service_role_all" ON public.hq_shared_docs;

REVOKE ALL ON TABLE public.hq_shared_docs FROM anon, authenticated;
GRANT ALL ON TABLE public.hq_shared_docs TO service_role;

CREATE POLICY "hq_shared_docs_service_role_all"
  ON public.hq_shared_docs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
