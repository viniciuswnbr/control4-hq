import { supabase } from './supabase';
import type {
  ModelChainsConfig,
  ModelChainsHistoryEntry,
  ModelTier,
} from '../types/hq';

export const DEFAULT_GEMINI_MODEL_CHAIN: readonly string[] = [
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite',
  'gemini-3.5-flash',
];

export const DEFAULT_WORKER_MODEL_CHAIN: readonly string[] = [
  'gemini-3.8-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
];

const CONFIG_KEY = 'gemini_model_chains';
const HISTORY_CONFIG_KEY = 'gemini_model_chains_history';
const MAX_HISTORY_ENTRIES = 20;
const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  chains: Required<ModelChainsConfig>;
  expiresAt: number;
}

let cachedEntry: CacheEntry | null = null;

function sanitizeChain(
  raw: unknown,
  fallbackChain: readonly string[] = DEFAULT_GEMINI_MODEL_CHAIN
): string[] {
  if (!Array.isArray(raw)) return [...fallbackChain];
  const cleaned = raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : [...fallbackChain];
}

function normalizeChains(raw: unknown): Required<ModelChainsConfig> {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    orchestrator: sanitizeChain(obj.orchestrator, DEFAULT_GEMINI_MODEL_CHAIN),
    specialist: sanitizeChain(obj.specialist, DEFAULT_GEMINI_MODEL_CHAIN),
    worker: sanitizeChain(obj.worker, DEFAULT_WORKER_MODEL_CHAIN),
  };
}

export function invalidateModelChainsCache(): void {
  cachedEntry = null;
}

export async function getModelChains(
  forceRefresh = false
): Promise<Required<ModelChainsConfig>> {
  if (!forceRefresh && cachedEntry && Date.now() < cachedEntry.expiresAt) {
    return cachedEntry.chains;
  }

  try {
    const { data, error } = await supabase
      .from('hq_system_config')
      .select('value')
      .eq('key', CONFIG_KEY)
      .maybeSingle();

    if (error || !data) {
      const fallback = normalizeChains({});
      cachedEntry = {
        chains: fallback,
        expiresAt: Date.now() + CACHE_TTL_MS,
      };
      return fallback;
    }

    const parsedValue =
      typeof data.value === 'string'
        ? (JSON.parse(data.value) as unknown)
        : data.value;

    const chains = normalizeChains(parsedValue);
    cachedEntry = {
      chains,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };
    return chains;
  } catch {
    const fallback = normalizeChains({});
    cachedEntry = {
      chains: fallback,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };
    return fallback;
  }
}

export async function getModelChain(tier: ModelTier): Promise<string[]> {
  const chains = await getModelChains();
  return chains[tier];
}

export async function getModelChainsHistory(): Promise<
  ModelChainsHistoryEntry[]
> {
  try {
    const { data, error } = await supabase
      .from('hq_system_config')
      .select('value')
      .eq('key', HISTORY_CONFIG_KEY)
      .maybeSingle();

    if (error || !data) return [];
    const parsed =
      typeof data.value === 'string'
        ? (JSON.parse(data.value) as unknown)
        : data.value;

    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is ModelChainsHistoryEntry =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as ModelChainsHistoryEntry).timestamp === 'string' &&
        typeof (entry as ModelChainsHistoryEntry).chains === 'object'
    );
  } catch {
    return [];
  }
}

async function appendModelChainsHistory(
  previousChains: Required<ModelChainsConfig>,
  reason: string
): Promise<void> {
  try {
    const history = await getModelChainsHistory();
    const nextHistory: ModelChainsHistoryEntry[] = [
      {
        timestamp: new Date().toISOString(),
        reason,
        chains: previousChains,
      },
      ...history,
    ].slice(0, MAX_HISTORY_ENTRIES);

    await supabase.from('hq_system_config').upsert(
      {
        key: HISTORY_CONFIG_KEY,
        value: nextHistory,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  } catch {
    // Best-effort history recording; never block config updates
  }
}

export async function updateModelChains(
  chains: ModelChainsConfig,
  reason = 'manual_update'
): Promise<Required<ModelChainsConfig>> {
  const previousChains = await getModelChains(true);
  const normalized = normalizeChains(chains);
  const now = new Date().toISOString();

  await appendModelChainsHistory(previousChains, reason);

  const { error } = await supabase.from('hq_system_config').upsert(
    {
      key: CONFIG_KEY,
      value: normalized,
      updated_at: now,
    },
    { onConflict: 'key' }
  );

  if (error) {
    throw new Error(`Falha ao atualizar modelos Gemini: ${error.message}`);
  }

  cachedEntry = {
    chains: normalized,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
  return normalized;
}

export async function rollbackModelChains(
  historyIndex = 0
): Promise<Required<ModelChainsConfig>> {
  const history = await getModelChainsHistory();
  const target = history[historyIndex];
  if (!target) {
    throw new Error(
      'Nenhum snapshot anterior encontrado em gemini_model_chains_history para rollback.'
    );
  }
  return updateModelChains(
    target.chains,
    `rollback_to_${target.timestamp}`
  );
}
