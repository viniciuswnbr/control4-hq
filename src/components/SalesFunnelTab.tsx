import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Filter,
  Layers,
  Lightbulb,
  RefreshCw,
  Shield,
  ShoppingBag,
  ThumbsUp,
  TrendingUp,
} from 'lucide-react';
import { supabase } from '../lib/supabase';

interface CheckoutHealthItem {
  id: string;
  brand: 'CotocoPositivo' | 'Control 4 Sistemas';
  category: string;
  productType: string;
  name: string;
  url: string;
  salesPageUrl: string;
  deliverableStatus: string;
  price: number | null;
  ok: boolean;
  httpStatus: number;
  unavailable?: boolean;
  latencyMs?: number;
  error?: string;
}

type ProductCode = string;
type ProductFilter = 'all' | ProductCode;
type FeatureStatus = 'aberto' | 'em_construcao' | 'entregue';

interface PendingStoreRow {
  id: string;
  slug: string;
  brand_name: string;
  niche: string | null;
  status: string;
  checkout_provider: string | null;
  product_code?: string | null;
  ref_code?: string | null;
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
  raw_payload?: Record<string, unknown> | null;
  created_at: string;
}

interface FeatureRequestRow {
  id: string;
  store_slug: string;
  title: string;
  description: string | null;
  category: string | null;
  votes: number;
  status: string;
  created_at: string;
}

interface SentinelFailureItem {
  category: string;
  label: string;
  detail?: string;
}

interface SentinelRunRow {
  id: string;
  ran_at: string;
  status: 'ok' | 'falha';
  total_urls: number;
  passed_checks: number;
  failed_checks: number;
  summary_json?: {
    duration_ms?: number;
    failures?: SentinelFailureItem[];
  } | null;
}

interface ReferralSummaryRow {
  refCode: string;
  preRegistrations: number;
  approvedSales: number;
  commissionTotal: number;
  latestAt: string | null;
}

interface ProductMetaItem {
  code: ProductCode;
  label: string;
  shortLabel: string;
  price: number;
  accent: string;
  isLabs: boolean;
}

const PRODUCT_META: Record<string, ProductMetaItem> = {
  'vitrine-express': {
    code: 'vitrine-express',
    label: 'Vitrine Express',
    shortLabel: 'Vitrine Express',
    price: 397,
    accent: '#34d399',
    isLabs: false,
  },
  'crm-estamparia': {
    code: 'crm-estamparia',
    label: 'CRM & Produção Estamparia',
    shortLabel: 'CRM Estamparia',
    price: 247,
    accent: '#fbbf24',
    isLabs: true,
  },
  'controle-revendas': {
    code: 'controle-revendas',
    label: 'Controle de Revendas',
    shortLabel: 'Controle Revendas',
    price: 197,
    accent: '#fbbf24',
    isLabs: true,
  },
  'orcamento-express': {
    code: 'orcamento-express',
    label: 'Orçamento Express PDF + Pix',
    shortLabel: 'Orçamento Express',
    price: 147,
    accent: '#fbbf24',
    isLabs: true,
  },
  'cardapio-qr': {
    code: 'cardapio-qr',
    label: 'Cardápio QR Code de Mesa & Balcão',
    shortLabel: 'Cardápio QR',
    price: 197,
    accent: '#fbbf24',
    isLabs: true,
  },
  'agenda-express': {
    code: 'agenda-express',
    label: 'Agenda Rápida de Serviços',
    shortLabel: 'Agenda Express',
    price: 247,
    accent: '#fbbf24',
    isLabs: true,
  },
  'encomendas-express': {
    code: 'encomendas-express',
    label: 'Controle de Encomendas & Prazos',
    shortLabel: 'Encomendas Express',
    price: 197,
    accent: '#fbbf24',
    isLabs: true,
  },
  'consignado-express': {
    code: 'consignado-express',
    label: 'Painel de Comissões & Consignado',
    shortLabel: 'Consignado Express',
    price: 197,
    accent: '#fbbf24',
    isLabs: true,
  },
  'contratos-express': {
    code: 'contratos-express',
    label: 'Gerador de Contratos & Recibos',
    shortLabel: 'Contratos & Recibos',
    price: 127,
    accent: '#fbbf24',
    isLabs: true,
  },
  'calc-pro': {
    code: 'calc-pro',
    label: 'Calculadora Pro de Precificação',
    shortLabel: 'Calculadora Pro',
    price: 67,
    accent: '#fbbf24',
    isLabs: true,
  },
  'kit-balcao': {
    code: 'kit-balcao',
    label: 'Kit Operação Balcão Digital',
    shortLabel: 'Kit Balcão',
    price: 97,
    accent: '#fbbf24',
    isLabs: true,
  },
  'cofre-whatsapp': {
    code: 'cofre-whatsapp',
    label: 'Cofre de Scripts & Respostas WhatsApp',
    shortLabel: 'Cofre WhatsApp',
    price: 37,
    accent: '#fbbf24',
    isLabs: true,
  },
};

function getProductMeta(code: string): ProductMetaItem {
  if (PRODUCT_META[code]) return PRODUCT_META[code];
  return {
    code,
    label: code,
    shortLabel: code,
    price: 0,
    accent: '#38bdf8',
    isLabs: true,
  };
}

const PRODUCT_CODES: ProductCode[] = Object.keys(PRODUCT_META);
const REFERRAL_COMMISSION_BRL = 80;

const DEFAULT_CHECKOUTS: CheckoutHealthItem[] = [
  {
    id: 'desafio-30-dias',
    brand: 'CotocoPositivo',
    category: 'Clareza Mental & Rotina',
    productType: 'eBook + Planner A4',
    name: 'Desafio 30 Dias de Clareza Mental',
    url: 'https://pay.hotmart.com/L108783003K?off=tjxbvq00',
    salesPageUrl: 'https://cotocopositivo.vercel.app/desafio-30-dias',
    deliverableStatus: 'PDF local validado (7 págs)',
    price: 19.9,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'bem-estar-3-etapas',
    brand: 'CotocoPositivo',
    category: 'Positividade & Rotina',
    productType: 'eBook',
    name: 'Técnicas Simples de Bem-Estar em 3 Etapas',
    url: 'https://pay.hotmart.com/Y105534592Y',
    salesPageUrl: 'https://go.hotmart.com/Y105534592Y?dp=1',
    deliverableStatus: 'Publicado na Hotmart',
    price: null,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'multi-agentes-ia',
    brand: 'Control 4 Sistemas',
    category: 'IA & Automação (T.I.)',
    productType: 'eBook Técnico',
    name: 'Criando Meu Primeiro Multi-Agentes de IA',
    url: 'https://pay.hotmart.com/N105811785J',
    salesPageUrl: 'https://control4sistemas.com.br/conteudos',
    deliverableStatus: 'Publicado na Hotmart',
    price: null,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'robo-carrosseis-ia',
    brand: 'Control 4 Sistemas',
    category: 'IA & Automação (T.I.)',
    productType: 'Código Fonte + Guia',
    name: 'Do Zero ao Piloto Automático: Robô de Carrosséis com IA',
    url: 'https://pay.hotmart.com/W108591562M',
    salesPageUrl: 'https://control4sistemas.com.br/conteudos',
    deliverableStatus: 'Publicado na Hotmart',
    price: null,
    ok: true,
    httpStatus: 0,
  },
  {
    id: 'vitrine-express',
    brand: 'Control 4 Sistemas',
    category: 'SaaS • Contratação 100% Online',
    productType: 'Setup + Ativação',
    name: 'Vitrine Express (Setup R$ 397)',
    url: 'https://pay.hotmart.com/T108789332B',
    salesPageUrl: 'https://control4sistemas.com.br/ativar',
    deliverableStatus: 'PDF local validado (2 págs)',
    price: 397.0,
    ok: true,
    httpStatus: 0,
  },
];

const HEALTH_ENDPOINT = '/api/health-links';
const WEBHOOK_ENDPOINT = 'https://www.control4sistemas.com.br/api/webhook-ativacao';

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

const FEATURE_UPDATE_SQL_SNIPPET = `alter table if exists public.ct4_pending_stores
  add column if not exists ref_code text;
drop policy if exists "Allow anon update ct4_feature_requests" on public.ct4_feature_requests;
create policy "Allow anon update ct4_feature_requests"
  on public.ct4_feature_requests for update to anon, authenticated using (true) with check (true);`;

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

function normalizeProductCode(raw: string | null | undefined): ProductCode {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'vitrine-express';
  if (PRODUCT_META[clean]) return clean;
  if (clean.includes('estamparia')) return 'crm-estamparia';
  if (clean.includes('revenda')) return 'controle-revendas';
  if (clean.includes('consignado')) return 'consignado-express';
  if (clean.includes('orcamento')) return 'orcamento-express';
  if (clean.includes('cardapio')) return 'cardapio-qr';
  if (clean.includes('agenda')) return 'agenda-express';
  if (clean.includes('encomenda')) return 'encomendas-express';
  if (clean.includes('contrato') || clean.includes('recibo')) return 'contratos-express';
  if (clean.includes('calc')) return 'calc-pro';
  if (clean.includes('balcao')) return 'kit-balcao';
  if (clean.includes('cofre') || clean.includes('script')) return 'cofre-whatsapp';
  return clean;
}

function extractReferralFromPayload(rawPayload: Record<string, unknown> | null | undefined): string {
  if (!rawPayload || typeof rawPayload !== 'object') return '';
  const p = rawPayload as Record<string, unknown>;
  const tp = (p.TrackingParameters || p.tracking_parameters || {}) as Record<string, unknown>;
  const dataObj = (p.data || {}) as Record<string, unknown>;
  const purchaseObj = (dataObj.purchase || {}) as Record<string, unknown>;
  const originObj = (purchaseObj.origin || {}) as Record<string, unknown>;
  const rawSck = String(p.sck || tp.sck || originObj.sck || '')
    .trim()
    .toLowerCase();
  if (rawSck.startsWith('ref_')) return rawSck.slice(4);
  const directRef = String(p.ref_code || p.ref || '').trim().toLowerCase();
  return directRef;
}

function normalizeFeatureStatus(raw: string | null | undefined): FeatureStatus {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'entregue' || clean === 'done' || clean === 'delivered' || clean === 'shipped') {
    return 'entregue';
  }
  if (
    clean === 'em_construcao' ||
    clean === 'in_progress' ||
    clean === 'planned' ||
    clean === 'building'
  ) {
    return 'em_construcao';
  }
  return 'aberto';
}

function getNextFeatureStatus(current: FeatureStatus): FeatureStatus {
  if (current === 'aberto') return 'em_construcao';
  if (current === 'em_construcao') return 'entregue';
  return 'aberto';
}

function getFeatureStatusMeta(status: FeatureStatus): {
  label: string;
  nextLabel: string;
  color: string;
  bg: string;
} {
  if (status === 'em_construcao') {
    return {
      label: 'Em Construção',
      nextLabel: 'Marcar Entregue',
      color: '#fbbf24',
      bg: '#f59e0b22',
    };
  }
  if (status === 'entregue') {
    return {
      label: 'Entregue',
      nextLabel: 'Reabrir',
      color: '#34d399',
      bg: '#10b98122',
    };
  }
  return {
    label: 'Aberto',
    nextLabel: 'Mover p/ Construção',
    color: '#93c5fd',
    bg: '#3b82f622',
  };
}

export function SalesFunnelTab() {
  const [healthItems, setHealthItems] = useState<CheckoutHealthItem[]>(DEFAULT_CHECKOUTS);
  const [healthCheckedAt, setHealthCheckedAt] = useState<string | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [pendingStores, setPendingStores] = useState<PendingStoreRow[]>([]);
  const [salesEvents, setSalesEvents] = useState<SalesEventRow[]>([]);
  const [featureRequests, setFeatureRequests] = useState<FeatureRequestRow[]>([]);
  const [salesTableMissing, setSalesTableMissing] = useState(false);
  const [featureTableMissing, setFeatureTableMissing] = useState(false);
  const [featureUpdateError, setFeatureUpdateError] = useState<string | null>(null);
  const [updatingFeatureId, setUpdatingFeatureId] = useState<string | null>(null);
  const [productFilter, setProductFilter] = useState<ProductFilter>('all');
  const [loadingData, setLoadingData] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sentinelRun, setSentinelRun] = useState<SentinelRunRow | null>(null);
  const [sentinelExpanded, setSentinelExpanded] = useState(false);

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
          ? `Health endpoint indisponível (${err.message}). Aguarde o deploy da Vercel ou execute em produção.`
          : 'Não foi possível validar os links.'
      );
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const loadFunnelData = useCallback(async () => {
    setLoadingData(true);

    const fetchPendingStores = async () => {
      const fullRes = await supabase
        .from('ct4_pending_stores')
        .select('id,slug,brand_name,niche,status,checkout_provider,product_code,ref_code,created_at,provisioned_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (!fullRes.error) return fullRes;

      const withProductRes = await supabase
        .from('ct4_pending_stores')
        .select('id,slug,brand_name,niche,status,checkout_provider,product_code,created_at,provisioned_at')
        .order('created_at', { ascending: false })
        .limit(100);
      if (!withProductRes.error) return withProductRes;

      return supabase
        .from('ct4_pending_stores')
        .select('id,slug,brand_name,niche,status,checkout_provider,created_at,provisioned_at')
        .order('created_at', { ascending: false })
        .limit(100);
    };

    const [storesRes, salesRes, featuresRes, sentinelRes] = await Promise.all([
      fetchPendingStores(),
      supabase
        .from('sales_events')
        .select(
          'id,provider,event_name,status,product_id,product_name,amount,currency,buyer_email,store_slug,raw_payload,created_at'
        )
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('ct4_feature_requests')
        .select('id,store_slug,title,description,category,votes,status,created_at')
        .order('votes', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('hq_sentinel_runs')
        .select('id,ran_at,status,total_urls,passed_checks,failed_checks,summary_json')
        .order('ran_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (!sentinelRes.error && sentinelRes.data) {
      setSentinelRun(sentinelRes.data as SentinelRunRow);
    } else {
      setSentinelRun(null);
    }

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

    if (featuresRes.error) {
      setFeatureTableMissing(true);
      setFeatureRequests([]);
    } else {
      setFeatureTableMissing(false);
      setFeatureRequests((featuresRes.data || []) as FeatureRequestRow[]);
    }
    setLoadingData(false);
  }, []);

  useEffect(() => {
    void loadFunnelData();
    void runHealthCheck();
  }, [loadFunnelData, runHealthCheck]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleAdvanceFeatureStatus = async (item: FeatureRequestRow) => {
    const current = normalizeFeatureStatus(item.status);
    const nextStatus = getNextFeatureStatus(current);
    setUpdatingFeatureId(item.id);
    setFeatureUpdateError(null);

    const { data, error } = await supabase
      .from('ct4_feature_requests')
      .update({ status: nextStatus })
      .eq('id', item.id)
      .select('id,status');

    if (error || !data || data.length === 0) {
      setFeatureUpdateError(
        error
          ? `Não foi possível atualizar status (${error.message}). Verifique a policy UPDATE de ct4_feature_requests.`
          : 'Atualização bloqueada por RLS em ct4_feature_requests. Execute o SQL abaixo no Supabase.'
      );
    } else {
      setFeatureRequests((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, status: nextStatus } : row))
      );
    }
    setUpdatingFeatureId(null);
  };

  const storeProductBySlug = useMemo(() => {
    const map = new Map<string, ProductCode>();
    for (const store of pendingStores) {
      if (store.slug) {
        map.set(store.slug.toLowerCase(), normalizeProductCode(store.product_code));
      }
    }
    return map;
  }, [pendingStores]);

  const storeRefBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of pendingStores) {
      if (store.slug && store.ref_code) {
        map.set(store.slug.toLowerCase(), store.ref_code.trim().toLowerCase());
      }
    }
    return map;
  }, [pendingStores]);

  const resolveSaleProductCode = useCallback(
    (ev: SalesEventRow): ProductCode => {
      if (ev.store_slug) {
        const fromStore = storeProductBySlug.get(ev.store_slug.toLowerCase());
        if (fromStore) return fromStore;
      }
      const haystack = `${ev.product_id || ''} ${ev.product_name || ''}`.toLowerCase();
      for (const knownCode of PRODUCT_CODES) {
        if (haystack.includes(knownCode)) return knownCode;
      }
      if (haystack.includes('estamparia')) return 'crm-estamparia';
      if (haystack.includes('revenda')) return 'controle-revendas';
      return 'vitrine-express';
    },
    [storeProductBySlug]
  );

  const dynamicProductCodes = useMemo(() => {
    const set = new Set<string>(PRODUCT_CODES);
    for (const store of pendingStores) {
      if (store.product_code) set.add(normalizeProductCode(store.product_code));
    }
    for (const ev of salesEvents) {
      if (ev.status === 'approved') set.add(resolveSaleProductCode(ev));
    }
    return Array.from(set);
  }, [pendingStores, salesEvents, resolveSaleProductCode]);

  const productBreakdown = useMemo(() => {
    const summary: Record<
      ProductCode,
      { leads: number; provisioned: number; approvedSales: number; revenue: number; featureRequests: number }
    > = {};

    for (const code of dynamicProductCodes) {
      summary[code] = { leads: 0, provisioned: 0, approvedSales: 0, revenue: 0, featureRequests: 0 };
    }

    for (const store of pendingStores) {
      const code = normalizeProductCode(store.product_code);
      if (!summary[code]) {
        summary[code] = { leads: 0, provisioned: 0, approvedSales: 0, revenue: 0, featureRequests: 0 };
      }
      summary[code].leads += 1;
      if (store.status === 'provisioned') {
        summary[code].provisioned += 1;
      }
    }

    for (const ev of salesEvents) {
      if (ev.status !== 'approved') continue;
      const code = resolveSaleProductCode(ev);
      if (!summary[code]) {
        summary[code] = { leads: 0, provisioned: 0, approvedSales: 0, revenue: 0, featureRequests: 0 };
      }
      summary[code].approvedSales += 1;
      summary[code].revenue += Number(ev.amount) || 0;
    }

    for (const req of featureRequests) {
      const hint = `${req.category || ''} ${req.store_slug || ''} ${req.title || ''}`.toLowerCase();
      let code: ProductCode = 'vitrine-express';
      for (const knownCode of dynamicProductCodes) {
        if (hint.includes(knownCode)) {
          code = knownCode;
          break;
        }
      }
      if (code === 'vitrine-express') {
        if (hint.includes('estamparia')) code = 'crm-estamparia';
        else if (hint.includes('revenda') || hint.includes('consignado')) code = 'controle-revendas';
      }
      if (!summary[code]) {
        summary[code] = { leads: 0, provisioned: 0, approvedSales: 0, revenue: 0, featureRequests: 0 };
      }
      summary[code].featureRequests += 1;
    }

    return summary;
  }, [dynamicProductCodes, pendingStores, salesEvents, featureRequests, resolveSaleProductCode]);

  const filteredStores = useMemo(() => {
    if (productFilter === 'all') return pendingStores;
    return pendingStores.filter((s) => normalizeProductCode(s.product_code) === productFilter);
  }, [pendingStores, productFilter]);

  const filteredSales = useMemo(() => {
    if (productFilter === 'all') return salesEvents;
    return salesEvents.filter((ev) => resolveSaleProductCode(ev) === productFilter);
  }, [salesEvents, productFilter, resolveSaleProductCode]);

  const referralRanking = useMemo<ReferralSummaryRow[]>(() => {
    const map = new Map<string, ReferralSummaryRow>();

    const ensureEntry = (code: string): ReferralSummaryRow => {
      const clean = code.trim().toLowerCase();
      const existing = map.get(clean);
      if (existing) return existing;
      const created: ReferralSummaryRow = {
        refCode: clean,
        preRegistrations: 0,
        approvedSales: 0,
        commissionTotal: 0,
        latestAt: null,
      };
      map.set(clean, created);
      return created;
    };

    for (const store of pendingStores) {
      const ref = (store.ref_code || '').trim().toLowerCase();
      if (!ref) continue;
      const row = ensureEntry(ref);
      row.preRegistrations += 1;
      if (!row.latestAt || store.created_at > row.latestAt) {
        row.latestAt = store.created_at;
      }
    }

    for (const ev of salesEvents) {
      const fromPayload = extractReferralFromPayload(ev.raw_payload);
      const fromStore = ev.store_slug ? storeRefBySlug.get(ev.store_slug.toLowerCase()) || '' : '';
      const ref = fromPayload || fromStore;
      if (!ref) continue;
      const row = ensureEntry(ref);
      if (ev.status === 'approved') {
        row.approvedSales += 1;
        row.commissionTotal += REFERRAL_COMMISSION_BRL;
      }
      if (!row.latestAt || ev.created_at > row.latestAt) {
        row.latestAt = ev.created_at;
      }
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        b.approvedSales - a.approvedSales ||
        b.preRegistrations - a.preRegistrations ||
        a.refCode.localeCompare(b.refCode)
    );
  }, [pendingStores, salesEvents, storeRefBySlug]);

  const totalStores = filteredStores.length;
  const provisionedStores = filteredStores.filter((s) => s.status === 'provisioned').length;
  const awaitingPayment = filteredStores.filter(
    (s) => s.status === 'pending_payment' || s.status === 'founder_prereserve'
  ).length;
  const conversionRate =
    totalStores > 0 ? Math.round((provisionedStores / totalStores) * 100) : 0;

  const approvedSales = filteredSales.filter((e) => e.status === 'approved');
  const totalRevenue = approvedSales.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);

  const cotocoProducts = healthItems.filter((item) => item.brand === 'CotocoPositivo');
  const ct4Products = healthItems.filter((item) => item.brand === 'Control 4 Sistemas');

  const renderProductCard = (item: CheckoutHealthItem, accentColor: string) => (
    <div
      key={item.id}
      style={{
        border: '1px solid var(--border-light)',
        borderRadius: '10px',
        padding: '13px 14px',
        background: '#0d1322',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: accentColor }}>
          {item.productType} • {item.category}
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
              whiteSpace: 'nowrap',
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
              whiteSpace: 'nowrap',
            }}
          >
            <AlertTriangle size={14} />
            {item.unavailable ? 'Produto Indisponível' : `Erro (${item.httpStatus})`}
          </span>
        )}
      </div>

      <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{item.name}</div>

      <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
        Entregável: <strong style={{ color: 'var(--text)' }}>{item.deliverableStatus}</strong>
        {item.price ? ` • ${formatCurrency(item.price)}` : ''}
      </div>

      <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '2px' }}>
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
          Checkout Hotmart
          <ExternalLink size={12} />
        </a>
        <a
          href={item.salesPageUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            fontSize: '0.76rem',
            color: 'var(--muted)',
            textDecoration: 'none',
          }}
        >
          Página de Vendas
          <ExternalLink size={12} />
        </a>
      </div>
    </div>
  );

  const sentinelFailures = sentinelRun?.summary_json?.failures || [];
  const sentinelIsOk = sentinelRun?.status === 'ok';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Sentinela Diário (06:00 BRT) */}
      <div
        style={{
          background: 'var(--surface)',
          border: sentinelRun
            ? sentinelIsOk
              ? '1px solid rgba(16, 185, 129, 0.35)'
              : '1px solid rgba(245, 158, 11, 0.45)'
            : '1px solid var(--border)',
          borderRadius: '12px',
          padding: '14px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <Shield size={17} color={sentinelRun ? (sentinelIsOk ? '#34d399' : '#fbbf24') : '#94a3b8'} />
            <strong style={{ fontSize: '0.92rem' }}>🛡️ Sentinela Diário (06:00 BRT)</strong>
            {sentinelRun ? (
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  padding: '2px 10px',
                  borderRadius: '999px',
                  background: sentinelIsOk ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                  color: sentinelIsOk ? '#34d399' : '#fbbf24',
                }}
              >
                {sentinelIsOk ? '✅ Tudo Operacional' : `⚠️ Atenção (${sentinelRun.failed_checks} falha(s))`}
              </span>
            ) : (
              <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                Aguardando primeira varredura em hq_sentinel_runs
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', fontSize: '0.78rem', color: 'var(--muted)' }}>
            {sentinelRun && (
              <>
                <span>
                  Última varredura: <strong style={{ color: 'var(--text)' }}>{formatDateTime(sentinelRun.ran_at)}</strong>
                </span>
                <span>
                  URLs auditadas: <strong style={{ color: 'var(--text)' }}>{sentinelRun.total_urls}</strong>
                </span>
                <span>
                  Checks: <strong style={{ color: '#34d399' }}>{sentinelRun.passed_checks} ok</strong>
                  {sentinelRun.failed_checks > 0 ? (
                    <>
                      {' / '}
                      <strong style={{ color: '#fbbf24' }}>{sentinelRun.failed_checks} falha(s)</strong>
                    </>
                  ) : null}
                </span>
              </>
            )}
            {sentinelFailures.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '4px 10px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                onClick={() => setSentinelExpanded((prev) => !prev)}
              >
                {sentinelExpanded ? (
                  <>
                    Ocultar detalhes <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    Ver detalhes ({sentinelFailures.length}) <ChevronDown size={14} />
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {sentinelExpanded && sentinelFailures.length > 0 && (
          <div
            style={{
              background: '#0b1120',
              border: '1px solid var(--border-light)',
              borderRadius: '8px',
              padding: '10px 12px',
              maxHeight: '220px',
              overflowY: 'auto',
              fontSize: '0.76rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            {sentinelFailures.map((item, idx) => (
              <div key={`${item.category}-${idx}`} style={{ display: 'flex', gap: '8px', alignItems: 'baseline' }}>
                <span style={{ color: '#fbbf24', fontWeight: 700, flexShrink: 0 }}>[{item.category}]</span>
                <span style={{ color: 'var(--text)' }}>{item.label}</span>
                {item.detail ? <span style={{ color: 'var(--muted)' }}>— {item.detail}</span> : null}
              </div>
            ))}
          </div>
        )}
      </div>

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

      {/* Catálogo de Conteúdos Digitais + Saúde dos Links */}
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
            marginBottom: '16px',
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
              <Layers size={18} color="#3b82f6" />
              Catálogo de Conteúdos Digitais &amp; Saúde dos Checkouts
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--muted)' }}>
              {healthCheckedAt
                ? `Última validação ao vivo: ${formatDateTime(healthCheckedAt)}`
                : 'Separação oficial por marca: Positividade (@cotocopositivo) vs. T.I. & IA (Control 4 Sistemas)'}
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
              <Activity size={14} />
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
            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
            gap: '16px',
          }}
        >
          {/* Bloco CotocoPositivo */}
          <div
            style={{
              border: '1px solid #10b98133',
              borderRadius: '10px',
              padding: '14px',
              background: '#0b141a',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '0.9rem', color: '#34d399' }}>
                🌿 @cotocopositivo — Positividade &amp; Clareza Mental
              </strong>
              <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                {cotocoProducts.length} produtos
              </span>
            </div>
            {cotocoProducts.map((item) => renderProductCard(item, '#34d399'))}
          </div>

          {/* Bloco Control 4 Sistemas */}
          <div
            style={{
              border: '1px solid #3b82f633',
              borderRadius: '10px',
              padding: '14px',
              background: '#0b1120',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '0.9rem', color: '#60a5fa' }}>
                ⚡ Control 4 Sistemas — T.I., IA &amp; Automação
              </strong>
              <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
                {ct4Products.length} conteúdos digitais
              </span>
            </div>
            {ct4Products.map((item) => renderProductCard(item, '#60a5fa'))}
          </div>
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

      {/* Filtro & Quebra por Produto (product_code) */}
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
            <h3
              style={{
                margin: 0,
                fontSize: '0.98rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Filter size={16} color="#fbbf24" />
              Quebra por Produto &amp; Labs (<code>product_code</code>)
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--muted)' }}>
              Filtre leads e vendas por produto do ecossistema Control 4
            </p>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={productFilter === 'all' ? 'btn' : 'btn btn-ghost'}
              style={{ fontSize: '0.76rem', padding: '6px 10px' }}
              onClick={() => setProductFilter('all')}
            >
              Todos ({pendingStores.length})
            </button>
            {dynamicProductCodes.map((code) => {
              const meta = getProductMeta(code);
              const count = (productBreakdown[code] && productBreakdown[code].leads) || 0;
              const active = productFilter === code;
              return (
                <button
                  key={code}
                  type="button"
                  className={active ? 'btn' : 'btn btn-ghost'}
                  style={{ fontSize: '0.76rem', padding: '6px 10px' }}
                  onClick={() => setProductFilter(code)}
                >
                  {meta.isLabs ? '🧪 ' : ''}
                  {meta.shortLabel} ({count})
                </button>
              );
            })}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: '12px',
          }}
        >
          {dynamicProductCodes.map((code) => {
            const meta = getProductMeta(code);
            const stats = productBreakdown[code] || { leads: 0, provisioned: 0, approvedSales: 0, revenue: 0, featureRequests: 0 };
            const isSelected = productFilter === code;
            const convRate = stats.leads > 0 ? Math.round((stats.approvedSales / stats.leads) * 100) : 0;
            const semaphore =
              stats.approvedSales >= 2 || (stats.approvedSales >= 1 && convRate >= 25) || stats.provisioned >= 2
                ? {
                    label: '🟢 Escalar',
                    bg: 'rgba(16, 185, 129, 0.16)',
                    border: 'rgba(52, 211, 153, 0.4)',
                    color: '#6ee7b7',
                  }
                : stats.leads >= 5 && stats.approvedSales === 0
                  ? {
                      label: '🟡 Ajustar Oferta',
                      bg: 'rgba(245, 158, 11, 0.16)',
                      border: 'rgba(251, 191, 36, 0.4)',
                      color: '#fcd34d',
                    }
                  : stats.featureRequests >= 3 && stats.approvedSales === 0
                    ? {
                        label: '🟡 Ajustar Oferta',
                        bg: 'rgba(245, 158, 11, 0.16)',
                        border: 'rgba(251, 191, 36, 0.4)',
                        color: '#fcd34d',
                      }
                    : {
                        label: '🔵 Monitorar',
                        bg: 'rgba(56, 189, 248, 0.14)',
                        border: 'rgba(56, 189, 248, 0.35)',
                        color: '#7dd3fc',
                      };
            return (
              <div
                key={code}
                onClick={() => setProductFilter(isSelected ? 'all' : code)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setProductFilter(isSelected ? 'all' : code);
                  }
                }}
                style={{
                  cursor: 'pointer',
                  border: isSelected ? `1px solid ${meta.accent}` : '1px solid var(--border-light)',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  background: isSelected ? '#111c33' : '#0d1322',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, color: meta.accent }}>
                    {meta.isLabs ? 'Labs • Acesso Fundador' : 'Consolidado'} • {formatCurrency(meta.price)}
                  </span>
                  <code style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>{code}</code>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{meta.label}</div>
                  <span
                    title={`Leads: ${stats.leads} | Vendas: ${stats.approvedSales} | Melhorias: ${stats.featureRequests}`}
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '999px',
                      background: semaphore.bg,
                      border: `1px solid ${semaphore.border}`,
                      color: semaphore.color,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {semaphore.label}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '12px', fontSize: '0.76rem', color: 'var(--muted)', flexWrap: 'wrap' }}>
                  <span>
                    Leads: <strong style={{ color: 'var(--text)' }}>{stats.leads}</strong>
                  </span>
                  <span>
                    Ativas: <strong style={{ color: 'var(--success)' }}>{stats.provisioned}</strong>
                  </span>
                  <span>
                    Vendas: <strong style={{ color: 'var(--text)' }}>{stats.approvedSales}</strong> ({formatCurrency(stats.revenue)})
                  </span>
                  <span>
                    Melhorias: <strong style={{ color: 'var(--text)' }}>{stats.featureRequests}</strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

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
            {productFilter !== 'all' && (
              <span style={{ fontSize: '0.72rem', color: '#fbbf24', fontWeight: 600 }}>
                • {PRODUCT_META[productFilter].shortLabel}
              </span>
            )}
          </h3>

          {filteredStores.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhum pré-cadastro encontrado para este filtro em <code>ct4_pending_stores</code>.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filteredStores.slice(0, 12).map((store) => {
                const pCode = normalizeProductCode(store.product_code);
                const pMeta = PRODUCT_META[pCode];
                return (
                  <div
                    key={store.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      background: '#0d1322',
                      border: '1px solid var(--border)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600 }}>{store.brand_name}</span>
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: '6px',
                            background: pMeta.isLabs ? '#f59e0b1a' : '#10b9811a',
                            color: pMeta.accent,
                          }}
                        >
                          {pCode}
                        </span>
                        {store.ref_code && (
                          <span
                            style={{
                              fontSize: '0.68rem',
                              fontWeight: 600,
                              padding: '2px 6px',
                              borderRadius: '6px',
                              background: '#3b82f622',
                              color: '#93c5fd',
                            }}
                          >
                            ref: {store.ref_code}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: '2px' }}>
                        /{store.slug} • {store.niche || 'geral'} • {formatDateTime(store.created_at)}
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: '999px',
                        whiteSpace: 'nowrap',
                        background:
                          store.status === 'provisioned' ? '#10b98122' : '#f59e0b22',
                        color: store.status === 'provisioned' ? 'var(--success)' : 'var(--warning)',
                      }}
                    >
                      {store.status === 'provisioned'
                        ? 'Ativa'
                        : store.status === 'founder_prereserve'
                          ? 'Fundador'
                          : 'Aguardando'}
                    </span>
                  </div>
                );
              })}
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
            {productFilter !== 'all' && (
              <span style={{ fontSize: '0.72rem', color: '#fbbf24', fontWeight: 600 }}>
                • {PRODUCT_META[productFilter].shortLabel}
              </span>
            )}
          </h3>

          {filteredSales.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhum evento registrado ainda para este filtro. Envie um webhook de teste pela Hotmart para
              validar em tempo real.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filteredSales.slice(0, 12).map((ev) => {
                const evProduct = resolveSaleProductCode(ev);
                const evRef =
                  extractReferralFromPayload(ev.raw_payload) ||
                  (ev.store_slug ? storeRefBySlug.get(ev.store_slug.toLowerCase()) || '' : '');
                return (
                  <div
                    key={ev.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      background: '#0d1322',
                      border: '1px solid var(--border)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 600 }}>
                          {ev.product_name || ev.product_id || ev.event_name}
                        </span>
                        <code style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>{evProduct}</code>
                        {evRef && (
                          <span
                            style={{
                              fontSize: '0.68rem',
                              fontWeight: 600,
                              padding: '2px 6px',
                              borderRadius: '6px',
                              background: '#3b82f622',
                              color: '#93c5fd',
                            }}
                          >
                            ref: {evRef}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: '2px' }}>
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
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Two columns: Ranking de Indicações (ref_code) + Mural de Lapidação (ct4_feature_requests) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
          gap: '16px',
        }}
      >
        {/* Ranking de Indicações (ref_code) */}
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
              gap: '8px',
              marginBottom: '12px',
            }}
          >
            <h3
              style={{
                margin: 0,
                fontSize: '0.98rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Award size={17} color="#60a5fa" />
              Ranking de Indicações (<code>?ref=&#123;slug&#125;</code>)
            </h3>
            <span style={{ fontSize: '0.74rem', color: '#93c5fd', fontWeight: 700 }}>
              Comissão: R$ 80 / venda
            </span>
          </div>

          {referralRanking.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhuma indicação registrada ainda via <code>?ref=&#123;slug&#125;</code> ou{' '}
              <code>sck=ref_&#123;slug&#125;</code>.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {referralRanking.map((row, idx) => (
                <div
                  key={row.refCode}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    background: '#0d1322',
                    border: '1px solid var(--border)',
                    fontSize: '0.82rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      #{idx + 1} • <code>{row.refCode}</code>
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: '2px' }}>
                      {row.preRegistrations} pré-cadastro(s) • {row.approvedSales} venda(s) aprovada(s)
                      {row.latestAt ? ` • último em ${formatDateTime(row.latestAt)}` : ''}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, color: row.commissionTotal > 0 ? 'var(--success)' : 'var(--muted)' }}>
                      {formatCurrency(row.commissionTotal)}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--muted)' }}>comissão</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Mural de Lapidação (ct4_feature_requests) */}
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
              gap: '8px',
              marginBottom: '12px',
              flexWrap: 'wrap',
            }}
          >
            <h3
              style={{
                margin: 0,
                fontSize: '0.98rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <Lightbulb size={17} color="#fbbf24" />
              Mural de Lapidação (<code>ct4_feature_requests</code>)
            </h3>
            <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>
              Ordenado por votos
            </span>
          </div>

          {featureUpdateError && (
            <div
              style={{
                background: '#f59e0b1a',
                border: '1px solid #f59e0b44',
                color: '#fbbf24',
                padding: '10px 12px',
                borderRadius: '8px',
                fontSize: '0.78rem',
                marginBottom: '10px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
              }}
            >
              <span>{featureUpdateError}</span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: '0.74rem', padding: '4px 8px' }}
                onClick={() => void handleCopy('feature_sql', FEATURE_UPDATE_SQL_SNIPPET)}
              >
                {copiedKey === 'feature_sql' ? <Check size={12} /> : <Copy size={12} />}
                {copiedKey === 'feature_sql' ? 'SQL Copiado!' : 'Copiar SQL'}
              </button>
            </div>
          )}

          {featureTableMissing ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Tabela <code>ct4_feature_requests</code> ainda não encontrada no Supabase.
            </p>
          ) : featureRequests.length === 0 ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', margin: 0 }}>
              Nenhuma sugestão enviada pelos clientes ainda.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {featureRequests.map((item) => {
                const statusNorm = normalizeFeatureStatus(item.status);
                const statusMeta = getFeatureStatusMeta(statusNorm);
                const isUpdating = updatingFeatureId === item.id;
                const rawCat = String(item.category || '').trim().toLowerCase();
                const textForClass = `${item.title || ''} ${item.description || ''}`
                  .toLowerCase()
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '');
                const autoClass =
                  rawCat === 'bug' || rawCat === 'melhoria' || rawCat === 'novo_nicho'
                    ? rawCat
                    : /\b(erro|bug|quebr|nao funciona|trav|falha|404|500|branco|sumiu)\b/.test(textForClass)
                      ? 'bug'
                      : /\b(nicho|segmento|ramo|template|modelo|barbearia|pizzaria|petshop|clinica|imobili|restaurante|oficina|otica|estetica)\b/.test(textForClass)
                        ? 'novo_nicho'
                        : 'melhoria';
                const classBadge =
                  autoClass === 'bug'
                    ? { label: '🐛 Bug', bg: '#ef444422', color: '#f87171' }
                    : autoClass === 'novo_nicho'
                      ? { label: '🌱 Novo Nicho', bg: '#10b98122', color: '#34d399' }
                      : { label: '✨ Melhoria', bg: '#38bdf822', color: '#38bdf8' };
                const executionPrompt = [
                  `# Tarefa do Mural de Lapidação (${classBadge.label})`,
                  `- Repositório alvo: C:\\Users\\shev\\Documents\\ct4`,
                  `- Classificação: ${autoClass} | Votos: ${item.votes} | Loja origem: /${item.store_slug}`,
                  `- Título: ${item.title}`,
                  item.description ? `- Detalhes: ${item.description}` : null,
                  `- Ação esperada: Ler ECOSYSTEM_STATE.md, implementar a solução no ct4 preservando GA4/Clarity e validar antes do push.`,
                ]
                  .filter(Boolean)
                  .join('\n');
                const promptKey = `feature_prompt_${item.id}`;
                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: '#0d1322',
                      border: '1px solid var(--border)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: '999px',
                            background: '#1e293b',
                            color: '#fbbf24',
                          }}
                        >
                          <ThumbsUp size={11} />
                          {item.votes}
                        </span>
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: classBadge.bg,
                            color: classBadge.color,
                          }}
                        >
                          {classBadge.label}
                        </span>
                        <span style={{ fontWeight: 600 }}>{item.title}</span>
                      </div>
                      {item.description && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: '3px' }}>
                          {item.description}
                        </div>
                      )}
                      <div style={{ fontSize: '0.72rem', color: 'var(--muted)', marginTop: '3px' }}>
                        /{item.store_slug} • {autoClass} • {formatDateTime(item.created_at)}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: statusMeta.bg,
                          color: statusMeta.color,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {statusMeta.label}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => void handleCopy(promptKey, executionPrompt)}
                          style={{
                            fontSize: '0.7rem',
                            padding: '4px 8px',
                            whiteSpace: 'nowrap',
                            borderColor: '#38bdf844',
                            color: copiedKey === promptKey ? '#34d399' : '#7dd3fc',
                          }}
                        >
                          {copiedKey === promptKey ? '✅ Prompt Copiado!' : '⚡ Gerar Prompt de Execução'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={isUpdating}
                          onClick={() => void handleAdvanceFeatureStatus(item)}
                          style={{
                            fontSize: '0.7rem',
                            padding: '4px 8px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isUpdating ? 'Salvando...' : statusMeta.nextLabel}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
