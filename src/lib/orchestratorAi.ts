import { getBoardroomGeminiKey } from './boardroomAi';
import { getModelChain } from './modelRegistry';
import { supabase } from './supabase';
import type {
  AgentMessage,
  AgentThread,
  DecisionCardData,
  OrchestratorPlan,
  Specialist,
} from '../types/hq';

const AGENT_MD_FILES = import.meta.glob('/agents/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const RETRYABLE_STATUS_CODES = new Set([503, 429, 404]);

function getMdFile(filename: string): string {
  const key = Object.keys(AGENT_MD_FILES).find((k) =>
    k.toLowerCase().endsWith(`/${filename.toLowerCase()}`)
  );
  return key ? AGENT_MD_FILES[key] : '';
}

export function getGlobalPrompt(): string {
  return getMdFile('00_GLOBAL.md').trim();
}

export function getOrchestratorPrompt(): string {
  return getMdFile('01_ORQUESTRADOR.md').trim();
}

function parseFrontmatter(raw: string, fallbackSlug: string): Specialist {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return {
      slug: fallbackSlug,
      name: fallbackSlug,
      role_title: fallbackSlug,
      focus_summary: '',
      system_md: raw.trim(),
      is_auto_created: false,
      is_active: true,
    };
  }

  const metaLines = match[1].split(/\r?\n/);
  const meta: Record<string, string> = {};
  for (const line of metaLines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    meta[k] = v;
  }

  return {
    slug: meta.slug || fallbackSlug,
    name: meta.name || fallbackSlug,
    role_title: meta.role_title || meta.name || fallbackSlug,
    focus_summary: meta.focus_summary || '',
    system_md: match[2].trim(),
    is_auto_created: false,
    is_active: true,
  };
}

function getLocalBaseSpecialists(): Specialist[] {
  const specialists: Specialist[] = [];
  for (const [path, raw] of Object.entries(AGENT_MD_FILES)) {
    const filename = path.split('/').pop() || '';
    if (
      !filename.endsWith('.md') ||
      filename.startsWith('00_') ||
      filename.startsWith('01_')
    ) {
      continue;
    }
    const fallbackSlug = filename.replace(/\.md$/i, '');
    specialists.push(parseFrontmatter(raw, fallbackSlug));
  }
  return specialists;
}

export async function loadSpecialists(): Promise<Specialist[]> {
  const localSpecs = getLocalBaseSpecialists();
  const bySlug = new Map<string, Specialist>();
  for (const spec of localSpecs) {
    bySlug.set(spec.slug, spec);
  }

  const { data, error } = await supabase
    .from('hq_specialists')
    .select('*')
    .order('created_at', { ascending: true });

  if (!error && Array.isArray(data)) {
    for (const row of data as Specialist[]) {
      if (row.is_active === false) {
        bySlug.delete(row.slug);
        continue;
      }
      bySlug.set(row.slug, {
        ...bySlug.get(row.slug),
        ...row,
        is_active: row.is_active ?? true,
      });
    }
  }

  return Array.from(bySlug.values());
}

export async function saveSpecialistSystemMd(
  specialist: Specialist
): Promise<Specialist> {
  const now = new Date().toISOString();
  const payload = {
    slug: specialist.slug,
    name: specialist.name,
    role_title: specialist.role_title,
    focus_summary: specialist.focus_summary,
    system_md: specialist.system_md,
    is_auto_created: Boolean(specialist.is_auto_created),
    is_active: specialist.is_active ?? true,
    updated_at: now,
  };

  const { data, error } = await supabase
    .from('hq_specialists')
    .upsert(payload, { onConflict: 'slug' })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(
      `Erro ao salvar especialista ${specialist.slug}: ${error?.message || 'sem retorno'}`
    );
  }

  return data as Specialist;
}

interface GeminiContentTurn {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

async function callGeminiWithTier(params: {
  tier: 'orchestrator' | 'specialist';
  systemInstruction: string;
  contents: GeminiContentTurn[];
  temperature?: number;
  responseMimeType?: string;
}): Promise<{ text: string; model: string }> {
  const apiKey = getBoardroomGeminiKey();
  if (!apiKey) {
    throw new Error(
      'Chave Gemini não encontrada. Configure VITE_GEMINI_API_KEY na Vercel/.env ou adicione em "🔑 API Auditor".'
    );
  }

  const models = await getModelChain(params.tier);
  let lastError: Error | null = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const isLast = i === models.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const generationConfig: Record<string, unknown> = {
      temperature: params.temperature ?? 0.35,
      maxOutputTokens: 8192,
    };
    if (params.responseMimeType) {
      generationConfig.responseMimeType = params.responseMimeType;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: params.systemInstruction }],
        },
        contents: params.contents,
        generationConfig,
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    if (!response.ok) {
      const errMsg =
        payload?.error?.message || `Erro HTTP ${response.status} (${model}).`;
      lastError = new Error(errMsg);
      if (RETRYABLE_STATUS_CODES.has(response.status) && !isLast) {
        continue;
      }
      throw lastError;
    }

    const text = payload?.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || '')
      .join('')
      .trim();

    if (!text) {
      throw new Error(`O modelo ${model} retornou resposta vazia.`);
    }

    return { text, model };
  }

  throw lastError ?? new Error('Falha ao consultar os modelos Gemini.');
}

async function fetchRepoSummary(projectId: string | null): Promise<string | null> {
  if (!projectId) return null;
  const { data, error } = await supabase
    .from('hq_project_contexts')
    .select('repo_summary')
    .eq('project_id', projectId)
    .maybeSingle();

  if (error || !data) return null;
  const summary = (data as { repo_summary?: string }).repo_summary;
  return summary?.trim() || null;
}

function safeParseOrchestratorPlan(rawText: string): OrchestratorPlan {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as OrchestratorPlan;

  if (!parsed || !Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    throw new Error('O Orquestrador não retornou tarefas válidas no JSON.');
  }

  return parsed;
}

export interface DispatchOrchestratorInput {
  userInput: string;
  projectId: string | null;
  includeRepoContext: boolean;
}

export interface DispatchOrchestratorResult {
  plan: OrchestratorPlan;
  batchId: string | null;
  createdSpecialist: Specialist | null;
  threads: AgentThread[];
  messagesByThreadId: Record<string, AgentMessage[]>;
  consolidatedSummary: string | null;
}

export async function dispatchToOrchestrator(
  input: DispatchOrchestratorInput
): Promise<DispatchOrchestratorResult> {
  const userInput = input.userInput.trim();
  if (!userInput) {
    throw new Error('Descreva a solicitação antes de acionar o Orquestrador.');
  }

  const globalMd = getGlobalPrompt();
  const orchestratorMd = getOrchestratorPrompt();
  const specialists = await loadSpecialists();

  const specialistsListText = specialists
    .map(
      (s) =>
        `- slug: "${s.slug}" | name: "${s.name}" | role: "${s.role_title}" | focus: "${s.focus_summary}"`
    )
    .join('\n');

  const orchestratorSystem = `${globalMd}\n\n---\n\n${orchestratorMd}`;
  const orchestratorUserPrompt = `PROJETO SELECIONADO: ${input.projectId || 'Geral / Ecossistema Control 4'}

ESPECIALISTAS ATIVOS:
${specialistsListText}

SOLICITAÇÃO BRUTA DO USUÁRIO:
"""
${userInput}
"""

Analise a solicitação, decida o roteamento (single ou multi), reescreva os prompts com precisão técnica e retorne APENAS o JSON válido.`;

  const { text: planRaw } = await callGeminiWithTier({
    tier: 'orchestrator',
    systemInstruction: orchestratorSystem,
    contents: [{ role: 'user', parts: [{ text: orchestratorUserPrompt }] }],
    temperature: 0.2,
    responseMimeType: 'application/json',
  });

  const plan = safeParseOrchestratorPlan(planRaw);

  let createdSpecialist: Specialist | null = null;
  const specialistMap = new Map<string, Specialist>(
    specialists.map((s) => [s.slug, s])
  );

  if (plan.create_specialist && plan.create_specialist.slug) {
    const newSpecPayload = {
      slug: plan.create_specialist.slug.trim().toLowerCase(),
      name: plan.create_specialist.name.trim(),
      role_title: plan.create_specialist.role_title.trim(),
      focus_summary: plan.create_specialist.focus_summary.trim(),
      system_md: plan.create_specialist.system_md.trim(),
      is_auto_created: true,
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const { data: upsertedSpec, error: specErr } = await supabase
      .from('hq_specialists')
      .upsert(newSpecPayload, { onConflict: 'slug' })
      .select('*')
      .single();

    if (specErr) {
      throw new Error(
        `Falha ao auto-criar especialista (${newSpecPayload.slug}): ${specErr.message}`
      );
    }

    createdSpecialist = upsertedSpec as Specialist;
    specialistMap.set(createdSpecialist.slug, createdSpecialist);
  }

  const isMulti = plan.tasks.length > 1 || plan.mode === 'multi';
  const batchId = plan.tasks.length > 1 ? crypto.randomUUID() : null;
  const repoSummary = input.includeRepoContext
    ? await fetchRepoSummary(input.projectId)
    : null;

  const repoContextBlock = repoSummary
    ? `\n\nCONTEXTO REAL DO REPOSITÓRIO (${input.projectId} via Repomix):\n${repoSummary}\n\nINSTRUÇÃO DE GROUNDING: Cite apenas arquivos, fluxos e símbolos reais listados acima.`
    : '';

  const taskResults = await Promise.all(
    plan.tasks.map(async (task) => {
      const targetSpec =
        specialistMap.get(task.specialist_slug) ||
        specialistMap.get('strategy') ||
        specialists[0];

      const { data: threadData, error: threadErr } = await supabase
        .from('hq_agent_threads')
        .insert({
          specialist_slug: targetSpec.slug,
          project_id: input.projectId || null,
          title: task.thread_title || `${targetSpec.name} — Demanda`,
          parent_batch_id: batchId,
        })
        .select('*')
        .single();

      if (threadErr || !threadData) {
        throw new Error(
          `Erro ao criar janela para ${targetSpec.slug}: ${threadErr?.message || 'sem retorno'}`
        );
      }

      const thread = threadData as AgentThread;

      const { data: userMsgData, error: userMsgErr } = await supabase
        .from('hq_agent_messages')
        .insert({
          thread_id: thread.id,
          role: 'user',
          raw_input: userInput,
          content: task.refined_prompt,
        })
        .select('*')
        .single();

      if (userMsgErr || !userMsgData) {
        throw new Error(
          `Erro ao salvar mensagem inicial (${targetSpec.slug}): ${userMsgErr?.message || 'sem retorno'}`
        );
      }

      const specialistSystem = `${globalMd}\n\n---\n\n${targetSpec.system_md}`;
      const specialistPrompt = `PROJETO: ${input.projectId || 'Ecossistema Control 4'}${repoContextBlock}

DEMANDA DIRECIONADA:
${task.refined_prompt}`;

      const { text: assistantText, model: modelUsed } =
        await callGeminiWithTier({
          tier: 'specialist',
          systemInstruction: specialistSystem,
          contents: [{ role: 'user', parts: [{ text: specialistPrompt }] }],
          temperature: 0.4,
        });

      const { data: assistantMsgData, error: assistantMsgErr } = await supabase
        .from('hq_agent_messages')
        .insert({
          thread_id: thread.id,
          role: 'assistant',
          content: assistantText,
          model_used: modelUsed,
        })
        .select('*')
        .single();

      if (assistantMsgErr || !assistantMsgData) {
        throw new Error(
          `Erro ao salvar resposta do especialista (${targetSpec.slug}): ${assistantMsgErr?.message || 'sem retorno'}`
        );
      }

      return {
        thread,
        specialist: targetSpec,
        messages: [
          userMsgData as AgentMessage,
          assistantMsgData as AgentMessage,
        ],
        assistantText,
      };
    })
  );

  let consolidatedSummary: string | null = null;
  if (isMulti && taskResults.length >= 2 && batchId) {
    const deliveriesBlock = taskResults
      .map(
        (res) =>
          `## Especialista: ${res.specialist.name} (${res.specialist.slug})\n**Janela:** ${res.thread.title}\n${res.assistantText}`
      )
      .join('\n\n---\n\n');

    const consolidationSystem = `${globalMd}\n\nVocê é o Orquestrador Executivo consolidando entregas paralelas de múltiplos especialistas em um plano de ação único, direto e sem redundâncias.`;
    const consolidationPrompt = `SOLICITAÇÃO ORIGINAL DO USUÁRIO:
"${userInput}"

ENTREGAS DOS ESPECIALISTAS:
${deliveriesBlock}

Gere uma **Síntese Executiva Unificada** (máximo 250 palavras, em Markdown limpo) contendo:
1. **Decisão Central & Ordem de Execução**
2. **Sinergias / Conflitos Resolvidos entre Áreas**
3. **Próximos Passos Imediatos**`;

    const { text: summaryText } = await callGeminiWithTier({
      tier: 'orchestrator',
      systemInstruction: consolidationSystem,
      contents: [{ role: 'user', parts: [{ text: consolidationPrompt }] }],
      temperature: 0.25,
    });

    consolidatedSummary = summaryText;

    await supabase
      .from('hq_agent_threads')
      .update({
        consolidated_summary: consolidatedSummary,
        updated_at: new Date().toISOString(),
      })
      .eq('parent_batch_id', batchId);
  }

  const threads = taskResults.map((r) => ({
    ...r.thread,
    consolidated_summary: consolidatedSummary,
  }));

  const messagesByThreadId: Record<string, AgentMessage[]> = {};
  for (const r of taskResults) {
    messagesByThreadId[r.thread.id] = r.messages;
  }

  return {
    plan,
    batchId,
    createdSpecialist,
    threads,
    messagesByThreadId,
    consolidatedSummary,
  };
}

export interface SendMessageInThreadInput {
  threadId: string;
  userMessage: string;
  includeRepoContext: boolean;
}

export async function sendMessageInThread(
  input: SendMessageInThreadInput
): Promise<{ userMsg: AgentMessage; assistantMsg: AgentMessage }> {
  const cleanMessage = input.userMessage.trim();
  if (!cleanMessage) {
    throw new Error('Digite uma mensagem para continuar a conversa.');
  }

  const { data: threadData, error: threadErr } = await supabase
    .from('hq_agent_threads')
    .select('*')
    .eq('id', input.threadId)
    .single();

  if (threadErr || !threadData) {
    throw new Error(
      `Janela não encontrada: ${threadErr?.message || input.threadId}`
    );
  }

  const thread = threadData as AgentThread;
  const specialists = await loadSpecialists();
  const specialist =
    specialists.find((s) => s.slug === thread.specialist_slug) ||
    specialists[0];

  const { data: historyData, error: historyErr } = await supabase
    .from('hq_agent_messages')
    .select('*')
    .eq('thread_id', thread.id)
    .order('created_at', { ascending: true });

  if (historyErr) {
    throw new Error(
      `Erro ao carregar histórico da janela: ${historyErr.message}`
    );
  }

  const history = (historyData || []) as AgentMessage[];

  const { data: userMsgData, error: userMsgErr } = await supabase
    .from('hq_agent_messages')
    .insert({
      thread_id: thread.id,
      role: 'user',
      content: cleanMessage,
    })
    .select('*')
    .single();

  if (userMsgErr || !userMsgData) {
    throw new Error(
      `Erro ao salvar sua mensagem: ${userMsgErr?.message || 'sem retorno'}`
    );
  }

  const globalMd = getGlobalPrompt();
  const repoSummary =
    input.includeRepoContext && thread.project_id
      ? await fetchRepoSummary(thread.project_id)
      : null;

  const repoAddition = repoSummary
    ? `\n\nCONTEXTO REAL DO REPOSITÓRIO (${thread.project_id} via Repomix):\n${repoSummary}`
    : '';

  const systemInstruction = `${globalMd}\n\n---\n\n${specialist.system_md}${repoAddition}`;

  const contents: GeminiContentTurn[] = history.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));
  contents.push({
    role: 'user',
    parts: [{ text: cleanMessage }],
  });

  const { text: assistantText, model: modelUsed } = await callGeminiWithTier({
    tier: 'specialist',
    systemInstruction,
    contents,
    temperature: 0.4,
  });

  const { data: assistantMsgData, error: assistantMsgErr } = await supabase
    .from('hq_agent_messages')
    .insert({
      thread_id: thread.id,
      role: 'assistant',
      content: assistantText,
      model_used: modelUsed,
    })
    .select('*')
    .single();

  if (assistantMsgErr || !assistantMsgData) {
    throw new Error(
      `Erro ao salvar resposta do especialista: ${assistantMsgErr?.message || 'sem retorno'}`
    );
  }

  await supabase
    .from('hq_agent_threads')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', thread.id);

  return {
    userMsg: userMsgData as AgentMessage,
    assistantMsg: assistantMsgData as AgentMessage,
  };
}

export interface CompileTechnicalSpecInput {
  thread: AgentThread;
  specialistName: string;
  targetProjectLabel: string;
  targetMessage: AgentMessage;
  threadMessages: AgentMessage[];
  includeRepoContext: boolean;
}

export function requiresAntigravityAction(
  content: string,
  specialistSlug?: string
): boolean {
  const match = content.match(/Ação para o Antigravity[^:]*:\s*(.+)/i);
  if (match && match[1]) {
    const value = match[1].replace(/[*`]/g, '').trim().toLowerCase();
    if (
      value.startsWith('nenhuma') ||
      value.startsWith('não') ||
      value.startsWith('nao') ||
      value.startsWith('sem ação') ||
      value.startsWith('sem acao')
    ) {
      return false;
    }
    if (value.startsWith('sim')) {
      return true;
    }
  }
  return specialistSlug === 'tech';
}

export interface ParsedDecisionResult {
  cleanContent: string;
  decision: DecisionCardData;
  isStructured: boolean;
}

export function parseDecisionBlock(
  content: string,
  specialistSlug?: string,
  fallbackTitle?: string
): ParsedDecisionResult {
  const patterns: RegExp[] = [
    /\[DECISION_CARD\]\s*([\s\S]*?)\s*\[\/DECISION_CARD\]/i,
    /<!--\s*DECISION_CARD\s*([\s\S]*?)-->/i,
    /```(?:json)?\s*(\{[\s\S]*?"requires_approval"[\s\S]*?\})\s*```/i,
  ];

  for (const regex of patterns) {
    const match = content.match(regex);
    if (!match || !match[1]) continue;
    const rawJson = match[1]
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();

    try {
      const parsed = JSON.parse(rawJson) as Partial<DecisionCardData>;
      if (typeof parsed.requires_approval === 'boolean') {
        const cleanContent = content.replace(match[0], '').trim();
        const scopeItems = Array.isArray(parsed.scope_items)
          ? parsed.scope_items
              .map((item) => String(item).trim())
              .filter(Boolean)
          : [];

        const actionTitle =
          typeof parsed.action_title === 'string' && parsed.action_title.trim()
            ? parsed.action_title.trim()
            : fallbackTitle || 'Implementação sugerida pelo especialista';

        const manualUserStep =
          typeof parsed.manual_user_step === 'string' &&
          parsed.manual_user_step.trim()
            ? parsed.manual_user_step.trim()
            : 'Nenhuma ação manual necessária';

        return {
          cleanContent,
          decision: {
            requires_approval: parsed.requires_approval,
            action_title: actionTitle,
            scope_items:
              scopeItems.length > 0 ? scopeItems : [actionTitle],
            manual_user_step: manualUserStep,
          },
          isStructured: true,
        };
      }
    } catch {
      // Ignora JSON inválido e tenta próximo padrão/fallback
    }
  }

  const requiresApproval = requiresAntigravityAction(content, specialistSlug);
  const antigravityLine = content.match(/Ação para o Antigravity[^:]*:\s*(.+)/i)?.[1];
  const userLine = content.match(/Sua Ação Agora[^:]*:\s*(.+)/i)?.[1];
  const cleanLine = (val?: string) =>
    val ? val.replace(/[*`]/g, '').replace(/^Sim\s*[—–-]\s*/i, '').trim() : '';

  const derivedTitle =
    cleanLine(antigravityLine) ||
    fallbackTitle ||
    (requiresApproval
      ? 'Implementar recomendação no sistema'
      : 'Demanda estratégica / operacional');

  const derivedUserStep =
    cleanLine(userLine) || 'Nenhuma ação manual necessária';

  return {
    cleanContent: content,
    decision: {
      requires_approval: requiresApproval,
      action_title: derivedTitle,
      scope_items: requiresApproval ? [derivedTitle] : [],
      manual_user_step: derivedUserStep,
    },
    isStructured: false,
  };
}

export const MANDATORY_CLOSING_PROTOCOL_BLOCK = `---
### Protocolo Obrigatório de Encerramento
Ao finalizar a implementação e validar o build (ou em caso de erro bloqueante), grave na raiz do repositório o arquivo \`.mission-result.json\` com:
\`{"mission_id": "<ID_DA_MISSAO>", "status": "COMPLETED" | "FAILED", "summary": "resumo curto do resultado ou erro"}\``;

export function appendMandatoryClosingProtocol(
  spec: string,
  missionId = '<ID_DA_MISSAO>'
): string {
  const trimmed = spec.trim();
  if (!trimmed) return trimmed;
  if (trimmed.includes('.mission-result.json')) {
    return missionId !== '<ID_DA_MISSAO>'
      ? trimmed.replace(/<ID_DA_MISSAO>/g, missionId)
      : trimmed;
  }
  const block =
    missionId !== '<ID_DA_MISSAO>'
      ? MANDATORY_CLOSING_PROTOCOL_BLOCK.replace(/<ID_DA_MISSAO>/g, missionId)
      : MANDATORY_CLOSING_PROTOCOL_BLOCK;
  return `${trimmed}\n\n${block}`;
}

export async function compileTechnicalSpecForAntigravity(
  input: CompileTechnicalSpecInput
): Promise<string> {
  const existingSpec =
    typeof input.targetMessage.metadata?.technical_spec === 'string'
      ? input.targetMessage.metadata.technical_spec.trim()
      : '';
  if (existingSpec) {
    return appendMandatoryClosingProtocol(existingSpec);
  }

  const globalMd = getGlobalPrompt();
  const repoSummary =
    input.includeRepoContext && input.thread.project_id
      ? await fetchRepoSummary(input.thread.project_id)
      : null;

  const repoBlock = repoSummary
    ? `\n\nCONTEXTO REAL DO REPOSITÓRIO (${input.thread.project_id} via Repomix):\n${repoSummary}\n\nINSTRUÇÃO DE GROUNDING: Cite apenas arquivos, tabelas e símbolos reais presentes no repositório acima.`
    : '';

  const conversationContext = input.threadMessages
    .map((m) => {
      const roleLabel = m.role === 'user' ? 'USUÁRIO / ORQUESTRADOR' : `ESPECIALISTA (${input.specialistName})`;
      const rawNote = m.raw_input ? `[Pedido original]: ${m.raw_input}\n` : '';
      return `### ${roleLabel}\n${rawNote}${m.content}`;
    })
    .join('\n\n---\n\n');

  const systemInstruction = `${globalMd}

---

Você é o **Arquiteto Compilador de Especificações Técnicas** do Control 4 HQ.
Sua missão agora NÃO é conversar com o usuário, mas sim traduzir a decisão executiva aprovada no Boardroom em uma **Especificação Técnica Completa** em Markdown para ser executada diretamente pelo agente autônomo na Antigravity IDE.

Regras obrigatórias da Spec:
1. Seja preciso, técnico e acionável (sem saudações ou preâmbulos).
2. Liste explicitamente os **Arquivos Alvo** prováveis/reais, **Regras de Banco de Dados / Supabase** (incluindo \`DISABLE ROW LEVEL SECURITY\` e \`GRANT ALL ... TO anon, authenticated, service_role\` se houver nova tabela), **Fluxo Esperado / Requisitos Técnicos** e **Critérios de Aceite & Verificação** (build, testes, commit).
3. Ao final, inclua o Protocolo Obrigatório de Encerramento orientando o agente a gravar \`.mission-result.json\` na raiz do projeto ao concluir ou falhar.`;

  const userPrompt = `PROJETO ALVO: ${input.targetProjectLabel} (${input.thread.project_id || 'geral'})
ESPECIALISTA RESPONSÁVEL: ${input.specialistName} (${input.thread.specialist_slug})
TÍTULO DA JANELA: ${input.thread.title}${repoBlock}

${
  input.thread.consolidated_summary
    ? `SÍNTESE EXECUTIVA DO ORQUESTRADOR:\n${input.thread.consolidated_summary}\n\n`
    : ''
}HISTÓRICO DA DISCUSSÃO EXECUTIVA:
${conversationContext}

MENSAGEM APROVADA PARA EXECUÇÃO:
${input.targetMessage.content}

Compile agora a **Especificação Técnica Completa** em Markdown pronta para execução na Antigravity IDE.`;

  const { text } = await callGeminiWithTier({
    tier: 'orchestrator',
    systemInstruction,
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    temperature: 0.2,
  });

  return appendMandatoryClosingProtocol(text);
}
