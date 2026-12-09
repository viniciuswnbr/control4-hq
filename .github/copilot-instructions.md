# Instruções Globais do Projeto (Control 4 HQ)

Este repositório segue as diretrizes definidas na Fonte Única da Verdade em [`/agents/00_GLOBAL.md`](../agents/00_GLOBAL.md).

## Diretrizes Obrigatórias
- Leia e siga integralmente as regras de identidade, stack e comunicação definidas em `/agents/00_GLOBAL.md`.
- Não quebre a integração existente com `hq_project_contexts` (Repomix) e `missions` (`shev-bridge.py`).
- Utilize o `modelRegistry.ts` (`hq_system_config` -> `gemini_model_chains`) para chamadas Gemini em vez de listas hardcoded de modelos.
- Mantenha a tipagem estrita em TypeScript (`tsc -b` sem erros).
- **Protocolo de Entrada de Produto (Cascata Obrigatória):** Sempre que um novo produto ou oferta for criado/alterado, atualizar obrigatoriamente em cascata antes do commit: (1) catálogo (`apps-catalog.js`, `products-registry.js`, `api/_products.js` ou `funnel-config.js`), (2) mapeamento da oferta/preço Hotmart (`api/webhook-ativacao.js`), (3) rewrites no `vercel.json`, (4) `sitemap.xml`, (5) `llms.txt` e `llms-full.txt`, (6) ping IndexNow e (7) `ECOSYSTEM_STATE.md` via `sync_state.py` — nunca exigir comandos manuais do usuário.
