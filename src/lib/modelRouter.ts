import type { ModelCallTelemetry, ModelTier } from '../types/hq';

export const MECHANICAL_TASK_ALLOWLIST: ReadonlySet<string> = new Set([
  'ocr_catalog',
  'triage_suggestions',
  'log_summary',
]);

export const RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([
  404, 408, 429, 503,
]);

const TELEMETRY_STORAGE_KEY = 'HQ_MODEL_TELEMETRY_LOG';
const TRIAGE_AUDIT_STORAGE_KEY = 'HQ_TRIAGE_AUDIT_LOG';
const MAX_TELEMETRY_ENTRIES = 200;
const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_BACKOFF_BASE_MS = 300;

let inMemoryTelemetry: ModelCallTelemetry[] = [];
let inMemoryTriageAudit: TriageAuditEntry[] = [];

export interface TriageSuggestionResult {
  category: 'bug' | 'feature' | 'ux' | 'performance' | 'other';
  priority: 'high' | 'medium' | 'low';
  summary: string;
  confidence: number;
}

export interface TriageAuditEntry {
  timestamp: string;
  suggestion_id?: string;
  raw_text: string;
  classification: TriageSuggestionResult | null;
  model_used: string;
  fallback_occurred: boolean;
  needs_human_review: boolean;
  error?: string;
}

export function isMechanicalTaskAllowed(
  taskType?: string | null
): boolean {
  if (typeof taskType !== 'string') return false;
  const normalized = taskType.trim();
  return normalized.length > 0 && MECHANICAL_TASK_ALLOWLIST.has(normalized);
}

/**
 * Allowlist with fail-safe upward routing:
 * Only explicitly allowlisted mechanical tasks go to 'worker'.
 * Unknown, empty, or unlisted task types ALWAYS route to the architect tier.
 */
export function resolveTierForTask(
  taskType?: string | null,
  architectFallbackTier: 'orchestrator' | 'specialist' = 'orchestrator'
): ModelTier {
  if (isMechanicalTaskAllowed(taskType)) {
    return 'worker';
  }
  return architectFallbackTier;
}

export function recordModelCallTelemetry(entry: ModelCallTelemetry): void {
  inMemoryTelemetry = [entry, ...inMemoryTelemetry].slice(
    0,
    MAX_TELEMETRY_ENTRIES
  );
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        TELEMETRY_STORAGE_KEY,
        JSON.stringify(inMemoryTelemetry)
      );
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function getModelTelemetryLog(): ModelCallTelemetry[] {
  if (inMemoryTelemetry.length > 0) {
    return [...inMemoryTelemetry];
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(TELEMETRY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          inMemoryTelemetry = parsed as ModelCallTelemetry[];
          return [...inMemoryTelemetry];
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }
  return [];
}

export function clearModelTelemetryLog(): void {
  inMemoryTelemetry = [];
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(TELEMETRY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

export function getModelTelemetryStats(): {
  totalCalls: number;
  fallbackRate: number;
  byModel: Record<string, { calls: number; avgLatencyMs: number; errors: number }>;
  byTask: Record<string, { calls: number; avgLatencyMs: number; fallbacks: number }>;
} {
  const entries = getModelTelemetryLog();
  const byModel: Record<
    string,
    { calls: number; totalLatency: number; avgLatencyMs: number; errors: number }
  > = {};
  const byTask: Record<
    string,
    { calls: number; totalLatency: number; avgLatencyMs: number; fallbacks: number }
  > = {};

  let fallbacks = 0;
  for (const e of entries) {
    if (e.fallback_occurred) fallbacks++;

    const m = byModel[e.model_used] || {
      calls: 0,
      totalLatency: 0,
      avgLatencyMs: 0,
      errors: 0,
    };
    m.calls += 1;
    m.totalLatency += e.latency_ms;
    if (e.status === 'error') m.errors += 1;
    m.avgLatencyMs = Math.round(m.totalLatency / m.calls);
    byModel[e.model_used] = m;

    const t = byTask[e.task_type] || {
      calls: 0,
      totalLatency: 0,
      avgLatencyMs: 0,
      fallbacks: 0,
    };
    t.calls += 1;
    t.totalLatency += e.latency_ms;
    if (e.fallback_occurred) t.fallbacks += 1;
    t.avgLatencyMs = Math.round(t.totalLatency / t.calls);
    byTask[e.task_type] = t;
  }

  const cleanByModel: Record<
    string,
    { calls: number; avgLatencyMs: number; errors: number }
  > = {};
  for (const [k, v] of Object.entries(byModel)) {
    cleanByModel[k] = {
      calls: v.calls,
      avgLatencyMs: v.avgLatencyMs,
      errors: v.errors,
    };
  }

  const cleanByTask: Record<
    string,
    { calls: number; avgLatencyMs: number; fallbacks: number }
  > = {};
  for (const [k, v] of Object.entries(byTask)) {
    cleanByTask[k] = {
      calls: v.calls,
      avgLatencyMs: v.avgLatencyMs,
      fallbacks: v.fallbacks,
    };
  }

  return {
    totalCalls: entries.length,
    fallbackRate: entries.length > 0 ? fallbacks / entries.length : 0,
    byModel: cleanByModel,
    byTask: cleanByTask,
  };
}

function recordTriageAudit(entry: TriageAuditEntry): void {
  inMemoryTriageAudit = [entry, ...inMemoryTriageAudit].slice(
    0,
    MAX_TELEMETRY_ENTRIES
  );
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        TRIAGE_AUDIT_STORAGE_KEY,
        JSON.stringify(inMemoryTriageAudit)
      );
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function getTriageAuditLog(): TriageAuditEntry[] {
  if (inMemoryTriageAudit.length > 0) {
    return [...inMemoryTriageAudit];
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(TRIAGE_AUDIT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          inMemoryTriageAudit = parsed as TriageAuditEntry[];
          return [...inMemoryTriageAudit];
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }
  return [];
}

export interface RoutedGeminiCallParams {
  taskType?: string | null;
  architectFallbackTier?: 'orchestrator' | 'specialist';
  apiKey: string;
  systemInstruction: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  timeoutMs?: number;
  backoffBaseMs?: number;
  contextPackVersion?: string;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  getChainFn?: (tier: ModelTier) => Promise<string[]>;
  onTelemetry?: (entry: ModelCallTelemetry) => void;
}

export interface RoutedGeminiCallResult {
  text: string;
  model: string;
  resolvedTier: ModelTier;
  fallbackOccurred: boolean;
  attemptedModels: string[];
  latencyMs: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const FALLBACK_CHAINS: Record<ModelTier, readonly string[]> = {
  worker: ['gemini-3.8-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash'],
  orchestrator: ['gemini-3.8-flash', 'gemini-3.8-flash-lite', 'gemini-3.5-flash'],
  specialist: ['gemini-3.8-flash', 'gemini-3.8-flash-lite', 'gemini-3.5-flash'],
};

const defaultGetChain = async (tier: ModelTier): Promise<string[]> => [
  ...FALLBACK_CHAINS[tier],
];

export async function callGeminiWithRouting(
  params: RoutedGeminiCallParams
): Promise<RoutedGeminiCallResult> {
  const taskType = (params.taskType || 'unspecified').trim() || 'unspecified';
  const resolvedTier = resolveTierForTask(
    params.taskType,
    params.architectFallbackTier ?? 'orchestrator'
  );
  const getChain = params.getChainFn ?? defaultGetChain;
  const fetchImpl = params.fetchFn ?? fetch;
  const sleepImpl = params.sleepFn ?? defaultSleep;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const backoffBaseMs = params.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const emitTelemetry = params.onTelemetry ?? recordModelCallTelemetry;

  const models = await getChain(resolvedTier);
  const attemptedModels: string[] = [];
  const startedAt = Date.now();
  let lastError: Error | null = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const isLast = i === models.length - 1;
    attemptedModels.push(model);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

    const generationConfig: Record<string, unknown> = {
      temperature: params.temperature ?? 0.35,
      maxOutputTokens: params.maxOutputTokens ?? 8192,
    };
    if (params.responseMimeType) {
      generationConfig.responseMimeType = params.responseMimeType;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: params.systemInstruction }],
          },
          contents: params.contents,
          generationConfig,
        }),
      });
      clearTimeout(timer);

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
          const waitMs = backoffBaseMs * Math.pow(2, i);
          if (waitMs > 0) await sleepImpl(waitMs);
          continue;
        }
        throw lastError;
      }

      const text =
        payload?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || '')
          .join('')
          .trim() || '';

      if (!text) {
        lastError = new Error(`Resposta vazia do modelo ${model}.`);
        if (!isLast) {
          const waitMs = backoffBaseMs * Math.pow(2, i);
          if (waitMs > 0) await sleepImpl(waitMs);
          continue;
        }
        throw lastError;
      }

      const latencyMs = Date.now() - startedAt;
      const fallbackOccurred = i > 0;
      emitTelemetry({
        timestamp: new Date().toISOString(),
        task_type: taskType,
        resolved_tier: resolvedTier,
        model_used: model,
        attempted_models: attemptedModels,
        fallback_occurred: fallbackOccurred,
        latency_ms: latencyMs,
        status: fallbackOccurred ? 'fallback_success' : 'success',
        context_pack_version: params.contextPackVersion,
      });

      return {
        text,
        model,
        resolvedTier,
        fallbackOccurred,
        attemptedModels,
        latencyMs,
      };
    } catch (err) {
      clearTimeout(timer);
      const isAbort =
        err instanceof Error &&
        (err.name === 'AbortError' ||
          err.message.toLowerCase().includes('timeout') ||
          err.message.toLowerCase().includes('aborted'));
      lastError =
        err instanceof Error
          ? err
          : new Error(`Falha desconhecida no modelo ${model}`);

      if (isAbort && !isLast) {
        const waitMs = backoffBaseMs * Math.pow(2, i);
        if (waitMs > 0) await sleepImpl(waitMs);
        continue;
      }

      if (i < models.length - 1 && lastError === err && isAbort) {
        continue;
      }

      if (isLast || !isAbort) {
        // If it's a non-HTTP thrown error (already thrown above for !response.ok)
        const latencyMs = Date.now() - startedAt;
        emitTelemetry({
          timestamp: new Date().toISOString(),
          task_type: taskType,
          resolved_tier: resolvedTier,
          model_used: model,
          attempted_models: attemptedModels,
          fallback_occurred: i > 0,
          latency_ms: latencyMs,
          status: 'error',
          context_pack_version: params.contextPackVersion,
          error_message: lastError.message,
        });
        throw lastError;
      }
    }
  }

  throw lastError ?? new Error('Falha ao chamar Gemini.');
}

const VALID_CATEGORIES = new Set([
  'bug',
  'feature',
  'ux',
  'performance',
  'other',
]);
const VALID_PRIORITIES = new Set(['high', 'medium', 'low']);

export function validateTriageOutput(
  rawText: string
): TriageSuggestionResult | null {
  try {
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const category = String(parsed.category || '').toLowerCase();
    const priority = String(parsed.priority || '').toLowerCase();
    const summary = String(parsed.summary || '').trim();
    const confidence = Number(parsed.confidence);

    if (
      !VALID_CATEGORIES.has(category) ||
      !VALID_PRIORITIES.has(priority) ||
      summary.length < 3 ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      return null;
    }

    return {
      category: category as TriageSuggestionResult['category'],
      priority: priority as TriageSuggestionResult['priority'],
      summary,
      confidence,
    };
  } catch {
    return null;
  }
}

export async function triageFeatureSuggestion(params: {
  suggestionId?: string;
  suggestionText: string;
  apiKey: string;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  getChainFn?: (tier: ModelTier) => Promise<string[]>;
}): Promise<{
  classification: TriageSuggestionResult | null;
  needsHumanReview: boolean;
  model: string;
  fallbackOccurred: boolean;
}> {
  const systemInstruction = [
    'Você é um triador de sugestões de produto.',
    'Classifique a sugestão retornando APENAS JSON válido no formato:',
    '{"category":"bug|feature|ux|performance|other","priority":"high|medium|low","summary":"resumo curto em até 120 caracteres","confidence":0.95}',
  ].join('\n');

  try {
    const result = await callGeminiWithRouting({
      taskType: 'triage_suggestions',
      architectFallbackTier: 'specialist',
      apiKey: params.apiKey,
      systemInstruction,
      contents: [{ role: 'user', parts: [{ text: params.suggestionText }] }],
      temperature: 0.1,
      responseMimeType: 'application/json',
      fetchFn: params.fetchFn,
      sleepFn: params.sleepFn,
      getChainFn: params.getChainFn,
    });

    const classification = validateTriageOutput(result.text);
    const needsHumanReview =
      !classification || classification.confidence < 0.7;

    recordTriageAudit({
      timestamp: new Date().toISOString(),
      suggestion_id: params.suggestionId,
      raw_text: params.suggestionText.slice(0, 500),
      classification,
      model_used: result.model,
      fallback_occurred: result.fallbackOccurred,
      needs_human_review: needsHumanReview,
    });

    return {
      classification,
      needsHumanReview,
      model: result.model,
      fallbackOccurred: result.fallbackOccurred,
    };
  } catch (err) {
    recordTriageAudit({
      timestamp: new Date().toISOString(),
      suggestion_id: params.suggestionId,
      raw_text: params.suggestionText.slice(0, 500),
      classification: null,
      model_used: 'none',
      fallback_occurred: true,
      needs_human_review: true,
      error: err instanceof Error ? err.message : 'Erro desconhecido na triagem',
    });
    throw err;
  }
}
