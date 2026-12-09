import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Building2, Check, Copy, FolderOpen, LayoutDashboard, Network, Terminal, TrendingUp } from 'lucide-react';
import { supabase } from './lib/supabase';
import { getModelChain } from './lib/modelRegistry';
import { BoardroomTab } from './components/BoardroomTab';
import { CommandCenterTab, type LaunchFeedback } from './components/CommandCenterTab';
import { EcosystemMapTab } from './components/EcosystemMapTab';
import { LivroCotocopositivoTab } from './components/LivroCotocopositivoTab';
import { SalesFunnelTab } from './components/SalesFunnelTab';
import {
  checkBridgeHealth,
  launchLocalProject,
  type ProjectConfig,
} from './lib/projectLauncher';
import type { Agent, ExecutionLog, Mission, MissionStatus, TaskType } from './types/hq';

type ActiveTab = 'command-center' | 'boardroom' | 'ecosystem' | 'livro' | 'sales';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    if (window.location.pathname === '/ecossistema') return 'ecosystem';
    if (window.location.pathname === '/livro') return 'livro';
    if (window.location.pathname === '/vendas') return 'sales';
    return 'command-center';
  });
  const [connStatus, setConnStatus] = useState<string>('● Conectando...');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [logs, setLogs] = useState<ExecutionLog[]>([]);
  const [quickInputs, setQuickInputs] = useState<Record<string, string>>({});

  // Modais
  const [showMissionModal, setShowMissionModal] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [auditAgent, setAuditAgent] = useState<Agent | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditSuggestions, setAuditSuggestions] = useState<string[]>([]);

  // 1-Clique para Abrir
  const [launchFeedbacks, setLaunchFeedbacks] = useState<Record<string, LaunchFeedback>>({});
  const [fallbackModal, setFallbackModal] = useState<{
    config: ProjectConfig;
    bridgeOffline: boolean;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<'path' | 'cmd' | null>(null);

  // Form Nova Missão
  const [modalAgentId, setModalAgentId] = useState('');
  const [modalTaskType, setModalTaskType] = useState<TaskType>('FEATURE');
  const [modalRawIdea, setModalRawIdea] = useState('');

  // Form Chave Gemini
  const [geminiKeyInput, setGeminiKeyInput] = useState('');

  const loadAgents = useCallback(async () => {
    const { data } = await supabase
      .from('agents')
      .select('*')
      .order('room')
      .order('project_name');
    if (data) {
      const typed = data as Agent[];
      setAgents(typed);
      setModalAgentId((prev) => prev || typed[0]?.id || '');
    }
  }, []);

  const loadMissions = useCallback(async () => {
    const { data } = await supabase
      .from('missions')
      .select('*')
      .in('status', [
        'BACKLOG',
        'DRAFTING',
        'PENDING',
        'CLAIMED',
        'RUNNING',
        'IN_IDE',
        'VALIDATING',
        'FAILED',
      ])
      .order('created_at', { ascending: false });
    if (data) {
      setMissions(data as Mission[]);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    const { data } = await supabase
      .from('execution_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(25);
    if (data) {
      setLogs(data as ExecutionLog[]);
    }
  }, []);

  useEffect(() => {
    void Promise.all([loadAgents(), loadMissions(), loadLogs()]).then(() => {
      setConnStatus('● Online (Realtime)');
    });

    const channel = supabase
      .channel('hq-command-center')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'agents' },
        () => {
          void loadAgents();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'missions' },
        () => {
          void loadMissions();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'execution_logs' },
        (payload) => {
          setLogs((prev) => [payload.new as ExecutionLog, ...prev].slice(0, 30));
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadAgents, loadMissions, loadLogs]);

  const handleQuickAddIdea = async (agentId: string) => {
    const text = (quickInputs[agentId] || '').trim();
    if (!text) return;
    setQuickInputs((prev) => ({ ...prev, [agentId]: '' }));
    await supabase.from('missions').insert({
      agent_id: agentId,
      task_type: 'FEATURE',
      raw_idea: text,
      status: 'BACKLOG',
    });
    await loadMissions();
  };

  const handlePromoteToIDE = async (missionId: string) => {
    await supabase
      .from('missions')
      .update({ status: 'PENDING' })
      .eq('id', missionId);
    await loadMissions();
  };

  const handleCompleteMission = async (missionId: string, agentId: string) => {
    await supabase
      .from('missions')
      .update({
        status: 'COMPLETED',
        completed_at: new Date().toISOString(),
      })
      .eq('id', missionId);
    await supabase
      .from('agents')
      .update({
        status: 'LOUNGE',
        current_task_summary: 'Concluído via Command Center',
      })
      .eq('id', agentId);
    await Promise.all([loadAgents(), loadMissions()]);
  };

  const handleDeleteMission = async (missionId: string) => {
    await supabase.from('missions').delete().eq('id', missionId);
    await loadMissions();
  };

  const handleSaveMission = async (targetStatus: MissionStatus) => {
    const trimmed = modalRawIdea.trim();
    if (!trimmed) {
      window.alert('Descreva a ideia ou melhoria.');
      return;
    }
    await supabase.from('missions').insert({
      agent_id: modalAgentId || agents[0]?.id,
      task_type: modalTaskType,
      raw_idea: trimmed,
      status: targetStatus,
    });
    setModalRawIdea('');
    setShowMissionModal(false);
    await loadMissions();
  };

  const handleOpenKeyModal = () => {
    setGeminiKeyInput(localStorage.getItem('HQ_GEMINI_KEY') || '');
    setShowKeyModal(true);
  };

  const handleSaveBrowserKey = () => {
    const val = geminiKeyInput.trim();
    if (val) localStorage.setItem('HQ_GEMINI_KEY', val);
    setShowKeyModal(false);
  };

  const handleAuditProject = async (agentId: string) => {
    const key = localStorage.getItem('HQ_GEMINI_KEY');
    if (!key) {
      handleOpenKeyModal();
      return;
    }

    const agent = agents.find((a) => a.id === agentId);
    if (!agent) return;

    setAuditAgent(agent);
    setAuditLoading(true);
    setAuditError(null);
    setAuditSuggestions([]);

    const prompt = `Você é um Arquiteto de Software e Produto Sênior.
Analise o projeto abaixo e sugira exatamente 3 melhorias práticas, de alto impacto e implementação rápida.
Projeto: ${agent.project_name}
Stack: ${agent.stack || 'Padrão'}
Regras: ${agent.agent_context || 'Nenhuma regra extra'}

Responda APENAS com um array JSON válido de 3 strings curtas e diretas (sem markdown, sem crases). Exemplo:
["Melhoria 1", "Melhoria 2", "Melhoria 3"]`;

    try {
      const models = await getModelChain('specialist');
      const retryable = new Set([503, 429, 404]);
      let parsed: string[] | null = null;
      let lastError: Error | null = null;

      for (let i = 0; i < models.length; i++) {
        const model = models[i];
        const isLast = i === models.length - 1;
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          }
        );
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          lastError = new Error(
            data?.error?.message || `HTTP ${resp.status} (${model})`
          );
          if (retryable.has(resp.status) && !isLast) continue;
          throw lastError;
        }
        const rawText = String(
          data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
        )
          .replace(/```json|```/g, '')
          .trim();
        parsed = JSON.parse(rawText) as string[];
        break;
      }

      if (!parsed) {
        throw lastError || new Error('Nenhum modelo retornou sugestões.');
      }
      setAuditSuggestions(parsed);
    } catch {
      setAuditError(
        'Erro ao gerar sugestões. Verifique sua chave Gemini em "🔑 API Auditor".'
      );
    } finally {
      setAuditLoading(false);
    }
  };

  const handleAcceptSuggestion = async (suggestion: string) => {
    if (!auditAgent) return;
    await supabase.from('missions').insert({
      agent_id: auditAgent.id,
      task_type: 'FEATURE',
      raw_idea: suggestion,
      status: 'BACKLOG',
    });
    setAuditAgent(null);
    await loadMissions();
  };

  const handleOpenFallbackModal = (config: ProjectConfig, bridgeOffline = false) => {
    setCopiedField(null);
    setFallbackModal({ config, bridgeOffline });
  };

  const handleCopyText = async (text: string, field: 'path' | 'cmd') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback silencioso caso clipboard não esteja disponível
    }
  };

  const handleLaunchProject = async (agent: Agent, config: ProjectConfig) => {
    if (config.tipo === 'cloud' && config.url_destino) {
      window.open(config.url_destino, '_blank', 'noopener,noreferrer');
      return;
    }

    setLaunchFeedbacks((prev) => ({
      ...prev,
      [agent.id]: { state: 'starting', message: 'Iniciando servidor local...' },
    }));

    const isBridgeOnline = await checkBridgeHealth(3000);
    if (!isBridgeOnline) {
      setLaunchFeedbacks((prev) => ({
        ...prev,
        [agent.id]: {
          state: 'offline',
          message: 'shev-bridge.py offline (timeout 3s). Veja instruções manuais.',
        },
      }));
      handleOpenFallbackModal(config, true);
      return;
    }

    try {
      const result = await launchLocalProject(config.slug);
      const activeMsg =
        result.port && result.mode !== 'script'
          ? `Ativo na porta ${result.port}`
          : result.message || 'Executado no terminal local';

      setLaunchFeedbacks((prev) => ({
        ...prev,
        [agent.id]: { state: 'active', message: activeMsg },
      }));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao iniciar projeto local.';
      setLaunchFeedbacks((prev) => ({
        ...prev,
        [agent.id]: { state: 'error', message },
      }));
      handleOpenFallbackModal(config, false);
    }
  };

  const workingCount = agents.filter((a) => a.status === 'WORKING').length;
  const backlogCount = missions.filter((m) => m.status === 'BACKLOG').length;

  return (
    <div className="container">
      <header>
        <div className="brand">
          <h1>CONTROL 4 HQ</h1>
          <span className="pill pill-online">{connStatus}</span>
        </div>

        <div className="stats-bar">
          <span>
            Projetos: <strong>{agents.length || 7}</strong>
          </span>
          <span>
            Em Execução: <strong>{workingCount}</strong>
          </span>
          <span>
            Melhorias no Backlog: <strong>{backlogCount}</strong>
          </span>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleOpenKeyModal}
          >
            🔑 API Auditor
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setShowMissionModal(true)}
          >
            + Nova Ideia / Missão
          </button>
        </div>
      </header>

      <nav className="main-nav" aria-label="Navegação Principal">
        <button
          type="button"
          className={`nav-tab ${activeTab === 'command-center' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('command-center');
            window.history.replaceState(null, '', '/');
          }}
        >
          <LayoutDashboard size={16} />
          Command Center
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'boardroom' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('boardroom');
            window.history.replaceState(null, '', '/');
          }}
        >
          <Building2 size={16} />
          Conselho Executivo
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'ecosystem' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('ecosystem');
            window.history.replaceState(null, '', '/ecossistema');
          }}
        >
          <Network size={16} />
          Ecossistema
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'livro' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('livro');
            window.history.replaceState(null, '', '/livro');
          }}
        >
          <BookOpen size={16} />
          Livro Cotocopositivo
        </button>
        <button
          type="button"
          className={`nav-tab ${activeTab === 'sales' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('sales');
            window.history.replaceState(null, '', '/vendas');
          }}
        >
          <TrendingUp size={16} />
          Vendas &amp; Funil
        </button>
      </nav>

      {activeTab === 'command-center' ? (
        <CommandCenterTab
          agents={agents}
          missions={missions}
          logs={logs}
          quickInputs={quickInputs}
          launchFeedbacks={launchFeedbacks}
          onQuickInputChange={(agentId, value) =>
            setQuickInputs((prev) => ({ ...prev, [agentId]: value }))
          }
          onQuickAddIdea={(agentId) => void handleQuickAddIdea(agentId)}
          onPromoteToIDE={(missionId) => void handlePromoteToIDE(missionId)}
          onCompleteMission={(missionId, agentId) =>
            void handleCompleteMission(missionId, agentId)
          }
          onDeleteMission={(missionId) => void handleDeleteMission(missionId)}
          onAuditProject={(agentId) => void handleAuditProject(agentId)}
          onLaunchProject={(agent, config) => void handleLaunchProject(agent, config)}
          onOpenFallbackModal={handleOpenFallbackModal}
        />
      ) : activeTab === 'boardroom' ? (
        <BoardroomTab
          agents={agents}
          onMissionCreated={() => void loadMissions()}
        />
      ) : activeTab === 'ecosystem' ? (
        <EcosystemMapTab />
      ) : activeTab === 'livro' ? (
        <LivroCotocopositivoTab />
      ) : (
        <SalesFunnelTab />
      )}

      {/* Modal Nova Missão / Ideia */}
      {showMissionModal && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMissionModal(false);
          }}
        >
          <div className="modal">
            <h3>Registrar Ideia ou Disparar para IDE</h3>
            <label>Projeto Alvo</label>
            <select
              value={modalAgentId}
              onChange={(e) => setModalAgentId(e.target.value)}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.project_name} ({a.room})
                </option>
              ))}
            </select>

            <label>Categoria</label>
            <select
              value={modalTaskType}
              onChange={(e) => setModalTaskType(e.target.value as TaskType)}
            >
              <option value="FEATURE">🚀 Nova Feature / Melhoria</option>
              <option value="BUGFIX">🚨 Correção de Bug</option>
              <option value="REFACTOR">♻️ Refatoração / Arquitetura</option>
              <option value="BOT">🤖 Nova Automação / Script</option>
            </select>

            <label>Descrição da Melhoria ou Tarefa</label>
            <textarea
              rows={4}
              value={modalRawIdea}
              onChange={(e) => setModalRawIdea(e.target.value)}
              placeholder="Descreva o que deseja melhorar ou construir..."
            />

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowMissionModal(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void handleSaveMission('BACKLOG')}
              >
                💾 Salvar no Backlog
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void handleSaveMission('PENDING')}
              >
                ⚡ Executar Agora na IDE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Auditor de Melhorias (IA) */}
      {auditAgent && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAuditAgent(null);
          }}
        >
          <div className="modal">
            <h3>✨ Sugestões para {auditAgent.project_name}</h3>
            <p
              style={{
                fontSize: '0.8rem',
                color: 'var(--muted)',
                marginTop: 0,
              }}
            >
              Sugestões geradas com base na stack e nas regras de negócio do
              projeto:
            </p>

            {auditLoading && (
              <p style={{ color: '#9ca3af' }}>
                Analisando stack e regras de negócio...
              </p>
            )}
            {auditError && <p style={{ color: '#f87171' }}>{auditError}</p>}

            {!auditLoading &&
              !auditError &&
              auditSuggestions.map((s, idx) => (
                <div key={idx} className="suggestion-card">
                  <span>{s}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleAcceptSuggestion(s)}
                  >
                    + Backlog
                  </button>
                </div>
              ))}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setAuditAgent(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Chave Gemini */}
      {showKeyModal && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowKeyModal(false);
          }}
        >
          <div className="modal">
            <h3>🔑 Configurar Chave Gemini (Para Auditoria de Ideias)</h3>
            <p style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              Salva apenas localmente no seu navegador (localStorage) para gerar
              sugestões de melhorias nos cards.
            </p>
            <input
              type="password"
              value={geminiKeyInput}
              onChange={(e) => setGeminiKeyInput(e.target.value)}
              placeholder="Cole sua GEMINI_API_KEY (AIzaSy...)"
            />
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowKeyModal(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleSaveBrowserKey}
              >
                Salvar Chave
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Fallback / Instruções Manuais */}
      {fallbackModal && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFallbackModal(null);
          }}
        >
          <div className="modal">
            <h3>
              {fallbackModal.bridgeOffline
                ? `⚠️ Bridge Local Offline — ${fallbackModal.config.nome}`
                : `📖 Execução Manual — ${fallbackModal.config.nome}`}
            </h3>

            {fallbackModal.bridgeOffline && (
              <div className="fallback-banner">
                O <code>shev-bridge.py</code> não respondeu em{' '}
                <code>http://127.0.0.1:7777</code> (timeout de 3s). Se você
                estiver no celular ou com o bridge fechado, rode os comandos
                abaixo no Windows:
              </div>
            )}

            <p style={{ fontSize: '0.82rem', color: 'var(--muted)', margin: '4px 0 12px' }}>
              {fallbackModal.config.instrucoes_fallback}
            </p>

            {fallbackModal.config.diretorio_local && (
              <>
                <label>
                  <FolderOpen size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Pasta do Projeto
                </label>
                <div className="fallback-box">
                  <code className="fallback-code">
                    {fallbackModal.config.diretorio_local}
                  </code>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      void handleCopyText(fallbackModal.config.diretorio_local, 'path')
                    }
                  >
                    {copiedField === 'path' ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === 'path' ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </>
            )}

            {fallbackModal.config.comando_start && (
              <>
                <label>
                  <Terminal size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Comando de Execução
                </label>
                <div className="fallback-box">
                  <code className="fallback-code">
                    {fallbackModal.config.comando_start}
                  </code>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void handleCopyText(fallbackModal.config.comando_start, 'cmd')
                    }
                  >
                    {copiedField === 'cmd' ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === 'cmd' ? 'Copiado!' : 'Copiar Comando'}
                  </button>
                </div>
              </>
            )}

            {fallbackModal.config.url_destino && (
              <p style={{ fontSize: '0.78rem', color: '#93c5fd', marginTop: 12 }}>
                URL de destino:{' '}
                <a
                  href={fallbackModal.config.url_destino}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: '#60a5fa' }}
                >
                  {fallbackModal.config.url_destino}
                </a>
              </p>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setFallbackModal(null)}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
