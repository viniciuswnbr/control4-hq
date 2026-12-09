import {
  computeLivroStats,
  getServerSupabase,
  parseJsonBody,
  type LivroRegistro,
} from './_shared.js';

const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite',
  'gemini-3.5-flash',
] as const;

const RETRYABLE_STATUS_CODES = new Set([503, 429, 404]);
const MODEL_CACHE_TTL_MS = 60_000;

let cachedModels: { list: string[]; expiresAt: number } | null = null;

async function getDynamicModelChain(
  supabase: ReturnType<typeof getServerSupabase>
): Promise<string[]> {
  if (cachedModels && Date.now() < cachedModels.expiresAt) {
    return cachedModels.list;
  }

  try {
    const { data, error } = await supabase
      .from('hq_system_config')
      .select('value')
      .eq('key', 'gemini_model_chains')
      .maybeSingle();

    if (!error && data?.value) {
      const parsed =
        typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
      const rawList = Array.isArray(parsed?.specialist)
        ? parsed.specialist
        : Array.isArray(parsed?.orchestrator)
          ? parsed.orchestrator
          : [];
      const cleaned = rawList
        .map((m: unknown) => (typeof m === 'string' ? m.trim() : ''))
        .filter(Boolean);
      if (cleaned.length > 0) {
        cachedModels = {
          list: cleaned,
          expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
        };
        return cleaned;
      }
    }
  } catch {
    // fallback seguro abaixo
  }

  const fallback = [...DEFAULT_GEMINI_MODELS];
  cachedModels = {
    list: fallback,
    expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
  };
  return fallback;
}

const TRANSLATOR_SYSTEM_PROMPT =
  "Você é o tradutor literário do livro 'Cotocopositivo 2026', de Vinícius Wagner Nunes. Traduza a reflexão do português para o inglês mantendo um tom inspirador, luminoso, espiritual, natural e positivo. Retorne APENAS o texto traduzido em inglês, sem aspas extras, sem comentários e sem prefixos.";

interface SaveItemInput {
  id: number;
  versao_pt: string;
}

interface SaveRequestBody {
  id?: number;
  versao_pt?: string;
  itens?: SaveItemInput[];
  geminiKey?: string;
}

async function translateToEnglish(
  versaoPt: string,
  apiKey: string,
  models: string[]
): Promise<string> {
  let lastError: Error | null = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const isLastAttempt = i === models.length - 1;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: TRANSLATOR_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: versaoPt }],
          },
        ],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 2048,
        },
      }),
    });

    if (response.ok) {
      const data = await response.json();
      const text = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (!text) {
        throw new Error(`O modelo ${model} retornou tradução vazia.`);
      }
      return text;
    }

    const errBody = await response.json().catch(() => ({}));
    const errMsg =
      errBody?.error?.message || `HTTP ${response.status} (${model})`;
    lastError = new Error(errMsg);

    if (RETRYABLE_STATUS_CODES.has(response.status) && !isLastAttempt) {
      continue;
    }
    throw lastError;
  }

  throw lastError || new Error('Falha ao traduzir com Gemini.');
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = parseJsonBody<SaveRequestBody>(req);
    const headerKey = String(req.headers['x-gemini-key'] || '').trim();
    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.VITE_GEMINI_API_KEY ||
      body.geminiKey ||
      headerKey ||
      ''
    ).trim();

    if (!apiKey) {
      res.status(400).json({
        error:
          'Chave Gemini não configurada. Defina GEMINI_API_KEY/VITE_GEMINI_API_KEY no ambiente ou informe em "🔑 API Auditor".',
      });
      return;
    }

    const rawItems: SaveItemInput[] = Array.isArray(body.itens)
      ? body.itens
      : body.id !== undefined && body.versao_pt !== undefined
        ? [{ id: body.id, versao_pt: body.versao_pt }]
        : [];

    const validItems = rawItems
      .map((item) => ({
        id: Number(item.id),
        versao_pt: String(item.versao_pt || '').trim(),
      }))
      .filter((item) => Number.isFinite(item.id) && item.versao_pt.length > 0);

    if (validItems.length === 0) {
      res.status(400).json({
        error: 'Nenhum item com versão em português preenchida foi enviado.',
      });
      return;
    }

    const supabase = getServerSupabase();
    const models = await getDynamicModelChain(supabase);
    const updatedRecords: LivroRegistro[] = [];

    for (const item of validItems) {
      const versaoEn = await translateToEnglish(item.versao_pt, apiKey, models);
      const { data, error } = await supabase
        .from('livro_cotocopositivo')
        .update({
          versao_pt: item.versao_pt,
          versao_en: versaoEn,
          status: 'concluido',
          atualizado_em: new Date().toISOString(),
        })
        .eq('id', item.id)
        .select('*')
        .single();

      if (error || !data) {
        throw new Error(
          `Erro ao salvar registro #${item.id}: ${error?.message || 'não encontrado'}`
        );
      }

      updatedRecords.push(data as LivroRegistro);
    }

    const stats = await computeLivroStats(supabase);
    res.status(200).json({
      itens: updatedRecords,
      stats,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro interno ao salvar reflexão.';
    res.status(500).json({ error: message });
  }
}
