-- ============================================================================
-- RADAR OFERTAS V3.1 — Exploração de Catálogo dos 3 Supermercados
-- Migração segura e idempotente para Supabase (PostgreSQL)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.radar_catalogo_descoberta (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    supermarket TEXT NOT NULL CHECK (supermarket IN ('Tauste', 'Carrefour', 'Nagumo')),
    title TEXT NOT NULL,
    price NUMERIC(10,2),
    link TEXT,
    category TEXT DEFAULT 'Geral',
    search_term TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (supermarket, title)
);

CREATE INDEX IF NOT EXISTS idx_radar_catalogo_descoberta_store
    ON public.radar_catalogo_descoberta (supermarket);

CREATE INDEX IF NOT EXISTS idx_radar_catalogo_descoberta_updated
    ON public.radar_catalogo_descoberta (updated_at DESC);

ALTER TABLE public.radar_catalogo_descoberta ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.radar_catalogo_descoberta TO anon, authenticated, service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'radar_catalogo_descoberta'
          AND policyname = 'radar_catalogo_descoberta_all'
    ) THEN
        CREATE POLICY radar_catalogo_descoberta_all
            ON public.radar_catalogo_descoberta
            FOR ALL
            USING (true)
            WITH CHECK (true);
    END IF;
END $$;

-- Habilitar Realtime para radar_catalogo_descoberta
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'radar_catalogo_descoberta'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.radar_catalogo_descoberta;
    END IF;
EXCEPTION
    WHEN undefined_object THEN
        NULL;
END $$;
