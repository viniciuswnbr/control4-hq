-- ============================================================================
-- LIVRO COTOCOPOSITIVO 2026 — Control 4 HQ
-- Migração idempotente para Supabase (PostgreSQL)
-- ============================================================================

CREATE TABLE IF NOT EXISTS livro_cotocopositivo (
    id SERIAL PRIMARY KEY,
    dia_ano INT NOT NULL UNIQUE,           -- 1 a 365
    data_label VARCHAR(50) NOT NULL,       -- Ex: "22 de Março"
    mes INT NOT NULL,                      -- 1 a 12
    autor_original VARCHAR(150),
    obra_referencia VARCHAR(200),
    texto_original TEXT NOT NULL,
    versao_pt TEXT,                        -- Versão Cotocopositivo (Vinícius Wagner Nunes)
    versao_en TEXT,                        -- Tradução automática gerada ao salvar
    status VARCHAR(20) DEFAULT 'pendente', -- 'pendente' | 'concluido'
    atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_livro_status_dia ON livro_cotocopositivo(status, dia_ano);
