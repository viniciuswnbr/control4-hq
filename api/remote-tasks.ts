import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://eyinimyrycqaafupkaaa.supabase.co';
const SUPABASE_SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';

const ALLOWED_REPOS = new Set([
  '_orchestrator',
  'ct4',
  'control4-hq',
  'loja-vr',
  'cotocopositivo',
]);

const ALLOWED_COMMANDS = new Set([
  'check_workspace',
  'git_status',
  'sentinel_audit',
  'build_estamparia',
  'check_serverless',
]);

const KILL_SWITCH_SLUG = 'copilot-remote-kill-switch';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getWatcherSecret(): string {
  return String(process.env.HQ_WATCHER_TOKEN || process.env.HQ_BRIDGE_TOKEN || '').trim();
}

function verifyAuth(req: any): { ok: boolean; status: number; error?: string } {
  const expected = getWatcherSecret();
  if (!expected) {
    return { ok: false, status: 503, error: 'HQ_WATCHER_TOKEN não configurado.' };
  }
  const authHeader = String(req.headers?.authorization || '');
  const provided = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : String(req.headers?.['x-watcher-token'] || '').trim();
  if (!provided || !safeEqual(provided, expected)) {
    return { ok: false, status: 401, error: 'Não autorizado.' };
  }
  return { ok: true, status: 200 };
}

function signTask(secret: string, fields: {
  title: string;
  scope: string;
  repo: string;
  command_key: string;
  expires_at: string;
  approved_by_shev: boolean;
}): string {
  const canonical = JSON.stringify([
    fields.title,
    fields.scope,
    fields.repo,
    fields.command_key,
    fields.expires_at,
    fields.approved_by_shev,
  ]);
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

function getSupabase() {
  if (!SUPABASE_SERVICE_KEY) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY ausente.');
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function isKillSwitchActive(supabase: ReturnType<typeof getSupabase>): Promise<boolean> {
  const { data } = await supabase
    .from('hq_shared_docs')
    .select('content')
    .eq('slug', KILL_SWITCH_SLUG)
    .maybeSingle();
  return String(data?.content || '').trim().toUpperCase() === 'ON';
}

export default async function handler(req: any, res: any) {
  const auth = verifyAuth(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error });
  }

  let supabase: ReturnType<typeof getSupabase>;
  try {
    supabase = getSupabase();
  } catch (err: any) {
    return res.status(503).json({ error: err?.message || 'Supabase não configurado.' });
  }

  const secret = getWatcherSecret();

  if (req.method === 'GET') {
    const [tasksRes, killActive] = await Promise.all([
      supabase
        .from('hq_remote_tasks')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      isKillSwitchActive(supabase),
    ]);
    if (tasksRes.error) {
      return res.status(500).json({ error: tasksRes.error.message });
    }
    return res.status(200).json({
      ok: true,
      kill_switch: killActive,
      tasks: tasksRes.data || [],
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const action = String(req.query?.action || body.action || 'enqueue').trim();

  if (action === 'kill_switch') {
    const active = body.active === true;
    const { error } = await supabase.from('hq_shared_docs').upsert(
      {
        slug: KILL_SWITCH_SLUG,
        title: 'Kill Switch Fila Remota Copilot',
        content: active ? 'ON' : 'OFF',
        updated_by: 'remote-tasks-api',
      },
      { onConflict: 'slug' }
    );
    if (error) return res.status(500).json({ error: error.message });

    if (active) {
      await supabase
        .from('hq_remote_tasks')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('status', 'pending');
    }
    return res.status(200).json({ ok: true, kill_switch: active });
  }

  if (action === 'enqueue') {
    const title = String(body.title || '').trim().slice(0, 140);
    const scope = String(body.scope || '').trim().slice(0, 500);
    const repo = String(body.repo || '').trim();
    const commandKey = String(body.command_key || '').trim();
    const riskLevel = ['low', 'medium', 'high'].includes(body.risk_level)
      ? body.risk_level
      : 'low';
    const approvedByShev = body.approved_by_shev === true;
    const requiresExplicitSendApproval = body.requires_explicit_send_approval === true;
    const approvalNote = String(body.approval_note || '').trim().slice(0, 240);
    const expiresInMin = Math.min(1440, Math.max(5, parseInt(body.expires_in_minutes, 10) || 60));

    if (!approvedByShev) {
      return res.status(400).json({ error: 'Aprovação explícita do Shev é obrigatória.' });
    }
    if (!title || !scope) {
      return res.status(400).json({ error: 'title e scope são obrigatórios.' });
    }
    if (!ALLOWED_REPOS.has(repo)) {
      return res.status(400).json({ error: 'repo fora da allowlist.' });
    }
    if (!ALLOWED_COMMANDS.has(commandKey)) {
      return res.status(400).json({ error: 'command_key fora da allowlist.' });
    }
    if (await isKillSwitchActive(supabase)) {
      return res.status(423).json({ error: 'Kill switch ativo: fila remota bloqueada.' });
    }

    const expiresAt = new Date(Date.now() + expiresInMin * 60 * 1000).toISOString();
    const signature = signTask(secret, {
      title,
      scope,
      repo,
      command_key: commandKey,
      expires_at: expiresAt,
      approved_by_shev: approvedByShev,
    });

    const { data, error } = await supabase
      .from('hq_remote_tasks')
      .insert({
        title,
        scope,
        repo,
        command_key: commandKey,
        risk_level: riskLevel,
        approved_by_shev: approvedByShev,
        approval_note: approvalNote || null,
        requires_explicit_send_approval: requiresExplicitSendApproval,
        signature,
        status: 'pending',
        expires_at: expiresAt,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true, task: data });
  }

  if (action === 'claim') {
    if (await isKillSwitchActive(supabase)) {
      return res.status(200).json({ ok: true, kill_switch: true, task: null });
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from('hq_remote_tasks')
      .update({ status: 'expired', updated_at: nowIso })
      .eq('status', 'pending')
      .lt('expires_at', nowIso);

    const { data: candidates, error } = await supabase
      .from('hq_remote_tasks')
      .select('*')
      .eq('status', 'pending')
      .eq('approved_by_shev', true)
      .gte('expires_at', nowIso)
      .order('created_at', { ascending: true })
      .limit(1);

    if (error) return res.status(500).json({ error: error.message });
    const candidate = candidates?.[0];
    if (!candidate) {
      return res.status(200).json({ ok: true, kill_switch: false, task: null });
    }

    const workerId = String(body.worker_id || 'local-pc').slice(0, 64);
    const { data: claimed, error: claimErr } = await supabase
      .from('hq_remote_tasks')
      .update({
        status: 'running',
        claimed_by: workerId,
        claimed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', candidate.id)
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    if (claimErr) return res.status(500).json({ error: claimErr.message });
    return res.status(200).json({ ok: true, kill_switch: false, task: claimed || null });
  }

  if (action === 'report') {
    const taskId = String(body.task_id || '').trim();
    const status = body.status === 'completed' ? 'completed' : 'failed';
    const exitCode = Number.isFinite(Number(body.exit_code)) ? Number(body.exit_code) : 1;
    const logSummary = String(body.log_summary || '').slice(0, 4000);
    if (!taskId) return res.status(400).json({ error: 'task_id obrigatório.' });

    const nowIso = new Date().toISOString();
    const { data, error } = await supabase
      .from('hq_remote_tasks')
      .update({
        status,
        exit_code: exitCode,
        log_summary: logSummary,
        finished_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', taskId)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true, task: data });
  }

  return res.status(400).json({ error: 'Ação inválida.' });
}
