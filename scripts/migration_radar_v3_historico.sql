-- ============================================================================
-- RADAR OFERTAS V3 — Histórico de Preços (Anterior / Atual / Menor Histórico)
-- Migração segura e idempotente para Supabase (PostgreSQL)
-- ============================================================================

-- 1. Garantir colunas de histórico e comparativo em public.radar_produtos
ALTER TABLE public.radar_produtos
    ADD COLUMN IF NOT EXISTS preco_anterior NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS preco_atual NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS menor_preco_historico NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS ultima_atualizacao TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS prices_by_store JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS exclude_keywords TEXT[] DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS is_favorite BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_curated BOOLEAN NOT NULL DEFAULT true;

-- 2. Compatibilizar valores vigentes já existentes
UPDATE public.radar_produtos
SET
    preco_atual = COALESCE(preco_atual, menor_preco_encontrado),
    menor_preco_historico = COALESCE(menor_preco_historico, menor_preco_encontrado),
    ultima_atualizacao = COALESCE(ultima_atualizacao, atualizado_em)
WHERE menor_preco_encontrado IS NOT NULL;

-- 3. Garantir que os 21 itens pré-cadastrados (is_curated = true) possuam
--    entradas vinculadas para Tauste, Carrefour e Nagumo em prices_by_store
UPDATE public.radar_produtos
SET prices_by_store = (
    jsonb_build_object(
        'Tauste', COALESCE(
            prices_by_store->'Tauste',
            CASE
                WHEN mercado_vencedor = 'Tauste' AND menor_preco_encontrado IS NOT NULL THEN
                    jsonb_build_object(
                        'price', menor_preco_encontrado,
                        'previous_price', preco_anterior,
                        'lowest_price', menor_preco_encontrado,
                        'link', COALESCE(link_oferta, exact_url),
                        'matched_title', COALESCE(matched_title, nome),
                        'updated_at', COALESCE(atualizado_em, now())
                    )
                ELSE
                    jsonb_build_object(
                        'price', NULL,
                        'previous_price', NULL,
                        'lowest_price', NULL,
                        'link', NULL,
                        'matched_title', NULL,
                        'updated_at', NULL
                    )
            END
        ),
        'Carrefour', COALESCE(
            prices_by_store->'Carrefour',
            CASE
                WHEN mercado_vencedor = 'Carrefour' AND menor_preco_encontrado IS NOT NULL THEN
                    jsonb_build_object(
                        'price', menor_preco_encontrado,
                        'previous_price', preco_anterior,
                        'lowest_price', menor_preco_encontrado,
                        'link', COALESCE(link_oferta, exact_url),
                        'matched_title', COALESCE(matched_title, nome),
                        'updated_at', COALESCE(atualizado_em, now())
                    )
                ELSE
                    jsonb_build_object(
                        'price', NULL,
                        'previous_price', NULL,
                        'lowest_price', NULL,
                        'link', NULL,
                        'matched_title', NULL,
                        'updated_at', NULL
                    )
            END
        ),
        'Nagumo', COALESCE(
            prices_by_store->'Nagumo',
            CASE
                WHEN mercado_vencedor = 'Nagumo' AND menor_preco_encontrado IS NOT NULL THEN
                    jsonb_build_object(
                        'price', menor_preco_encontrado,
                        'previous_price', preco_anterior,
                        'lowest_price', menor_preco_encontrado,
                        'link', COALESCE(link_oferta, exact_url),
                        'matched_title', COALESCE(matched_title, nome),
                        'updated_at', COALESCE(atualizado_em, now())
                    )
                ELSE
                    jsonb_build_object(
                        'price', NULL,
                        'previous_price', NULL,
                        'lowest_price', NULL,
                        'link', NULL,
                        'matched_title', NULL,
                        'updated_at', NULL
                    )
            END
        )
    )
)
WHERE is_curated = true;

-- 4. Atualizar dicas de agendamento em radar_supermarket_sync (07:00 e 16:00 para Favoritos)
INSERT INTO public.radar_supermarket_sync (supermarket, status, progress_current, progress_total, next_scheduled_hint)
VALUES
    ('Tauste', 'idle', 0, 0, '07:00 / 16:00'),
    ('Carrefour', 'idle', 0, 0, '07:00 / 16:00'),
    ('Nagumo', 'idle', 0, 0, '07:00 / 16:00')
ON CONFLICT (supermarket) DO UPDATE
SET next_scheduled_hint = EXCLUDED.next_scheduled_hint;

NOTIFY pgrst, 'reload schema';
