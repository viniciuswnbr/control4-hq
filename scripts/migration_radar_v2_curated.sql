-- ============================================================================
-- RADAR OFERTAS V2 — Catálogo Curado, Favoritos da Juliana & Sync em Blocos
-- Migração segura e idempotente para Supabase (PostgreSQL)
-- ============================================================================

-- 1. Tabela de status em tempo real dos blocos por supermercado
CREATE TABLE IF NOT EXISTS radar_supermarket_sync (
    supermarket TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'updating', 'done', 'error')),
    progress_current INT NOT NULL DEFAULT 0,
    progress_total INT NOT NULL DEFAULT 0,
    last_updated_at TIMESTAMPTZ,
    next_scheduled_hint TEXT
);

-- Seed inicial dos 3 supermercados ativos (Tauste, Carrefour, Nagumo)
INSERT INTO radar_supermarket_sync (supermarket, status, progress_current, progress_total, next_scheduled_hint)
VALUES
    ('Tauste', 'idle', 0, 0, '08:30'),
    ('Carrefour', 'idle', 0, 0, '12:15'),
    ('Nagumo', 'idle', 0, 0, '17:30')
ON CONFLICT (supermarket) DO NOTHING;

-- Habilitar Realtime para radar_supermarket_sync (se ainda não estiver na publicação)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'radar_supermarket_sync'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE radar_supermarket_sync;
    END IF;
EXCEPTION
    WHEN undefined_object THEN
        NULL;
END $$;

-- 2. Evoluir tabela radar_produtos com campos curados, categoria e favoritos
ALTER TABLE radar_produtos
    ADD COLUMN IF NOT EXISTS exact_url TEXT,
    ADD COLUMN IF NOT EXISTS matched_title TEXT,
    ADD COLUMN IF NOT EXISTS category TEXT,
    ADD COLUMN IF NOT EXISTS is_favorite BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_curated BOOLEAN NOT NULL DEFAULT true;

-- Garantir coluna auxiliar em radar_execucoes para disparo de blocos via Bridge/UI
ALTER TABLE radar_execucoes
    ADD COLUMN IF NOT EXISTS store_filter TEXT;

-- 3. Normalizar itens existentes (ex.: garantir Leite Integral Zero Lactose, não semidesnatado)
UPDATE radar_produtos
SET
    nome = 'Leite Integral Zero Lactose 1L',
    category = COALESCE(category, 'Laticínios'),
    is_curated = true,
    is_favorite = true,
    monitorado = true
WHERE LOWER(nome) LIKE '%leite%'
  AND LOWER(nome) LIKE '%zero lactose%'
  AND LOWER(nome) NOT LIKE '%semidesnatado%';

-- 4. Seed Curado Inicial (idempotente: insere apenas se o nome ainda não existir)
WITH curated_seed (nome, preco_referencia, category, is_favorite, is_curated, monitorado) AS (
    VALUES
        -- Laticínios
        ('Leite Integral Zero Lactose 1L', 6.99, 'Laticínios', true, true, true),
        ('Leite Integral 1L', 5.50, 'Laticínios', false, true, true),
        ('Manteiga com Sal 200g', 12.90, 'Laticínios', false, true, true),
        ('Queijo Mussarela Fatiado 150g', 9.90, 'Laticínios', false, true, true),

        -- Mercearia
        ('Café Pilão Tradicional 500g', 22.00, 'Mercearia', true, true, true),
        ('Arroz Tipo 1 5kg', 28.00, 'Mercearia', true, true, true),
        ('Feijão Carioca 1kg', 8.50, 'Mercearia', true, true, true),
        ('Azeite Extra Virgem 500ml', 42.00, 'Mercearia', false, true, true),
        ('Óleo de Soja 900ml', 7.50, 'Mercearia', false, true, true),
        ('Açúcar Refinado 1kg', 5.00, 'Mercearia', false, true, true),

        -- Carnes & Frios
        ('Peito de Frango 1kg', 22.00, 'Carnes & Frios', true, true, true),
        ('Carne Moída Patinho 500g', 21.00, 'Carnes & Frios', false, true, true),
        ('Ovos Brancos 12 unidades', 11.50, 'Carnes & Frios', false, true, true),

        -- Hortifruti
        ('Banana Prata 1kg', 7.90, 'Hortifruti', false, true, true),
        ('Tomate Italiano 1kg', 8.90, 'Hortifruti', false, true, true),
        ('Batata Inglesa 1kg', 6.50, 'Hortifruti', false, true, true),

        -- Limpeza & Higiene
        ('Sabão em Pó 1,6kg', 24.00, 'Limpeza & Higiene', true, true, true),
        ('Papel Higiênico 12 rolos', 22.00, 'Limpeza & Higiene', true, true, true),
        ('Detergente Líquido 500ml', 2.99, 'Limpeza & Higiene', false, true, true)
)
INSERT INTO radar_produtos (nome, preco_referencia, category, is_favorite, is_curated, monitorado)
SELECT s.nome, s.preco_referencia, s.category, s.is_favorite, s.is_curated, s.monitorado
FROM curated_seed s
WHERE NOT EXISTS (
    SELECT 1
    FROM radar_produtos p
    WHERE LOWER(TRIM(p.nome)) = LOWER(TRIM(s.nome))
);

-- Preencher categoria padrão para itens antigos que ficaram sem categoria
UPDATE radar_produtos
SET category = 'Mercearia'
WHERE category IS NULL;
