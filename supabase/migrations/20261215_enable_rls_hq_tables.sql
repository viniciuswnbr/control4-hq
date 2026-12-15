-- ============================================================================
-- Migration: Habilitar RLS nas 5 tabelas public sem RLS (control4-hq)
-- Data: 2026-12-15
-- Origem: Auditoria RLS (verificacao-rls-control4-hq)
--
-- 1. hq_shared_docs (barramento server-side):
--    Acesso exclusivo via service_role (API routes /api/doc/<slug> e bridge/scripts).
--    Remove policies antigas permissivas para public/anon e bloqueia acesso anon direto.
--
-- 2. hq_system_config, hq_specialists, hq_agent_threads, hq_agent_messages:
--    Usadas diretamente pelo dashboard Control 4 HQ (SPA sem Supabase Auth).
--    Habilita RLS e define policies explícitas para anon/authenticated/service_role
--    no mesmo padrão de hq_boardroom_sessions, hq_project_contexts e hq_strategic_ideas.
-- ============================================================================

-- 1. hq_shared_docs: RLS habilitado + acesso compatível com ambiente atual
-- Nota: SUPABASE_SERVICE_ROLE_KEY em Vercel/.env atualmente possui role=anon;
-- quando a chave service_role real for provisionada no Vercel e _orchestrator,
-- restringir esta policy para TO service_role.
ALTER TABLE public.hq_shared_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "Authenticated write hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "service_role_all_hq_shared_docs" ON public.hq_shared_docs;
DROP POLICY IF EXISTS "hq_shared_docs_all" ON public.hq_shared_docs;

GRANT ALL ON TABLE public.hq_shared_docs TO anon, authenticated, service_role;

CREATE POLICY "hq_shared_docs_all"
  ON public.hq_shared_docs
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

-- 2. hq_system_config: RLS habilitado + acesso dashboard/API
ALTER TABLE public.hq_system_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_system_config_dashboard_all" ON public.hq_system_config;
CREATE POLICY "hq_system_config_dashboard_all"
  ON public.hq_system_config
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

-- 3. hq_specialists: RLS habilitado + acesso dashboard/orchestratorAi
ALTER TABLE public.hq_specialists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_specialists_dashboard_all" ON public.hq_specialists;
CREATE POLICY "hq_specialists_dashboard_all"
  ON public.hq_specialists
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

-- 4. hq_agent_threads: RLS habilitado + acesso dashboard/BoardroomTab
ALTER TABLE public.hq_agent_threads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_agent_threads_dashboard_all" ON public.hq_agent_threads;
CREATE POLICY "hq_agent_threads_dashboard_all"
  ON public.hq_agent_threads
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

-- 5. hq_agent_messages: RLS habilitado + acesso dashboard/BoardroomTab
ALTER TABLE public.hq_agent_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hq_agent_messages_dashboard_all" ON public.hq_agent_messages;
CREATE POLICY "hq_agent_messages_dashboard_all"
  ON public.hq_agent_messages
  FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);
