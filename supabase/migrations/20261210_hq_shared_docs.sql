-- ============================================================================
-- BARRAMENTO DE DOCUMENTOS VIVOS (hq_shared_docs) — Control 4 HQ
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.hq_shared_docs (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_by TEXT DEFAULT 'shev-bridge',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trigger para atualizar updated_at automaticamente
CREATE OR REPLACE FUNCTION public.set_updated_at_hq_shared_docs()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_hq_shared_docs_updated_at ON public.hq_shared_docs;
CREATE TRIGGER trg_hq_shared_docs_updated_at
  BEFORE UPDATE ON public.hq_shared_docs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at_hq_shared_docs();

-- RLS: Leitura pública (para Muse/Gemini lerem via URL) e escrita via service_role / autenticados
ALTER TABLE public.hq_shared_docs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read hq_shared_docs" ON public.hq_shared_docs;
CREATE POLICY "Public read hq_shared_docs"
  ON public.hq_shared_docs
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated write hq_shared_docs" ON public.hq_shared_docs;
CREATE POLICY "Authenticated write hq_shared_docs"
  ON public.hq_shared_docs
  FOR ALL
  USING (auth.role() IN ('authenticated', 'service_role'))
  WITH CHECK (auth.role() IN ('authenticated', 'service_role'));

GRANT ALL ON TABLE public.hq_shared_docs TO anon, authenticated, service_role;
