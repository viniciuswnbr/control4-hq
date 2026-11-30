import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ExternalLink,
  Flame,
  Loader2,
  MapPin,
  RefreshCw,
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
  supermarket: 'Tauste' | 'Carrefour' | 'Nagumo' | string;
  status: 'idle' | 'updating' | 'done' | 'error' | string;
  progress_current: number;
  progress_total: number;
  last_updated_at?: string | null;
  next_scheduled_hint?: string | null;
}

interface StorePriceEntry {
  price: number;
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
  menor_preco_encontrado?: number | null;
  super_oferta?: boolean | null;
  monitorado?: boolean | null;
  mercado_vencedor?: string | null;
  mercado?: string | null;
  supermercado?: string | null;
  loja?: string | null;
  link_oferta?: string | null;
  atualizado_em?: string | null;
  prices_by_store?: Record<string, StorePriceEntry> | null;
}

interface DeliveryShortcut {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  brandClass: string;
}

const SUPERMARKETS_ORDER = ['Tauste', 'Carrefour', 'Nagumo'] as const;
type StoreName = (typeof SUPERMARKETS_ORDER)[number];

const DEFAULT_SYNC_ROWS: RadarSupermarketSync[] = [
  { supermarket: 'Tauste', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '08:30' },
  { supermarket: 'Carrefour', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '12:15' },
  { supermarket: 'Nagumo', status: 'idle', progress_current: 0, progress_total: 0, next_scheduled_hint: '17:30' },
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
  if (
    winner &&
    (SUPERMARKETS_ORDER as readonly string[]).includes(winner) &&
    !result[winner as StoreName] &&
    item.menor_preco_encontrado !== null &&
    item.menor_preco_encontrado !== undefined
  ) {
    result[winner as StoreName] = {
      price: Number(item.menor_preco_encontrado),
      link: item.link_oferta || item.exact_url || null,
      matched_title: item.matched_title || null,
      updated_at: item.atualizado_em || null,
    };
  }

  return result;
}

function getComparisonSummary(item: RadarProduto): {
  cheapestStore: StoreName | null;
  cheapestPrice: number | null;
  highestPrice: number | null;
  savingsVsHighest: number | null;
  entries: Record<StoreName, StorePriceEntry | null>;
} {
  const entries = getStoreEntries(item);
  const priced = SUPERMARKETS_ORDER
    .map((store) => ({ store, entry: entries[store] }))
    .filter((x): x is { store: StoreName; entry: StorePriceEntry } => x.entry !== null);

  if (priced.length === 0) {
    const fallbackPrice =
      item.menor_preco_encontrado !== null && item.menor_preco_encontrado !== undefined
        ? Number(item.menor_preco_encontrado)
        : null;
    const fallbackStore = getMercadoNome(item);
    return {
      cheapestStore:
        fallbackStore && (SUPERMARKETS_ORDER as readonly string[]).includes(fallbackStore)
          ? (fallbackStore as StoreName)
          : null,
      cheapestPrice: fallbackPrice,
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
    highestPrice: maxItem.entry.price,
    savingsVsHighest: savings !== null && savings > 0.01 ? savings : null,
    entries,
  };
}

function getPrecoAnterior(item: RadarProduto): number {
  if (item.preco_anterior !== null && item.preco_anterior !== undefined) {
    return Number(item.preco_anterior);
  }
  return Number(item.preco_referencia || 0);
}

function getDescontoInfo(item: RadarProduto): {
  valor: number | null;
  percentual: number | null;
} {
  const base = getPrecoAnterior(item);
  const atual =
    item.menor_preco_encontrado !== null &&
    item.menor_preco_encontrado !== undefined
      ? Number(item.menor_preco_encontrado)
      : null;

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
  const [mainTab, setMainTab] = useState<'favoritos' | 'catalogo' | 'delivery'>('favoritos');
  const [storeFilter, setStoreFilter] = useState<'Todos' | StoreName>('Todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('Todas');
  const [onlyPromocoes, setOnlyPromocoes] = useState(false);

  const [produtos, setProdutos] = useState<RadarProduto[]>([]);
  const [syncList, setSyncList] = useState<RadarSupermarketSync[]>(DEFAULT_SYNC_ROWS);
  const [loadingProdutos, setLoadingProdutos] = useState(true);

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
      .in('tipo', ['favoritos', 'bloco', 'sync_all'])
      .order('criado_em', { ascending: false })
      .limit(10);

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
    void Promise.all([loadProdutos(), loadSyncStatus(), loadLatestExecucoes()]);

    const channel = supabase
      .channel('radar-ofertas-v2-1-realtime')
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

          if (row.tipo === 'bloco' || row.tipo === 'sync_all') {
            if (row.status === 'pendente' || row.status === 'rodando') {
              setBlockAllExecStatus(row.status);
              setShowSuccessBanner(false);
            } else if (row.status === 'concluido') {
              setBlockAllExecStatus(null);
              setSuccessMessage('3 supermercados atualizados em blocos com sucesso!');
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
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadProdutos, loadSyncStatus, loadLatestExecucoes]);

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
    return produtos.filter((item) => {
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
  }, [produtos, storeFilter, categoryFilter, onlyPromocoes]);

  // Resumo Comparativo Hoje: vitórias por loja + valor total da cesta por mercado
  const resumoComparativo = useMemo(() => {
    const wins: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0 };
    const basketTotal: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0 };
    const basketCount: Record<StoreName, number> = { Tauste: 0, Carrefour: 0, Nagumo: 0 };

    produtos.forEach((item) => {
      const comp = getComparisonSummary(item);
      if (comp.cheapestStore) {
        wins[comp.cheapestStore] += 1;
      }
      for (const store of SUPERMARKETS_ORDER) {
        const entry = comp.entries[store];
        if (entry) {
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
    return `Bloco ${idx + 1}/3: ${current.supermarket} (${current.progress_current}/${current.progress_total})...`;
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
      setErrorMsg(`Erro ao iniciar atualização dos 3 supermercados: ${error.message}`);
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

  const isUpdatingFavorites =
    submittingFavorites ||
    favoritesExecStatus === 'pendente' ||
    favoritesExecStatus === 'rodando';

  const renderProductRow = (item: RadarProduto) => {
    const nome = getProdutoNome(item);
    const precoAnterior = getPrecoAnterior(item);
    const comp = getComparisonSummary(item);
    const precoAtual = comp.cheapestPrice;
    const mercado = comp.cheapestStore;

    const { valor: descontoValor, percentual: descontoPct } = getDescontoInfo(item);
    const isFav = Boolean(item.is_favorite);
    const isPromocao = descontoValor !== null && descontoValor > 0;
    const isSuperOferta =
      Boolean(item.super_oferta) || (descontoPct !== null && descontoPct >= 50);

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
          </div>

          {mercado && precoAtual !== null && (
            <div className="radar-winner-banner">
              <span className="radar-winner-pill">
                <Trophy size={13} />
                Mais barato: {mercado} — {formatBRL(precoAtual)}
              </span>
              {comp.savingsVsHighest !== null && (
                <span className="radar-savings-note">
                  Economia de {formatBRL(comp.savingsVsHighest)} frente ao maior preço
                </span>
              )}
            </div>
          )}

          {/* Pílulas comparativas das 3 lojas */}
          <div className="radar-compare-pills">
            {SUPERMARKETS_ORDER.map((store) => {
              const entry = comp.entries[store];
              const isCheapest = mercado === store && entry !== null;
              if (!entry) {
                return (
                  <span key={store} className="radar-store-pill is-missing">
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
                  className={`radar-store-pill ${isCheapest ? 'is-cheapest' : ''}`}
                  title={entry.matched_title || `Ver ${nome} no ${store}`}
                >
                  {store}: {formatBRL(entry.price)} <ExternalLink size={11} />
                </a>
              ) : (
                <span
                  key={store}
                  className={`radar-store-pill ${isCheapest ? 'is-cheapest' : ''}`}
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
          <span className="radar-mobile-label">Referência</span>
          <span className={`radar-val-prev ${isPromocao ? 'is-crossed' : ''}`}>
            {formatBRL(precoAnterior)}
          </span>
        </div>

        {/* Menor Preço */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Menor Preço</span>
          {precoAtual !== null ? (
            <span className={`radar-val-current ${isPromocao ? 'is-lower' : ''}`}>
              {formatBRL(precoAtual)}
            </span>
          ) : (
            <span className="radar-val-pending">Aguardando bloco</span>
          )}
        </div>

        {/* Desconto vs Referência */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Vs. Referência</span>
          {descontoValor !== null && descontoPct !== null ? (
            descontoValor > 0 ? (
              <span
                className={`radar-discount-badge ${
                  isSuperOferta ? 'is-super' : 'is-save'
                }`}
              >
                <ArrowDownRight size={14} />
                -{formatBRL(descontoValor)} ({Math.round(descontoPct)}%)
              </span>
            ) : descontoValor < 0 ? (
              <span className="radar-discount-badge is-up">
                <ArrowUpRight size={14} />
                +{formatBRL(Math.abs(descontoValor))}
              </span>
            ) : (
              <span className="radar-discount-badge is-neutral">Sem alteração</span>
            )
          ) : (
            <span className="radar-val-pending">—</span>
          )}
        </div>

        {/* Ação Rápida: Estrela Favorito */}
        <div className="radar-cell radar-cell-actions">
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
          <div className="radar-main-tabs radar-main-tabs-3" role="tablist" aria-label="Navegação">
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
                    🔄 Atualizar Preços dos Favoritos
                  </>
                )}
              </button>

              {isUpdatingFavorites && (
                <div className="radar-status-banner radar-status-running" role="status">
                  <Loader2 size={18} className="radar-spinner" />
                  <span>
                    Consultando apenas seus {favoritos.length} itens favoritos nos 3 supermercados...
                  </span>
                </div>
              )}

              <p className="radar-favorites-hint">
                Lista rápida da Juliana. Toque na estrela ★ para remover ou adicione mais itens na
                aba <strong>Lista Total</strong>.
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
              <div className="radar-table-card">
                <div className="radar-table-header radar-table-header-v21">
                  <span>Produto & Comparativo (3 Mercados)</span>
                  <span>Referência</span>
                  <span>Menor Preço</span>
                  <span>Vs. Referência</span>
                  <span className="radar-col-actions">Favorito</span>
                </div>
                <div className="radar-table-body">{favoritos.map(renderProductRow)}</div>
              </div>
            )}
          </section>
        )}

        {/* ABA 2: 🏪 LISTA TOTAL POR SUPERMERCADO */}
        {mainTab === 'catalogo' && (
          <section className="radar-section">
            {/* Botão Global + Barra de Status por Mercado (Tempo Real) */}
            <div className="radar-toolbar-card">
              <button
                type="button"
                className="radar-primary-btn"
                onClick={handleAtualizarTresSupermercados}
                disabled={isUpdatingBlockAll}
              >
                {isUpdatingBlockAll ? (
                  <>
                    <Loader2 size={19} className="radar-spinner" />
                    {activeBlockProgress || 'Atualizando 3 Supermercados (Bloco a Bloco)...'}
                  </>
                ) : (
                  <>
                    <RefreshCw size={18} />
                    🔄 Atualizar 3 Supermercados (Bloco a Bloco)
                  </>
                )}
              </button>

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
                        <span className="radar-sync-name">{sync.supermarket}</span>
                        {sync.next_scheduled_hint && !isUpdating && (
                          <span className="radar-sync-hint">Bloco {sync.next_scheduled_hint}</span>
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
                          <span>⏳ Aguardando próximo bloco</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Card Resumo Comparativo Hoje */}
            <div className="radar-summary-card">
              <div className="radar-summary-header">
                <BarChart3 size={17} color="#1d4ed8" />
                <span>📊 Resumo Comparativo Hoje</span>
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
                    <div key={store} className="radar-basket-chip">
                      <span className="radar-basket-store">{store}</span>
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

            {/* Filtros por Supermercado, Categoria e Só Promoção */}
            <div className="radar-filters-card">
              <div className="radar-filter-group">
                <span className="radar-filter-label">Mais barato em</span>
                <div className="radar-chip-row">
                  {(['Todos', 'Tauste', 'Carrefour', 'Nagumo'] as const).map((store) => (
                    <button
                      key={store}
                      type="button"
                      className={`radar-filter-pill ${
                        storeFilter === store ? 'is-active-blue' : ''
                      }`}
                      onClick={() => setStoreFilter(store)}
                    >
                      {store}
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
                  <span>Produto & Comparativo (3 Mercados)</span>
                  <span>Referência</span>
                  <span>Menor Preço</span>
                  <span>Vs. Referência</span>
                  <span className="radar-col-actions">Favorito</span>
                </div>
                <div className="radar-table-body">
                  {catalogoFiltrado.map(renderProductRow)}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ABA 3: DELIVERY */}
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
