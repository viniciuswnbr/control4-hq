import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  FileJson,
  RotateCcw,
  Search,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import staticEcosystemJson from '../data/cotocopositivo-ecosystem.json';
import './EcosystemMapTab.css';

export interface EcosystemPlatform {
  id: string;
  name: string;
  icon: string;
  color: string;
  items: string[];
}

export interface EcosystemData {
  center: string;
  platforms: EcosystemPlatform[];
}

const STORAGE_KEY = 'cotocopositivo_ecosystem_v1';

// Dimensões fixas de colunas para garantir 0% de colisão horizontal
const CANVAS_WIDTH = 1520;
const CENTER_X = CANVAS_WIDTH / 2;
const CENTER_W = 216;
const CENTER_H = 66;

const PARENT_OFFSET_X = 195;
const PARENT_W = 196;
const PARENT_H = 40;

const CHILD_OFFSET_X = 475;
const CHILD_W = 246;
const CHILD_H = 26;

const ITEM_SLOT_H = 34;
const PLATFORM_MIN_H = 54;
const PLATFORM_GAP = 22;

interface PositionedChild {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PositionedPlatform extends EcosystemPlatform {
  side: 'left' | 'right';
  parentX: number;
  parentY: number;
  parentWidth: number;
  parentHeight: number;
  children: PositionedChild[];
}

function validateEcosystemData(raw: unknown): EcosystemData {
  if (!raw || typeof raw !== 'object') {
    throw new Error('O JSON deve ser um objeto com as chaves "center" e "platforms".');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.center !== 'string' || !obj.center.trim()) {
    throw new Error('O campo "center" deve ser uma string não vazia.');
  }
  if (!Array.isArray(obj.platforms)) {
    throw new Error('O campo "platforms" deve ser um array.');
  }

  const platforms: EcosystemPlatform[] = obj.platforms.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Plataforma no índice ${idx} inválida.`);
    }
    const p = item as Record<string, unknown>;
    if (typeof p.id !== 'string' || !p.id.trim()) {
      throw new Error(`Plataforma #${idx + 1} precisa de um "id" string.`);
    }
    if (typeof p.name !== 'string' || !p.name.trim()) {
      throw new Error(`Plataforma "${p.id}" precisa de um "name" string.`);
    }
    if (typeof p.color !== 'string' || !p.color.trim()) {
      throw new Error(`Plataforma "${p.id}" precisa de uma cor hexadecimal em "color".`);
    }
    if (!Array.isArray(p.items) || p.items.some((child) => typeof child !== 'string')) {
      throw new Error(`Plataforma "${p.id}" precisa de "items" como array de strings.`);
    }
    return {
      id: p.id.trim(),
      name: p.name.trim(),
      icon: typeof p.icon === 'string' && p.icon.trim() ? p.icon.trim() : '•',
      color: p.color.trim(),
      items: p.items.map((child) => child.trim()).filter(Boolean),
    };
  });

  return {
    center: obj.center.trim(),
    platforms,
  };
}

function loadInitialData(): { data: EcosystemData; isCustom: boolean } {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = validateEcosystemData(JSON.parse(saved));
      return { data: parsed, isCustom: true };
    }
  } catch {
    // Fallback automático para o JSON estático se o localStorage estiver corrompido
  }
  return {
    data: validateEcosystemData(staticEcosystemJson),
    isCustom: false,
  };
}

function buildCubicBezier(sx: number, sy: number, ex: number, ey: number): string {
  const dx = ex - sx;
  const c1x = sx + dx * 0.52;
  const c2x = ex - dx * 0.52;
  return `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ey}, ${ex} ${ey}`;
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

export function EcosystemMapTab() {
  const initial = useMemo(() => loadInitialData(), []);
  const [ecosystem, setEcosystem] = useState<EcosystemData>(initial.data);
  const [isCustomSource, setIsCustomSource] = useState<boolean>(initial.isCustom);
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredPlatformId, setHoveredPlatformId] = useState<string | null>(null);
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);

  // Modal de atualização rápida / importação / exportação
  const [showJsonModal, setShowJsonModal] = useState(false);
  const [jsonDraft, setJsonDraft] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const layout = useMemo(() => {
    // 1. Ordenação alfabética automática (pt-BR) de plataformas e filhos
    const sortedPlatforms = [...ecosystem.platforms]
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map((p) => ({
        ...p,
        items: [...p.items].sort((a, b) => a.localeCompare(b, 'pt-BR')),
      }));

    // 2. Distribuição bilateral balanceada por altura mantendo ordem alfabética por lado
    const leftRaw: EcosystemPlatform[] = [];
    const rightRaw: EcosystemPlatform[] = [];
    let leftWeight = 0;
    let rightWeight = 0;

    for (const platform of sortedPlatforms) {
      const weight = Math.max(PLATFORM_MIN_H, platform.items.length * ITEM_SLOT_H) + PLATFORM_GAP;
      if (leftWeight <= rightWeight) {
        leftRaw.push(platform);
        leftWeight += weight;
      } else {
        rightRaw.push(platform);
        rightWeight += weight;
      }
    }

    leftRaw.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    rightRaw.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const calcSideHeight = (list: EcosystemPlatform[]) => {
      if (list.length === 0) return 0;
      return list.reduce(
        (acc, p, idx) =>
          acc +
          Math.max(PLATFORM_MIN_H, p.items.length * ITEM_SLOT_H) +
          (idx > 0 ? PLATFORM_GAP : 0),
        0
      );
    };

    const leftTotalH = calcSideHeight(leftRaw);
    const rightTotalH = calcSideHeight(rightRaw);
    const canvasHeight = Math.max(660, Math.max(leftTotalH, rightTotalH) + 120);
    const centerY = canvasHeight / 2;

    const positionSide = (
      list: EcosystemPlatform[],
      side: 'left' | 'right',
      totalH: number
    ): PositionedPlatform[] => {
      let cursorY = (canvasHeight - totalH) / 2;
      return list.map((platform) => {
        const blockH = Math.max(PLATFORM_MIN_H, platform.items.length * ITEM_SLOT_H);
        const parentY = cursorY + blockH / 2;
        const parentX =
          side === 'right'
            ? CENTER_X + PARENT_OFFSET_X
            : CENTER_X - PARENT_OFFSET_X - PARENT_W;

        const itemsStartY = parentY - ((platform.items.length - 1) * ITEM_SLOT_H) / 2;
        const children: PositionedChild[] = platform.items.map((label, idx) => ({
          label,
          x:
            side === 'right'
              ? CENTER_X + CHILD_OFFSET_X
              : CENTER_X - CHILD_OFFSET_X - CHILD_W,
          y: itemsStartY + idx * ITEM_SLOT_H,
          width: CHILD_W,
          height: CHILD_H,
        }));

        cursorY += blockH + PLATFORM_GAP;

        return {
          ...platform,
          side,
          parentX,
          parentY,
          parentWidth: PARENT_W,
          parentHeight: PARENT_H,
          children,
        };
      });
    };

    const positioned = [
      ...positionSide(leftRaw, 'left', leftTotalH),
      ...positionSide(rightRaw, 'right', rightTotalH),
    ];

    const totalItems = sortedPlatforms.reduce((sum, p) => sum + p.items.length, 0);

    return {
      canvasWidth: CANVAS_WIDTH,
      canvasHeight,
      centerY,
      platforms: positioned,
      totalPlatforms: sortedPlatforms.length,
      totalItems,
    };
  }, [ecosystem]);

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase('pt-BR');
  const activeFocusId = hoveredPlatformId || selectedPlatformId;

  const openJsonModal = () => {
    setJsonDraft(JSON.stringify(ecosystem, null, 2));
    setJsonError(null);
    setCopiedJson(false);
    setShowJsonModal(true);
  };

  const handleApplyJson = () => {
    try {
      const parsed = validateEcosystemData(JSON.parse(jsonDraft));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      setEcosystem(parsed);
      setIsCustomSource(true);
      setJsonError(null);
      setShowJsonModal(false);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON inválido.');
    }
  };

  const handleResetDefault = () => {
    localStorage.removeItem(STORAGE_KEY);
    const fallback = validateEcosystemData(staticEcosystemJson);
    setEcosystem(fallback);
    setIsCustomSource(false);
    setJsonDraft(JSON.stringify(fallback, null, 2));
    setJsonError(null);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(ecosystem, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'cotocopositivo-ecosystem.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonDraft || JSON.stringify(ecosystem, null, 2));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      setJsonError('Não foi possível copiar para a área de transferência.');
    }
  };

  const handleImportFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const parsed = validateEcosystemData(JSON.parse(text));
        setJsonDraft(JSON.stringify(parsed, null, 2));
        setJsonError(null);
      } catch (err) {
        setJsonError(err instanceof Error ? err.message : 'Arquivo JSON inválido.');
      }
    };
    reader.readAsText(file, 'utf-8');
    event.target.value = '';
  };

  return (
    <section className="ecosystem-shell" aria-label="Mapa Radial do Ecossistema CotocoPositivo">
      <div className="ecosystem-toolbar">
        <div className="ecosystem-title-group">
          <h2>Mapa Radial do Ecossistema @{ecosystem.center.toLowerCase()}</h2>
          <span className="ecosystem-badge">
            {layout.totalPlatforms} plataformas · {layout.totalItems} nós
          </span>
          <span className={`ecosystem-badge ${isCustomSource ? 'custom' : ''}`}>
            {isCustomSource ? 'Fonte: LocalStorage (Custom)' : 'Fonte: JSON Estático'}
          </span>
        </div>

        <div className="ecosystem-controls">
          <div className="ecosystem-search">
            <Search size={14} className="ecosystem-search-icon" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar plataforma ou item..."
              aria-label="Filtrar plataforma ou item"
            />
          </div>

          <div className="eco-zoom-group" aria-label="Controle de Zoom">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
              title="Diminuir zoom"
            >
              <ZoomOut size={14} />
            </button>
            <button
              type="button"
              className="eco-zoom-label"
              onClick={() => setZoom(1)}
              title="Resetar zoom"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
              title="Aumentar zoom"
            >
              <ZoomIn size={14} />
            </button>
          </div>

          <button type="button" className="eco-btn eco-btn-primary" onClick={openJsonModal}>
            <FileJson size={14} />
            Atualizar JSON
          </button>
        </div>
      </div>

      <div className="ecosystem-canvas-wrap">
        <svg
          className="ecosystem-svg"
          width={layout.canvasWidth * zoom}
          height={layout.canvasHeight * zoom}
          viewBox={`0 0 ${layout.canvasWidth} ${layout.canvasHeight}`}
          role="img"
          aria-label="Árvore bilateral em SVG do ecossistema CotocoPositivo"
        >
          <defs>
            <radialGradient id="ecoCenterGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
            <filter id="ecoSoftGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Halo central */}
          <circle
            cx={CENTER_X}
            cy={layout.centerY}
            r={130}
            fill="url(#ecoCenterGlow)"
            pointerEvents="none"
          />

          {/* Conexões Bezier: Centro -> Plataformas */}
          {layout.platforms.map((platform) => {
            const isHighlighted = activeFocusId === platform.id;
            const matchesSearch =
              !normalizedQuery ||
              platform.name.toLocaleLowerCase('pt-BR').includes(normalizedQuery) ||
              platform.items.some((item) =>
                item.toLocaleLowerCase('pt-BR').includes(normalizedQuery)
              );

            const sx =
              platform.side === 'right' ? CENTER_X + CENTER_W / 2 : CENTER_X - CENTER_W / 2;
            const sy = layout.centerY;
            const ex =
              platform.side === 'right'
                ? platform.parentX
                : platform.parentX + platform.parentWidth;
            const ey = platform.parentY;

            const opacity = !matchesSearch
              ? 0.12
              : activeFocusId && !isHighlighted
                ? 0.22
                : isHighlighted
                  ? 0.95
                  : 0.55;

            return (
              <path
                key={`edge-root-${platform.id}`}
                className="eco-edge"
                d={buildCubicBezier(sx, sy, ex, ey)}
                stroke={platform.color}
                strokeWidth={isHighlighted ? 2.6 : 1.75}
                strokeOpacity={opacity}
              />
            );
          })}

          {/* Conexões Bezier: Plataformas -> Itens Filhos */}
          {layout.platforms.map((platform) =>
            platform.children.map((child, idx) => {
              const isHighlighted = activeFocusId === platform.id;
              const childMatches =
                !normalizedQuery ||
                platform.name.toLocaleLowerCase('pt-BR').includes(normalizedQuery) ||
                child.label.toLocaleLowerCase('pt-BR').includes(normalizedQuery);

              const sx =
                platform.side === 'right'
                  ? platform.parentX + platform.parentWidth
                  : platform.parentX;
              const sy = platform.parentY;
              const ex = platform.side === 'right' ? child.x : child.x + child.width;
              const ey = child.y;

              const opacity = !childMatches
                ? 0.1
                : activeFocusId && !isHighlighted
                  ? 0.18
                  : isHighlighted
                    ? 0.9
                    : 0.42;

              return (
                <path
                  key={`edge-child-${platform.id}-${idx}`}
                  className="eco-edge"
                  d={buildCubicBezier(sx, sy, ex, ey)}
                  stroke={platform.color}
                  strokeWidth={isHighlighted ? 1.9 : 1.25}
                  strokeOpacity={opacity}
                />
              );
            })
          )}

          {/* Nós Pai (Plataformas) e Nós Filhos (Itens) */}
          {layout.platforms.map((platform) => {
            const isHighlighted = activeFocusId === platform.id;
            const platformMatchesName = platform.name
              .toLocaleLowerCase('pt-BR')
              .includes(normalizedQuery);
            const anyChildMatches = platform.items.some((item) =>
              item.toLocaleLowerCase('pt-BR').includes(normalizedQuery)
            );
            const platformVisible =
              !normalizedQuery || platformMatchesName || anyChildMatches;

            const parentOpacity = !platformVisible
              ? 0.2
              : activeFocusId && !isHighlighted
                ? 0.45
                : 1;

            return (
              <g key={`group-${platform.id}`}>
                <g
                  className="eco-node"
                  style={{ opacity: parentOpacity }}
                  onMouseEnter={() => setHoveredPlatformId(platform.id)}
                  onMouseLeave={() => setHoveredPlatformId(null)}
                  onClick={() =>
                    setSelectedPlatformId((prev) =>
                      prev === platform.id ? null : platform.id
                    )
                  }
                  filter={isHighlighted ? 'url(#ecoSoftGlow)' : undefined}
                >
                  <rect
                    x={platform.parentX}
                    y={platform.parentY - platform.parentHeight / 2}
                    width={platform.parentWidth}
                    height={platform.parentHeight}
                    rx={10}
                    fill="#0f172a"
                    stroke={platform.color}
                    strokeWidth={isHighlighted ? 2 : 1.3}
                    strokeOpacity={isHighlighted ? 1 : 0.72}
                  />
                  <rect
                    x={platform.parentX + 1}
                    y={platform.parentY - platform.parentHeight / 2 + 6}
                    width={4}
                    height={platform.parentHeight - 12}
                    rx={2}
                    fill={platform.color}
                  />
                  <text
                    x={platform.parentX + 18}
                    y={platform.parentY + 5}
                    fontSize="14"
                    fill="#f8fafc"
                  >
                    {platform.icon}
                  </text>
                  <text
                    x={platform.parentX + 40}
                    y={platform.parentY + 4}
                    fontSize="13"
                    fontWeight="700"
                    fill="#f8fafc"
                  >
                    {truncateLabel(platform.name, 16)}
                  </text>
                  <rect
                    x={platform.parentX + platform.parentWidth - 32}
                    y={platform.parentY - 10}
                    width={22}
                    height={20}
                    rx={6}
                    fill="rgba(255,255,255,0.06)"
                  />
                  <text
                    x={platform.parentX + platform.parentWidth - 21}
                    y={platform.parentY + 4}
                    fontSize="11"
                    fontWeight="700"
                    textAnchor="middle"
                    fill={platform.color}
                  >
                    {platform.items.length}
                  </text>
                </g>

                {platform.children.map((child, idx) => {
                  const childMatches =
                    !normalizedQuery ||
                    platformMatchesName ||
                    child.label.toLocaleLowerCase('pt-BR').includes(normalizedQuery);
                  const childOpacity = !childMatches
                    ? 0.18
                    : activeFocusId && !isHighlighted
                      ? 0.42
                      : 1;

                  return (
                    <g
                      key={`child-${platform.id}-${idx}`}
                      className="eco-node"
                      style={{ opacity: childOpacity }}
                      onMouseEnter={() => setHoveredPlatformId(platform.id)}
                      onMouseLeave={() => setHoveredPlatformId(null)}
                    >
                      <rect
                        x={child.x}
                        y={child.y - child.height / 2}
                        width={child.width}
                        height={child.height}
                        rx={7}
                        fill="#0b1222"
                        stroke={isHighlighted ? platform.color : '#1e293b'}
                        strokeWidth={isHighlighted ? 1.25 : 1}
                      />
                      <circle
                        cx={
                          platform.side === 'right'
                            ? child.x + 12
                            : child.x + child.width - 12
                        }
                        cy={child.y}
                        r={3.2}
                        fill={platform.color}
                      />
                      <text
                        x={
                          platform.side === 'right'
                            ? child.x + 23
                            : child.x + child.width - 23
                        }
                        y={child.y + 4}
                        fontSize="11.5"
                        fontWeight="500"
                        textAnchor={platform.side === 'right' ? 'start' : 'end'}
                        fill="#e2e8f0"
                      >
                        {truncateLabel(child.label, 28)}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}

          {/* Nó Central */}
          <g
            className="eco-node"
            onClick={() => setSelectedPlatformId(null)}
            filter="url(#ecoSoftGlow)"
          >
            <rect
              x={CENTER_X - CENTER_W / 2}
              y={layout.centerY - CENTER_H / 2}
              width={CENTER_W}
              height={CENTER_H}
              rx={16}
              fill="#0f172a"
              stroke="#38bdf8"
              strokeWidth={2}
            />
            <text
              x={CENTER_X}
              y={layout.centerY - 4}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              letterSpacing="1.6"
              fill="#38bdf8"
            >
              ECOSSISTEMA CENTRAL
            </text>
            <text
              x={CENTER_X}
              y={layout.centerY + 16}
              textAnchor="middle"
              fontSize="15.5"
              fontWeight="800"
              letterSpacing="0.5"
              fill="#f8fafc"
            >
              {ecosystem.center}
            </text>
          </g>
        </svg>
      </div>

      <div className="ecosystem-footer">
        <div className="ecosystem-legend">
          <span>Ordenação alfabética automática (pt-BR)</span>
          <span>•</span>
          <span>Árvore bilateral sem colisão</span>
          <span>•</span>
          <span>Clique em uma plataforma para fixar o foco</span>
        </div>
        <div>
          Dados desacoplados em <code>src/data/cotocopositivo-ecosystem.json</code>
        </div>
      </div>

      {showJsonModal && (
        <div
          className="eco-modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowJsonModal(false);
          }}
        >
          <div className="eco-modal" role="dialog" aria-modal="true" aria-label="Atualizar JSON do Ecossistema">
            <div className="eco-modal-header">
              <h3>Atualizar Ecossistema (JSON / LocalStorage)</h3>
              <button
                type="button"
                className="eco-btn"
                onClick={() => setShowJsonModal(false)}
                aria-label="Fechar modal"
              >
                <X size={15} />
              </button>
            </div>

            <div className="eco-modal-actions-top">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
              <button
                type="button"
                className="eco-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                Importar .json
              </button>
              <button type="button" className="eco-btn" onClick={handleExportJson}>
                <Download size={14} />
                Exportar .json
              </button>
              <button type="button" className="eco-btn" onClick={() => void handleCopyJson()}>
                {copiedJson ? <Check size={14} /> : <Copy size={14} />}
                {copiedJson ? 'Copiado!' : 'Copiar JSON'}
              </button>
              <button type="button" className="eco-btn eco-btn-danger" onClick={handleResetDefault}>
                <RotateCcw size={14} />
                Restaurar Padrão
              </button>
            </div>

            <textarea
              className="eco-json-textarea"
              value={jsonDraft}
              onChange={(e) => setJsonDraft(e.target.value)}
              spellCheck={false}
              aria-label="Editor JSON do ecossistema"
            />

            {jsonError && <div className="eco-error-box">{jsonError}</div>}

            <div className="eco-modal-footer">
              <span style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                Salvo localmente em <code>localStorage</code> com fallback para o arquivo estático.
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="eco-btn"
                  onClick={() => setShowJsonModal(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="eco-btn eco-btn-primary"
                  onClick={handleApplyJson}
                >
                  Aplicar e Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
