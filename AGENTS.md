# AGENTS.md — Control 4 HQ

Este repositório segue as diretrizes definidas em [`/agents/00_GLOBAL.md`](./agents/00_GLOBAL.md) e [`.github/copilot-instructions.md`](./.github/copilot-instructions.md).

## Supabase CLI v3 — Regras para Agentes
- **Alvo & Modo:** Toda inspeção remota exige `--remote --read-only` explícito e cláusula `LIMIT <= 50`. Proibido rodar `supabase start` ou stack local em Windows 8 GB RAM.
- **Proteção de PII (Tabelas de Clientes):** Nas tabelas `estamparia_*`, `ct4_app_records` e `ct4_pending_stores`, é **estritamente proibido** executar `SELECT` em registros individuais ou colunas de dados pessoais (nome, telefone, e-mail, pedidos). Permitido apenas `COUNT(*)` agregado ou inspeção de catálogo/RLS (`information_schema`, `pg_policies`).
- **Bloqueio de Escrita Remota:** Comandos de escrita remota (`db push`, `migration up`, `INSERT`, `UPDATE`, `DELETE`, `DDL`) são proibidos sem aprovação explícita do Shev na conversa. Nunca utilizar `--yes` de forma autônoma.
- **Segurança de Credenciais:** Nunca exibir `SUPABASE_ACCESS_TOKEN` ou `SUPABASE_DB_URL` em logs, relatórios ou Context Packs.
