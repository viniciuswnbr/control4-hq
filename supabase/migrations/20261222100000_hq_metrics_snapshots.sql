-- ============================================================================
-- Migration: Tabela hq_metrics_snapshots (Painel de Métricas Control4 + CotocoPositivo)
-- Data: 2026-12-22
-- Segurança: RLS fechada — acesso exclusivo server-side via service_role.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hq_metrics_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_slug text NOT NULL CHECK (site_slug IN ('control4', 'cotocopositivo')),
  snapshot_date date NOT NULL,
  num_of_days integer NOT NULL DEFAULT 1 CHECK (num_of_days IN (1, 2, 3)),
  source text NOT NULL DEFAULT 'daily_cron',
  sessions integer NOT NULL DEFAULT 0,
  distinct_users integer NOT NULL DEFAULT 0,
  pages_per_session numeric(8,2) NOT NULL DEFAULT 0,
  avg_scroll_depth numeric(6,2) NOT NULL DEFAULT 0,
  avg_active_time_sec numeric(10,2) NOT NULL DEFAULT 0,
  avg_total_time_sec numeric(10,2) NOT NULL DEFAULT 0,
  dead_clicks integer NOT NULL DEFAULT 0,
  rage_clicks integer NOT NULL DEFAULT 0,
  quick_backs integer NOT NULL DEFAULT 0,
  top_pages jsonb NOT NULL DEFAULT '[]'::jsonb,
  devices jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw_metrics jsonb,
  manual_refresh_at timestamptz,
  collected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_slug, snapshot_date, num_of_days)
);

CREATE INDEX IF NOT EXISTS idx_hq_metrics_snapshots_lookup
  ON public.hq_metrics_snapshots (site_slug, num_of_days, snapshot_date DESC);

ALTER TABLE public.hq_metrics_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hq_metrics_snapshots FROM anon, authenticated;
GRANT ALL ON TABLE public.hq_metrics_snapshots TO service_role;

DROP POLICY IF EXISTS "hq_metrics_snapshots_service_role_all" ON public.hq_metrics_snapshots;
CREATE POLICY "hq_metrics_snapshots_service_role_all"
  ON public.hq_metrics_snapshots
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
