-- ============================================================================
-- RADAR OFERTAS V2.2 — Limpeza do Leite Integral Zero Lactose & Blindagem
-- Migração segura e idempotente para Supabase (PostgreSQL)
-- ============================================================================

-- 1. Garantir colunas auxiliares
ALTER TABLE radar_produtos
    ADD COLUMN IF NOT EXISTS preco_anterior NUMERIC,
    ADD COLUMN IF NOT EXISTS matched_title TEXT,
    ADD COLUMN IF NOT EXISTS exclude_keywords TEXT[] DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS prices_by_store JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Garantir os 3 supermercados em radar_supermarket_sync
INSERT INTO radar_supermarket_sync (supermarket, status, progress_current, progress_total, next_scheduled_hint)
VALUES
    ('Tauste', 'idle', 0, 0, '08:30'),
    ('Carrefour', 'idle', 0, 0, '12:15'),
    ('Nagumo', 'idle', 0, 0, '17:30')
ON CONFLICT (supermarket) DO NOTHING;

-- 3. Limpar exact_url inválida (ex.: semidesnatado/desnatado em item Integral)
UPDATE radar_produtos
SET
    exact_url = NULL,
    exclude_keywords = ARRAY['semidesnatado', 'semi-desnatado', 'semi desnatado', 'desnatado']
WHERE LOWER(nome) LIKE '%integral%'
  AND (
      LOWER(COALESCE(exact_url, '')) LIKE '%semidesnatado%'
      OR LOWER(COALESCE(exact_url, '')) LIKE '%semi-desnatado%'
      OR LOWER(COALESCE(exact_url, '')) LIKE '%desnatado%'
      OR exclude_keywords IS NULL
      OR array_length(exclude_keywords, 1) IS NULL
  );

-- 4. Limpar link_oferta, matched_title e preços antigos contaminados por semidesnatado
UPDATE radar_produtos
SET
    link_oferta = NULL,
    matched_title = NULL,
    menor_preco_encontrado = NULL,
    mercado_vencedor = NULL,
    prices_by_store = '{}'::jsonb
WHERE LOWER(nome) LIKE '%integral%'
  AND (
      LOWER(COALESCE(link_oferta, '')) LIKE '%semidesnatado%'
      OR LOWER(COALESCE(matched_title, '')) LIKE '%semidesnatado%'
      OR LOWER(COALESCE(prices_by_store::text, '')) LIKE '%semidesnatado%'
  );
