import { createSign } from 'node:crypto';
import type { SiteSlug } from './_clarity.js';

export type PeriodKey = '3d' | '7d' | '30d';

export interface Ga4FunnelPageMetric {
  page: string;
  sessions: number;
  cta_clicks: number;
  sessions_with_cta: number;
  dropoff_rate: number;
}

export interface Ga4DestinationMetric {
  destination: string;
  clicks: number;
}

export interface Ga4SitePayload {
  configured: boolean;
  missing_config?: boolean;
  property_id_configured: boolean;
  service_account_configured: boolean;
  total_sessions: number;
  total_cta_clicks: number;
  sessions_with_cta: number;
  funnel_dropoff_rate: number;
  pages: Ga4FunnelPageMetric[];
  top_destinations: Ga4DestinationMetric[];
  fetched_at: string | null;
  cache_hit: boolean;
  warning: string | null;
}

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
}

interface TokenCache {
  accessToken: string;
  expiresAtMs: number;
}

interface ReportCacheEntry {
  payload: Ga4SitePayload;
  expiresAtMs: number;
}

const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GA4_CACHE_TTL_MS = 15 * 60 * 1000;

let cachedOAuthToken: TokenCache | null = null;
const reportCache = new Map<string, ReportCacheEntry>();

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function getGa4PropertyId(site: SiteSlug): string {
  const raw =
    site === 'control4'
      ? process.env.GA4_PROPERTY_ID_CONTROL4
      : process.env.GA4_PROPERTY_ID_COTOCO;
  return String(raw || '').trim().replace(/^properties\//, '');
}

function parseServiceAccount(): ServiceAccountCreds | null {
  const raw = String(process.env.GA4_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCreds>;
    if (!parsed.client_email || !parsed.private_key) return null;
    return {
      client_email: String(parsed.client_email).trim(),
      private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
    };
  } catch {
    return null;
  }
}

async function getGoogleAccessToken(
  creds: ServiceAccountCreds
): Promise<{ token: string | null; error?: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cachedOAuthToken &&
    cachedOAuthToken.expiresAtMs > Date.now() + 60_000
  ) {
    return { token: cachedOAuthToken.accessToken };
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: GA4_SCOPE,
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const unsignedJwt = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    return {
      token: null,
      error: `Falha OAuth2 Google (${resp.status}): ${errText.slice(0, 180)}`,
    };
  }

  const json = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    return { token: null, error: 'Resposta OAuth2 sem access_token.' };
  }

  cachedOAuthToken = {
    accessToken: json.access_token,
    expiresAtMs: Date.now() + (Number(json.expires_in || 3600) * 1000),
  };
  return { token: json.access_token };
}

function getStartDateForPeriod(period: PeriodKey): string {
  if (period === '3d') return '2daysAgo';
  if (period === '7d') return '6daysAgo';
  return '29daysAgo';
}

interface Ga4RunReportResponse {
  rows?: Array<{
    dimensionValues?: Array<{ value?: string }>;
    metricValues?: Array<{ value?: string }>;
  }>;
  error?: { message?: string };
}

async function runGa4Report(
  propertyId: string,
  accessToken: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; data?: Ga4RunReportResponse; error?: string }> {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(
    propertyId
  )}:runReport`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const json = (await resp.json().catch(() => ({}))) as Ga4RunReportResponse;
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: json.error?.message || `GA4 Data API HTTP ${resp.status}`,
    };
  }
  return { ok: true, status: 200, data: json };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function computeDropoff(sessions: number, sessionsWithCta: number): number {
  if (sessions <= 0) return 0;
  const effectiveCta = Math.min(sessions, Math.max(0, sessionsWithCta));
  return round1(((sessions - effectiveCta) / sessions) * 100);
}

/**
 * Busca sessões e eventos `cta_click` via GA4 Data API para calcular
 * a taxa de desistência de funil por página e os principais destinos.
 */
export async function fetchGa4FunnelMetrics(
  site: SiteSlug,
  period: PeriodKey
): Promise<Ga4SitePayload> {
  const propertyId = getGa4PropertyId(site);
  const creds = parseServiceAccount();
  const propertyEnvName =
    site === 'control4' ? 'GA4_PROPERTY_ID_CONTROL4' : 'GA4_PROPERTY_ID_COTOCO';

  if (!creds || !propertyId) {
    const missing: string[] = [];
    if (!creds) missing.push('GA4_SERVICE_ACCOUNT_JSON');
    if (!propertyId) missing.push(propertyEnvName);
    return {
      configured: false,
      missing_config: true,
      property_id_configured: Boolean(propertyId),
      service_account_configured: Boolean(creds),
      total_sessions: 0,
      total_cta_clicks: 0,
      sessions_with_cta: 0,
      funnel_dropoff_rate: 0,
      pages: [],
      top_destinations: [],
      fetched_at: null,
      cache_hit: false,
      warning: `GA4 Data API aguardando configuração na Vercel do HQ: ${missing.join(', ')}.`,
    };
  }

  const cacheKey = `${site}:${period}`;
  const cached = reportCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return {
      ...cached.payload,
      cache_hit: true,
    };
  }

  const authRes = await getGoogleAccessToken(creds);
  if (!authRes.token) {
    return {
      configured: true,
      property_id_configured: true,
      service_account_configured: true,
      total_sessions: 0,
      total_cta_clicks: 0,
      sessions_with_cta: 0,
      funnel_dropoff_rate: 0,
      pages: [],
      top_destinations: [],
      fetched_at: null,
      cache_hit: false,
      warning: authRes.error || 'Falha ao autenticar no Google Analytics Data API.',
    };
  }

  const dateRanges = [{ startDate: getStartDateForPeriod(period), endDate: 'today' }];
  const ctaFilter = {
    filter: {
      fieldName: 'eventName',
      stringFilter: { matchType: 'EXACT', value: 'cta_click' },
    },
  };

  const [sessionsRes, ctaPagesRes, destinationsRes] = await Promise.all([
    runGa4Report(propertyId, authRes.token, {
      dateRanges,
      dimensions: [{ name: 'pagePath' }],
      metrics: [{ name: 'sessions' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 50,
    }),
    runGa4Report(propertyId, authRes.token, {
      dateRanges,
      dimensions: [{ name: 'pagePath' }],
      metrics: [{ name: 'eventCount' }, { name: 'sessions' }],
      dimensionFilter: ctaFilter,
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 50,
    }),
    runGa4Report(propertyId, authRes.token, {
      dateRanges,
      dimensions: [{ name: 'customEvent:destination' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: ctaFilter,
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 10,
    }),
  ]);

  if (!sessionsRes.ok) {
    return {
      configured: true,
      property_id_configured: true,
      service_account_configured: true,
      total_sessions: 0,
      total_cta_clicks: 0,
      sessions_with_cta: 0,
      funnel_dropoff_rate: 0,
      pages: [],
      top_destinations: [],
      fetched_at: null,
      cache_hit: false,
      warning: `Erro GA4 Data API: ${sessionsRes.error}`,
    };
  }

  const ctaByPage = new Map<string, { clicks: number; sessionsWithCta: number }>();
  if (ctaPagesRes.ok && ctaPagesRes.data?.rows) {
    for (const row of ctaPagesRes.data.rows) {
      const page = row.dimensionValues?.[0]?.value || '/';
      const clicks = Number(row.metricValues?.[0]?.value || 0);
      const sessionsWithCta = Number(row.metricValues?.[1]?.value || 0);
      ctaByPage.set(page, { clicks, sessionsWithCta });
    }
  }

  const pages: Ga4FunnelPageMetric[] = [];
  let totalSessions = 0;
  let totalCtaClicks = 0;
  let totalSessionsWithCta = 0;

  for (const row of sessionsRes.data?.rows || []) {
    const page = row.dimensionValues?.[0]?.value || '/';
    const sessions = Number(row.metricValues?.[0]?.value || 0);
    const cta = ctaByPage.get(page) || { clicks: 0, sessionsWithCta: 0 };
    const sessionsWithCta = Math.min(sessions, cta.sessionsWithCta);

    totalSessions += sessions;
    totalCtaClicks += cta.clicks;
    totalSessionsWithCta += sessionsWithCta;

    pages.push({
      page,
      sessions,
      cta_clicks: cta.clicks,
      sessions_with_cta: sessionsWithCta,
      dropoff_rate: computeDropoff(sessions, sessionsWithCta),
    });
  }

  // Incluir páginas que tiveram cta_click mas ficaram fora do top 50 por sessões
  for (const [page, cta] of ctaByPage.entries()) {
    if (!pages.some((p) => p.page === page)) {
      totalCtaClicks += cta.clicks;
      totalSessionsWithCta += cta.sessionsWithCta;
      pages.push({
        page,
        sessions: cta.sessionsWithCta,
        cta_clicks: cta.clicks,
        sessions_with_cta: cta.sessionsWithCta,
        dropoff_rate: 0,
      });
    }
  }

  const topDestinations: Ga4DestinationMetric[] = [];
  if (destinationsRes.ok && destinationsRes.data?.rows) {
    for (const row of destinationsRes.data.rows) {
      const dest = row.dimensionValues?.[0]?.value || '(não definido)';
      const clicks = Number(row.metricValues?.[0]?.value || 0);
      if (clicks > 0) {
        topDestinations.push({ destination: dest, clicks });
      }
    }
  }

  const payload: Ga4SitePayload = {
    configured: true,
    property_id_configured: true,
    service_account_configured: true,
    total_sessions: totalSessions,
    total_cta_clicks: totalCtaClicks,
    sessions_with_cta: totalSessionsWithCta,
    funnel_dropoff_rate: computeDropoff(totalSessions, totalSessionsWithCta),
    pages: pages.slice(0, 12),
    top_destinations: topDestinations.slice(0, 8),
    fetched_at: new Date().toISOString(),
    cache_hit: false,
    warning: ctaPagesRes.ok
      ? null
      : `Sessões carregadas; falha parcial ao ler cta_click: ${ctaPagesRes.error}`,
  };

  reportCache.set(cacheKey, {
    payload,
    expiresAtMs: Date.now() + GA4_CACHE_TTL_MS,
  });

  return payload;
}
