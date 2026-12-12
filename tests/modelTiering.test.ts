import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  clearModelTelemetryLog,
  callGeminiWithRouting,
  getModelTelemetryLog,
  getModelTelemetryStats,
  getTriageAuditLog,
  isMechanicalTaskAllowed,
  resolveTierForTask,
  triageFeatureSuggestion,
  validateTriageOutput,
} from '../src/lib/modelRouter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ocrPath = path.resolve(__dirname, '../../ct4/api/_handlers/ocr-catalog.js');
const ocrCode = fs.readFileSync(ocrPath, 'utf8');
const ocrModule: { exports: Record<string, any> } = { exports: {} };
vm.runInNewContext(ocrCode, {
  module: ocrModule,
  exports: ocrModule.exports,
  process,
  console,
  fetch,
  AbortController,
  setTimeout,
  clearTimeout,
});
const ocrHandler = ocrModule.exports;

const WORKER_CHAIN = [
  'gemini-3.8-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
];
const ARCHITECT_CHAIN = [
  'gemini-3.8-flash',
  'gemini-3.8-flash-lite',
  'gemini-3.5-flash',
];

const mockGetChain = async (tier: string) =>
  tier === 'worker' ? [...WORKER_CHAIN] : [...ARCHITECT_CHAIN];

test('allowlist routes only known mechanical tasks to worker and fails safe upward', () => {
  assert.equal(isMechanicalTaskAllowed('ocr_catalog'), true);
  assert.equal(isMechanicalTaskAllowed('triage_suggestions'), true);
  assert.equal(isMechanicalTaskAllowed('log_summary'), true);

  assert.equal(resolveTierForTask('ocr_catalog'), 'worker');
  assert.equal(resolveTierForTask('triage_suggestions'), 'worker');
  assert.equal(resolveTierForTask('log_summary'), 'worker');

  // Unknown or architectural tasks must fail-safe upward
  assert.equal(isMechanicalTaskAllowed('architecture_plan'), false);
  assert.equal(resolveTierForTask('architecture_plan'), 'orchestrator');
  assert.equal(resolveTierForTask('unknown_task', 'specialist'), 'specialist');
  assert.equal(resolveTierForTask(''), 'orchestrator');
  assert.equal(resolveTierForTask(null), 'orchestrator');
  assert.equal(resolveTierForTask(undefined), 'orchestrator');
});

test('429 on worker model escalates with backoff to larger model and records telemetry', async () => {
  clearModelTelemetryLog();
  const sleepCalls: number[] = [];
  const calledUrls: string[] = [];

  const mockFetch = (async (url: string) => {
    calledUrls.push(String(url));
    if (String(url).includes('gemini-3.8-flash-lite')) {
      return new Response(
        JSON.stringify({ error: { message: 'Resource exhausted (429)' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Resumo consolidado ok' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const result = await callGeminiWithRouting({
    taskType: 'log_summary',
    apiKey: 'test-key',
    systemInstruction: 'Resuma o log.',
    contents: [{ role: 'user', parts: [{ text: 'Log linha 1' }] }],
    backoffBaseMs: 50,
    fetchFn: mockFetch,
    sleepFn: async (ms) => {
      sleepCalls.push(ms);
    },
    getChainFn: mockGetChain,
  });

  assert.equal(result.resolvedTier, 'worker');
  assert.equal(result.model, 'gemini-3.8-flash');
  assert.equal(result.fallbackOccurred, true);
  assert.deepEqual(result.attemptedModels, [
    'gemini-3.8-flash-lite',
    'gemini-3.8-flash',
  ]);
  assert.deepEqual(sleepCalls, [50]);

  const log = getModelTelemetryLog();
  assert.equal(log.length, 1);
  assert.equal(log[0].task_type, 'log_summary');
  assert.equal(log[0].model_used, 'gemini-3.8-flash');
  assert.equal(log[0].status, 'fallback_success');
  assert.equal(log[0].fallback_occurred, true);

  const stats = getModelTelemetryStats();
  assert.equal(stats.totalCalls, 1);
  assert.equal(stats.fallbackRate, 1);
});

test('timeout (AbortError) on worker model escalates to architect model', async () => {
  clearModelTelemetryLog();

  const mockFetch = (async (url: string) => {
    if (String(url).includes('gemini-3.8-flash-lite')) {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'AbortError';
      throw err;
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'OK após timeout' }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const result = await callGeminiWithRouting({
    taskType: 'log_summary',
    apiKey: 'test-key',
    systemInstruction: 'Resuma.',
    contents: [{ role: 'user', parts: [{ text: 'Log' }] }],
    backoffBaseMs: 0,
    fetchFn: mockFetch,
    sleepFn: async () => {},
    getChainFn: mockGetChain,
  });

  assert.equal(result.model, 'gemini-3.8-flash');
  assert.equal(result.fallbackOccurred, true);
});

test('triageFeatureSuggestion validates schema and logs audit entry', async () => {
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    category: 'feature',
                    priority: 'high',
                    summary: 'Adicionar filtro por categoria no catálogo',
                    confidence: 0.92,
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const res = await triageFeatureSuggestion({
    suggestionId: 'req-123',
    suggestionText: 'Quero filtrar produtos por categoria no catálogo.',
    apiKey: 'test-key',
    fetchFn: mockFetch,
    sleepFn: async () => {},
    getChainFn: mockGetChain,
  });

  assert.equal(res.model, 'gemini-3.8-flash-lite');
  assert.equal(res.needsHumanReview, false);
  assert.equal(res.classification?.category, 'feature');
  assert.equal(res.classification?.priority, 'high');

  const audit = getTriageAuditLog();
  assert.ok(audit.length >= 1);
  assert.equal(audit[0].suggestion_id, 'req-123');
  assert.equal(audit[0].model_used, 'gemini-3.8-flash-lite');

  assert.equal(validateTriageOutput('{"category":"invalid"}'), null);
});

test('ocr-catalog uses gemini-3.8-flash-lite first and validates schema/confidence', () => {
  assert.equal(ocrHandler.DEFAULT_WORKER_OCR_CHAIN[0], 'gemini-3.8-flash-lite');
  assert.ok(ocrHandler.DEFAULT_WORKER_OCR_CHAIN.includes('gemini-3.8-flash'));

  const good = ocrHandler.validateOcrPayload(
    JSON.stringify({
      items: [
        { name: 'X-Burger', category: 'Lanches', price: 24.9, description: '' },
        { name: 'Suco Laranja', category: 'Bebidas', price: 9.5, description: '300ml' },
      ],
    })
  );
  assert.equal(good.valid, true);
  assert.equal(good.items.length, 2);
  assert.equal(good.confidence, 1);
  assert.equal(good.droppedCount, 0);

  const partial = ocrHandler.validateOcrPayload(
    JSON.stringify({
      items: [
        { name: '', price: 10 },
        { name: 'Item sem preço', price: 0 },
      ],
    })
  );
  assert.equal(partial.droppedCount, 1);
  assert.ok(partial.confidence < 0.7);
});
