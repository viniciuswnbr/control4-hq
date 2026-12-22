import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthCheckResult {
  ok: boolean;
  status: number;
  error?: string;
  requiresSetup?: boolean;
}

function extractToken(req: any): string {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerKey = req.headers?.['x-metrics-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  return '';
}

export function isDashboardAuthorized(req: any): AuthCheckResult {
  const validTokens = [
    process.env.HQ_METRICS_PASSWORD,
    process.env.HQ_BRIDGE_TOKEN,
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (validTokens.length === 0) {
    return {
      ok: false,
      status: 503,
      requiresSetup: true,
      error:
        'Painel protegido: configure HQ_METRICS_PASSWORD nas variáveis de ambiente da Vercel do HQ.',
    };
  }

  const token = extractToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Informe a chave de acesso do painel (/metricas).',
    };
  }

  if (!validTokens.some((expected) => expected.trim() === token)) {
    return {
      ok: false,
      status: 401,
      error: 'Chave de acesso inválida.',
    };
  }

  return { ok: true, status: 200 };
}

export function isCollectorAuthorized(req: any): AuthCheckResult {
  const validTokens = [
    process.env.CRON_SECRET,
    process.env.HQ_BRIDGE_TOKEN,
    process.env.HQ_METRICS_PASSWORD,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ].filter((t): t is string => Boolean(t && t.trim()));

  if (validTokens.length === 0) {
    return {
      ok: false,
      status: 503,
      requiresSetup: true,
      error: 'Nenhum segredo de coleta configurado no servidor.',
    };
  }

  const token = extractToken(req);
  if (!token || !validTokens.some((expected) => expected.trim() === token)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized',
    };
  }

  return { ok: true, status: 200 };
}

export function getMetricsSupabase(): {
  client: SupabaseClient | null;
  error?: string;
} {
  const url =
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    'https://eyinimyrycqaafupkaaa.supabase.co';
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

  if (!serviceKey || !serviceKey.trim()) {
    return {
      client: null,
      error:
        'SUPABASE_SERVICE_ROLE_KEY não configurada no servidor para leitura/gravação de hq_metrics_snapshots.',
    };
  }

  return {
    client: createClient(url, serviceKey.trim(), {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}
