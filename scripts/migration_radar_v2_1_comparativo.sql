-- ============================================================================
-- RADAR OFERTAS V2.1 — Cobertura Cruzada nos 3 Supermercados & Comparativo
-- Migração segura e idempotente para Supabase (PostgreSQL)
-- ============================================================================

-- Armazena o preço, link, título raspado e timestamp por supermercado:
-- {
--   "Tauste":    { "price": 5.99, "link": "...", "matched_title": "...", "updated_at": "..." },
--   "Carrefour": { "price": 6.49, "link": "...", "matched_title": "...", "updated_at": "..." },
--   "Nagumo":    { "price": 6.29, "link": "...", "matched_title": "...", "updated_at": "..." }
-- }
ALTER TABLE radar_produtos
    ADD COLUMN IF NOT EXISTS prices_by_store JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Backfill seguro para itens que já possuem preço vencedor registrado
UPDATE radar_produtos
SET prices_by_store = jsonb_build_object(
    mercado_vencedor,
    jsonb_build_object(
        'price', menor_preco_encontrado,
        'link', COALESCE(link_oferta, exact_url),
        'matched_title', COALESCE(matched_title, nome),
        'updated_at', COALESCE(atualizado_em, now())
    )
)
WHERE (prices_by_store IS NULL OR prices_by_store = '{}'::jsonb)
  AND mercado_vencedor IN ('Tauste', 'Carrefour', 'Nagumo')
  AND menor_preco_encontrado IS NOT NULL;
