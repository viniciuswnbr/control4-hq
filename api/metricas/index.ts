import { parseJsonBody } from '../livro/_shared.js';
import { getMetricsSupabase, isDashboardAuthorized } from './_auth.js';
import {
  fetchClarityInsights,
  getClarityToken,
  getTodayBrtDate,
  type DeviceMetric,
  type NormalizedClaritySnapshot,
  type SiteSlug,
  type TopPageMetric,
} from './_clarity.js';
import { fetchGa4FunnelMetrics } from './_ga4.js';

const SITES: SiteSlug[] = ['control4', 'cotocopositivo'];

interface SnapshotRow {
  id: string;
  site_slug: SiteSlug;
  snapshot_date: string;
  num_of_days: number;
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
  manual_refresh_at: string | null;
  collected_at: string;
}

function setNoCache(res: any) {
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, max-age=0'
  );
}

function subtractDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function isSameBrtDay(isoTimestamp: string | null, todayBrt: string): boolean {
  if (!isoTimestamp) return false;
  const ts = new Date(isoTimestamp);
  if (Number.isNaN(ts.getTime())) return false;
  const brt = new Date(ts.getTime() - 3 * 60 * 60 * 1000);
  return brt.toISOString().slice(0, 10) === todayBrt;
}

function aggregateSnapshots(
  site: SiteSlug,
  rows: SnapshotRow[]
): Omit<NormalizedClaritySnapshot, 'num_of_days' | 'source'> & {
  days_available: number;
  last_collected_at: string | null;
} {
  if (rows.length === 0) {
    return {
      site_slug: site,
      snapshot_date: getTodayBrtDate(),
      sessions: 0,
      distinct_users: 0,
      pages_per_session: 0,
      avg_scroll_depth: 0,
      avg_active_time_sec: 0,
      avg_total_time_sec: 0,
      dead_clicks: 0,
      rage_clicks: 0,
      quick_backs: 0,
      top_pages: [],
      devices: [],
      days_available: 0,
      last_collected_at: null,
    };
  }

  let sessions = 0;
  let distinctUsers = 0;
  let ppsWeighted = 0;
  let scrollWeighted = 0;
  let activeWeighted = 0;
  let totalWeighted = 0;
  let weightSum = 0;
  let deadClicks = 0;
  let rageClicks = 0;
  let quickBacks = 0;
  let lastCollectedAt: string | null = null;

  const pageAgg = new Map<
    string,
    {
      url: string;
      sessions: number;
      quick_backs: number;
      dead_clicks: number;
      rage_clicks: number;
      scrollWeighted: number;
      activeWeighted: number;
      weight: number;
    }
  >();
  const deviceAgg = new Map<string, DeviceMetric>();

  for (const row of rows) {
    const s = Number(row.sessions || 0);
    const w = s > 0 ? s : 1;
    sessions += s;
    distinctUsers += Number(row.distinct_users || 0);
    ppsWeighted += Number(row.pages_per_session || 0) * w;
    scrollWeighted += Number(row.avg_scroll_depth || 0) * w;
    activeWeighted += Number(row.avg_active_time_sec || 0) * w;
    totalWeighted += Number(row.avg_total_time_sec || 0) * w;
    weightSum += w;
    deadClicks += Number(row.dead_clicks || 0);
    rageClicks += Number(row.rage_clicks || 0);
    quickBacks += Number(row.quick_backs || 0);

    if (
      !lastCollectedAt ||
      new Date(row.collected_at) > new Date(lastCollectedAt)
    ) {
      lastCollectedAt = row.collected_at;
    }

    const pages = Array.isArray(row.top_pages) ? row.top_pages : [];
    for (const p of pages) {
      const pw = p.sessions > 0 ? p.sessions : 1;
      const cur = pageAgg.get(p.url) || {
        url: p.url,
        sessions: 0,
        quick_backs: 0,
        dead_clicks: 0,
        rage_clicks: 0,
        scrollWeighted: 0,
        activeWeighted: 0,
        weight: 0,
      };
      cur.sessions += Number(p.sessions || 0);
      cur.quick_backs += Number(p.quick_backs || 0);
      cur.dead_clicks += Number(p.dead_clicks || 0);
      cur.rage_clicks += Number(p.rage_clicks || 0);
      cur.scrollWeighted += Number(p.avg_scroll_depth || 0) * pw;
      cur.activeWeighted += Number(p.avg_active_time_sec || 0) * pw;
      cur.weight += pw;
      pageAgg.set(p.url, cur);
    }

    const devs = Array.isArray(row.devices) ? row.devices : [];
    for (const d of devs) {
      const cur = deviceAgg.get(d.device) || {
        device: d.device,
        sessions: 0,
        quick_backs: 0,
        dead_clicks: 0,
        rage_clicks: 0,
      };
      cur.sessions += Number(d.sessions || 0);
      cur.quick_backs += Number(d.quick_backs || 0);
      cur.dead_clicks += Number(d.dead_clicks || 0);
      cur.rage_clicks += Number(d.rage_clicks || 0);
      deviceAgg.set(d.device, cur);
    }
  }

  const topPages: TopPageMetric[] = Array.from(pageAgg.values())
    .map((p) => ({
      url: p.url,
      sessions: p.sessions,
      quick_backs: p.quick_backs,
      dead_clicks: p.dead_clicks,
      rage_clicks: p.rage_clicks,
      avg_scroll_depth:
        p.weight > 0
          ? Math.round((p.scrollWeighted / p.weight) * 10) / 10
          : 0,
      avg_active_time_sec:
        p.weight > 0
          ? Math.round((p.activeWeighted / p.weight) * 10) / 10
          : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 25);

  const devices: DeviceMetric[] = Array.from(deviceAgg.values()).sort(
    (a, b) => b.sessions - a.sessions
  );

  return {
    site_slug: site,
    snapshot_date: rows[0].snapshot_date,
    sessions,
    distinct_users: distinctUsers,
    pages_per_session:
      weightSum > 0 ? Math.round((ppsWeighted / weightSum) * 100) / 100 : 0,
    avg_scroll_depth:
      weightSum > 0 ? Math.round((scrollWeighted / weightSum) * 10) / 10 : 0,
    avg_active_time_sec:
      weightSum > 0 ? Math.round((activeWeighted / weightSum) * 10) / 10 : 0,
    avg_total_time_sec:
      weightSum > 0 ? Math.round((totalWeighted / weightSum) * 10) / 10 : 0,
    dead_clicks: deadClicks,
    rage_clicks: rageClicks,
    quick_backs: quickBacks,
    top_pages: topPages,
    devices,
    days_available: rows.length,
    last_collected_at: lastCollectedAt,
  };
}

export default async function handler(req: any, res: any) {
  setNoCache(res);

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const auth = isDashboardAuthorized(req);
  if (!auth.ok) {
    res.status(auth.status).json({
      error: auth.error,
      requiresSetup: Boolean(auth.requiresSetup),
    });
    return;
  }

  const { client: supabase, error: sbError } = getMetricsSupabase();
  if (!supabase) {
    res.status(503).json({ error: sbError });
    return;
  }

  const todayBrt = getTodayBrtDate();

  if (req.method === 'GET') {
    const rawPeriod = String(req.query?.period || '3d').trim();
    const period = rawPeriod === '7d' || rawPeriod === '30d' ? rawPeriod : '3d';

    const sitePayloads: Record<string, Record<string, unknown>> = {};
    const ga4Promise = Promise.all(
      SITES.map((site) => fetchGa4FunnelMetrics(site, period))
    );

    for (const site of SITES) {
      const tokenConfigured = Boolean(getClarityToken(site));

      // Buscar início do histórico diário e última atualização manual
      const [{ data: earliestRow }, { data: manualRow }] = await Promise.all([
        supabase
          .from('hq_metrics_snapshots')
          .select('snapshot_date')
          .eq('site_slug', site)
          .eq('num_of_days', 1)
          .order('snapshot_date', { ascending: true })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('hq_metrics_snapshots')
          .select('manual_refresh_at')
          .eq('site_slug', site)
          .not('manual_refresh_at', 'is', null)
          .order('manual_refresh_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const historySince = earliestRow?.snapshot_date || null;
      const manualRefreshUsedToday = isSameBrtDay(
        manualRow?.manual_refresh_at || null,
        todayBrt
      );

      if (period === '3d') {
        // Ler cache de 3 dias de hoje no Supabase antes de chamar Clarity
        const { data: cachedToday } = await supabase
          .from('hq_metrics_snapshots')
          .select('*')
          .eq('site_slug', site)
          .eq('num_of_days', 3)
          .eq('snapshot_date', todayBrt)
          .maybeSingle();

        if (cachedToday) {
          const row = cachedToday as SnapshotRow;
          sitePayloads[site] = {
            ...row,
            token_configured: tokenConfigured,
            history_since: historySince,
            days_available: 3,
            manual_refresh_used_today: manualRefreshUsedToday,
            last_collected_at: row.collected_at,
            cache_hit: true,
            warning: null,
          };
          continue;
        }

        // Ainda não há cache 3d hoje: buscar 1x no Clarity (ou fallback se 429/sem token)
        const liveResult = await fetchClarityInsights(site, 3, 'live_3d_cache');
        if (liveResult.ok && liveResult.snapshot) {
          const { data: saved } = await supabase
            .from('hq_metrics_snapshots')
            .upsert(
              {
                ...liveResult.snapshot,
                collected_at: new Date().toISOString(),
              },
              { onConflict: 'site_slug,snapshot_date,num_of_days' }
            )
            .select('*')
            .single();

          const row = (saved || liveResult.snapshot) as SnapshotRow;
          sitePayloads[site] = {
            ...row,
            token_configured: tokenConfigured,
            history_since: historySince,
            days_available: 3,
            manual_refresh_used_today: manualRefreshUsedToday,
            last_collected_at: row.collected_at || new Date().toISOString(),
            cache_hit: false,
            warning: null,
          };
          continue;
        }

        // Fallback: último snapshot salvo (3d ou 1d) sem retry loop
        const { data: latestFallback } = await supabase
          .from('hq_metrics_snapshots')
          .select('*')
          .eq('site_slug', site)
          .order('snapshot_date', { ascending: false })
          .order('num_of_days', { ascending: false })
          .limit(1)
          .maybeSingle();

        const fallbackRow = latestFallback as SnapshotRow | null;
        sitePayloads[site] = {
          ...(fallbackRow || {
            site_slug: site,
            snapshot_date: todayBrt,
            sessions: 0,
            distinct_users: 0,
            pages_per_session: 0,
            avg_scroll_depth: 0,
            avg_active_time_sec: 0,
            avg_total_time_sec: 0,
            dead_clicks: 0,
            rage_clicks: 0,
            quick_backs: 0,
            top_pages: [],
            devices: [],
          }),
          token_configured: tokenConfigured,
          history_since: historySince,
          days_available: fallbackRow ? fallbackRow.num_of_days : 0,
          manual_refresh_used_today: manualRefreshUsedToday,
          last_collected_at: fallbackRow?.collected_at || null,
          cache_hit: Boolean(fallbackRow),
          rate_limited: Boolean(liveResult.rateLimited),
          missing_token: Boolean(liveResult.missingToken),
          warning: liveResult.error || 'Sem snapshot disponível ainda.',
        };
      } else {
        // 7d ou 30d: exclusivamente a partir dos snapshots diários acumulados
        const daysCount = period === '7d' ? 7 : 30;
        const fromDate = subtractDays(todayBrt, daysCount - 1);

        const { data: rows, error: rowsErr } = await supabase
          .from('hq_metrics_snapshots')
          .select('*')
          .eq('site_slug', site)
          .eq('num_of_days', 1)
          .gte('snapshot_date', fromDate)
          .lte('snapshot_date', todayBrt)
          .order('snapshot_date', { ascending: false });

        if (rowsErr) {
          sitePayloads[site] = {
            site_slug: site,
            token_configured: tokenConfigured,
            history_since: historySince,
            days_available: 0,
            manual_refresh_used_today: manualRefreshUsedToday,
            warning: `Erro ao ler snapshots: ${rowsErr.message}`,
          };
          continue;
        }

        const aggregated = aggregateSnapshots(
          site,
          (rows || []) as SnapshotRow[]
        );
        sitePayloads[site] = {
          ...aggregated,
          token_configured: tokenConfigured,
          history_since: historySince,
          manual_refresh_used_today: manualRefreshUsedToday,
          warning:
            aggregated.days_available === 0
              ? 'Ainda não há snapshots diários acumulados para este período.'
              : null,
        };
      }
    }

    const ga4Results = await ga4Promise;
    SITES.forEach((site, idx) => {
      if (sitePayloads[site]) {
        sitePayloads[site].ga4 = ga4Results[idx];
      }
    });

    res.status(200).json({
      ok: true,
      period,
      today_brt: todayBrt,
      sites: sitePayloads,
    });
    return;
  }

  if (req.method === 'POST') {
    const body = parseJsonBody<{ site?: string }>(req);
    const requestedSite = String(body.site || 'all').trim();
    const targetSites: SiteSlug[] =
      requestedSite === 'control4' || requestedSite === 'cotocopositivo'
        ? [requestedSite]
        : SITES;

    const results: Record<string, unknown> = {};

    for (const site of targetSites) {
      const { data: manualRow } = await supabase
        .from('hq_metrics_snapshots')
        .select('manual_refresh_at')
        .eq('site_slug', site)
        .not('manual_refresh_at', 'is', null)
        .order('manual_refresh_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (isSameBrtDay(manualRow?.manual_refresh_at || null, todayBrt)) {
        results[site] = {
          ok: false,
          status: 429,
          error:
            'Atualização manual já usada hoje para este projeto (limite: 1x/dia).',
        };
        continue;
      }

      const [res1d, res3d] = await Promise.all([
        fetchClarityInsights(site, 1, 'manual_refresh'),
        fetchClarityInsights(site, 3, 'manual_refresh'),
      ]);

      const nowIso = new Date().toISOString();

      if (res1d.ok && res1d.snapshot) {
        await supabase.from('hq_metrics_snapshots').upsert(
          {
            ...res1d.snapshot,
            manual_refresh_at: nowIso,
            collected_at: nowIso,
          },
          { onConflict: 'site_slug,snapshot_date,num_of_days' }
        );
      }

      if (res3d.ok && res3d.snapshot) {
        await supabase.from('hq_metrics_snapshots').upsert(
          {
            ...res3d.snapshot,
            manual_refresh_at: nowIso,
            collected_at: nowIso,
          },
          { onConflict: 'site_slug,snapshot_date,num_of_days' }
        );
      }

      if (!res1d.ok && !res3d.ok) {
        results[site] = {
          ok: false,
          status: res3d.status,
          rateLimited: Boolean(res3d.rateLimited || res1d.rateLimited),
          missingToken: Boolean(res3d.missingToken || res1d.missingToken),
          error: res3d.error || res1d.error,
        };
      } else {
        results[site] = {
          ok: true,
          status: 200,
          collected_at: nowIso,
        };
      }
    }

    res.status(200).json({ ok: true, results });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
