import { getMetricsSupabase, isCollectorAuthorized } from './_auth.js';
import {
  fetchClarityInsights,
  getTodayBrtDate,
  type SiteSlug,
} from './_clarity.js';

const SITES: SiteSlug[] = ['control4', 'cotocopositivo'];

export default async function handler(req: any, res: any) {
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, max-age=0'
  );

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const auth = isCollectorAuthorized(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const { client: supabase, error: sbError } = getMetricsSupabase();
  if (!supabase) {
    res.status(503).json({ error: sbError });
    return;
  }

  const todayBrt = getTodayBrtDate();
  const force = String(req.query?.force || '') === '1';
  const results: Record<string, unknown> = {};

  for (const site of SITES) {
    if (!force) {
      const { data: existing } = await supabase
        .from('hq_metrics_snapshots')
        .select('id, collected_at')
        .eq('site_slug', site)
        .eq('snapshot_date', todayBrt)
        .eq('num_of_days', 1)
        .maybeSingle();

      if (existing) {
        results[site] = {
          ok: true,
          skipped: true,
          reason: 'already_collected_today',
          collected_at: existing.collected_at,
        };
        continue;
      }
    }

    const fetchRes = await fetchClarityInsights(site, 1, 'daily_cron');
    if (!fetchRes.ok || !fetchRes.snapshot) {
      results[site] = {
        ok: false,
        status: fetchRes.status,
        rateLimited: Boolean(fetchRes.rateLimited),
        missingToken: Boolean(fetchRes.missingToken),
        error: fetchRes.error,
      };
      continue;
    }

    const nowIso = new Date().toISOString();
    const { error: upsertErr } = await supabase
      .from('hq_metrics_snapshots')
      .upsert(
        {
          ...fetchRes.snapshot,
          collected_at: nowIso,
        },
        { onConflict: 'site_slug,snapshot_date,num_of_days' }
      );

    if (upsertErr) {
      results[site] = {
        ok: false,
        status: 500,
        error: `Erro ao salvar snapshot no Supabase: ${upsertErr.message}`,
      };
      continue;
    }

    results[site] = {
      ok: true,
      skipped: false,
      snapshot_date: todayBrt,
      sessions: fetchRes.snapshot.sessions,
      quick_backs: fetchRes.snapshot.quick_backs,
      collected_at: nowIso,
    };
  }

  res.status(200).json({
    ok: true,
    snapshot_date: todayBrt,
    results,
  });
}
