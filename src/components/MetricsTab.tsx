import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Eye,
  Lock,
  LogOut,
  MousePointerClick,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

type PeriodKey = '3d' | '7d' | '30d';
type SiteSlug = 'control4' | 'cotocopositivo';

interface TopPageMetric {
  url: string;
  sessions: number;
  quick_backs: number;
  dead_clicks: number;
  rage_clicks: number;
  avg_scroll_depth: number;
  avg_active_time_sec: number;
}

interface DeviceMetric {
  device: string;
  sessions: number;
  quick_backs: number;
  dead_clicks: number;
  rage_clicks: number;
}

interface Ga4FunnelPageMetric {
  page: string;
  sessions: number;
  cta_clicks: number;
  sessions_with_cta: number;
  dropoff_rate: number;
}

interface Ga4DestinationMetric {
  destination: string;
  clicks: number;
}

interface Ga4SitePayload {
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

interface SiteMetricsPayload {
  site_slug: SiteSlug;
  snapshot_date?: string;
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
  ga4?: Ga4SitePayload;
  token_configured?: boolean;
  history_since?: string | null;
  days_available?: number;
  manual_refresh_used_today?: boolean;
  last_collected_at?: string | null;
  cache_hit?: boolean;
  rate_limited?: boolean;
  missing_token?: boolean;
  warning?: string | null;
}

interface MetricsApiResponse {
  ok: boolean;
  period: PeriodKey;
  today_brt: string;
  sites: Record<SiteSlug, SiteMetricsPayload>;
}

const SESSION_STORAGE_KEY = 'HQ_METRICS_ACCESS_KEY';

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m === 0) return `${rem}s`;
  return `${m}m ${rem}s`;
}

function formatDateBr(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function formatDateTimeBr(iso: string | null | undefined): string {
  if (!iso) return 'Ainda não coletado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function MetricsTab() {
  const [accessKey, setAccessKey] = useState<string>(
    () => sessionStorage.getItem(SESSION_STORAGE_KEY) || ''
  );
  const [keyInput, setKeyInput] = useState('');
  const [period, setPeriod] = useState<PeriodKey>('3d');
  const [loading, setLoading] = useState(false);
  const [refreshingSite, setRefreshingSite] = useState<SiteSlug | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [requiresSetup, setRequiresSetup] = useState(false);
  const [data, setData] = useState<MetricsApiResponse | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const fetchMetrics = useCallback(
    async (keyToUse: string, targetPeriod: PeriodKey) => {
      if (!keyToUse) return;
      setLoading(true);
      setAuthError(null);
      setActionMessage(null);
      try {
        const res = await fetch(`/api/metricas?period=${targetPeriod}`, {
          headers: {
            Authorization: `Bearer ${keyToUse}`,
          },
        });
        const json = await res.json();
        if (!res.ok) {
          setRequiresSetup(Boolean(json.requiresSetup));
          setAuthError(json.error || `Erro HTTP ${res.status}`);
          if (res.status === 401) {
            sessionStorage.removeItem(SESSION_STORAGE_KEY);
            setAccessKey('');
          }
          setData(null);
          return;
        }
        setRequiresSetup(false);
        setData(json as MetricsApiResponse);
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Falha de conexão ao carregar métricas.'
        );
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (accessKey) {
      void fetchMetrics(accessKey, period);
    }
  }, [accessKey, period, fetchMetrics]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    sessionStorage.setItem(SESSION_STORAGE_KEY, trimmed);
    setAccessKey(trimmed);
    setKeyInput('');
  };

  const handleLock = () => {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    setAccessKey('');
    setData(null);
    setAuthError(null);
  };

  const handleManualRefresh = async (site: SiteSlug) => {
    if (!accessKey) return;
    setRefreshingSite(site);
    setActionMessage(null);
    try {
      const res = await fetch('/api/metricas', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessKey}`,
        },
        body: JSON.stringify({ site }),
      });
      const json = await res.json();
      const siteRes = json?.results?.[site];
      if (!res.ok) {
        setActionMessage(json.error || `Erro HTTP ${res.status}`);
      } else if (siteRes && !siteRes.ok) {
        setActionMessage(siteRes.error || 'Não foi possível atualizar agora.');
      } else {
        setActionMessage(
          `Snapshot atualizado para ${
            site === 'control4' ? 'Control 4 Sistemas' : '@cotocopositivo'
          }.`
        );
      }
      await fetchMetrics(accessKey, period);
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : 'Erro ao atualizar.'
      );
    } finally {
      setRefreshingSite(null);
    }
  };

  if (!accessKey || (!data && authError)) {
    return (
      <div
        style={{
          maxWidth: 460,
          margin: '48px auto',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: 28,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <Lock size={20} color="#60a5fa" />
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
            Painel de Métricas Protegido
          </h2>
        </div>
        <p
          style={{
            fontSize: '0.85rem',
            color: 'var(--muted)',
            marginBottom: 18,
            lineHeight: 1.5,
          }}
        >
          Área privada do HQ para acompanhar visitas, engajamento e desistência
          da <strong>Control 4 Sistemas</strong> e do{' '}
          <strong>@cotocopositivo</strong>.
        </p>

        {authError && (
          <div
            style={{
              background: requiresSetup ? '#f59e0b1a' : '#ef44441a',
              border: `1px solid ${requiresSetup ? '#f59e0b55' : '#ef444455'}`,
              color: requiresSetup ? '#fbbf24' : '#fca5a5',
              borderRadius: 8,
              padding: '10px 12px',
              fontSize: '0.82rem',
              marginBottom: 16,
            }}
          >
            {authError}
          </div>
        )}

        <form onSubmit={handleUnlock} style={{ display: 'grid', gap: 12 }}>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Digite a chave HQ_METRICS_PASSWORD..."
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-light)',
              background: 'var(--bg)',
              color: 'var(--text)',
              fontSize: '0.9rem',
            }}
          />
          <button type="submit" className="btn" disabled={loading}>
            <ShieldCheck size={16} />
            {loading ? 'Verificando...' : 'Desbloquear Painel'}
          </button>
        </form>
      </div>
    );
  }

  const renderSiteColumn = (
    site: SiteSlug,
    title: string,
    domain: string,
    accent: string
  ) => {
    const m = data?.sites?.[site];
    if (!m) return null;

    const topBySessions = [...(m.top_pages || [])]
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 6);
    const topByQuickBack = [...(m.top_pages || [])]
      .filter((p) => p.quick_backs > 0)
      .sort((a, b) => b.quick_backs - a.quick_backs)
      .slice(0, 6);

    return (
      <section
        key={site}
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {/* Cabeçalho do Projeto */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 12,
            flexWrap: 'wrap',
            borderBottom: '1px solid var(--border)',
            paddingBottom: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: accent,
                }}
              />
              <h3 style={{ margin: 0, fontSize: '1.08rem' }}>{title}</h3>
            </div>
            <div
              style={{
                fontSize: '0.78rem',
                color: 'var(--muted)',
                marginTop: 4,
              }}
            >
              {domain} •{' '}
              {m.history_since
                ? `Histórico desde ${formatDateBr(m.history_since)}`
                : 'Sem histórico diário ainda'}
              {period !== '3d' && ` (${m.days_available || 0} dias no período)`}
            </div>
            <div
              style={{
                fontSize: '0.75rem',
                color: 'var(--muted)',
                marginTop: 2,
              }}
            >
              Última coleta: <strong>{formatDateTimeBr(m.last_collected_at)}</strong>
              {period === '3d' && m.cache_hit ? ' (cache do dia)' : ''}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={
              Boolean(m.manual_refresh_used_today) || refreshingSite === site
            }
            onClick={() => void handleManualRefresh(site)}
            title="Limite: 1 atualização manual por dia para economizar cota do Clarity"
          >
            <RefreshCw
              size={14}
              className={refreshingSite === site ? 'spin' : ''}
            />
            {refreshingSite === site
              ? 'Coletando...'
              : m.manual_refresh_used_today
              ? 'Atualizado hoje (1/1)'
              : 'Atualizar (1x/dia)'}
          </button>
        </div>

        {/* Avisos de Token / 429 / Cache */}
        {m.warning && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: m.rate_limited || m.missing_token ? '#f59e0b1a' : '#3b82f61a',
              border: `1px solid ${
                m.rate_limited || m.missing_token ? '#f59e0b44' : '#3b82f644'
              }`,
              color: m.rate_limited || m.missing_token ? '#fbbf24' : '#93c5fd',
              borderRadius: 8,
              padding: '9px 12px',
              fontSize: '0.8rem',
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>{m.warning}</span>
          </div>
        )}

        {/* Grade de KPIs */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
            gap: 10,
          }}
        >
          <KpiCard
            icon={<Eye size={14} />}
            label="Sessões"
            value={m.sessions.toLocaleString('pt-BR')}
            sub={`${m.distinct_users.toLocaleString('pt-BR')} usuários`}
          />
          <KpiCard
            icon={<BarChart3 size={14} />}
            label="Págs / Sessão"
            value={m.pages_per_session.toFixed(2)}
            sub="Profundidade"
          />
          <KpiCard
            icon={<Activity size={14} />}
            label="Rolagem Média"
            value={`${m.avg_scroll_depth.toFixed(1)}%`}
            sub="Scroll depth"
          />
          <KpiCard
            icon={<Clock size={14} />}
            label="Tempo Ativo"
            value={formatDuration(m.avg_active_time_sec)}
            sub={`Total: ${formatDuration(m.avg_total_time_sec)}`}
          />
          <KpiCard
            icon={<MousePointerClick size={14} />}
            label="Dead Clicks"
            value={m.dead_clicks.toLocaleString('pt-BR')}
            sub="Cliques sem resposta"
            warn={m.dead_clicks > 0}
          />
          <KpiCard
            icon={<AlertTriangle size={14} />}
            label="Rage Clicks"
            value={m.rage_clicks.toLocaleString('pt-BR')}
            sub="Cliques repetidos"
            warn={m.rage_clicks > 0}
          />
          <KpiCard
            icon={<LogOut size={14} />}
            label="Quick Backs"
            value={m.quick_backs.toLocaleString('pt-BR')}
            sub="Desistência rápida"
            warn={m.quick_backs > 0}
          />
        </div>

        {/* Top Páginas por Sessões */}
        <div>
          <h4
            style={{
              margin: '4px 0 8px',
              fontSize: '0.84rem',
              color: 'var(--muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            Top Páginas por Sessões
          </h4>
          {topBySessions.length === 0 ? (
            <p style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: 0 }}>
              Sem dados de páginas neste recorte.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: '0.8rem',
                }}
              >
                <thead>
                  <tr
                    style={{
                      textAlign: 'left',
                      color: 'var(--muted)',
                      borderBottom: '1px solid var(--border)',
                    }}
                  >
                    <th style={{ padding: '6px 4px' }}>Página</th>
                    <th style={{ padding: '6px 4px', textAlign: 'right' }}>
                      Sessões
                    </th>
                    <th style={{ padding: '6px 4px', textAlign: 'right' }}>
                      Scroll
                    </th>
                    <th style={{ padding: '6px 4px', textAlign: 'right' }}>
                      Quick Back
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {topBySessions.map((p) => (
                    <tr
                      key={p.url}
                      style={{ borderBottom: '1px solid #1f293766' }}
                    >
                      <td
                        style={{
                          padding: '6px 4px',
                          maxWidth: 230,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={p.url}
                      >
                        <code>{p.url}</code>
                      </td>
                      <td style={{ padding: '6px 4px', textAlign: 'right' }}>
                        <strong>{p.sessions}</strong>
                      </td>
                      <td style={{ padding: '6px 4px', textAlign: 'right' }}>
                        {p.avg_scroll_depth}%
                      </td>
                      <td
                        style={{
                          padding: '6px 4px',
                          textAlign: 'right',
                          color: p.quick_backs > 0 ? '#fbbf24' : 'var(--muted)',
                        }}
                      >
                        {p.quick_backs}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top Páginas por Quick Back */}
        <div>
          <h4
            style={{
              margin: '4px 0 8px',
              fontSize: '0.84rem',
              color: 'var(--muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            Top Páginas por Quick Back (Desistência Rápida)
          </h4>
          {topByQuickBack.length === 0 ? (
            <p style={{ fontSize: '0.8rem', color: 'var(--muted)', margin: 0 }}>
              Nenhum quick back registrado neste período.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 6 }}>
              {topByQuickBack.map((p) => (
                <div
                  key={`qb-${p.url}`}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '6px 10px',
                    fontSize: '0.8rem',
                  }}
                >
                  <code
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      maxWidth: '72%',
                    }}
                    title={p.url}
                  >
                    {p.url}
                  </code>
                  <span style={{ color: '#fbbf24', fontWeight: 600 }}>
                    {p.quick_backs} quick backs ({p.sessions} sessões)
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Funil GA4 (cta_click + Desistência de Funil) */}
        <div
          style={{
            borderTop: '1px solid var(--border)',
            paddingTop: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <h4
              style={{
                margin: 0,
                fontSize: '0.84rem',
                color: 'var(--muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              Funil GA4 (<code>cta_click</code>)
            </h4>
            {m.ga4?.configured && (
              <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                {m.ga4.cache_hit ? 'Cache 15m' : 'Ao vivo'} •{' '}
                {formatDateTimeBr(m.ga4.fetched_at)}
              </span>
            )}
          </div>

          {m.ga4?.warning && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: m.ga4.missing_config ? '#f59e0b1a' : '#3b82f61a',
                border: `1px solid ${
                  m.ga4.missing_config ? '#f59e0b44' : '#3b82f644'
                }`,
                color: m.ga4.missing_config ? '#fbbf24' : '#93c5fd',
                borderRadius: 8,
                padding: '8px 10px',
                fontSize: '0.78rem',
              }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{m.ga4.warning}</span>
            </div>
          )}

          {m.ga4?.configured && !m.ga4.missing_config && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 10,
                }}
              >
                <KpiCard
                  icon={<MousePointerClick size={14} />}
                  label="Cliques CTA (GA4)"
                  value={m.ga4.total_cta_clicks.toLocaleString('pt-BR')}
                  sub={`${m.ga4.sessions_with_cta.toLocaleString('pt-BR')} sessões com CTA`}
                />
                <KpiCard
                  icon={<LogOut size={14} />}
                  label="Desistência de Funil"
                  value={`${m.ga4.funnel_dropoff_rate.toFixed(1)}%`}
                  sub={`${m.ga4.total_sessions.toLocaleString('pt-BR')} sessões GA4`}
                  warn={m.ga4.funnel_dropoff_rate >= 85}
                />
              </div>

              {m.ga4.pages.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: '0.78rem',
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          textAlign: 'left',
                          color: 'var(--muted)',
                          borderBottom: '1px solid var(--border)',
                        }}
                      >
                        <th style={{ padding: '5px 4px' }}>Página (GA4)</th>
                        <th style={{ padding: '5px 4px', textAlign: 'right' }}>
                          Sessões
                        </th>
                        <th style={{ padding: '5px 4px', textAlign: 'right' }}>
                          CTA
                        </th>
                        <th style={{ padding: '5px 4px', textAlign: 'right' }}>
                          Desistência
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.ga4.pages.slice(0, 6).map((gp) => (
                        <tr
                          key={`ga4-${gp.page}`}
                          style={{ borderBottom: '1px solid #1f293766' }}
                        >
                          <td
                            style={{
                              padding: '5px 4px',
                              maxWidth: 210,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={gp.page}
                          >
                            <code>{gp.page}</code>
                          </td>
                          <td style={{ padding: '5px 4px', textAlign: 'right' }}>
                            {gp.sessions}
                          </td>
                          <td style={{ padding: '5px 4px', textAlign: 'right' }}>
                            <strong>{gp.cta_clicks}</strong>
                          </td>
                          <td
                            style={{
                              padding: '5px 4px',
                              textAlign: 'right',
                              color:
                                gp.dropoff_rate >= 85
                                  ? '#fbbf24'
                                  : 'var(--text)',
                            }}
                          >
                            {gp.dropoff_rate.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {m.ga4.top_destinations.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {m.ga4.top_destinations.map((dest) => (
                    <span
                      key={`dest-${dest.destination}`}
                      style={{
                        background: 'var(--bg)',
                        border: '1px solid var(--border)',
                        borderRadius: 999,
                        padding: '3px 9px',
                        fontSize: '0.72rem',
                        color: 'var(--muted)',
                      }}
                    >
                      <code>{dest.destination}</code>: <strong>{dest.clicks}</strong>
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Barra de controles */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: '14px 18px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
            Métricas: Control 4 Sistemas × @cotocopositivo
          </h2>
          <p
            style={{
              margin: '4px 0 0',
              fontSize: '0.8rem',
              color: 'var(--muted)',
            }}
          >
            Clarity (3 dias ao vivo com cache) + Snapshots diários acumulados
            (7/30 dias) + GA4 <code>cta_click</code> nos CTAs.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {(
            [
              { id: '3d', label: 'Últimos 3 dias' },
              { id: '7d', label: '7 dias (Snapshots)' },
              { id: '30d', label: '30 dias (Snapshots)' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`btn btn-sm ${period === item.id ? '' : 'btn-ghost'}`}
              onClick={() => setPeriod(item.id)}
              disabled={loading}
            >
              {item.label}
            </button>
          ))}

          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={handleLock}
            title="Bloquear painel novamente"
          >
            <Lock size={13} />
            Bloquear
          </button>
        </div>
      </div>

      {actionMessage && (
        <div
          style={{
            background: '#3b82f61a',
            border: '1px solid #3b82f644',
            color: '#93c5fd',
            borderRadius: 8,
            padding: '10px 14px',
            fontSize: '0.84rem',
          }}
        >
          {actionMessage}
        </div>
      )}

      {loading && !data ? (
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: 36,
            textAlign: 'center',
            color: 'var(--muted)',
          }}
        >
          Carregando métricas do cache/snapshots...
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))',
            gap: 18,
          }}
        >
          {renderSiteColumn(
            'control4',
            'Control 4 Sistemas',
            'control4sistemas.com.br',
            '#10b981'
          )}
          {renderSiteColumn(
            'cotocopositivo',
            '@cotocopositivo',
            'cotocopositivo.vercel.app',
            '#38bdf8'
          )}
        </div>
      )}

      {/* Nota de Funil GA4 */}
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: '14px 18px',
          fontSize: '0.8rem',
          color: 'var(--muted)',
          lineHeight: 1.5,
        }}
      >
        <strong>Cliques CTA / Checkout &amp; Desistência de Funil (GA4 Data API):</strong>{' '}
        os botões principais de ambos os sites disparam o evento GA4{' '}
        <code>cta_click</code> com os parâmetros <code>site</code>,{' '}
        <code>page</code> e <code>destination</code>. A desistência de funil
        calcula automaticamente a porcentagem de sessões GA4 na página sem
        disparo de <code>cta_click</code> (com cache em memória de 15 minutos).
      </div>
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value,
  sub,
  warn = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  warn?: boolean;
}) {
  return (
    <div
      style={{
        background: 'var(--bg)',
        border: `1px solid ${warn ? '#f59e0b44' : 'var(--border)'}`,
        borderRadius: 8,
        padding: '10px 12px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: '0.73rem',
          color: 'var(--muted)',
        }}
      >
        {icon}
        <span>{label}</span>
      </div>
      <div
        style={{
          fontSize: '1.2rem',
          fontWeight: 700,
          marginTop: 4,
          color: warn ? '#fbbf24' : 'var(--text)',
        }}
      >
        {value}
      </div>
      <div style={{ fontSize: '0.7rem', color: 'var(--muted)', marginTop: 2 }}>
        {sub}
      </div>
    </div>
  );
}
