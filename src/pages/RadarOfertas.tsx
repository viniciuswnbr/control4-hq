import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Compass,
  ExternalLink,
  EyeOff,
  Flame,
  Loader2,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShoppingBasket,
  Star,
  Store,
  Trophy,
  Truck,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import './RadarOfertas.css';

interface RadarExecucao {
  id: string;
  status: string;
  tipo?: string | null;
  produto_id?: string | null;
  store_filter?: string | null;
  criado_em?: string | null;
  created_at?: string | null;
  atualizado_em?: string | null;
  finalizado_em?: string | null;
}

interface RadarSupermarketSync {
  supermarket: 'Tauste' | 'Carrefour' | 'Nagumo' | 'Pão de Açúcar' | string;
  status: 'idle' | 'updating' | 'done' | 'error' | string;
  progress_current: number;
  progress_total: number;
  last_updated_at?: string | null;
  next_scheduled_hint?: string | null;
}

interface StorePriceEntry {
  price: number | null;
  previous_price?: number | null;
  lowest_price?: number | null;
  link?: string | null;
  matched_title?: string | null;
  updated_at?: string | null;
}

interface RadarProduto {
  id: string;
  nome?: string | null;
  produto?: string | null;
  nome_produto?: string | null;
  matched_title?: string | null;
  exact_url?: string | null;
  category?: string | null;
  is_favorite?: boolean | null;
  is_curated?: boolean | null;
  preco_referencia: number;
  preco_anterior?: number | null;
  preco_atual?: number | null;
  menor_preco_encontrado?: number | null;
  menor_preco_historico?: number | null;
  super_oferta?: boolean | null;
  monitorado?: boolean | null;
  mercado_vencedor?: string | null;
  mercado?: string | null;
  supermercado?: string | null;
  loja?: string | null;
  link_oferta?: string | null;
  atualizado_em?: string | null;
  ultima_atualizacao?: string | null;
  prices_by_store?: Record<string, StorePriceEntry> | null;
}

interface DeliveryShortcut {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  brandClass: string;
}

interface CatalogoDescobertaItem {
  id: string;
  supermarket: StoreName | string;
  title: string;
  price: number | null;
  link?: string | null;
  category?: string | null;
  search_term?: string | null;
  updated_at?: string | null;
}

const SUPERMARKETS_ORDER = ['Tauste', 'Carrefour', 'Nagumo', 'Pão de Açúcar'] as const;
type StoreName = (typeof SUPERMARKETS_ORDER)[number];

const STORE_SUBTITLE: Partial<Record<StoreName, string>> = {
  'Pão de Açúcar': 'Av. Independência',
};

function getStoreDisplayLabel(store: string): string {
  return store === 'Pão de Açúcar' ? 'Pão de Açúcar (Av. Independência)' : store;
}

const DEFAULT_SYNC_ROWS: RadarSupermarketSync[] = [
  { supermarket: 'Tauste', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '07:00 / 16:00' },
  { supermarket: 'Carrefour', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '07:00 / 16:00' },
  { supermarket: 'Nagumo', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '07:00 / 16:00' },
  { supermarket: 'Pão de Açúcar', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '07:00 / 16:00' },
];

const DELIVERY_SHORTCUTS: DeliveryShortcut[] = [
  {
    id: 'ifood',
    title: 'iFood (Até R$ 10)',
    subtitle: 'Filtrar entrega grátis no app',
    href: 'https://www.ifood.com.br/busca?q=promocao%2010%20reais',
    brandClass: 'brand-ifood',
  },
  {
    id: '99food',
    title: '99Food (Ofertas)',
    subtitle: 'Cupons e frete grátis',
    href: 'https://99app.com/99food/',
    brandClass: 'brand-99food',
  },
  {
    id: 'rappi',
    title: 'Rappi (Até R$ 10)',
    subtitle: 'Restaurantes e express',
    href: 'https://www.rappi.com.br/search?query=ate%2010%20reais',
    brandClass: 'brand-rappi',
  },
  {
    id: 'aiqfome',
    title: 'AiQFome Taubaté',
    subtitle: 'Entrega grátis local',
    href: 'https://aiqfome.com/SP/taubate',
    brandClass: 'brand-aiqfome',
  },
];

const STALE_EXECUCAO_MS = 10 * 60 * 1000;

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function formatBRL(value: number): string {
  return brlFormatter.format(value);
}

function formatHourMinute(isoDate?: string | null): string {
  if (!isoDate) return '';
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function isUpdatedRecently(isoDate?: string | null): boolean {
  if (!isoDate) return false;
  const dt = new Date(isoDate).getTime();
  return Number.isFinite(dt) && Date.now() - dt < 5 * 60 * 1000;
}

function getProdutoNome(item: RadarProduto): string {
  return item.nome || item.produto || item.nome_produto || 'Produto';
}

function getMercadoNome(item: RadarProduto): string | null {
  return (
    item.mercado_vencedor ||
    item.mercado ||
    item.supermercado ||
    item.loja ||
    null
  );
}

function getStoreEntries(item: RadarProduto): Record<StoreName, StorePriceEntry | null> {
  const result: Record<StoreName, StorePriceEntry | null> = {
    Tauste: null,
    Carrefour: null,
    Nagumo: null,
    'Pão de Açúcar': null,
  };

  if (item.prices_by_store && typeof item.prices_by_store === 'object') {
    for (const store of SUPERMARKETS_ORDER) {
      const entry = item.prices_by_store[store];
      if (entry && typeof entry.price === 'number' && entry.price > 0) {
        result[store] = entry;
      }
    }
  }

  // Fallback para itens antigos que ainda não têm prices_by_store populado
  const winner = getMercadoNome(item);
  const currentPrice = getPrecoAtual(item);
  if (
    winner &&
    (SUPERMARKETS_ORDER as readonly string[]).includes(winner) &&
    !result[winner as StoreName] &&
    currentPrice !== null
  ) {
    result[winner as StoreName] = {
      price: currentPrice,
      previous_price: item.preco_anterior !== null && item.preco_anterior !== undefined ? Number(item.preco_anterior) : null,
      lowest_price: getMenorHistorico(item),
      link: item.link_oferta || item.exact_url || null,
      matched_title: item.matched_title || null,
      updated_at: item.ultima_atualizacao || item.atualizado_em || null,
    };
  }

  return result;
}

function getComparisonSummary(item: RadarProduto): {
  cheapestStore: StoreName | null;
  cheapestPrice: number | null;
  cheapestLink: string | null;
  highestPrice: number | null;
  savingsVsHighest: number | null;
  entries: Record<StoreName, StorePriceEntry | null>;
} {
  const entries = getStoreEntries(item);
  const priced = SUPERMARKETS_ORDER
    .map((store) => ({ store, entry: entries[store] }))
    .filter(
      (x): x is { store: StoreName; entry: StorePriceEntry & { price: number } } =>
        x.entry !== null && typeof x.entry.price === 'number' && x.entry.price > 0
    );

  if (priced.length === 0) {
    const fallbackPrice = getPrecoAtual(item);
    const fallbackStore = getMercadoNome(item);
    return {
      cheapestStore:
        fallbackStore && (SUPERMARKETS_ORDER as readonly string[]).includes(fallbackStore)
          ? (fallbackStore as StoreName)
          : null,
      cheapestPrice: fallbackPrice,
      cheapestLink: item.link_oferta || item.exact_url || null,
      highestPrice: fallbackPrice,
      savingsVsHighest: null,
      entries,
    };
  }

  const minItem = priced.reduce((a, b) => (b.entry.price < a.entry.price ? b : a));
  const maxItem = priced.reduce((a, b) => (b.entry.price > a.entry.price ? b : a));
  const savings = priced.length >= 2 ? maxItem.entry.price - minItem.entry.price : null;

  return {
    cheapestStore: minItem.store,
    cheapestPrice: minItem.entry.price,
    cheapestLink: minItem.entry.link || item.link_oferta || item.exact_url || null,
    highestPrice: maxItem.entry.price,
    savingsVsHighest: savings !== null && savings > 0.01 ? savings : null,
    entries,
  };
}

function getPrecoAtual(item: RadarProduto): number | null {
  if (item.preco_atual !== null && item.preco_atual !== undefined) {
    return Number(item.preco_atual);
  }
  if (item.menor_preco_encontrado !== null && item.menor_preco_encontrado !== undefined) {
    return Number(item.menor_preco_encontrado);
  }
  return null;
}

function getMenorHistorico(item: RadarProduto): number | null {
  if (item.menor_preco_historico !== null && item.menor_preco_historico !== undefined) {
    return Number(item.menor_preco_historico);
  }
  return getPrecoAtual(item);
}

function getPrecoAnterior(item: RadarProduto): number | null {
  if (item.preco_anterior !== null && item.preco_anterior !== undefined) {
    return Number(item.preco_anterior);
  }
  return null;
}

function getDescontoInfo(item: RadarProduto): {
  valor: number | null;
  percentual: number | null;
} {
  const prev = getPrecoAnterior(item);
  const base = prev !== null && prev > 0 ? prev : Number(item.preco_referencia || 0);
  const atual = getPrecoAtual(item);

  if (atual === null || base <= 0) {
    return { valor: null, percentual: null };
  }

  const valor = base - atual;
  const percentual = (valor / base) * 100;
  return { valor, percentual };
}

function getExecucaoTimestamp(exec: RadarExecucao): string {
  return exec.atualizado_em || exec.criado_em || exec.created_at || '';
}

function sortByDesconto(items: RadarProduto[]): RadarProduto[] {
  return [...items].sort((a, b) => {
    const descA = getDescontoInfo(a).percentual ?? -999;
    const descB = getDescontoInfo(b).percentual ?? -999;
    if (descB !== descA) return descB - descA;
    const dateA = a.atualizado_em ? new Date(a.atualizado_em).getTime() : 0;
    const dateB = b.atualizado_em ? new Date(b.atualizado_em).getTime() : 0;
    return dateB - dateA;
  });
}

export function RadarOfertas() {
  const [mainTab, setMainTab] = useState<'favoritos' | 'catalogo' | 'explorar' | 'delivery'>('favoritos');
  const [storeFilter, setStoreFilter] = useState<'Todos' | StoreName>('Todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('Todas');
  const [onlyPromocoes, setOnlyPromocoes] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedList, setCopiedList] = useState(false);

  const [produtos, setProdutos] = useState<RadarProduto[]>([]);
  const [syncList, setSyncList] = useState<RadarSupermarketSync[]>(DEFAULT_SYNC_ROWS);
  const [loadingProdutos, setLoadingProdutos] = useState(true);

  const [catalogoDescoberto, setCatalogoDescoberto] = useState<CatalogoDescobertaItem[]>([]);
  const [loadingDescoberta, setLoadingDescoberta] = useState(true);
  const [exploreTerm, setExploreTerm] = useState('');
  const [exploreStoreFilter, setExploreStoreFilter] = useState<'Todos' | StoreName>('Todos');
  const [exploreFilterText, setExploreFilterText] = useState('');
  const [exploreExecStatus, setExploreExecStatus] = useState<string | null>(null);
  const [submittingExplore, setSubmittingExplore] = useState(false);
  const [selectedCatalogIds, setSelectedCatalogIds] = useState<string[]>([]);
  const [addingCatalogIds, setAddingCatalogIds] = useState<Record<string, boolean>>({});
  const [removingCatalogIds, setRemovingCatalogIds] = useState<Record<string, boolean>>({});

  const [favoritesExecStatus, setFavoritesExecStatus] = useState<string | null>(null);
  const [submittingFavorites, setSubmittingFavorites] = useState(false);

  const [blockAllExecStatus, setBlockAllExecStatus] = useState<string | null>(null);
  const [submittingBlockAll, setSubmittingBlockAll] = useState(false);

  const [togglingFavId, setTogglingFavId] = useState<string | null>(null);
  const [showSuccessBanner, setShowSuccessBanner] = useState(false);
  const [successMessage, setSuccessMessage] = useState('Preços atualizados com sucesso!');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadProdutos = useCallback(async () => {
    const { data, error } = await supabase
      .from('radar_produtos')
      .select('*')
      .order('atualizado_em', { ascending: false });

    if (error) {
      setErrorMsg('Não foi possível carregar o catálogo.');
    } else if (data) {
      setProdutos(sortByDesconto(data as RadarProduto[]));
    }
    setLoadingProdutos(false);
  }, []);

  const loadCatalogoDescoberto = useCallback(async () => {
    const { data, error } = await supabase
      .from('radar_catalogo_descoberta')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(500);

    if (error) {
      setErrorMsg(`Erro ao carregar catálogo descoberto: ${error.message}`);
    } else if (data) {
      setCatalogoDescoberto(data as CatalogoDescobertaItem[]);
    }
    setLoadingDescoberta(false);
  }, []);

  const loadSyncStatus = useCallback(async () => {
    const { data } = await supabase.from('radar_supermarket_sync').select('*');

    if (data && data.length > 0) {
      const byName = new Map<string, RadarSupermarketSync>(
        (data as RadarSupermarketSync[]).map((row) => [row.supermarket, row])
      );
      setSyncList(
        SUPERMARKETS_ORDER.map((name) => {
          const fallback = DEFAULT_SYNC_ROWS.find((d) => d.supermarket === name)!;
          return byName.get(name) ?? fallback;
        })
      );
    }
  }, []);

  const loadLatestExecucoes = useCallback(async () => {
    const { data } = await supabase
      .from('radar_execucoes')
      .select('*')
      .in('tipo', ['favoritos', 'bloco', 'sync_all', 'explorar_catalogo'])
      .order('criado_em', { ascending: false })
      .limit(15);

    if (!data) return;
    const rows = data as RadarExecucao[];

    const latestFav = rows.find((r) => r.tipo === 'favoritos');
    if (latestFav) {
      const ts = getExecucaoTimestamp(latestFav);
      const ageMs = ts ? Date.now() - new Date(ts).getTime() : 0;
      const isFresh = Number.isFinite(ageMs) && ageMs < STALE_EXECUCAO_MS;
      if (isFresh && (latestFav.status === 'pendente' || latestFav.status === 'rodando')) {
        setFavoritesExecStatus(latestFav.status);
      } else {
        setFavoritesExecStatus(null);
      }
    }

    const latestBlock = rows.find((r) => r.tipo === 'bloco' || r.tipo === 'sync_all');
    if (latestBlock) {
      const ts = getExecucaoTimestamp(latestBlock);
      const ageMs = ts ? Date.now() - new Date(ts).getTime() : 0;
      const isFresh = Number.isFinite(ageMs) && ageMs < STALE_EXECUCAO_MS;
      if (isFresh && (latestBlock.status === 'pendente' || latestBlock.status === 'rodando')) {
        setBlockAllExecStatus(latestBlock.status);
      } else {
        setBlockAllExecStatus(null);
      }
    }

    const latestExplore = rows.find((r) => r.tipo === 'explorar_catalogo');
    if (latestExplore) {
      const ts = getExecucaoTimestamp(latestExplore);
      const ageMs = ts ? Date.now() - new Date(ts).getTime() : 0;
      const isFresh = Number.isFinite(ageMs) && ageMs < STALE_EXECUCAO_MS;
      if (isFresh && (latestExplore.status === 'pendente' || latestExplore.status === 'rodando')) {
        setExploreExecStatus(latestExplore.status);
      } else {
        setExploreExecStatus(null);
      }
    }
  }, []);

  useEffect(() => {
    const previousTitle = document.title;
    const previousBg = document.body.style.background;
    const previousPadding = document.body.style.padding;
    const previousColor = document.body.style.color;

    document.title = 'Radar de Ofertas — Spazio Trevile';
    document.body.style.background = '#f4f6f9';
    document.body.style.padding = '0';
    document.body.style.color = '#0f172a';

    return () => {
      document.title = previousTitle;
      document.body.style.background = previousBg;
      document.body.style.padding = previousPadding;
      document.body.style.color = previousColor;
    };
  }, []);

  useEffect(() => {
    void Promise.all([
      loadProdutos(),
      loadCatalogoDescoberto(),
      loadSyncStatus(),
      loadLatestExecucoes(),
    ]);

    const channel = supabase
      .channel('radar-ofertas-v3-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'radar_execucoes' },
        (payload) => {
          const row = payload.new as RadarExecucao | undefined;
          if (!row?.status) return;

          if (row.tipo === 'favoritos') {
            if (row.status === 'pendente' || row.status === 'rodando') {
              setFavoritesExecStatus(row.status);
              setShowSuccessBanner(false);
            } else if (row.status === 'concluido') {
              setFavoritesExecStatus(null);
              setSuccessMessage('Preços dos favoritos atualizados com sucesso!');
              setShowSuccessBanner(true);
              void loadProdutos();
            } else if (row.status === 'erro') {
              setFavoritesExecStatus(null);
              setErrorMsg('Erro ao atualizar preços dos favoritos.');
            }
            return;
          }

          if (row.tipo === 'explorar_catalogo') {
            if (row.status === 'pendente' || row.status === 'rodando') {
              setExploreExecStatus(row.status);
              setShowSuccessBanner(false);
            } else if (row.status === 'concluido') {
              setExploreExecStatus(null);
              setSuccessMessage('Catálogo dos supermercados atualizado com novos itens!');
              setShowSuccessBanner(true);
              void loadCatalogoDescoberto();
            } else if (row.status === 'erro') {
              setExploreExecStatus(null);
              setErrorMsg('Erro ao explorar catálogo dos supermercados.');
            }
            return;
          }

          if (row.tipo === 'bloco' || row.tipo === 'sync_all') {
            if (row.status === 'pendente' || row.status === 'rodando') {
              setBlockAllExecStatus(row.status);
              setShowSuccessBanner(false);
            } else if (row.status === 'concluido') {
              setBlockAllExecStatus(null);
              setSuccessMessage('4 supermercados atualizados em blocos com sucesso!');
              setShowSuccessBanner(true);
              void Promise.all([loadSyncStatus(), loadProdutos()]);
            } else if (row.status === 'erro') {
              setBlockAllExecStatus(null);
              setErrorMsg('Erro ao atualizar blocos dos supermercados.');
            }
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'radar_supermarket_sync' },
        () => {
          void loadSyncStatus();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'radar_produtos' },
        () => {
          void loadProdutos();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'radar_catalogo_descoberta' },
        () => {
          void loadCatalogoDescoberto();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadProdutos, loadCatalogoDescoberto, loadSyncStatus, loadLatestExecucoes]);

  const anyStoreUpdating = useMemo(
    () => syncList.some((s) => s.status === 'updating'),
    [syncList]
  );

  const isUpdatingBlockAll =
    submittingBlockAll ||
    blockAllExecStatus === 'pendente' ||
    blockAllExecStatus === 'rodando' ||
    anyStoreUpdating;

  // Polling leve a cada 4 segundos enquanto algum mercado estiver em updating ou bloco rodando
  useEffect(() => {
    if (!isUpdatingBlockAll) return;
    const interval = window.setInterval(() => {
      void Promise.all([loadSyncStatus(), loadProdutos()]);
    }, 4000);
    return () => window.clearInterval(interval);
  }, [isUpdatingBlockAll, loadSyncStatus, loadProdutos]);

  useEffect(() => {
    if (favoritesExecStatus !== 'pendente') return;
    const timer = window.setTimeout(() => {
      setFavoritesExecStatus(null);
      setErrorMsg(
        'O worker local não respondeu em 30s. Verifique se o radar_worker.py está ativo.'
      );
    }, 30000);
    return () => window.clearTimeout(timer);
  }, [favoritesExecStatus]);

  useEffect(() => {
    if (blockAllExecStatus !== 'pendente') return;
    const timer = window.setTimeout(() => {
      setBlockAllExecStatus(null);
      setErrorMsg(
        'O worker local não iniciou os blocos em 30s. Verifique se o radar_worker.py está ativo.'
      );
    }, 30000);
    return () => window.clearTimeout(timer);
  }, [blockAllExecStatus]);

  const favoritos = useMemo(
    () => produtos.filter((item) => Boolean(item.is_favorite)),
    [produtos]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    produtos.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return ['Todas', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'))];
  }, [produtos]);

  const catalogoFiltrado = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return produtos.filter((item) => {
      if (q) {
        const nome = getProdutoNome(item).toLowerCase();
        const cat = (item.category || '').toLowerCase();
        if (!nome.includes(q) && !cat.includes(q)) return false;
      }
      if (storeFilter !== 'Todos') {
        const comp = getComparisonSummary(item);
        if (comp.cheapestStore !== storeFilter) return false;
      }
      if (categoryFilter !== 'Todas') {
        if ((item.category || 'Mercearia') !== categoryFilter) return false;
      }
      if (onlyPromocoes) {
        const { valor } = getDescontoInfo(item);
        if (valor === null || valor <= 0) return false;
      }
      return true;
    });
  }, [produtos, searchQuery, storeFilter, categoryFilter, onlyPromocoes]);

  // Resumo Comparativo Hoje: vitórias por loja + valor total da cesta por mercado
  const resumoComparativo = useMemo(() => {
    const wins: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0, 'Pão de Açúcar': 0 };
    const basketTotal: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0, 'Pão de Açúcar': 0 };
    const basketCount: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0, 'Pão de Açúcar': 0 };

    produtos.forEach((item) => {
      const comp = getComparisonSummary(item);
      if (comp.cheapestStore) {
        wins[comp.cheapestStore] += 1;
      }
      for (const store of SUPERMARKETS_ORDER) {
        const entry = comp.entries[store];
        if (entry && typeof entry.price === 'number') {
          basketTotal[store] += entry.price;
          basketCount[store] += 1;
        }
      }
    });

    const rankedStores = [...SUPERMARKETS_ORDER].sort((a, b) => wins[b] - wins[a]);
    return { wins, basketTotal, basketCount, rankedStores };
  }, [produtos]);

  const activeBlockProgress = useMemo(() => {
    const idx = syncList.findIndex((s) => s.status === 'updating');
    if (idx === -1) return null;
    const current = syncList[idx];
    return `Bloco ${idx + 1}/${SUPERMARKETS_ORDER.length}: ${current.supermarket} (${current.progress_current}/${current.progress_total})...`;
  }, [syncList]);

  const handleAtualizarFavoritos = async () => {
    setErrorMsg(null);
    setShowSuccessBanner(false);

    if (favoritos.length === 0) {
      setErrorMsg('Marque pelo menos 1 item com estrela (★) antes de atualizar os favoritos.');
      return;
    }

    setSubmittingFavorites(true);
    const { error } = await supabase
      .from('radar_execucoes')
      .insert({ tipo: 'favoritos', status: 'pendente' });
    setSubmittingFavorites(false);

    if (error) {
      setErrorMsg(`Erro ao solicitar atualização dos favoritos: ${error.message}`);
      return;
    }

    setFavoritesExecStatus('pendente');
  };

  const handleAtualizarTresSupermercados = async () => {
    setErrorMsg(null);
    setShowSuccessBanner(false);
    setSubmittingBlockAll(true);

    const { error } = await supabase.from('radar_execucoes').insert({
      tipo: 'bloco',
      store_filter: 'all',
      status: 'pendente',
    });

    setSubmittingBlockAll(false);

    if (error) {
      setErrorMsg(`Erro ao iniciar atualização dos 4 supermercados: ${error.message}`);
      return;
    }

    setBlockAllExecStatus('pendente');
  };

  const handleToggleFavorite = async (item: RadarProduto) => {
    setErrorMsg(null);
    const nextValue = !Boolean(item.is_favorite);
    setTogglingFavId(item.id);

    setProdutos((prev) =>
      sortByDesconto(
        prev.map((p) => (p.id === item.id ? { ...p, is_favorite: nextValue } : p))
      )
    );

    const { error } = await supabase
      .from('radar_produtos')
      .update({ is_favorite: nextValue })
      .eq('id', item.id);

    setTogglingFavId(null);

    if (error) {
      setErrorMsg('Não foi possível atualizar o favorito.');
      void loadProdutos();
    }
  };

  const isExploringCatalog =
    submittingExplore ||
    exploreExecStatus === 'pendente' ||
    exploreExecStatus === 'rodando';

  const existingProductNames = useMemo(() => {
    const set = new Set<string>();
    produtos.forEach((p) => {
      const n = getProdutoNome(p).trim().toLowerCase();
      if (n) set.add(n);
      if (p.matched_title) set.add(p.matched_title.trim().toLowerCase());
    });
    return set;
  }, [produtos]);

  const catalogoDescobertoFiltrado = useMemo(() => {
    const q = exploreFilterText.trim().toLowerCase();
    return catalogoDescoberto.filter((item) => {
      if (exploreStoreFilter !== 'Todos' && item.supermarket !== exploreStoreFilter) {
        return false;
      }
      if (q) {
        const title = item.title.toLowerCase();
        const cat = (item.category || '').toLowerCase();
        const term = (item.search_term || '').toLowerCase();
        if (!title.includes(q) && !cat.includes(q) && !term.includes(q)) return false;
      }
      return true;
    });
  }, [catalogoDescoberto, exploreStoreFilter, exploreFilterText]);

  const handleExplorarCatalogo = async (customTerm?: string) => {
    setErrorMsg(null);
    setShowSuccessBanner(false);
    setSubmittingExplore(true);

    const termClean = (customTerm || '').trim();
    const storeFilterVal = termClean ? `all|${termClean}` : 'all';

    const { error } = await supabase.from('radar_execucoes').insert({
      tipo: 'explorar_catalogo',
      store_filter: storeFilterVal,
      status: 'pendente',
    });

    setSubmittingExplore(false);

    if (error) {
      setErrorMsg(`Erro ao iniciar exploração do catálogo: ${error.message}`);
      return;
    }

    setExploreExecStatus('pendente');
  };

  const handleToggleSelectCatalogItem = (id: string) => {
    setSelectedCatalogIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddDiscoveredItems = async (
    itemsToAdd: CatalogoDescobertaItem[],
    markFavorite: boolean
  ) => {
    if (itemsToAdd.length === 0) return;
    setErrorMsg(null);
    setShowSuccessBanner(false);

    const loadingPatch: Record<string, boolean> = {};
    itemsToAdd.forEach((it) => {
      loadingPatch[it.id] = true;
    });
    setAddingCatalogIds((prev) => ({ ...prev, ...loadingPatch }));

    const nowIso = new Date().toISOString();
    const rowsToInsert = itemsToAdd
      .filter((it) => !existingProductNames.has(it.title.trim().toLowerCase()))
      .map((it) => {
        const priceVal = typeof it.price === 'number' && it.price > 0 ? it.price : null;
        return {
          nome: it.title,
          preco_referencia: priceVal ?? 10,
          menor_preco_encontrado: priceVal,
          preco_atual: priceVal,
          menor_preco_historico: priceVal,
          mercado_vencedor: it.supermarket,
          link_oferta: it.link || null,
          exact_url: it.link || null,
          matched_title: it.title,
          category: it.category || 'Geral',
          is_favorite: markFavorite,
          is_curated: false,
          monitorado: true,
          atualizado_em: nowIso,
          ultima_atualizacao: nowIso,
          prices_by_store: priceVal
            ? {
                [it.supermarket]: {
                  price: priceVal,
                  previous_price: null,
                  lowest_price: priceVal,
                  link: it.link || null,
                  matched_title: it.title,
                  updated_at: nowIso,
                },
              }
            : {},
        };
      });

    if (rowsToInsert.length > 0) {
      const optionalCols = new Set([
        'preco_atual',
        'menor_preco_historico',
        'ultima_atualizacao',
        'prices_by_store',
        'matched_title',
        'exact_url',
        'is_curated',
      ]);
      let payloadRows: Record<string, unknown>[] = rowsToInsert.map((r) => ({ ...r }));
      let insertError: { message: string } | null = null;

      for (let attempt = 0; attempt <= optionalCols.size; attempt += 1) {
        const { error } = await supabase.from('radar_produtos').insert(payloadRows);
        if (!error) {
          insertError = null;
          break;
        }
        insertError = error;
        const match = error.message.match(/Could not find the '([^']+)' column/);
        if (match && optionalCols.has(match[1])) {
          const missingCol = match[1];
          payloadRows = payloadRows.map((row) => {
            const copy = { ...row };
            delete copy[missingCol];
            return copy;
          });
          continue;
        }
        break;
      }

      if (insertError) {
        setErrorMsg(`Erro ao adicionar item(ns): ${insertError.message}`);
      } else {
        setSuccessMessage(
          `${rowsToInsert.length} ${rowsToInsert.length === 1 ? 'item adicionado' : 'itens adicionados'} à sua lista${markFavorite ? ' e aos Favoritos' : ''}!`
        );
        setShowSuccessBanner(true);
        setSelectedCatalogIds((prev) =>
          prev.filter((id) => !itemsToAdd.some((it) => it.id === id))
        );
        await loadProdutos();
      }
    } else {
      setSuccessMessage('Os itens selecionados já estão na sua lista.');
      setShowSuccessBanner(true);
    }

    setAddingCatalogIds((prev) => {
      const next = { ...prev };
      itemsToAdd.forEach((it) => {
        delete next[it.id];
      });
      return next;
    });
  };

  const handleRemoveFromCatalog = async (itemsToRemove: CatalogoDescobertaItem[]) => {
    if (itemsToRemove.length === 0) return;
    setErrorMsg(null);
    setShowSuccessBanner(false);

    const idsToRemove = itemsToRemove.map((it) => it.id);
    const loadingPatch: Record<string, boolean> = {};
    idsToRemove.forEach((id) => {
      loadingPatch[id] = true;
    });
    setRemovingCatalogIds((prev) => ({ ...prev, ...loadingPatch }));

    const { error } = await supabase
      .from('radar_catalogo_descoberta')
      .delete()
      .in('id', idsToRemove);

    if (error) {
      setErrorMsg(`Erro ao retirar item(ns) do catálogo: ${error.message}`);
    } else {
      const removedSet = new Set(idsToRemove);
      setCatalogoDescoberto((prev) => prev.filter((it) => !removedSet.has(it.id)));
      setSelectedCatalogIds((prev) => prev.filter((id) => !removedSet.has(id)));
      setSuccessMessage(
        `${idsToRemove.length} ${idsToRemove.length === 1 ? 'item retirado' : 'itens retirados'} do catálogo.`
      );
      setShowSuccessBanner(true);
    }

    setRemovingCatalogIds((prev) => {
      const next = { ...prev };
      idsToRemove.forEach((id) => {
        delete next[id];
      });
      return next;
    });
  };

  const isUpdatingFavorites =
    submittingFavorites ||
    favoritesExecStatus === 'pendente' ||
    favoritesExecStatus === 'rodando';

  const handleCopyByMarket = async () => {
    if (favoritos.length === 0) return;

    const grouped: Record<string, string[]> = {
      Tauste: [],
      Carrefour: [],
      Nagumo: [],
      'Sem preço definido': [],
    };

    favoritos.forEach((item) => {
      const nome = getProdutoNome(item);
      const comp = getComparisonSummary(item);
      if (comp.cheapestStore && comp.cheapestPrice !== null) {
        grouped[comp.cheapestStore].push(`- ${nome}: ${formatBRL(comp.cheapestPrice)}`);
      } else {
        grouped['Sem preço definido'].push(`- ${nome}: aguardando consulta`);
      }
    });

    const lines: string[] = ['🛒 Lista de Favoritos por Mercado (Spazio Trevile)'];
    for (const groupName of [...SUPERMARKETS_ORDER, 'Sem preço definido']) {
      const itemsList = grouped[groupName];
      if (itemsList.length > 0) {
        lines.push('', `📍 ${groupName} (${itemsList.length}):`, ...itemsList);
      }
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedList(true);
      window.setTimeout(() => setCopiedList(false), 2500);
    } catch {
      setErrorMsg('Não foi possível copiar para a área de transferência.');
    }
  };

  const buildWhatsAppShareUrl = (item: RadarProduto): string => {
    const nome = getProdutoNome(item);
    const comp = getComparisonSummary(item);
    const lines: string[] = [`🛒 *${nome}*`];

    if (comp.cheapestStore && comp.cheapestPrice !== null) {
      lines.push(`🏆 Menor preço: *${formatBRL(comp.cheapestPrice)}* no *${comp.cheapestStore}*`);
    }

    const storePrices = SUPERMARKETS_ORDER
      .map((store) => {
        const entry = comp.entries[store];
        if (!entry || typeof entry.price !== 'number' || entry.price <= 0) return null;
        return `• ${store}: ${formatBRL(entry.price)}`;
      })
      .filter((line): line is string => line !== null);

    if (storePrices.length > 0) {
      lines.push('', ...storePrices);
    }

    if (comp.cheapestLink) {
      lines.push('', `🔗 ${comp.cheapestLink}`);
    }

    return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  const renderFavoriteCard = (item: RadarProduto) => {
    const nome = getProdutoNome(item);
    const comp = getComparisonSummary(item);
    const precoAtual = comp.cheapestPrice;
    const mercado = comp.cheapestStore;
    const menorHistorico = getMenorHistorico(item);
    const isFav = Boolean(item.is_favorite);
    const isItemRecord =
      precoAtual !== null && menorHistorico !== null && precoAtual <= menorHistorico + 0.001;

    return (
      <article key={item.id} className={`radar-fav-card ${isItemRecord ? 'is-record' : ''}`}>
        <div className="radar-fav-header">
          <div className="radar-fav-title-wrap">
            <div className="radar-product-top">
              <h3 className="radar-fav-title">{nome}</h3>
              {item.category && <span className="radar-category-chip">{item.category}</span>}
              {isItemRecord && (
                <span className="radar-record-badge">
                  <Flame size={12} />
                  Recorde de Preço
                </span>
              )}
            </div>
            {item.matched_title && (
              <span className="radar-matched-title" title={item.matched_title}>
                {item.matched_title}
              </span>
            )}
          </div>

          <div className="radar-fav-header-actions">
            <a
              href={buildWhatsAppShareUrl(item)}
              target="_blank"
              rel="noopener noreferrer"
              className="radar-whatsapp-btn"
              title={`Compartilhar ${nome} no WhatsApp`}
              aria-label={`Compartilhar ${nome} no WhatsApp`}
            >
              <MessageCircle size={16} />
              <span>WhatsApp</span>
            </a>

            <button
              type="button"
              className={`radar-star-btn ${isFav ? 'is-fav' : ''}`}
              disabled={togglingFavId === item.id}
              onClick={() => void handleToggleFavorite(item)}
              title={isFav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
              aria-label={isFav ? `Remover ${nome} dos favoritos` : `Favoritar ${nome}`}
            >
              <Star size={17} fill={isFav ? '#f59e0b' : 'none'} />
              <span>{isFav ? 'Favoritado' : 'Favoritar'}</span>
            </button>
          </div>
        </div>

        {/* Destaque de Menor Preço entre os 4 Mercados + Menor Histórico */}
        <div className="radar-fav-highlights">
          {mercado && precoAtual !== null ? (
            <div className="radar-winner-banner">
              <span className="radar-winner-pill">
                <Trophy size={14} />
                Menor Preço: {mercado} — {formatBRL(precoAtual)}
              </span>
              {comp.cheapestLink && (
                <a
                  href={comp.cheapestLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="radar-link-mini"
                >
                  Ver produto <ExternalLink size={12} />
                </a>
              )}
              {comp.savingsVsHighest !== null && (
                <span className="radar-savings-note">
                  Economia de {formatBRL(comp.savingsVsHighest)} frente ao maior
                </span>
              )}
            </div>
          ) : (
            <span className="radar-val-pending">Aguardando consulta nos 4 supermercados</span>
          )}

          {menorHistorico !== null && (
            <span className="radar-hist-chip">
              Menor Histórico: <strong>{formatBRL(menorHistorico)}</strong>
            </span>
          )}
        </div>

        {/* Comparativo lado a lado dos 4 mercados */}
        <div className="radar-store-grid">
          {SUPERMARKETS_ORDER.map((store) => {
            const entry = comp.entries[store];
            const isCheapest = mercado === store && entry !== null;
            const entryPrice = entry && typeof entry.price === 'number' ? entry.price : null;
            const prevPrice =
              entry && typeof entry.previous_price === 'number' && entry.previous_price > 0
                ? entry.previous_price
                : null;
            const delta = entryPrice !== null && prevPrice !== null ? entryPrice - prevPrice : null;
            const hasDrop = delta !== null && delta < -0.01;
            const hasRise = delta !== null && delta > 0.01;
            const storeLowest =
              entry && typeof entry.lowest_price === 'number' && entry.lowest_price > 0
                ? entry.lowest_price
                : menorHistorico;
            const isStoreRecord =
              entryPrice !== null && storeLowest !== null && entryPrice <= storeLowest + 0.001;
            const href = entry?.link || (mercado === store ? item.link_oferta || item.exact_url : null);

            return (
              <div
                key={store}
                className={`radar-store-box ${isCheapest ? 'is-cheapest' : ''} ${
                  store === 'Pão de Açúcar' ? 'is-pa-brand' : ''
                } ${entryPrice === null ? 'is-empty' : ''}`}
              >
                <div className="radar-store-box-top">
                  <span className="radar-store-box-name">
                    {store}
                    {STORE_SUBTITLE[store] && (
                      <span className="radar-store-unit-badge">{STORE_SUBTITLE[store]}</span>
                    )}
                  </span>
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="radar-link-mini"
                      title={`Abrir ${nome} no ${store}`}
                    >
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>

                {entryPrice !== null ? (
                  <div className="radar-store-box-prices">
                    <span className={`radar-store-box-curr ${isCheapest ? 'is-cheapest' : ''}`}>
                      {formatBRL(entryPrice)}
                    </span>

                    {prevPrice !== null && prevPrice !== entryPrice && (
                      <div className="radar-store-box-delta">
                        <span className={`radar-val-prev-sm ${hasDrop ? 'is-crossed' : ''}`}>
                          Ant: {formatBRL(prevPrice)}
                        </span>
                        {hasDrop && delta !== null && (
                          <span className="radar-delta-pill is-down">
                            ↓ -{formatBRL(Math.abs(delta))}
                          </span>
                        )}
                        {hasRise && delta !== null && (
                          <span className="radar-delta-pill is-up">
                            ↑ +{formatBRL(delta)}
                          </span>
                        )}
                      </div>
                    )}

                    {isStoreRecord && (
                      <span className="radar-record-mini">🔥 Recorde de Preço</span>
                    )}
                  </div>
                ) : (
                  <span className="radar-val-pending">Aguardando consulta</span>
                )}
              </div>
            );
          })}
        </div>
      </article>
    );
  };

  const renderProductRow = (item: RadarProduto) => {
    const nome = getProdutoNome(item);
    const precoAnterior = getPrecoAnterior(item);
    const comp = getComparisonSummary(item);
    const precoAtual = comp.cheapestPrice;
    const mercado = comp.cheapestStore;
    const menorHistorico = getMenorHistorico(item);

    const { valor: descontoValor, percentual: descontoPct } = getDescontoInfo(item);
    const isFav = Boolean(item.is_favorite);
    const isPromocao = descontoValor !== null && descontoValor > 0;
    const isSuperOferta =
      Boolean(item.super_oferta) || (descontoPct !== null && descontoPct >= 50);
    const isRecord =
      precoAtual !== null && menorHistorico !== null && precoAtual <= menorHistorico + 0.001;

    return (
      <div
        key={item.id}
        className={`radar-table-row ${
          isSuperOferta ? 'is-super-oferta' : isPromocao ? 'is-promo' : ''
        }`}
      >
        {/* Produto, Selo Mais Barato & Comparativo das 3 Lojas */}
        <div className="radar-cell radar-cell-product">
          <div className="radar-product-top">
            <span className="radar-cell-title">{nome}</span>
            {item.category && <span className="radar-category-chip">{item.category}</span>}
            {isRecord && (
              <span className="radar-record-badge">
                <Flame size={11} />
                Recorde
              </span>
            )}
          </div>

          {mercado && precoAtual !== null && (
            <div className="radar-winner-banner">
              <span className="radar-winner-pill">
                <Trophy size={13} />
                Mais barato: {mercado} — {formatBRL(precoAtual)}
              </span>
              {menorHistorico !== null && (
                <span className="radar-hist-inline">
                  Menor hist.: {formatBRL(menorHistorico)}
                </span>
              )}
            </div>
          )}

          {/* Pílulas comparativas das 4 lojas */}
          <div className="radar-compare-pills">
            {SUPERMARKETS_ORDER.map((store) => {
              const entry = comp.entries[store];
              const isCheapest = mercado === store && entry !== null;
              const isPa = store === 'Pão de Açúcar';
              if (!entry || typeof entry.price !== 'number') {
                return (
                  <span key={store} className={`radar-store-pill is-missing ${isPa ? 'is-pa-brand' : ''}`}>
                    {store}: —
                  </span>
                );
              }
              const href = entry.link || item.link_oferta || item.exact_url;
              return href ? (
                <a
                  key={store}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`radar-store-pill ${isCheapest ? 'is-cheapest' : ''} ${isPa ? 'is-pa-brand' : ''}`}
                  title={entry.matched_title || `Ver ${nome} no ${getStoreDisplayLabel(store)}`}
                >
                  {store}: {formatBRL(entry.price)} <ExternalLink size={11} />
                </a>
              ) : (
                <span
                  key={store}
                  className={`radar-store-pill ${isCheapest ? 'is-cheapest' : ''} ${isPa ? 'is-pa-brand' : ''}`}
                >
                  {store}: {formatBRL(entry.price)}
                </span>
              );
            })}
          </div>

          {item.matched_title && (
            <span className="radar-matched-title" title={item.matched_title}>
              {item.matched_title}
            </span>
          )}
        </div>

        {/* Preço Anterior */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Anterior</span>
          {precoAnterior !== null ? (
            <span className={`radar-val-prev ${isPromocao ? 'is-crossed' : ''}`}>
              {formatBRL(precoAnterior)}
            </span>
          ) : (
            <span className="radar-val-pending">
              Ref: {formatBRL(Number(item.preco_referencia || 0))}
            </span>
          )}
        </div>

        {/* Preço Atual */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Preço Atual</span>
          {precoAtual !== null ? (
            <span className={`radar-val-current ${isPromocao ? 'is-lower' : ''}`}>
              {formatBRL(precoAtual)}
            </span>
          ) : (
            <span className="radar-val-pending">Aguardando consulta</span>
          )}
        </div>

        {/* Variação */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Variação</span>
          {descontoValor !== null && descontoPct !== null ? (
            descontoValor > 0.01 ? (
              <span
                className={`radar-discount-badge ${
                  isSuperOferta ? 'is-super' : 'is-save'
                }`}
              >
                <ArrowDownRight size={14} />
                -{formatBRL(descontoValor)} ({Math.round(descontoPct)}%)
              </span>
            ) : descontoValor < -0.01 ? (
              <span className="radar-discount-badge is-up">
                <ArrowUpRight size={14} />
                +{formatBRL(Math.abs(descontoValor))}
              </span>
            ) : (
              <span className="radar-discount-badge is-neutral">Estável</span>
            )
          ) : (
            <span className="radar-val-pending">—</span>
          )}
        </div>

        {/* Ações Rápidas: WhatsApp & Estrela Favorito */}
        <div className="radar-cell radar-cell-actions">
          <a
            href={buildWhatsAppShareUrl(item)}
            target="_blank"
            rel="noopener noreferrer"
            className="radar-whatsapp-btn is-compact"
            title={`Compartilhar ${nome} no WhatsApp`}
            aria-label={`Compartilhar ${nome} no WhatsApp`}
          >
            <MessageCircle size={16} />
          </a>
          <button
            type="button"
            className={`radar-star-btn ${isFav ? 'is-fav' : ''}`}
            disabled={togglingFavId === item.id}
            onClick={() => void handleToggleFavorite(item)}
            title={isFav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
            aria-label={isFav ? `Remover ${nome} dos favoritos` : `Favoritar ${nome}`}
          >
            <Star size={17} fill={isFav ? '#f59e0b' : 'none'} />
            <span>{isFav ? 'Favorito' : 'Favoritar'}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <main className="radar-root">
      <div className="radar-container">
        {/* Cabeçalho */}
        <header className="radar-header-card">
          <div className="radar-header-top">
            <span className="radar-location-pill">
              <MapPin size={14} />
              Spazio Trevile • Taubaté/SP
            </span>
            <span className="radar-markets-pill">Tauste • Carrefour • Nagumo</span>
          </div>

          <h1 className="radar-title">Radar de Ofertas</h1>

          {/* Abas Principais */}
          <div className="radar-main-tabs radar-main-tabs-4" role="tablist" aria-label="Navegação">
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'favoritos'}
              className={`radar-main-tab ${mainTab === 'favoritos' ? 'is-active' : ''}`}
              onClick={() => setMainTab('favoritos')}
            >
              <Star size={16} fill={mainTab === 'favoritos' ? '#f59e0b' : 'none'} />
              Favoritos ({favoritos.length})
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'catalogo'}
              className={`radar-main-tab ${mainTab === 'catalogo' ? 'is-active' : ''}`}
              onClick={() => setMainTab('catalogo')}
            >
              <Store size={16} />
              Lista Total ({produtos.length})
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'explorar'}
              className={`radar-main-tab ${mainTab === 'explorar' ? 'is-active' : ''}`}
              onClick={() => setMainTab('explorar')}
            >
              <Compass size={16} />
              Explorar Catálogo ({catalogoDescoberto.length})
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'delivery'}
              className={`radar-main-tab ${mainTab === 'delivery' ? 'is-active' : ''}`}
              onClick={() => setMainTab('delivery')}
            >
              <Truck size={16} />
              Delivery
            </button>
          </div>
        </header>

        {/* Mensagens Globais */}
        {showSuccessBanner && !isUpdatingFavorites && !isUpdatingBlockAll && (
          <div className="radar-status-banner radar-status-success" role="status">
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <span>{successMessage}</span>
          </div>
        )}

        {errorMsg && (
          <div className="radar-status-banner radar-status-error" role="alert">
            <span>{errorMsg}</span>
          </div>
        )}

        {/* ABA 1: ⭐ FAVORITOS (FOCO DA JULIANA) */}
        {mainTab === 'favoritos' && (
          <section className="radar-section">
            <div className="radar-toolbar-card">
              <div className="radar-fav-actions-row">
                <button
                  type="button"
                  className="radar-primary-btn"
                  onClick={handleAtualizarFavoritos}
                  disabled={isUpdatingFavorites}
                >
                  {isUpdatingFavorites ? (
                    <>
                      <Loader2 size={19} className="radar-spinner" />
                      Atualizando preços dos favoritos...
                    </>
                  ) : (
                    <>
                      <RefreshCw size={18} />
                      Atualizar Preços dos Favoritos
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className="radar-secondary-btn"
                  onClick={() => void handleCopyByMarket()}
                  disabled={favoritos.length === 0}
                >
                  {copiedList ? (
                    <>
                      <Check size={17} />
                      Lista Copiada!
                    </>
                  ) : (
                    <>
                      <ClipboardList size={17} />
                      📋 Copiar Lista por Mercado
                    </>
                  )}
                </button>
              </div>

              {isUpdatingFavorites && (
                <div className="radar-status-banner radar-status-running" role="status">
                  <Loader2 size={18} className="radar-spinner" />
                  <span>
                    Consultando apenas seus {favoritos.length} itens favoritos nos 4 supermercados...
                  </span>
                </div>
              )}

              <p className="radar-favorites-hint">
                Atualização automática diária às <strong>07:00</strong> e <strong>16:00</strong>{' '}
                exclusiva para Favoritos. Toque na estrela ★ na aba <strong>Lista Total</strong>{' '}
                para adicionar ou remover itens.
              </p>
            </div>

            {loadingProdutos ? (
              <div className="radar-empty-state">
                <Loader2
                  size={22}
                  className="radar-spinner"
                  style={{ margin: '0 auto 8px', display: 'block' }}
                />
                Carregando favoritos...
              </div>
            ) : favoritos.length === 0 ? (
              <div className="radar-empty-state">
                <Star
                  size={28}
                  style={{ margin: '0 auto 8px', display: 'block', color: '#f59e0b' }}
                />
                Nenhum favorito marcado ainda. Acesse a aba{' '}
                <strong>Lista Total</strong> e toque na estrela ☆ dos itens essenciais da casa.
              </div>
            ) : (
              <div className="radar-fav-list">{favoritos.map(renderFavoriteCard)}</div>
            )}
          </section>
        )}

        {/* ABA 2: 🏪 LISTA TOTAL (21 ITENS SOB DEMANDA) */}
        {mainTab === 'catalogo' && (
          <section className="radar-section">
            {/* Aviso de Agendamento + Botão Discreto Manual */}
            <div className="radar-toolbar-card">
              <div className="radar-manual-bar">
                <div className="radar-manual-info">
                  <strong>Lista Total ({produtos.length} itens pré-cadastrados)</strong>
                  <span>
                    A atualização automática diária (07:00 e 16:00) roda apenas nos{' '}
                    <strong>Favoritos</strong>. Use o botão ao lado somente se quiser consultar
                    todos os {produtos.length} itens sob demanda.
                  </span>
                </div>

                <button
                  type="button"
                  className="radar-discreet-btn"
                  onClick={handleAtualizarTresSupermercados}
                  disabled={isUpdatingBlockAll}
                >
                  {isUpdatingBlockAll ? (
                    <>
                      <Loader2 size={15} className="radar-spinner" />
                      {activeBlockProgress || 'Atualizando Lista Total...'}
                    </>
                  ) : (
                    <>
                      <RefreshCw size={15} />
                      Atualizar Lista Total (Manual)
                    </>
                  )}
                </button>
              </div>

              {isUpdatingBlockAll && (
                <div className="radar-sync-grid" aria-label="Status de atualização por supermercado">
                  {syncList.map((sync) => {
                    const isUpdating = sync.status === 'updating';
                    const isDone = sync.status === 'done';
                    const isError = sync.status === 'error';
                    const hora = formatHourMinute(sync.last_updated_at);
                    const recent = isUpdatedRecently(sync.last_updated_at);

                    return (
                      <div
                        key={sync.supermarket}
                        className={`radar-sync-card ${
                          sync.supermarket === 'Pão de Açúcar' ? 'is-pa-brand' : ''
                        } ${
                          isUpdating
                            ? 'is-updating'
                            : isDone
                              ? 'is-done'
                              : isError
                                ? 'is-error'
                                : 'is-idle'
                        }`}
                      >
                        <div className="radar-sync-top">
                          <span className="radar-sync-name">
                            {sync.supermarket}
                            {sync.supermarket === 'Pão de Açúcar' && (
                              <span className="radar-store-unit-badge">Av. Independência</span>
                            )}
                          </span>
                          {sync.next_scheduled_hint && !isUpdating && (
                            <span className="radar-sync-hint">{sync.next_scheduled_hint}</span>
                          )}
                        </div>

                        <div className="radar-sync-status">
                          {isUpdating ? (
                            <>
                              <Loader2 size={14} className="radar-spinner" />
                              <span>
                                Atualizando ({sync.progress_current}/{sync.progress_total})...
                              </span>
                            </>
                          ) : isDone && recent ? (
                            <span>✅ Atualizado agora</span>
                          ) : isDone && hora ? (
                            <span>✅ Atualizado às {hora}</span>
                          ) : isError ? (
                            <span>⚠️ Erro no último bloco</span>
                          ) : (
                            <span>⏳ Aguardando consulta</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card Resumo Comparativo Hoje */}
            <div className="radar-summary-card">
              <div className="radar-summary-header">
                <BarChart3 size={17} color="#1d4ed8" />
                <span>📊 Resumo Comparativo</span>
              </div>

              <p className="radar-summary-wins">
                {resumoComparativo.rankedStores
                  .map(
                    (store) =>
                      `${store} vence em ${resumoComparativo.wins[store]} ${
                        resumoComparativo.wins[store] === 1 ? 'item' : 'itens'
                      }`
                  )
                  .join(' • ')}
              </p>

              <div className="radar-basket-grid">
                {SUPERMARKETS_ORDER.map((store) => {
                  const total = resumoComparativo.basketTotal[store];
                  const count = resumoComparativo.basketCount[store];
                  return (
                    <div key={store} className={`radar-basket-chip ${store === 'Pão de Açúcar' ? 'is-pa-brand' : ''}`}>
                      <span className="radar-basket-store">
                        {store}
                        {STORE_SUBTITLE[store] && (
                          <span className="radar-store-unit-badge">{STORE_SUBTITLE[store]}</span>
                        )}
                      </span>
                      <span className="radar-basket-val">
                        {count > 0 ? formatBRL(total) : '—'}
                      </span>
                      <span className="radar-basket-count">
                        {count}/{produtos.length} itens
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Busca Rápida + Filtros por Supermercado, Categoria e Só Promoção */}
            <div className="radar-filters-card">
              <div className="radar-search-box">
                <Search size={16} className="radar-search-icon" />
                <input
                  type="search"
                  className="radar-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Busca rápida na Lista Total (ex: Leite, Arroz, Café...)"
                  aria-label="Buscar produto na Lista Total"
                />
              </div>

              <div className="radar-filter-group">
                <span className="radar-filter-label">Mais barato em</span>
                <div className="radar-chip-row">
                  {(['Todos', 'Tauste', 'Carrefour', 'Nagumo', 'Pão de Açúcar'] as const).map((store) => (
                    <button
                      key={store}
                      type="button"
                      className={`radar-filter-pill ${
                        store === 'Pão de Açúcar' ? 'is-pa-filter' : ''
                      } ${
                        storeFilter === store ? (store === 'Pão de Açúcar' ? 'is-active-pa' : 'is-active-blue') : ''
                      }`}
                      onClick={() => setStoreFilter(store)}
                    >
                      {store === 'Pão de Açúcar' ? 'Pão de Açúcar (Independência)' : store}
                    </button>
                  ))}
                </div>
              </div>

              <div className="radar-filter-group">
                <span className="radar-filter-label">Categoria</span>
                <div className="radar-chip-row">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`radar-filter-pill ${
                        categoryFilter === cat ? 'is-active-dark' : ''
                      }`}
                      onClick={() => setCategoryFilter(cat)}
                    >
                      {cat}
                    </button>
                  ))}

                  <button
                    type="button"
                    className={`radar-filter-pill ${onlyPromocoes ? 'is-active' : ''}`}
                    onClick={() => setOnlyPromocoes((prev) => !prev)}
                  >
                    <Flame size={14} />
                    Só em promoção
                  </button>
                </div>
              </div>
            </div>

            {/* Tabela / Cards Mobile-First */}
            {loadingProdutos ? (
              <div className="radar-empty-state">
                <Loader2
                  size={22}
                  className="radar-spinner"
                  style={{ margin: '0 auto 8px', display: 'block' }}
                />
                Carregando catálogo curado...
              </div>
            ) : catalogoFiltrado.length === 0 ? (
              <div className="radar-empty-state">
                <ShoppingBasket
                  size={26}
                  style={{ margin: '0 auto 8px', display: 'block', color: '#94a3b8' }}
                />
                Nenhum produto encontrado para os filtros selecionados.
              </div>
            ) : (
              <div className="radar-table-card">
                <div className="radar-table-header radar-table-header-v21">
                  <span>Produto & Comparativo (4 Mercados)</span>
                  <span>Anterior</span>
                  <span>Preço Atual</span>
                  <span>Variação</span>
                  <span className="radar-col-actions">Favorito</span>
                </div>
                <div className="radar-table-body">
                  {catalogoFiltrado.map(renderProductRow)}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ABA 3: 🧭 EXPLORAR CATÁLOGO DOS SUPERMERCADOS */}
        {mainTab === 'explorar' && (
          <section className="radar-section">
            <div className="radar-toolbar-card">
              <div className="radar-explore-top">
                <div className="radar-search-box" style={{ flex: '1 1 240px' }}>
                  <Search size={16} className="radar-search-icon" />
                  <input
                    type="search"
                    className="radar-search-input"
                    value={exploreTerm}
                    onChange={(e) => setExploreTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && exploreTerm.trim() && !isExploringCatalog) {
                        void handleExplorarCatalogo(exploreTerm);
                      }
                    }}
                    placeholder="Buscar produto nos 4 mercados (ex: iogurte, cerveja, fralda...)"
                    aria-label="Termo para descobrir no catálogo dos supermercados"
                  />
                </div>

                <button
                  type="button"
                  className="radar-primary-btn radar-explore-btn"
                  onClick={() => void handleExplorarCatalogo(exploreTerm)}
                  disabled={isExploringCatalog || !exploreTerm.trim()}
                >
                  {isExploringCatalog ? (
                    <>
                      <Loader2 size={17} className="radar-spinner" />
                      Consultando lojas...
                    </>
                  ) : (
                    <>
                      <Search size={17} />
                      Buscar nos 4 Mercados
                    </>
                  )}
                </button>

                <button
                  type="button"
                  className="radar-discreet-btn"
                  onClick={() => void handleExplorarCatalogo()}
                  disabled={isExploringCatalog}
                >
                  <Compass size={15} />
                  Varrer Catálogo Geral
                </button>
              </div>

              {isExploringCatalog && (
                <div className="radar-status-banner radar-status-running" role="status">
                  <Loader2 size={18} className="radar-spinner" />
                  <span>
                    Descobrindo produtos disponíveis em Tauste, Carrefour, Nagumo e Pão de Açúcar...
                  </span>
                </div>
              )}

              <p className="radar-favorites-hint">
                Descubra os itens disponíveis nos catálogos de <strong>Tauste</strong>,{' '}
                <strong>Carrefour</strong>, <strong>Nagumo</strong> e{' '}
                <strong>Pão de Açúcar (Av. Independência)</strong> e selecione quais deseja
                adicionar à sua lista monitorada ou aos <strong>Favoritos</strong>.
              </p>
            </div>

            {/* Filtros locais e Barra de Seleção Múltipla */}
            <div className="radar-filters-card">
              <div className="radar-search-box">
                <Search size={16} className="radar-search-icon" />
                <input
                  type="search"
                  className="radar-search-input"
                  value={exploreFilterText}
                  onChange={(e) => setExploreFilterText(e.target.value)}
                  placeholder="Filtrar itens já descobertos abaixo..."
                  aria-label="Filtrar catálogo descoberto"
                />
              </div>

              <div className="radar-explore-filter-row">
                <div className="radar-chip-row">
                  {(['Todos', 'Tauste', 'Carrefour', 'Nagumo', 'Pão de Açúcar'] as const).map((store) => (
                    <button
                      key={store}
                      type="button"
                      className={`radar-filter-pill ${
                        store === 'Pão de Açúcar' ? 'is-pa-filter' : ''
                      } ${
                        exploreStoreFilter === store ? (store === 'Pão de Açúcar' ? 'is-active-pa' : 'is-active-blue') : ''
                      }`}
                      onClick={() => setExploreStoreFilter(store)}
                    >
                      {store === 'Pão de Açúcar' ? 'Pão de Açúcar (Independência)' : store}
                    </button>
                  ))}
                </div>

                {selectedCatalogIds.length > 0 && (
                  <div className="radar-bulk-actions">
                    <button
                      type="button"
                      className="radar-bulk-btn"
                      onClick={() =>
                        void handleAddDiscoveredItems(
                          catalogoDescoberto.filter((it) => selectedCatalogIds.includes(it.id)),
                          false
                        )
                      }
                    >
                      <Plus size={14} />
                      Monitorar ({selectedCatalogIds.length})
                    </button>
                    <button
                      type="button"
                      className="radar-bulk-btn is-fav"
                      onClick={() =>
                        void handleAddDiscoveredItems(
                          catalogoDescoberto.filter((it) => selectedCatalogIds.includes(it.id)),
                          true
                        )
                      }
                    >
                      <Star size={14} fill="#f59e0b" />
                      Favoritar ({selectedCatalogIds.length})
                    </button>
                    <button
                      type="button"
                      className="radar-bulk-btn is-ignore"
                      onClick={() =>
                        void handleRemoveFromCatalog(
                          catalogoDescoberto.filter((it) => selectedCatalogIds.includes(it.id))
                        )
                      }
                    >
                      <EyeOff size={14} />
                      Sem interesse ({selectedCatalogIds.length})
                    </button>
                  </div>
                )}
              </div>
            </div>

            {loadingDescoberta ? (
              <div className="radar-empty-state">
                <Loader2
                  size={22}
                  className="radar-spinner"
                  style={{ margin: '0 auto 8px', display: 'block' }}
                />
                Carregando catálogo descoberto...
              </div>
            ) : catalogoDescobertoFiltrado.length === 0 ? (
              <div className="radar-empty-state">
                <Compass
                  size={28}
                  style={{ margin: '0 auto 8px', display: 'block', color: '#64748b' }}
                />
                Nenhum item descoberto ainda. Digite um produto acima e clique em{' '}
                <strong>Buscar nos 4 Mercados</strong> ou clique em{' '}
                <strong>Varrer Catálogo Geral</strong>.
              </div>
            ) : (
              <div className="radar-explore-grid">
                {catalogoDescobertoFiltrado.map((item) => {
                  const alreadyInList = existingProductNames.has(
                    item.title.trim().toLowerCase()
                  );
                  const isSelected = selectedCatalogIds.includes(item.id);
                  const isAdding = Boolean(addingCatalogIds[item.id]);
                  const isRemoving = Boolean(removingCatalogIds[item.id]);
                  const isBusy = isAdding || isRemoving;

                  return (
                    <div
                      key={item.id}
                      className={`radar-explore-card ${isSelected ? 'is-selected' : ''} ${
                        alreadyInList ? 'is-added' : ''
                      }`}
                    >
                      <div className="radar-explore-card-top">
                        <label className="radar-explore-check">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={alreadyInList}
                            onChange={() => handleToggleSelectCatalogItem(item.id)}
                          />
                          <span className="radar-market-badge">{item.supermarket}</span>
                        </label>

                        {item.category && (
                          <span className="radar-category-chip">{item.category}</span>
                        )}
                      </div>

                      <div className="radar-explore-title">{item.title}</div>

                      <div className="radar-explore-price-row">
                        <span className="radar-val-current">
                          {typeof item.price === 'number' && item.price > 0
                            ? formatBRL(item.price)
                            : 'Sob consulta'}
                        </span>
                        {item.link && (
                          <a
                            href={item.link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="radar-link-mini"
                          >
                            Ver na loja <ExternalLink size={12} />
                          </a>
                        )}
                      </div>

                      <div className="radar-explore-actions">
                        {alreadyInList ? (
                          <>
                            <span className="radar-added-badge">
                              <Check size={14} />
                              Na sua lista
                            </span>
                            <button
                              type="button"
                              className="radar-ignore-btn is-compact"
                              disabled={isBusy}
                              onClick={() => void handleRemoveFromCatalog([item])}
                              title="Retirar item do catálogo"
                            >
                              <EyeOff size={13} />
                              Retirar
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="radar-discreet-btn"
                              disabled={isBusy}
                              onClick={() => void handleAddDiscoveredItems([item], false)}
                            >
                              <Plus size={14} />
                              Monitorar
                            </button>
                            <button
                              type="button"
                              className="radar-star-btn"
                              disabled={isBusy}
                              onClick={() => void handleAddDiscoveredItems([item], true)}
                            >
                              <Star size={14} />
                              Favoritar
                            </button>
                            <button
                              type="button"
                              className="radar-ignore-btn"
                              disabled={isBusy}
                              onClick={() => void handleRemoveFromCatalog([item])}
                              title="Sem interesse (retirar do catálogo)"
                            >
                              <EyeOff size={13} />
                              Sem interesse
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ABA 4: DELIVERY */}
        {mainTab === 'delivery' && (
          <section className="radar-section">
            <div className="radar-section-header">
              <h2 className="radar-section-title">Delivery Até R$ 10 + Frete Grátis</h2>
              <span className="radar-section-badge">Atalhos 1 Clique</span>
            </div>

            <div className="radar-delivery-grid">
              {DELIVERY_SHORTCUTS.map((item) => (
                <a
                  key={item.id}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`radar-delivery-card ${item.brandClass}`}
                >
                  <div className="radar-delivery-top">
                    <span className="radar-delivery-name">{item.title}</span>
                    <ExternalLink size={16} style={{ flexShrink: 0, opacity: 0.85 }} />
                  </div>
                  <span className="radar-delivery-sub">{item.subtitle}</span>
                </a>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
