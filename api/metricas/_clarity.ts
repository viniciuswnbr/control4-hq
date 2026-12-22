export type SiteSlug = 'control4' | 'cotocopositivo';

export interface TopPageMetric {
  url: string;
  sessions: number;
  quick_backs: number;
  dead_clicks: number;
  rage_clicks: number;
  avg_scroll_depth: number;
  avg_active_time_sec: number;
}

export interface DeviceMetric {
  device: string;
  sessions: number;
  quick_backs: number;
  dead_clicks: number;
  rage_clicks: number;
}

export interface NormalizedClaritySnapshot {
  site_slug: SiteSlug;
  snapshot_date: string;
  num_of_days: 1 | 2 | 3;
  source: string;
  sessions: number;
  distinct_users: number;
  pages_per_session: number;
  avg_scroll_depth: number;
  avg_active_time_sec: number;
  avg_total_time_sec: number;
  dead_clicks: number;
  rage_clicks: number;
  quick_backs: number;
  top_pages: TopPageMetric[];
  devices: DeviceMetric[];
  raw_metrics?: unknown;
}

export interface ClarityFetchResult {
  ok: boolean;
  status: number;
  rateLimited?: boolean;
  missingToken?: boolean;
  error?: string;
  snapshot?: NormalizedClaritySnapshot;
}

const CLARITY_ENDPOINT =
  'https://www.clarity.ms/export-data/api/v1/project-live-insights';

export function getTodayBrtDate(): string {
  const now = new Date();
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return brt.toISOString().slice(0, 10);
}

export function getClarityToken(site: SiteSlug): string | null {
  const raw =
    site === 'control4'
      ? process.env.CLARITY_TOKEN_CONTROL4
      : process.env.CLARITY_TOKEN_COTOCO;
  const trimmed = String(raw || '').trim();
  return trimmed ? trimmed : null;
}

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeUrl(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '/';
  try {
    const u = new URL(str);
    return u.pathname || '/';
  } catch {
    return str;
  }
}

export function parseClarityResponse(
  site: SiteSlug,
  numOfDays: 1 | 2 | 3,
  snapshotDate: string,
  source: string,
  payload: unknown
): NormalizedClaritySnapshot {
  const metrics = Array.isArray(payload) ? payload : [];

  const pageMap = new Map<
    string,
    {
      url: string;
      sessions: number;
      quick_backs: number;
      dead_clicks: number;
      rage_clicks: number;
      scrollWeighted: number;
      scrollWeight: number;
      activeWeighted: number;
      activeWeight: number;
    }
  >();

  const deviceMap = new Map<string, DeviceMetric>();

  const getPage = (url: string) => {
    let entry = pageMap.get(url);
    if (!entry) {
      entry = {
        url,
        sessions: 0,
        quick_backs: 0,
        dead_clicks: 0,
        rage_clicks: 0,
        scrollWeighted: 0,
        scrollWeight: 0,
        activeWeighted: 0,
        activeWeight: 0,
      };
      pageMap.set(url, entry);
    }
    return entry;
  };

  const getDevice = (device: string) => {
    let entry = deviceMap.get(device);
    if (!entry) {
      entry = {
        device,
        sessions: 0,
        quick_backs: 0,
        dead_clicks: 0,
        rage_clicks: 0,
      };
      deviceMap.set(device, entry);
    }
    return entry;
  };

  let totalSessions = 0;
  let totalUsers = 0;
  let pagesPerSessionWeighted = 0;
  let pagesPerSessionWeight = 0;
  let scrollWeighted = 0;
  let scrollWeight = 0;
  let activeTimeWeighted = 0;
  let totalTimeWeighted = 0;
  let timeWeight = 0;
  let deadClicks = 0;
  let rageClicks = 0;
  let quickBacks = 0;

  for (const block of metrics) {
    if (!block || typeof block !== 'object') continue;
    const metricName = String(
      (block as Record<string, unknown>).metricName || ''
    ).toLowerCase();
    const info = Array.isArray((block as Record<string, unknown>).information)
      ? ((block as Record<string, unknown>).information as Array<
          Record<string, unknown>
        >)
      : [];

    for (const row of info) {
      const url = normalizeUrl(row.Url ?? row.URL ?? row.url);
      const device = String(row.Device ?? row.device ?? 'Desconhecido').trim();
      const page = getPage(url);
      const dev = getDevice(device);

      if (metricName === 'traffic') {
        const sess = toNumber(
          row.totalSessionCount ?? row.sessionsCount ?? row.TotalSessionCount
        );
        const users = toNumber(
          row.distinctUserCount ??
            row.distantUserCount ??
            row.DistinctUserCount
        );
        const pps = toNumber(
          row.pagesPerSessionPercentage ??
            row.pagesPerSession ??
            row.PagesPerSession
        );
        totalSessions += sess;
        totalUsers += users;
        if (pps > 0) {
          const w = sess > 0 ? sess : 1;
          pagesPerSessionWeighted += pps * w;
          pagesPerSessionWeight += w;
        }
        page.sessions += sess;
        dev.sessions += sess;
      } else if (metricName === 'scrolldepth') {
        const depth = toNumber(row.averageScrollDepth ?? row.AverageScrollDepth);
        const w = page.sessions > 0 ? page.sessions : 1;
        scrollWeighted += depth * w;
        scrollWeight += w;
        page.scrollWeighted += depth * w;
        page.scrollWeight += w;
      } else if (metricName === 'engagementtime') {
        const active = toNumber(row.activeTime ?? row.ActiveTime);
        const total = toNumber(row.totalTime ?? row.TotalTime);
        const w = page.sessions > 0 ? page.sessions : 1;
        activeTimeWeighted += active * w;
        totalTimeWeighted += total * w;
        timeWeight += w;
        page.activeWeighted += active * w;
        page.activeWeight += w;
      } else if (metricName.includes('deadclick')) {
        const count = toNumber(
          row.subTotal ?? row.sessionsCount ?? row.DeadClickCount
        );
        deadClicks += count;
        page.dead_clicks += count;
        dev.dead_clicks += count;
      } else if (metricName.includes('rageclick')) {
        const count = toNumber(
          row.subTotal ?? row.sessionsCount ?? row.RageClickCount
        );
        rageClicks += count;
        page.rage_clicks += count;
        dev.rage_clicks += count;
      } else if (metricName.includes('quickback')) {
        const count = toNumber(
          row.subTotal ?? row.sessionsCount ?? row.QuickbackClick
        );
        quickBacks += count;
        page.quick_backs += count;
        dev.quick_backs += count;
      }
    }
  }

  const topPages: TopPageMetric[] = Array.from(pageMap.values())
    .map((p) => ({
      url: p.url,
      sessions: Math.round(p.sessions),
      quick_backs: Math.round(p.quick_backs),
      dead_clicks: Math.round(p.dead_clicks),
      rage_clicks: Math.round(p.rage_clicks),
      avg_scroll_depth:
        p.scrollWeight > 0
          ? Math.round((p.scrollWeighted / p.scrollWeight) * 10) / 10
          : 0,
      avg_active_time_sec:
        p.activeWeight > 0
          ? Math.round((p.activeWeighted / p.activeWeight) * 10) / 10
          : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 25);

  const devices: DeviceMetric[] = Array.from(deviceMap.values())
    .map((d) => ({
      device: d.device,
      sessions: Math.round(d.sessions),
      quick_backs: Math.round(d.quick_backs),
      dead_clicks: Math.round(d.dead_clicks),
      rage_clicks: Math.round(d.rage_clicks),
    }))
    .sort((a, b) => b.sessions - a.sessions);

  return {
    site_slug: site,
    snapshot_date: snapshotDate,
    num_of_days: numOfDays,
    source,
    sessions: Math.round(totalSessions),
    distinct_users: Math.round(totalUsers),
    pages_per_session:
      pagesPerSessionWeight > 0
        ? Math.round((pagesPerSessionWeighted / pagesPerSessionWeight) * 100) /
          100
        : 0,
    avg_scroll_depth:
      scrollWeight > 0
        ? Math.round((scrollWeighted / scrollWeight) * 10) / 10
        : 0,
    avg_active_time_sec:
      timeWeight > 0
        ? Math.round((activeTimeWeighted / timeWeight) * 10) / 10
        : 0,
    avg_total_time_sec:
      timeWeight > 0
        ? Math.round((totalTimeWeighted / timeWeight) * 10) / 10
        : 0,
    dead_clicks: Math.round(deadClicks),
    rage_clicks: Math.round(rageClicks),
    quick_backs: Math.round(quickBacks),
    top_pages: topPages,
    devices,
  };
}

export async function fetchClarityInsights(
  site: SiteSlug,
  numOfDays: 1 | 2 | 3,
  source: string
): Promise<ClarityFetchResult> {
  const token = getClarityToken(site);
  if (!token) {
    const envName =
      site === 'control4' ? 'CLARITY_TOKEN_CONTROL4' : 'CLARITY_TOKEN_COTOCO';
    return {
      ok: false,
      status: 200,
      missingToken: true,
      error: `Token ${envName} não configurado na Vercel do HQ.`,
    };
  }

  const url = `${CLARITY_ENDPOINT}?numOfDays=${numOfDays}&dimension1=URL&dimension2=Device`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (response.status === 429) {
      return {
        ok: false,
        status: 429,
        rateLimited: true,
        error:
          'Limite diário da API do Clarity atingido (HTTP 429). Exibindo último snapshot salvo.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `Clarity API retornou HTTP ${response.status}.`,
      };
    }

    const payload = await response.json();
    const snapshot = parseClarityResponse(
      site,
      numOfDays,
      getTodayBrtDate(),
      source,
      payload
    );
    return {
      ok: true,
      status: 200,
      snapshot,
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erro ao consultar API do Clarity.';
    return {
      ok: false,
      status: 500,
      error: msg,
    };
  } finally {
    clearTimeout(timeout);
  }
}
