import { supabase } from './supabase';
import type { ModelChainsConfig } from '../types/hq';

export const DEFAULT_GEMINI_MODEL_CHAIN: readonly string[] = [
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite',
  'gemini-3.5-flash',
];

const CONFIG_KEY = 'gemini_model_chains';
const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  chains: ModelChainsConfig;
  expiresAt: number;
}

let cachedEntry: CacheEntry | null = null;

function sanitizeChain(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_GEMINI_MODEL_CHAIN];
  const cleaned = raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : [...DEFAULT_GEMINI_MODEL_CHAIN];
}

function normalizeChains(raw: unknown): ModelChainsConfig {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    orchestrator: sanitizeChain(obj.orchestrator),
    specialist: sanitizeChain(obj.specialist),
  };
}

export function invalidateModelChainsCache(): void {
  cachedEntry = null;
}

export async function getModelChains(
  forceRefresh = false
): Promise<ModelChainsConfig> {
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

export async function getModelChain(
  tier: 'orchestrator' | 'specialist'
): Promise<string[]> {
  const chains = await getModelChains();
  return chains[tier];
}

export async function updateModelChains(
  chains: ModelChainsConfig
): Promise<ModelChainsConfig> {
  const normalized = normalizeChains(chains);
  const now = new Date().toISOString();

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
