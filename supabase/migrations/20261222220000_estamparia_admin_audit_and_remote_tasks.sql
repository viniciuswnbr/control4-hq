-- ============================================================================
-- Migration: Tabelas server-only para auditoria de acessos Estamparia e fila remota Copilot
-- Data: 2026-12-22
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.estamparia_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor text NOT NULL DEFAULT 'admin_token',
  action text NOT NULL,
  target_user_id uuid NULL,
  target_slug text NULL,
  status text NOT NULL DEFAULT 'ok',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_estamparia_admin_audit_created
  ON public.estamparia_admin_audit (created_at DESC);

ALTER TABLE public.estamparia_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.estamparia_admin_audit FROM anon, authenticated;
GRANT ALL ON TABLE public.estamparia_admin_audit TO service_role;

DROP POLICY IF EXISTS "estamparia_admin_audit_service_role_all" ON public.estamparia_admin_audit;
CREATE POLICY "estamparia_admin_audit_service_role_all"
  ON public.estamparia_admin_audit
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.hq_remote_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  scope text NOT NULL,
  repo text NOT NULL,
  command_key text NOT NULL,
  risk_level text NOT NULL DEFAULT 'low',
  approved_by_shev boolean NOT NULL DEFAULT false,
  approval_note text NULL,
  requires_explicit_send_approval boolean NOT NULL DEFAULT false,
  signature text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL,
  claimed_by text NULL,
  claimed_at timestamptz NULL,
  finished_at timestamptz NULL,
  exit_code integer NULL,
  log_summary text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hq_remote_tasks_status_created
  ON public.hq_remote_tasks (status, created_at ASC);

ALTER TABLE public.hq_remote_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hq_remote_tasks FROM anon, authenticated;
GRANT ALL ON TABLE public.hq_remote_tasks TO service_role;

DROP POLICY IF EXISTS "hq_remote_tasks_service_role_all" ON public.hq_remote_tasks;
CREATE POLICY "hq_remote_tasks_service_role_all"
  ON public.hq_remote_tasks
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
