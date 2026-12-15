-- ============================================================================
-- Migration: Aplicar menor privilégio RLS nas 4 tabelas do dashboard (control4-hq)
-- Data: 2026-12-15
-- Origem: Proposta imediata de menor privilégio do relatório
--         relatorio-auditoria-rls-tabelas-dashboard
--
-- Mudanças:
--   1. hq_system_config:
--      - Remove FOR ALL e remove DELETE para anon/authenticated.
--      - anon: SELECT, INSERT, UPDATE restritos a
--        key IN ('gemini_model_chains', 'gemini_model_chains_history').
--      - service_role: FOR ALL.
--   2. hq_specialists:
--      - Remove FOR ALL e remove DELETE para anon/authenticated.
--      - anon: SELECT, INSERT, UPDATE.
--      - service_role: FOR ALL.
--   3. hq_agent_messages:
--      - Remove FOR ALL e remove DELETE direto para anon/authenticated
--        (ON DELETE CASCADE da FK com hq_agent_threads continua operando via owner).
--      - anon: SELECT, INSERT, UPDATE.
--      - service_role: FOR ALL.
--   4. hq_agent_threads:
--      - Troca FOR ALL por policies explícitas SELECT, INSERT, UPDATE, DELETE para anon.
--      - service_role: FOR ALL.
-- ============================================================================

-- 1. hq_system_config
ALTER TABLE public.hq_system_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_system_config_dashboard_all" ON public.hq_system_config;
DROP POLICY IF EXISTS "hq_system_config_anon_select" ON public.hq_system_config;
DROP POLICY IF EXISTS "hq_system_config_anon_insert" ON public.hq_system_config;
DROP POLICY IF EXISTS "hq_system_config_anon_update" ON public.hq_system_config;
DROP POLICY IF EXISTS "hq_system_config_service_role_all" ON public.hq_system_config;

REVOKE DELETE ON TABLE public.hq_system_config FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.hq_system_config TO anon, authenticated;
GRANT ALL ON TABLE public.hq_system_config TO service_role;

CREATE POLICY "hq_system_config_anon_select"
  ON public.hq_system_config
  FOR SELECT
  TO anon
  USING (key IN ('gemini_model_chains', 'gemini_model_chains_history'));

CREATE POLICY "hq_system_config_anon_insert"
  ON public.hq_system_config
  FOR INSERT
  TO anon
  WITH CHECK (key IN ('gemini_model_chains', 'gemini_model_chains_history'));

CREATE POLICY "hq_system_config_anon_update"
  ON public.hq_system_config
  FOR UPDATE
  TO anon
  USING (key IN ('gemini_model_chains', 'gemini_model_chains_history'))
  WITH CHECK (key IN ('gemini_model_chains', 'gemini_model_chains_history'));

CREATE POLICY "hq_system_config_service_role_all"
  ON public.hq_system_config
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 2. hq_specialists
ALTER TABLE public.hq_specialists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_specialists_dashboard_all" ON public.hq_specialists;
DROP POLICY IF EXISTS "hq_specialists_anon_select" ON public.hq_specialists;
DROP POLICY IF EXISTS "hq_specialists_anon_insert" ON public.hq_specialists;
DROP POLICY IF EXISTS "hq_specialists_anon_update" ON public.hq_specialists;
DROP POLICY IF EXISTS "hq_specialists_service_role_all" ON public.hq_specialists;

REVOKE DELETE ON TABLE public.hq_specialists FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.hq_specialists TO anon, authenticated;
GRANT ALL ON TABLE public.hq_specialists TO service_role;

CREATE POLICY "hq_specialists_anon_select"
  ON public.hq_specialists
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "hq_specialists_anon_insert"
  ON public.hq_specialists
  FOR INSERT
  TO anon
  WITH CHECK (true);

CREATE POLICY "hq_specialists_anon_update"
  ON public.hq_specialists
  FOR UPDATE
  TO anon
  USING (true)
  WITH CHECK (true);

CREATE POLICY "hq_specialists_service_role_all"
  ON public.hq_specialists
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 3. hq_agent_messages
ALTER TABLE public.hq_agent_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_agent_messages_dashboard_all" ON public.hq_agent_messages;
DROP POLICY IF EXISTS "hq_agent_messages_anon_select" ON public.hq_agent_messages;
DROP POLICY IF EXISTS "hq_agent_messages_anon_insert" ON public.hq_agent_messages;
DROP POLICY IF EXISTS "hq_agent_messages_anon_update" ON public.hq_agent_messages;
DROP POLICY IF EXISTS "hq_agent_messages_service_role_all" ON public.hq_agent_messages;

REVOKE DELETE ON TABLE public.hq_agent_messages FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.hq_agent_messages TO anon, authenticated;
GRANT ALL ON TABLE public.hq_agent_messages TO service_role;

CREATE POLICY "hq_agent_messages_anon_select"
  ON public.hq_agent_messages
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "hq_agent_messages_anon_insert"
  ON public.hq_agent_messages
  FOR INSERT
  TO anon
  WITH CHECK (true);

CREATE POLICY "hq_agent_messages_anon_update"
  ON public.hq_agent_messages
  FOR UPDATE
  TO anon
  USING (true)
  WITH CHECK (true);

CREATE POLICY "hq_agent_messages_service_role_all"
  ON public.hq_agent_messages
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 4. hq_agent_threads
ALTER TABLE public.hq_agent_threads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_agent_threads_dashboard_all" ON public.hq_agent_threads;
DROP POLICY IF EXISTS "hq_agent_threads_anon_select" ON public.hq_agent_threads;
DROP POLICY IF EXISTS "hq_agent_threads_anon_insert" ON public.hq_agent_threads;
DROP POLICY IF EXISTS "hq_agent_threads_anon_update" ON public.hq_agent_threads;
DROP POLICY IF EXISTS "hq_agent_threads_anon_delete" ON public.hq_agent_threads;
DROP POLICY IF EXISTS "hq_agent_threads_service_role_all" ON public.hq_agent_threads;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.hq_agent_threads TO anon, authenticated;
GRANT ALL ON TABLE public.hq_agent_threads TO service_role;

CREATE POLICY "hq_agent_threads_anon_select"
  ON public.hq_agent_threads
  FOR SELECT
  TO anon
  USING (true);

CREATE POLICY "hq_agent_threads_anon_insert"
  ON public.hq_agent_threads
  FOR INSERT
  TO anon
  WITH CHECK (true);

CREATE POLICY "hq_agent_threads_anon_update"
  ON public.hq_agent_threads
  FOR UPDATE
  TO anon
  USING (true)
  WITH CHECK (true);

CREATE POLICY "hq_agent_threads_anon_delete"
  ON public.hq_agent_threads
  FOR DELETE
  TO anon
  USING (true);

CREATE POLICY "hq_agent_threads_service_role_all"
  ON public.hq_agent_threads
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
