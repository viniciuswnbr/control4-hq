# Instruções Globais do Projeto (Control 4 HQ)

Este repositório segue as diretrizes definidas na Fonte Única da Verdade em [`/agents/00_GLOBAL.md`](../agents/00_GLOBAL.md).

## Diretrizes Obrigatórias
- Leia e siga integralmente as regras de identidade, stack e comunicação definidas em `/agents/00_GLOBAL.md`.
- Não quebre a integração existente com `hq_project_contexts` (Repomix) e `missions` (`shev-bridge.py`).
- Utilize o `modelRegistry.ts` (`hq_system_config` -> `gemini_model_chains`) para chamadas Gemini em vez de listas hardcoded de modelos.
- Mantenha a tipagem estrita em TypeScript (`tsc -b` sem erros).
