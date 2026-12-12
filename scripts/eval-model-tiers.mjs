#!/usr/bin/env node
/**
 * Avaliação comparativa Worker (gemini-3.8-flash-lite) vs Arquiteto (gemini-3.8-flash)
 * para as tarefas mecânicas da allowlist (Missão 2 - P2).
 *
 * Uso:
 *   node scripts/eval-model-tiers.mjs --dry-run
 *   GEMINI_API_KEY=... node scripts/eval-model-tiers.mjs --live
 */

import assert from 'node:assert/strict';

const WORKER_MODEL = 'gemini-3.8-flash-lite';
const ARCHITECT_MODEL = 'gemini-3.8-flash';

export const EVAL_DATASET = [
  {
    taskType: 'ocr_catalog',
    input: 'Cardápio texto simulado: X-Bacon R$ 28,90 | Coca Lata R$ 7,00',
    systemInstruction:
      'Extraia produtos e preços em JSON: {"items":[{"name":"...","category":"...","price":0,"description":""}]}',
    expectedSample: JSON.stringify({
      items: [
        { name: 'X-Bacon', category: 'Lanches', price: 28.9, description: '' },
        { name: 'Coca Lata', category: 'Bebidas', price: 7.0, description: '' },
      ],
    }),
    validate(rawText) {
      const cleaned = rawText.replace(/^```(?:json)?|```$/gim, '').trim();
      const parsed = JSON.parse(cleaned);
      return (
        Array.isArray(parsed.items) &&
        parsed.items.length >= 2 &&
        parsed.items.every(
          (i) => typeof i.name === 'string' && i.name.length > 0 && Number.isFinite(Number(i.price))
        )
      );
    },
  },
  {
    taskType: 'triage_suggestions',
    input: 'Sugestão: o botão de salvar no checkout mobile está cortado no iPhone SE.',
    systemInstruction:
      'Classifique em JSON: {"category":"bug|feature|ux|performance|other","priority":"high|medium|low","summary":"...","confidence":0.9}',
    expectedSample: JSON.stringify({
      category: 'bug',
      priority: 'high',
      summary: 'Botão de salvar cortado no checkout mobile (iPhone SE)',
      confidence: 0.94,
    }),
    validate(rawText) {
      const cleaned = rawText.replace(/^```(?:json)?|```$/gim, '').trim();
      const parsed = JSON.parse(cleaned);
      return (
        ['bug', 'feature', 'ux', 'performance', 'other'].includes(parsed.category) &&
        ['high', 'medium', 'low'].includes(parsed.priority) &&
        typeof parsed.summary === 'string' &&
        parsed.summary.length >= 3 &&
        Number(parsed.confidence) >= 0 &&
        Number(parsed.confidence) <= 1
      );
    },
  },
  {
    taskType: 'log_summary',
    input: '[INFO] Build ok em 4.2s. [WARN] 1 fallback 429 em worker. [INFO] 7/7 testes ok.',
    systemInstruction: 'Gere um resumo executivo curto (máximo 80 palavras) em Markdown.',
    expectedSample: '**Status:** Build e 7/7 testes aprovados; houve 1 fallback por 429 no worker.',
    validate(rawText) {
      const text = String(rawText || '').trim();
      return text.length >= 15 && text.split(/\s+/).length <= 120;
    },
  },
];

async function callModel(model, apiKey, systemInstruction, input) {
  const startedAt = Date.now();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 512 },
    }),
  });
  const latencyMs = Date.now() - startedAt;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${model})`);
  }
  const data = await res.json();
  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
  return { text, latencyMs };
}

async function main() {
  const isLive = process.argv.includes('--live') && Boolean(process.env.GEMINI_API_KEY);
  const models = [WORKER_MODEL, ARCHITECT_MODEL];

  console.log(`=== Eval Comparativa (${isLive ? 'LIVE' : 'DRY-RUN'}) ===`);
  for (const item of EVAL_DATASET) {
    if (!isLive) {
      const ok = item.validate(item.expectedSample);
      assert.equal(ok, true, `Fixture inválida para ${item.taskType}`);
      console.log(`[DRY-RUN] ${item.taskType}: golden fixture válida para ${models.join(' vs ')}`);
      continue;
    }

    for (const model of models) {
      try {
        const { text, latencyMs } = await callModel(
          model,
          process.env.GEMINI_API_KEY,
          item.systemInstruction,
          item.input
        );
        const passed = item.validate(text);
        console.log(
          `[LIVE] ${item.taskType} | ${model} | pass=${passed} | ${latencyMs}ms`
        );
      } catch (err) {
        console.error(`[LIVE] ${item.taskType} | ${model} | error=${err.message}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
