import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

interface CheckoutHealthItem {
  id: string;
  brand: string;
  name: string;
  url: string;
  price: number | null;
  ok: boolean;
  httpStatus: number;
  unavailable?: boolean;
  latencyMs?: number;
  error?: string;
}

interface PendingStoreRow {
  id: string;
  slug: string;
  brand_name: string;
  niche: string | null;
  status: string;
  checkout_provider: string | null;
  created_at: string;
  provisioned_at: string | null;
}

interface SalesEventRow {
  id: string;
  provider: string;
  event_name: string;
  status: string;
  product_id: string | null;
  product_name: string | null;
  amount: number | null;
  currency: string | null;
  buyer_email: string | null;
  store_slug: string | null;
  created_at: string;
}

const DEFAULT_CHECKOUTS: CheckoutHealthItem[] = [
  {
    id: 'desafio-30-dias',
    brand: 'CotocoPositivo',
    name: 'Desafio 30 Dias de Clareza Mental',
    url: 'https://pay.hotmart.com/L108783003K?off=tjxbvq00',
    price: 19.9,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'bem-estar-3-etapas',
    brand: 'CotocoPositivo',
    name: 'Técnicas Simples de Bem-Estar em 3 Etapas',
    url: 'https://pay.hotmart.com/Y105534592Y',
    price: null,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'multi-agentes-ia',
    brand: 'CotocoPositivo',
    name: 'Criando Meu Primeiro Multi-Agentes de IA',
    url: 'https://pay.hotmart.com/N105811785J',
    price: null,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'vitrine-express',
    brand: 'Control 4 Sistemas',
    name: 'Vitrine Express (Contratação 100% Online)',
    url: 'https://pay.hotmart.com/W108591562M',
    price: null,
    ok: true,
    httpStatus: 0,
  },
];

const HEALTH_ENDPOINT = 'https://control4sistemas.com.br/api/health-links';
const WEBHOOK_ENDPOINT = 'https://control4sistemas.com.br/api/webhook-ativacao';

const SALES_SQL_SNIPPET = `create table if not exists public.sales_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_name text not null,
  status text not null,
  product_id text,
  product_name text,
  amount numeric(12, 2) default 0,
  currency text default 'BRL',
  buyer_email text,
  store_slug text,
  transaction_id text,
  raw_payload jsonb,
  created_at timestamptz not null default now()
);
alter table public.sales_events enable row level security;
drop policy if exists "Allow anon read sales_events" on public.sales_events;
create policy "Allow anon read sales_events"
  on public.sales_events for select to anon, authenticated using (true);`;

function formatCurrency(value: number): string {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SalesFunnelTab() {
  const [healthItems, setHealthItems] = useState<CheckoutHealthItem[]>(DEFAULT_CHECKOUTS);
  const [healthCheckedAt, setHealthCheckedAt] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [pendingStores, setPendingStores] = useState<PendingStoreRow[]>([]);
  const [salesEvents, setSalesEvents] = useState<SalesEventRow[]>([]);
  const [salesTableMissing, setSalesTableMissing] = useState(false);
  const [loadingData, setLoadingData] = useState(true);
  const [copiedKey, setCopiedKey] = useState<'sql' | 'webhook' | null>(null);

  const runHealthCheck = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await fetch(HEALTH_ENDPOINT);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        checkedAt?: string;
        results?: CheckoutHealthItem[];
      };
      if (Array.isArray(data.results)) {
        setHealthItems(data.results);
      }
      setHealthCheckedAt(data.checkedAt || new Date().toISOString());
    } catch (err) {
      setHealthError(
        err instanceof Error
          ? `Health endpoint indisponível (${err.message}). Faça deploy do ct4 para ativar /api/health-links.`
          : 'Não foi possível validar os links.'
      );
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const loadFunnelData = useCallback(async () => {
    setLoadingData(true);
    const [storesRes, salesRes] = await Promise.all([
      supabase
        .from('ct4_pending_stores')
        .select('id,slug,brand_name,niche,status,checkout_provider,created_at,provisioned_at')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('sales_events')
        .select(
          'id,provider,event_name,status,product_id,product_name,amount,currency,buyer_email,store_slug,created_at'
        )
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    if (storesRes.data) {
      setPendingStores(storesRes.data as PendingStoreRow[]);
    }

    if (salesRes.error) {
      setSalesTableMissing(true);
      setSalesEvents([]);
    } else {
      setSalesTableMissing(false);
      setSalesEvents((salesRes.data || []) as SalesEventRow[]);
    }
    setLoadingData(false);
  }, []);

  useEffect(() => {
    void loadFunnelData();
    void runHealthCheck();
  }, [loadFunnelData, runHealthCheck]);

  const handleCopy = async (key: 'sql' | 'webhook', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const totalStores = pendingStores.length;
  const provisionedStores = pendingStores.filter((s) => s.status === 'provisioned').length;
  const awaitingPayment = pendingStores.filter((s) => s.status === 'pending_payment').length;
  const conversionRate =
    totalStores > 0 ? Math.round((provisionedStores / totalStores) * 100) : 0;

  const approvedSales = salesEvents.filter((e) => e.status === 'approved');
  const totalRevenue = approvedSales.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Top KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '14px',
        }}
      >
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '16px 18px',
          }}
        >
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '6px' }}>
            Receita Aprovada (Webhook)
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--success)' }}>
            {formatCurrency(totalRevenue)}
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: '4px' }}>
            {approvedSales.length} venda(s) confirmada(s)
          </div>
        </div>

        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '16px 18px',
          }}
        >
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '6px' }}>
            Lojas Control 4 Ativadas
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text)' }}>
            {provisionedStores} / {totalStores}
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: '4px' }}>
            Taxa de conversão: <strong>{conversionRate}%</strong>
          </div>
        </div>

        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '16px 18px',
          }}
        >
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '6px' }}>
            Checkouts Aguardando Pagamento
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--warning)' }}>
            {awaitingPayment}
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: '4px' }}>
            Pré-cadastros em /ativar
          </div>
        </div>

        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '16px 18px',
          }}
        >
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '6px' }}>
            Webhook Unificado Hotmart
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
            <code
              style={{
                fontSize: '0.72rem',
                color: '#93c5fd',
                background: '#0f172a',
                padding: '4px 6px',
                borderRadius: '6px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flex: 1,
              }}
            >
              {WEBHOOK_ENDPOINT}
            </code>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '6px 8px' }}
              onClick={() => void handleCopy('webhook', WEBHOOK_ENDPOINT)}
              title="Copiar URL do Webhook"
            >
              {copiedKey === 'webhook' ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      </div>

      {/* Saúde dos Links de Checkout */}
      <section
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '12px',
          padding: '18px 20px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            marginBottom: '14px',
          }}
        >
          <div>
            <h2
              style={{
                margin: 0,
                fontSize: '1.05rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Activity size={18} color="#3b82f6" />
              Saúde dos Links de Checkout (Hotmart)
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--muted)' }}>
              {healthCheckedAt
                ? `Última validação: ${formatDateTime(healthCheckedAt)}`
                : 'Validação automática de disponibilidade e resposta HTTP'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void loadFunnelData()}
              disabled={loadingData}
            >
              <RefreshCw size={14} />
              Atualizar Métricas
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runHealthCheck()}
              disabled={healthLoading}
            >
              <RefreshCw size={14} />
              {healthLoading ? 'Validando...' : 'Validar Links Agora'}
            </button>
          </div>
        </div>

        {healthError && (
          <div
            style={{
              background: '#f59e0b1a',
              border: '1px solid #f59e0b44',
              color: '#fbbf24',
              padding: '10px 12px',
              borderRadius: '8px',
              fontSize: '0.82rem',
              marginBottom: '12px',
            }}
          >
            {healthError}
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '12px',
          }}
        >
          {healthItems.map((item) => (
            <div
              key={item.id}
              style={{
                border: '1px solid var(--border-light)',
                borderRadius: '10px',
                padding: '12px 14px',
                background: '#0d1322',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#60a5fa' }}>
                  {item.brand}
                </span>
                {item.httpStatus === 0 ? (
                  <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>Aguardando check</span>
                ) : item.ok ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: 'var(--success)',
                    }}
                  >
                    <CheckCircle2 size={14} />
                    Online ({item.httpStatus}) • {item.latencyMs}ms
                  </span>
                ) : (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: 'var(--danger)',
                    }}
                  >
                    <AlertTriangle size={14} />
                    {item.unavailable ? 'Produto Indisponível' : `Erro (${item.httpStatus})`}
                  </span>
                )}
              </div>

              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{item.name}</div>

              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '0.76rem',
                  color: '#93c5fd',
                  textDecoration: 'none',
                }}
              >
                Testar checkout ao vivo
                <ExternalLink size={12} />
              </a>
            </div>
          ))}
        </div>
      </section>

      {/* Setup SQL Notice if sales_events missing */}
      {salesTableMissing && (
        <section
          style={{
            background: '#1e293b',
            border: '1px solid #3b82f655',
            borderRadius: '12px',
            padding: '16px 20px',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              marginBottom: '8px',
            }}
          >
            <strong style={{ fontSize: '0.92rem' }}>
              Ative a tabela <code>sales_events</code> no Supabase para registrar todas as vendas
            </strong>
            <button
              type="button"
              className="btn"
              onClick={() => void handleCopy('sql', SALES_SQL_SNIPPET)}
            >
              {copiedKey === 'sql' ? <Check size={14} /> : <Copy size={14} />}
              {copiedKey === 'sql' ? 'SQL Copiado!' : 'Copiar SQL'}
            </button>
          </div>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--muted)' }}>
            Cole no SQL Editor do Supabase (<code>eyinimyrycqaafupkaaa</code>) e cadastre{' '}
            <code>{WEBHOOK_ENDPOINT}</code> nos Webhooks da Hotmart.
          </p>
        </section>
      )}

      {/* Two columns: Control 4 Funnel + Recent Sales */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
          gap: '16px',
        }}
      >
        {/* Funil Control 4 */}
        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '18px 20px',
          }}
        >
          <h3
            style={{
              margin: '0 0 12px',
              fontSize: '0.98rem',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <TrendingUp size={17} color="#10b981" />
            Funil Contratação 100% Online (Control 4)
          </h3>

          {pendingStores.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhum pré-cadastro encontrado em <code>ct4_pending_stores</code>.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {pendingStores.slice(0, 10).map((store) => (
                <div
                  key={store.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    background: '#0d1322',
                    border: '1px solid var(--border)',
                    fontSize: '0.82rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{store.brand_name}</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                      /{store.slug} • {store.niche || 'geral'} • {formatDateTime(store.created_at)}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: '999px',
                      background:
                        store.status === 'provisioned' ? '#10b98122' : '#f59e0b22',
                      color: store.status === 'provisioned' ? 'var(--success)' : 'var(--warning)',
                    }}
                  >
                    {store.status === 'provisioned' ? 'Ativa' : 'Aguardando'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Últimos Eventos de Venda */}
        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '12px',
            padding: '18px 20px',
          }}
        >
          <h3
            style={{
              margin: '0 0 12px',
              fontSize: '0.98rem',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <ShoppingBag size={17} color="#f59e0b" />
            Eventos de Venda Recentes (Hotmart)
          </h3>

          {salesEvents.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhum evento registrado ainda. Envie um webhook de teste pela Hotmart para validar
              em tempo real.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {salesEvents.slice(0, 10).map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    background: '#0d1322',
                    border: '1px solid var(--border)',
                    fontSize: '0.82rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {ev.product_name || ev.product_id || ev.event_name}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                      {ev.buyer_email || 'sem e-mail'} • {formatDateTime(ev.created_at)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, color: 'var(--success)' }}>
                      {formatCurrency(Number(ev.amount) || 0)}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{ev.status}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
