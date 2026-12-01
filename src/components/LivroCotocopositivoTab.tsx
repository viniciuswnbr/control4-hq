import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  FileUp,
  ListTodo,
  Loader2,
  PenLine,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { getBoardroomGeminiKey } from '../lib/boardroomAi';
import './LivroCotocopositivoTab.css';

export interface LivroRegistro {
  id: number;
  dia_ano: number;
  data_label: string;
  mes: number;
  autor_original: string | null;
  obra_referencia: string | null;
  texto_original: string;
  versao_pt: string | null;
  versao_en: string | null;
  status: 'pendente' | 'concluido';
  atualizado_em: string;
}

export interface LivroStats {
  total: number;
  concluidas: number;
  faltantes: number;
  percentual: number;
}

type LivroSubTab = 'fila' | 'concluidas' | 'faltantes';

const MESES_OPTIONS = [
  { value: 'todos', label: 'Todos os meses' },
  { value: '1', label: 'Janeiro' },
  { value: '2', label: 'Fevereiro' },
  { value: '3', label: 'Março' },
  { value: '4', label: 'Abril' },
  { value: '5', label: 'Maio' },
  { value: '6', label: 'Junho' },
  { value: '7', label: 'Julho' },
  { value: '8', label: 'Agosto' },
  { value: '9', label: 'Setembro' },
  { value: '10', label: 'Outubro' },
  { value: '11', label: 'Novembro' },
  { value: '12', label: 'Dezembro' },
];

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(104, el.scrollHeight)}px`;
}

export function LivroCotocopositivoTab() {
  const [subTab, setSubTab] = useState<LivroSubTab>('fila');
  const [itens, setItens] = useState<LivroRegistro[]>([]);
  const [stats, setStats] = useState<LivroStats>({
    total: 0,
    concluidas: 0,
    faltantes: 0,
    percentual: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Rascunhos da Fila de Produção (id -> texto)
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [savingIds, setSavingIds] = useState<Record<number, boolean>>({});
  const [removingIds, setRemovingIds] = useState<Record<number, boolean>>({});
  const [batchSaving, setBatchSaving] = useState(false);

  // Toast de tradução gerada
  const [translationToast, setTranslationToast] = useState<{
    dataLabel: string;
    versaoEn: string;
  } | null>(null);

  // Filtros das abas Concluídas / Faltantes
  const [mesFilter, setMesFilter] = useState('todos');
  const [busca, setBusca] = useState('');

  // Modal de Importação de PDF
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [importingPdf, setImportingPdf] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Edição na aba Concluídas / Modal "Escrever agora" na aba Faltantes
  const [editingItem, setEditingItem] = useState<LivroRegistro | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingModal, setSavingModal] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const loadLivro = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ tab: subTab });
      if (subTab !== 'fila') {
        params.set('mes', mesFilter);
        if (busca.trim()) params.set('busca', busca.trim());
      }

      const res = await fetch(`/api/livro?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao carregar reflexões.');
      }
      setItens((data.itens || []) as LivroRegistro[]);
      if (data.stats) {
        setStats(data.stats as LivroStats);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dados.');
    } finally {
      setLoading(false);
    }
  }, [subTab, mesFilter, busca]);

  useEffect(() => {
    void loadLivro();
  }, [loadLivro]);

  const filledDraftCount = useMemo(
    () =>
      itens.filter((item) => (drafts[item.id] || '').trim().length > 0).length,
    [itens, drafts]
  );

  const handleSaveSingle = async (item: LivroRegistro) => {
    const text = (drafts[item.id] || '').trim();
    if (!text) return;

    setSavingIds((prev) => ({ ...prev, [item.id]: true }));
    setError(null);

    try {
      const geminiKey = getBoardroomGeminiKey();
      const res = await fetch('/api/livro/salvar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id,
          versao_pt: text,
          geminiKey: geminiKey || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao salvar e traduzir.');
      }

      const saved = (data.itens?.[0] || null) as LivroRegistro | null;
      if (saved?.versao_en) {
        setTranslationToast({
          dataLabel: saved.data_label,
          versaoEn: saved.versao_en,
        });
      }

      setRemovingIds((prev) => ({ ...prev, [item.id]: true }));
      setTimeout(async () => {
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        setRemovingIds((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        await loadLivro();
      }, 280);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar item.');
    } finally {
      setSavingIds((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleSaveBatch = async () => {
    const payloadItens = itens
      .map((item) => ({
        id: item.id,
        versao_pt: (drafts[item.id] || '').trim(),
      }))
      .filter((entry) => entry.versao_pt.length > 0);

    if (payloadItens.length === 0) return;

    setBatchSaving(true);
    setError(null);

    try {
      const geminiKey = getBoardroomGeminiKey();
      const res = await fetch('/api/livro/salvar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itens: payloadItens,
          geminiKey: geminiKey || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao salvar em lote.');
      }

      const savedList = (data.itens || []) as LivroRegistro[];
      if (savedList.length > 0) {
        const last = savedList[savedList.length - 1];
        setTranslationToast({
          dataLabel: `${savedList.length} reflexões salvas (última: ${last.data_label})`,
          versaoEn: last.versao_en || '',
        });
      }

      setDrafts((prev) => {
        const next = { ...prev };
        for (const entry of payloadItens) {
          delete next[entry.id];
        }
        return next;
      });

      await loadLivro();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao salvar em lote.'
      );
    } finally {
      setBatchSaving(false);
    }
  };

  const handleImportPdf = async () => {
    if (!pdfFile) return;
    setImportingPdf(true);
    setImportFeedback(null);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', pdfFile);

      const res = await fetch('/api/livro/importar-pdf', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao importar PDF.');
      }

      setImportFeedback(
        `Importação concluída: ${data.total_importado} dias processados (${data.novos} novos, ${data.atualizados} atualizados).`
      );
      setPdfFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadLivro();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar PDF.');
    } finally {
      setImportingPdf(false);
    }
  };

  const handleSaveModal = async () => {
    if (!editingItem || !editingText.trim()) return;
    setSavingModal(true);
    setError(null);

    try {
      const geminiKey = getBoardroomGeminiKey();
      const res = await fetch('/api/livro/salvar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingItem.id,
          versao_pt: editingText.trim(),
          geminiKey: geminiKey || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao salvar reflexão.');
      }

      const saved = (data.itens?.[0] || null) as LivroRegistro | null;
      if (saved?.versao_en) {
        setTranslationToast({
          dataLabel: saved.data_label,
          versaoEn: saved.versao_en,
        });
      }

      setEditingItem(null);
      setEditingText('');
      await loadLivro();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar.');
    } finally {
      setSavingModal(false);
    }
  };

  const handleCopyBilingual = async (item: LivroRegistro) => {
    const content = `${item.data_label}\n\n[PT]\n${item.versao_pt || ''}\n\n[EN]\n${item.versao_en || ''}`;
    await navigator.clipboard.writeText(content);
    setCopiedId(item.id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === item.id ? null : prev));
    }, 2000);
  };

  const totalDenominator = stats.total > 0 ? stats.total : 365;

  return (
    <section className="livro-module" aria-label="Livro Cotocopositivo 2026">
      <div className="livro-header-card">
        <div className="livro-header-top">
          <div className="livro-title-group">
            <h2>
              <BookOpen size={22} color="#60a5fa" />
              Livro Cotocopositivo 2026
            </h2>
            <p className="livro-subtitle">
              Produção diária das 365 reflexões em Português e tradução
              literária automática para Inglês.
            </p>
          </div>

          <button
            type="button"
            className="btn"
            onClick={() => {
              setImportFeedback(null);
              setShowPdfModal(true);
            }}
          >
            <FileUp size={16} />
            Importar / Atualizar PDF
          </button>
        </div>

        <div className="livro-progress-row">
          <div className="livro-progress-track" aria-label="Progresso do livro">
            <div
              className="livro-progress-fill"
              style={{ width: `${Math.min(100, stats.percentual)}%` }}
            />
          </div>
          <div className="livro-progress-meta">
            <span>
              Concluídas: {stats.concluidas} / {totalDenominator} (
              {stats.percentual.toFixed(1)}%)
            </span>
            <span className="livro-badge-faltantes">
              Faltantes: {stats.faltantes}
            </span>
          </div>
        </div>
      </div>

      {translationToast && (
        <div className="livro-toast" role="status">
          <div>
            <div className="livro-toast-title">
              <Sparkles size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Salvo e traduzido — {translationToast.dataLabel}
            </div>
            <div className="livro-toast-text">{translationToast.versaoEn}</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTranslationToast(null)}
            aria-label="Fechar aviso"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {error && <div className="livro-error-banner">{error}</div>}

      {!loading && stats.total === 0 ? (
        <div className="livro-empty-card">
          <BookOpen size={40} color="#60a5fa" />
          <h3>Nenhuma reflexão importada ainda</h3>
          <p>
            Suba o PDF da Camelot Editora para extrair os 365 dias do ano e
            iniciar a fila de produção do Livro Cotocopositivo 2026.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setImportFeedback(null);
              setShowPdfModal(true);
            }}
          >
            <FileUp size={16} />
            Importar PDF pela primeira vez
          </button>
        </div>
      ) : (
        <>
          <div className="livro-subnav" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'fila'}
              className={`livro-subtab ${subTab === 'fila' ? 'active' : ''}`}
              onClick={() => setSubTab('fila')}
            >
              <ListTodo size={15} />
              Fila de Produção (5 por vez)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'concluidas'}
              className={`livro-subtab ${subTab === 'concluidas' ? 'active' : ''}`}
              onClick={() => setSubTab('concluidas')}
            >
              <CheckCircle2 size={15} />
              Concluídas ({stats.concluidas})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'faltantes'}
              className={`livro-subtab ${subTab === 'faltantes' ? 'active' : ''}`}
              onClick={() => setSubTab('faltantes')}
            >
              <Clock size={15} />
              Faltantes ({stats.faltantes})
            </button>
          </div>

          {subTab !== 'fila' && (
            <div className="livro-filters-bar">
              {subTab === 'concluidas' && (
                <div
                  style={{
                    position: 'relative',
                    flex: 1,
                    minWidth: 220,
                    display: 'flex',
                    alignItems: 'center',
                  }}
                >
                  <Search
                    size={15}
                    style={{
                      position: 'absolute',
                      left: 12,
                      color: 'var(--muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    type="text"
                    className="livro-input"
                    style={{ paddingLeft: 34 }}
                    placeholder="Buscar por palavra-chave, autor ou data..."
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                  />
                </div>
              )}

              <select
                className="livro-select"
                aria-label="Filtrar por mês"
                value={mesFilter}
                onChange={(e) => setMesFilter(e.target.value)}
              >
                {MESES_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {loading ? (
            <div className="livro-card" style={{ alignItems: 'center', padding: 36 }}>
              <Loader2 size={24} className="spin" />
              <span style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
                Carregando reflexões...
              </span>
            </div>
          ) : subTab === 'fila' ? (
            itens.length === 0 ? (
              <div className="livro-empty-card">
                <CheckCircle2 size={40} color="#10b981" />
                <h3>Todas as reflexões foram concluídas!</h3>
                <p>
                  Parabéns! Não há mais dias pendentes na fila de produção.
                </p>
              </div>
            ) : (
              <div className="livro-queue-list">
                {itens.map((item) => {
                  const text = drafts[item.id] ?? '';
                  const isSaving = Boolean(savingIds[item.id]);
                  const isRemoving = Boolean(removingIds[item.id]);

                  return (
                    <article
                      key={item.id}
                      className={`livro-card ${isRemoving ? 'removing' : ''}`}
                    >
                      <div className="livro-card-header">
                        <div>
                          <span className="livro-date-badge">
                            {item.data_label} — Dia #{item.dia_ano}
                          </span>
                          {(item.autor_original || item.obra_referencia) && (
                            <div className="livro-origin-meta">
                              {item.autor_original && (
                                <strong>{item.autor_original}</strong>
                              )}
                              {item.autor_original && item.obra_referencia && ' • '}
                              {item.obra_referencia && (
                                <span>{item.obra_referencia}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="livro-original-box">
                        {item.texto_original}
                      </div>

                      <textarea
                        className="livro-textarea"
                        placeholder="Escreva aqui sua versão Cotocopositivo..."
                        value={text}
                        disabled={isSaving || batchSaving}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDrafts((prev) => ({ ...prev, [item.id]: val }));
                          autoResizeTextarea(e.target);
                        }}
                      />

                      <div className="livro-card-footer">
                        <span className="livro-char-count">
                          {text.length} caracteres
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!text.trim() || isSaving || batchSaving}
                          onClick={() => void handleSaveSingle(item)}
                        >
                          {isSaving ? (
                            <>
                              <Loader2 size={14} />
                              Traduzindo e salvando...
                            </>
                          ) : (
                            <>
                              <Save size={14} />
                              Salvar
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}

                <div className="livro-batch-bar">
                  <span style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>
                    {filledDraftCount > 0
                      ? `${filledDraftCount} de ${itens.length} cards preenchidos nesta página`
                      : 'Preencha um ou mais cards acima para salvar em lote'}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={filledDraftCount === 0 || batchSaving}
                    onClick={() => void handleSaveBatch()}
                  >
                    {batchSaving ? (
                      <>
                        <Loader2 size={15} />
                        Traduzindo e salvando lote...
                      </>
                    ) : (
                      <>
                        <Save size={15} />
                        Salvar Todas Preenchidas ({filledDraftCount})
                      </>
                    )}
                  </button>
                </div>
              </div>
            )
          ) : subTab === 'concluidas' ? (
            itens.length === 0 ? (
              <div className="livro-card" style={{ color: 'var(--muted)' }}>
                Nenhuma reflexão concluída encontrada para os filtros atuais.
              </div>
            ) : (
              <div className="livro-queue-list">
                {itens.map((item) => (
                  <article key={item.id} className="livro-card">
                    <div className="livro-card-header">
                      <div>
                        <span className="livro-date-badge">
                          {item.data_label} — Dia #{item.dia_ano}
                        </span>
                        {(item.autor_original || item.obra_referencia) && (
                          <div className="livro-origin-meta">
                            {item.autor_original && (
                              <strong>{item.autor_original}</strong>
                            )}
                            {item.autor_original && item.obra_referencia && ' • '}
                            {item.obra_referencia}
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void handleCopyBilingual(item)}
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check size={14} />
                              Copiado!
                            </>
                          ) : (
                            <>
                              <Copy size={14} />
                              Copiar PT + EN
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setEditingItem(item);
                            setEditingText(item.versao_pt || '');
                          }}
                        >
                          <Edit3 size={14} />
                          Editar
                        </button>
                      </div>
                    </div>

                    <details className="livro-details">
                      <summary>Ver texto original de referência</summary>
                      <div className="livro-original-box">
                        {item.texto_original}
                      </div>
                    </details>

                    <div className="livro-bilingual-grid">
                      <div className="livro-version-box">
                        <div className="livro-version-label">
                          Versão Cotocopositivo (PT)
                        </div>
                        <div className="livro-version-text">
                          {item.versao_pt}
                        </div>
                      </div>
                      <div className="livro-version-box">
                        <div className="livro-version-label">
                          English Version (EN)
                        </div>
                        <div className="livro-version-text">
                          {item.versao_en}
                        </div>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : itens.length === 0 ? (
            <div className="livro-card" style={{ color: 'var(--muted)' }}>
              Nenhum dia pendente encontrado para este filtro.
            </div>
          ) : (
            <div className="livro-compact-list">
              {itens.map((item) => (
                <div key={item.id} className="livro-compact-row">
                  <div className="livro-compact-info">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span className="livro-date-badge">
                        {item.data_label} — Dia #{item.dia_ano}
                      </span>
                      {item.autor_original && (
                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                          {item.autor_original}
                        </span>
                      )}
                    </div>
                    <div className="livro-compact-preview">
                      {item.texto_original}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setEditingItem(item);
                      setEditingText(item.versao_pt || '');
                    }}
                  >
                    <PenLine size={14} />
                    Escrever agora
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Modal Importar PDF */}
      {showPdfModal && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !importingPdf) {
              setShowPdfModal(false);
            }
          }}
        >
          <div className="modal">
            <h3>Importar / Atualizar PDF (Camelot Editora)</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: 0 }}>
              O parser extrai os 365 dias e preserva intactas as reflexões já
              marcadas como concluídas.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
              style={{
                width: '100%',
                padding: '10px',
                background: '#0d1422',
                border: '1px solid var(--border-light)',
                borderRadius: 8,
                color: 'var(--text)',
                marginBottom: 12,
              }}
            />

            {importFeedback && (
              <div
                style={{
                  background: '#10b9811a',
                  border: '1px solid #10b98140',
                  color: 'var(--success)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  fontSize: '0.84rem',
                  marginBottom: 12,
                }}
              >
                {importFeedback}
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={importingPdf}
                onClick={() => setShowPdfModal(false)}
              >
                Fechar
              </button>
              <button
                type="button"
                className="btn"
                disabled={!pdfFile || importingPdf}
                onClick={() => void handleImportPdf()}
              >
                {importingPdf ? 'Processando PDF...' : 'Enviar e Processar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Escrever Agora / Editar */}
      {editingItem && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingModal) {
              setEditingItem(null);
            }
          }}
        >
          <div className="modal" style={{ maxWidth: 680 }}>
            <h3>
              {editingItem.data_label} — Dia #{editingItem.dia_ano}
            </h3>
            {(editingItem.autor_original || editingItem.obra_referencia) && (
              <p style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 0 }}>
                {editingItem.autor_original}
                {editingItem.autor_original && editingItem.obra_referencia && ' • '}
                {editingItem.obra_referencia}
              </p>
            )}

            <div className="livro-original-box" style={{ marginBottom: 12 }}>
              {editingItem.texto_original}
            </div>

            <textarea
              className="livro-textarea"
              placeholder="Escreva aqui sua versão Cotocopositivo..."
              value={editingText}
              disabled={savingModal}
              onChange={(e) => {
                setEditingText(e.target.value);
                autoResizeTextarea(e.target);
              }}
            />

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: 8,
              }}
            >
              <span className="livro-char-count">
                {editingText.length} caracteres
              </span>
              <div className="modal-actions" style={{ marginTop: 0 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={savingModal}
                  onClick={() => setEditingItem(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!editingText.trim() || savingModal}
                  onClick={() => void handleSaveModal()}
                >
                  {savingModal
                    ? 'Traduzindo e salvando...'
                    : 'Salvar e Traduzir'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
