import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Flame,
  Loader2,
  MapPin,
  RefreshCw,
  ShoppingBasket,
  Star,
  Store,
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
}

interface DeliveryShortcut {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  brandClass: string;
}

const SUPERMARKETS_ORDER = ['Tauste', 'Carrefour', 'Nagumo'] as const;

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

const STALE_EXECUCAO_MS = 5 * 60 * 1000;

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
  const [storeFilter, setStoreFilter] = useState<'Todos' | 'Tauste' | 'Carrefour' | 'Nagumo'>('Todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('Todas');
  const [onlyPromocoes, setOnlyPromocoes] = useState(false);

  const [produtos, setProdutos] = useState<RadarProduto[]>([]);
  const [syncList, setSyncList] = useState<RadarSupermarketSync[]>(DEFAULT_SYNC_ROWS);
  const [loadingProdutos, setLoadingProdutos] = useState(true);

  const [favoritesExecStatus, setFavoritesExecStatus] = useState<string | null>(null);
  const [submittingFavorites, setSubmittingFavorites] = useState(false);
  const [togglingFavId, setTogglingFavId] = useState<string | null>(null);

  const [showSuccessBanner, setShowSuccessBanner] = useState(false);
  const [successMessage, setSuccessMessage] = useState('Preços dos favoritos atualizados!');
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
    const { data } = await supabase
      .from('radar_supermarket_sync')
      .select('*');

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

  const loadLatestFavoritesExec = useCallback(async () => {
    const { data } = await supabase
      .from('radar_execucoes')
      .select('*')
      .eq('tipo', 'favoritos')
      .order('criado_em', { ascending: false })
      .limit(1);

    if (data && data.length > 0) {
      const latest = data[0] as RadarExecucao;
      const ts = getExecucaoTimestamp(latest);
      const ageMs = ts ? Date.now() - new Date(ts).getTime() : 0;
      const isFresh = Number.isFinite(ageMs) && ageMs < STALE_EXECUCAO_MS;
      if (isFresh && (latest.status === 'pendente' || latest.status === 'rodando')) {
        setFavoritesExecStatus(latest.status);
      } else {
        setFavoritesExecStatus(null);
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
    void Promise.all([loadProdutos(), loadSyncStatus(), loadLatestFavoritesExec()]);

    const channel = supabase
      .channel('radar-ofertas-v2-realtime')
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
  }, [loadProdutos, loadSyncStatus, loadLatestFavoritesExec]);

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
        const mercado = getMercadoNome(item);
        if (mercado !== storeFilter) return false;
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
    const precoAtual =
      item.menor_preco_encontrado !== null &&
      item.menor_preco_encontrado !== undefined
        ? Number(item.menor_preco_encontrado)
        : null;
    const { valor: descontoValor, percentual: descontoPct } = getDescontoInfo(item);
    const mercado = getMercadoNome(item);
    const isFav = Boolean(item.is_favorite);
    const isPromocao = descontoValor !== null && descontoValor > 0;
    const isSuperOferta =
      Boolean(item.super_oferta) || (descontoPct !== null && descontoPct >= 50);
    const offerHref = item.link_oferta || item.exact_url || null;

    return (
      <div
        key={item.id}
        className={`radar-table-row ${
          isSuperOferta ? 'is-super-oferta' : isPromocao ? 'is-promo' : ''
        }`}
      >
        {/* Produto & Título Real Raspado */}
        <div className="radar-cell radar-cell-product">
          <div className="radar-product-top">
            <span className="radar-cell-title">{nome}</span>
            {item.category && <span className="radar-category-chip">{item.category}</span>}
          </div>
          {item.matched_title && (
            <span className="radar-matched-title" title={item.matched_title}>
              {item.matched_title}
            </span>
          )}
          {item.atualizado_em && (
            <span className="radar-cell-date">
              Atualizado em {new Date(item.atualizado_em).toLocaleDateString('pt-BR')} às{' '}
              {formatHourMinute(item.atualizado_em)}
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

        {/* Preço Atual */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Preço Atual</span>
          {precoAtual !== null ? (
            <span className={`radar-val-current ${isPromocao ? 'is-lower' : ''}`}>
              {formatBRL(precoAtual)}
            </span>
          ) : (
            <span className="radar-val-pending">Aguardando bloco</span>
          )}
        </div>

        {/* Desconto */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Economia</span>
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

        {/* Supermercado + Link */}
        <div className="radar-cell">
          <span className="radar-mobile-label">Supermercado</span>
          {mercado ? (
            <div className="radar-market-wrap">
              <span className="radar-market-badge">{mercado}</span>
              {offerHref && (
                <a
                  href={offerHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="radar-link-mini"
                  title="Abrir produto no supermercado"
                >
                  Ver <ExternalLink size={12} />
                </a>
              )}
            </div>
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
        {showSuccessBanner && !isUpdatingFavorites && (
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
                    Consultando apenas seus {favoritos.length} itens favoritos nos supermercados...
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
                <div className="radar-table-header">
                  <span>Produto</span>
                  <span>Referência</span>
                  <span>Preço Atual</span>
                  <span>Economia</span>
                  <span>Supermercado</span>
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
            {/* Barra de Status por Mercado (Tempo Real) */}
            <div className="radar-sync-grid" aria-label="Status de atualização por supermercado">
              {syncList.map((sync) => {
                const isUpdating = sync.status === 'updating';
                const isDone = sync.status === 'done';
                const isError = sync.status === 'error';
                const hora = formatHourMinute(sync.last_updated_at);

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

            {/* Filtros por Supermercado, Categoria e Só Promoção */}
            <div className="radar-filters-card">
              <div className="radar-filter-group">
                <span className="radar-filter-label">Supermercado</span>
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
                <div className="radar-table-header">
                  <span>Produto</span>
                  <span>Referência</span>
                  <span>Preço Atual</span>
                  <span>Economia</span>
                  <span>Supermercado</span>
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
