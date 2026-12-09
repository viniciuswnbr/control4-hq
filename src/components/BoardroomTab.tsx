import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Clock,
  Cpu,
  Edit3,
  FileCode2,
  FolderGit2,
  Loader2,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { BOARDROOM_PROJECTS } from '../data/departments';
import { getModelChains, updateModelChains } from '../lib/modelRegistry';
import {
  appendMandatoryClosingProtocol,
  compileTechnicalSpecForAntigravity,
  dispatchToOrchestrator,
  loadSpecialists,
  requiresAntigravityAction,
  saveSpecialistSystemMd,
  sendMessageInThread,
} from '../lib/orchestratorAi';
import { supabase } from '../lib/supabase';
import type {
  Agent,
  AgentMessage,
  AgentMessageMetadata,
  AgentThread,
  Mission,
  ModelChainsConfig,
  ProjectContext,
  Specialist,
} from '../types/hq';

interface BoardroomTabProps {
  agents: Agent[];
  onMissionCreated?: () => void;
}

function formatDateTime(isoDate?: string | null): string {
  if (!isoDate) return '--/-- --:--';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '--/-- --:--';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getSpecialistIcon(slug: string): string {
  switch (slug) {
    case 'comercial':
      return '🤝';
    case 'financeiro':
      return '💰';
    case 'marketing':
      return '📣';
    case 'ops':
      return '⚙️';
    case 'strategy':
      return '🧭';
    case 'tech':
      return '🛠️';
    default:
      return '🤖';
  }
}

function getMissionStatusMeta(mission: Mission): {
  label: string;
  className: string;
} {
  switch (mission.status) {
    case 'COMPLETED':
      return { label: 'Concluída', className: 'mission-pill-success' };
    case 'FAILED':
      return { label: 'Falhou', className: 'mission-pill-error' };
    case 'IN_IDE':
    case 'VALIDATING':
    case 'RUNNING':
    case 'CLAIMED':
      return { label: mission.status, className: 'mission-pill-running' };
    default:
      return { label: 'PENDING', className: 'mission-pill-pending' };
  }
}

export function BoardroomTab({ agents, onMissionCreated }: BoardroomTabProps) {
  // Specialists & Threads
  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [threads, setThreads] = useState<AgentThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messagesByThread, setMessagesByThread] = useState<
    Record<string, AgentMessage[]>
  >({});
  const [filterSlug, setFilterSlug] = useState<string>('all');

  // Orchestrator top bar state
  const [userInput, setUserInput] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('ct4');
  const [includeRepoContext, setIncludeRepoContext] = useState<boolean>(true);
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [orchestratorReasoning, setOrchestratorReasoning] = useState<
    string | null
  >(null);

  // Thread chat input state
  const [followUpInput, setFollowUpInput] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [viewingBatchSummary, setViewingBatchSummary] = useState(false);

  // Repomix & Missions compatibility state
  const [projectContext, setProjectContext] = useState<ProjectContext | null>(
    null
  );
  const [loadingContext, setLoadingContext] = useState<boolean>(false);
  const [syncingRepomix, setSyncingRepomix] = useState<boolean>(false);
  const [projectMissions, setProjectMissions] = useState<Mission[]>([]);
  const [activeMissionPopoverId, setActiveMissionPopoverId] = useState<
    string | null
  >(null);
  const [updatingMissionId, setUpdatingMissionId] = useState<string | null>(
    null
  );
  const missionsStripRef = useRef<HTMLDivElement | null>(null);
  const [dispatchingMissionMsgId, setDispatchingMissionMsgId] = useState<
    string | null
  >(null);

  // Feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Model Chains Modal
  const [showModelsModal, setShowModelsModal] = useState(false);
  const [orchestratorModelsText, setOrchestratorModelsText] = useState('');
  const [specialistModelsText, setSpecialistModelsText] = useState('');
  const [savingModels, setSavingModels] = useState(false);

  // Specialist .md Editor Modal
  const [editingSpecialist, setEditingSpecialist] = useState<Specialist | null>(
    null
  );
  const [savingSpecialist, setSavingSpecialist] = useState(false);

  const selectedProject = useMemo(() => {
    if (!selectedProjectId) return null;
    return (
      BOARDROOM_PROJECTS.find((p) => p.id === selectedProjectId) ||
      BOARDROOM_PROJECTS[0]
    );
  }, [selectedProjectId]);

  const resolvedAgentId = useMemo(() => {
    if (!selectedProject) return 'control4-sistemas';
    const matched = agents.find(
      (a) =>
        a.id === selectedProject.agentId ||
        a.project_name.toLowerCase() === selectedProject.label.toLowerCase()
    );
    return matched?.id || selectedProject.agentId;
  }, [agents, selectedProject]);

  const specialistBySlug = useMemo(() => {
    const map = new Map<string, Specialist>();
    for (const s of specialists) {
      map.set(s.slug, s);
    }
    return map;
  }, [specialists]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || null,
    [threads, activeThreadId]
  );

  const activeMessages = useMemo(
    () => (activeThreadId ? messagesByThread[activeThreadId] || [] : []),
    [activeThreadId, messagesByThread]
  );

  const batchSiblingThreads = useMemo(() => {
    if (!activeThread?.parent_batch_id) return [];
    return threads.filter(
      (t) => t.parent_batch_id === activeThread.parent_batch_id
    );
  }, [threads, activeThread]);

  const filteredThreads = useMemo(() => {
    if (filterSlug === 'all') return threads;
    return threads.filter((t) => t.specialist_slug === filterSlug);
  }, [threads, filterSlug]);

  const loadWorkspaceData = useCallback(async () => {
    const [loadedSpecs, threadsRes] = await Promise.all([
      loadSpecialists(),
      supabase
        .from('hq_agent_threads')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(80),
    ]);

    setSpecialists(loadedSpecs);

    if (!threadsRes.error && Array.isArray(threadsRes.data)) {
      const list = threadsRes.data as AgentThread[];
      setThreads(list);
      setActiveThreadId((prev) => prev || list[0]?.id || null);
    }
  }, []);

  const loadThreadMessages = useCallback(async (threadId: string) => {
    const { data, error } = await supabase
      .from('hq_agent_messages')
      .select('*')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true });

    if (!error && Array.isArray(data)) {
      setMessagesByThread((prev) => ({
        ...prev,
        [threadId]: data as AgentMessage[],
      }));
    }
  }, []);

  const loadProjectContext =
    useCallback(async (): Promise<ProjectContext | null> => {
      if (!selectedProjectId) {
        setProjectContext(null);
        return null;
      }
      setLoadingContext(true);
      const { data, error } = await supabase
        .from('hq_project_contexts')
        .select('project_id, repo_summary, token_count, updated_at')
        .eq('project_id', selectedProjectId)
        .maybeSingle();

      setLoadingContext(false);
      if (!error && data) {
        const ctx = data as ProjectContext;
        setProjectContext(ctx);
        return ctx;
      }
      setProjectContext(null);
      return null;
    }, [selectedProjectId]);

  const loadProjectMissions = useCallback(async () => {
    const { data, error } = await supabase
      .from('missions')
      .select('*')
      .eq('agent_id', resolvedAgentId)
      .order('created_at', { ascending: false })
      .limit(15);

    if (!error && Array.isArray(data)) {
      setProjectMissions(data as Mission[]);
    }
  }, [resolvedAgentId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    setViewingBatchSummary(false);
  }, [activeThreadId]);

  useEffect(() => {
    if (activeThreadId && !messagesByThread[activeThreadId]) {
      void loadThreadMessages(activeThreadId);
    }
  }, [activeThreadId, messagesByThread, loadThreadMessages]);

  useEffect(() => {
    void loadProjectContext();
    void loadProjectMissions();
  }, [loadProjectContext, loadProjectMissions]);

  useEffect(() => {
    const channel = supabase
      .channel(`boardroom-missions-${resolvedAgentId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'missions',
          filter: `agent_id=eq.${resolvedAgentId}`,
        },
        () => {
          void loadProjectMissions();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [resolvedAgentId, loadProjectMissions]);

  const handleSyncRepomix = async () => {
    if (syncingRepomix || !selectedProjectId) return;
    setErrorMessage(null);
    setStatusFeedback(null);
    setSyncingRepomix(true);

    const previousUpdatedAt = projectContext?.updated_at || null;

    const { error } = await supabase.from('missions').insert({
      agent_id: resolvedAgentId,
      task_type: 'FEATURE',
      raw_idea: `[SYNC_REPOMIX] ${selectedProjectId}`,
      status: 'PENDING',
    });

    if (error) {
      setSyncingRepomix(false);
      setErrorMessage(`Falha ao solicitar indexação Repomix: ${error.message}`);
      return;
    }

    setStatusFeedback(
      `Indexação Repomix solicitada para ${selectedProjectId}. Aguardando shev-bridge.py...`
    );

    let attempts = 0;
    const pollTimer = window.setInterval(async () => {
      attempts += 1;
      const updated = await loadProjectContext();
      if (
        (updated && updated.updated_at !== previousUpdatedAt) ||
        attempts >= 12
      ) {
        window.clearInterval(pollTimer);
        setSyncingRepomix(false);
        if (updated && updated.updated_at !== previousUpdatedAt) {
          setStatusFeedback(
            `Contexto Repomix de ${selectedProjectId} atualizado (~${updated.token_count.toLocaleString('pt-BR')} tokens).`
          );
        }
      }
    }, 3000);
  };

  const handleDispatchOrchestrator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dispatching || !userInput.trim()) return;

    setDispatching(true);
    setErrorMessage(null);
    setStatusFeedback(null);

    try {
      const result = await dispatchToOrchestrator({
        userInput,
        projectId: selectedProjectId || null,
        includeRepoContext: includeRepoContext && Boolean(selectedProjectId),
      });

      if (result.createdSpecialist) {
        setSpecialists((prev) => {
          const exists = prev.some(
            (s) => s.slug === result.createdSpecialist?.slug
          );
          if (exists) return prev;
          return [...prev, result.createdSpecialist!];
        });
      }

      setThreads((prev) => [...result.threads, ...prev]);
      setMessagesByThread((prev) => ({
        ...prev,
        ...result.messagesByThreadId,
      }));
      setActiveThreadId(result.threads[0]?.id || null);
      setFilterSlug('all');
      setOrchestratorReasoning(result.plan.reasoning || null);
      setUserInput('');

      const createdInfo = result.createdSpecialist
        ? ` • Novo especialista criado: ${result.createdSpecialist.name}`
        : '';
      setStatusFeedback(
        `Orquestrador executou ${result.threads.length} ${
          result.threads.length > 1 ? 'janelas em paralelo' : 'janela'
        }${createdInfo}.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao executar o Orquestrador Multi-Agente.'
      );
    } finally {
      setDispatching(false);
    }
  };

  const handleSendFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sendingFollowUp || !followUpInput.trim()) return;

    setSendingFollowUp(true);
    setErrorMessage(null);

    try {
      const { userMsg, assistantMsg } = await sendMessageInThread({
        threadId: activeThread.id,
        userMessage: followUpInput,
        includeRepoContext,
      });

      setMessagesByThread((prev) => ({
        ...prev,
        [activeThread.id]: [
          ...(prev[activeThread.id] || []),
          userMsg,
          assistantMsg,
        ],
      }));
      setFollowUpInput('');
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao enviar mensagem para o especialista.'
      );
    } finally {
      setSendingFollowUp(false);
    }
  };

  const handleDispatchToIde = async (msg: AgentMessage) => {
    if (!activeThread || dispatchingMissionMsgId) return;

    if (
      msg.metadata?.dispatched_at &&
      !window.confirm(
        'Esta especificação já foi enviada ao Antigravity. Deseja reenviar e criar uma nova missão?'
      )
    ) {
      return;
    }

    setDispatchingMissionMsgId(msg.id);
    setErrorMessage(null);
    setStatusFeedback(null);

    try {
      const targetProjId = activeThread.project_id || selectedProjectId || 'ct4';
      const targetProj =
        BOARDROOM_PROJECTS.find((p) => p.id === targetProjId) ||
        BOARDROOM_PROJECTS[0];
      const spec = specialistBySlug.get(activeThread.specialist_slug);
      const specialistName = spec?.name || activeThread.specialist_slug;

      const existingTechnicalSpec =
        typeof msg.metadata?.technical_spec === 'string'
          ? msg.metadata.technical_spec.trim()
          : '';

      const technicalSpec =
        existingTechnicalSpec ||
        (await compileTechnicalSpecForAntigravity({
          thread: activeThread,
          specialistName,
          targetProjectLabel: targetProj.label,
          targetMessage: msg,
          threadMessages: activeMessages,
          includeRepoContext,
        }));

      const missionTitle = `[Boardroom • ${specialistName}] ${activeThread.title.slice(0, 100)}`;

      const { data: insertedMission, error } = await supabase
        .from('missions')
        .insert({
          agent_id: targetProj.agentId,
          task_type: 'AUTO_EXEC',
          raw_idea: `${missionTitle}\n\n${msg.content}`,
          generated_spec: technicalSpec,
          status: 'PENDING',
        })
        .select('id')
        .single();

      if (error || !insertedMission) {
        throw new Error(error?.message || 'Missão criada sem retorno de ID.');
      }

      const finalTechnicalSpec = appendMandatoryClosingProtocol(
        technicalSpec,
        insertedMission.id
      );

      if (finalTechnicalSpec !== technicalSpec) {
        const { error: specUpdateError } = await supabase
          .from('missions')
          .update({ generated_spec: finalTechnicalSpec })
          .eq('id', insertedMission.id);
        if (specUpdateError) {
          console.warn(
            'Falha ao atualizar generated_spec com ID da missão:',
            specUpdateError.message
          );
        }
      }

      const dispatchedAt = new Date().toISOString();
      const updatedMetadata: AgentMessageMetadata = {
        ...(msg.metadata ?? {}),
        technical_spec: finalTechnicalSpec,
        dispatched_mission_id: insertedMission.id,
        dispatched_at: dispatchedAt,
      };

      const [msgUpdateRes, threadUpdateRes] = await Promise.all([
        supabase
          .from('hq_agent_messages')
          .update({ metadata: updatedMetadata })
          .eq('id', msg.id),
        supabase
          .from('hq_agent_threads')
          .update({ status: 'dispatched' })
          .eq('id', activeThread.id),
      ]);

      if (!msgUpdateRes.error) {
        setMessagesByThread((prev) => ({
          ...prev,
          [activeThread.id]: (prev[activeThread.id] || []).map((m) =>
            m.id === msg.id ? { ...m, metadata: updatedMetadata } : m
          ),
        }));
      }

      if (!threadUpdateRes.error) {
        setThreads((prev) =>
          prev.map((t) =>
            t.id === activeThread.id ? { ...t, status: 'dispatched' } : t
          )
        );
      }

      onMissionCreated?.();
      void loadProjectMissions();

      if (msgUpdateRes.error) {
        throw new Error(
          `Missão criada (${insertedMission.id}), mas falhou ao persistir trava na mensagem: ${msgUpdateRes.error.message}`
        );
      }
      if (threadUpdateRes.error) {
        throw new Error(
          `Missão criada (${insertedMission.id}), mas falhou ao atualizar status da thread: ${threadUpdateRes.error.message}`
        );
      }

      setStatusFeedback(
        `Spec técnica compilada e enviada ao Antigravity (${targetProj.agentId}) via shev-bridge.py.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `Falha ao enviar para o Antigravity: ${err.message}`
          : 'Falha ao enviar para o Antigravity.'
      );
    } finally {
      setDispatchingMissionMsgId(null);
    }
  };

  useEffect(() => {
    if (!activeMissionPopoverId) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        missionsStripRef.current &&
        !missionsStripRef.current.contains(event.target as Node)
      ) {
        setActiveMissionPopoverId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveMissionPopoverId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeMissionPopoverId]);

  const handleManualMissionStatus = async (
    mission: Mission,
    nextStatus: 'COMPLETED' | 'FAILED'
  ) => {
    setUpdatingMissionId(mission.id);
    setErrorMessage(null);
    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, string> = {
      status: nextStatus,
      completed_at: nowIso,
    };
    if (nextStatus === 'COMPLETED' && !mission.stdout_log) {
      updatePayload.stdout_log =
        'Marcada manualmente como Concluída via Boardroom.';
    }
    if (nextStatus === 'FAILED' && !mission.error_reason) {
      updatePayload.error_reason =
        'Marcada manualmente como Falhou via Boardroom.';
    }

    try {
      const { error } = await supabase
        .from('missions')
        .update(updatePayload)
        .eq('id', mission.id);

      if (error) {
        throw new Error(error.message);
      }

      setProjectMissions((prev) =>
        prev.map((item) =>
          item.id === mission.id
            ? {
                ...item,
                status: nextStatus,
                completed_at: nowIso,
                stdout_log: updatePayload.stdout_log ?? item.stdout_log,
                error_reason: updatePayload.error_reason ?? item.error_reason,
              }
            : item
        )
      );
      setStatusFeedback(
        `Missão ${mission.id.slice(0, 8)} marcada manualmente como ${nextStatus === 'COMPLETED' ? 'Concluída' : 'Falhou'}.`
      );
      void loadProjectMissions();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar status da missão.'
      );
    } finally {
      setUpdatingMissionId(null);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    const { error } = await supabase
      .from('hq_agent_threads')
      .delete()
      .eq('id', threadId);

    if (error) {
      setErrorMessage(`Erro ao excluir janela: ${error.message}`);
      return;
    }

    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) {
        setActiveThreadId(next[0]?.id || null);
      }
      return next;
    });
  };

  const handleOpenModelsModal = async () => {
    setShowModelsModal(true);
    const chains = await getModelChains(true);
    setOrchestratorModelsText(chains.orchestrator.join('\n'));
    setSpecialistModelsText(chains.specialist.join('\n'));
  };

  const handleSaveModelChains = async () => {
    setSavingModels(true);
    setErrorMessage(null);
    try {
      const parseList = (text: string) =>
        text
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);

      const nextChains: ModelChainsConfig = {
        orchestrator: parseList(orchestratorModelsText),
        specialist: parseList(specialistModelsText),
      };

      await updateModelChains(nextChains);
      setShowModelsModal(false);
      setStatusFeedback(
        'Modelos Gemini atualizados em hq_system_config (sem necessidade de deploy).'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao salvar modelos.'
      );
    } finally {
      setSavingModels(false);
    }
  };

  const handleSaveSpecialistModal = async () => {
    if (!editingSpecialist) return;
    setSavingSpecialist(true);
    setErrorMessage(null);
    try {
      const saved = await saveSpecialistSystemMd(editingSpecialist);
      setSpecialists((prev) =>
        prev.map((s) => (s.slug === saved.slug ? saved : s))
      );
      setEditingSpecialist(null);
      setStatusFeedback(
        `Prompt do especialista "${saved.name}" atualizado em hq_specialists.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao salvar especialista.'
      );
    } finally {
      setSavingSpecialist(false);
    }
  };

  const activeSpecialist = activeThread
    ? specialistBySlug.get(activeThread.specialist_slug) || null
    : null;

  return (
    <div className="boardroom-root">
      {/* Barra Superior do Orquestrador */}
      <div className="boardroom-topbar">
        <div className="boardroom-topbar-header">
          <div className="boardroom-title-block">
            <h2>
              <Sparkles size={18} />
              Orquestrador Multi-Agente
            </h2>
            <p>
              Roteamento inteligente, janelas isoladas por especialista e
              execução paralela conectada ao Repomix e <code>missions</code>.
            </p>
          </div>

          <div className="boardroom-project-controls">
            <div className="boardroom-project-picker">
              <label htmlFor="orchestrator-project-select">Projeto:</label>
              <select
                id="orchestrator-project-select"
                className="input-select"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
              >
                <option value="">Geral (Sem projeto específico)</option>
                {BOARDROOM_PROJECTS.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="repomix-toggle-label">
              <input
                type="checkbox"
                checked={includeRepoContext}
                onChange={(e) => setIncludeRepoContext(e.target.checked)}
              />
              Contexto Repomix
            </label>

            {selectedProjectId && (
              <div className="repomix-context-bar">
                {loadingContext ? (
                  <span className="repomix-badge repomix-badge-empty">
                    <Loader2 size={12} className="spin" /> Repomix...
                  </span>
                ) : projectContext ? (
                  <span
                    className="repomix-badge repomix-badge-active"
                    title={`Atualizado em ${formatDateTime(projectContext.updated_at)}`}
                  >
                    <FolderGit2 size={12} />
                    ~{projectContext.token_count.toLocaleString('pt-BR')} tokens
                  </span>
                ) : (
                  <span className="repomix-badge repomix-badge-empty">
                    Sem snapshot Repomix
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost repomix-sync-btn"
                  disabled={syncingRepomix}
                  onClick={() => void handleSyncRepomix()}
                  title="Solicitar indexação Repomix ao shev-bridge.py"
                >
                  <RefreshCw
                    size={13}
                    className={syncingRepomix ? 'spin' : undefined}
                  />
                  {syncingRepomix ? 'Indexando...' : 'Sync Repomix'}
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => void handleOpenModelsModal()}
              title="Configurar modelos Gemini ativos (hq_system_config)"
            >
              <Settings size={14} />
              Modelos Gemini
            </button>
          </div>
        </div>

        <form
          className="orchestrator-dispatch-form"
          onSubmit={(e) => void handleDispatchOrchestrator(e)}
        >
          <textarea
            className="orchestrator-input"
            rows={2}
            value={userInput}
            onChange={(e) => setUserInput(e.target.value)}
            placeholder="Descreva sua demanda livremente (ex: 'Preciso estruturar uma campanha de prospecção no WhatsApp para o Vitrine Express e revisar a tabela de leads no Supabase')..."
          />
          <button
            type="submit"
            className="btn btn-ai orchestrator-submit-btn"
            disabled={dispatching || !userInput.trim()}
          >
            {dispatching ? (
              <>
                <Loader2 size={16} className="spin" />
                Orquestrando...
              </>
            ) : (
              <>
                <Send size={16} />
                Orquestrar
              </>
            )}
          </button>
        </form>

        {orchestratorReasoning && (
          <div className="orchestrator-reasoning-bar">
            <Bot size={14} />
            <span>
              <strong>Roteamento:</strong> {orchestratorReasoning}
            </span>
          </div>
        )}
      </div>

      {errorMessage && (
        <div className="alert-banner alert-error">
          <AlertCircle size={16} />
          <span>{errorMessage}</span>
          <button
            type="button"
            className="alert-close-btn"
            onClick={() => setErrorMessage(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {statusFeedback && (
        <div className="alert-banner alert-success">
          <Check size={16} />
          <span>{statusFeedback}</span>
          <button
            type="button"
            className="alert-close-btn"
            onClick={() => setStatusFeedback(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Workspace Principal: Sidebar + Janela Isolada */}
      <div className="orchestrator-workspace">
        {/* Sidebar de Especialistas & Caixinhas Isoladas */}
        <aside className="orchestrator-sidebar">
          <div className="sidebar-section-header">
            <span>Especialistas Ativos ({specialists.length})</span>
          </div>

          <div className="specialist-filter-list">
            <button
              type="button"
              className={`specialist-filter-pill ${filterSlug === 'all' ? 'active' : ''}`}
              onClick={() => setFilterSlug('all')}
            >
              Todos ({threads.length})
            </button>
            {specialists.map((spec) => {
              const count = threads.filter(
                (t) => t.specialist_slug === spec.slug
              ).length;
              return (
                <div key={spec.slug} className="specialist-pill-row">
                  <button
                    type="button"
                    className={`specialist-filter-pill ${filterSlug === spec.slug ? 'active' : ''}`}
                    onClick={() => setFilterSlug(spec.slug)}
                    title={spec.focus_summary}
                  >
                    <span className="specialist-pill-name">{spec.name}</span>
                    {spec.is_auto_created && (
                      <span className="badge-novo">NOVO</span>
                    )}
                    <span className="specialist-pill-count">{count}</span>
                  </button>
                  <button
                    type="button"
                    className="specialist-edit-icon-btn"
                    title={`Visualizar / Editar ${spec.slug}.md`}
                    onClick={() => setEditingSpecialist({ ...spec })}
                  >
                    <Edit3 size={12} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="sidebar-section-header">
            <span>Janelas Isoladas ({filteredThreads.length})</span>
          </div>

          <div className="threads-list">
            {filteredThreads.length === 0 ? (
              <div className="threads-empty">
                Nenhuma janela aberta ainda. Envie uma solicitação acima para o
                Orquestrador.
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const spec = specialistBySlug.get(thread.specialist_slug);
                const isActive = thread.id === activeThreadId;
                return (
                  <div
                    key={thread.id}
                    className={`thread-item ${isActive ? 'active' : ''}`}
                    onClick={() => setActiveThreadId(thread.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setActiveThreadId(thread.id);
                      }
                    }}
                  >
                    <div className="thread-item-top">
                      <span className="thread-spec-badge">
                        {spec?.name || thread.specialist_slug}
                        {spec?.is_auto_created && (
                          <span className="badge-novo">NOVO</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="thread-delete-btn"
                        title="Excluir janela"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteThread(thread.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div className="thread-item-title">{thread.title}</div>
                    <div className="thread-item-meta">
                      {thread.project_id && (
                        <span className="thread-project-tag">
                          {thread.project_id}
                        </span>
                      )}
                      {thread.parent_batch_id && (
                        <span className="thread-multi-tag">Multi</span>
                      )}
                      <span>
                        <Clock size={10} />{' '}
                        {formatDateTime(thread.updated_at || thread.created_at)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Área Central da Thread Ativa */}
        <section className="orchestrator-main">
          {!activeThread ? (
            <div className="boardroom-empty">
              <Cpu size={32} />
              <h3>Nenhuma janela de especialista selecionada</h3>
              <p>
                Digite uma demanda na barra superior para o Orquestrador criar
                automaticamente uma ou mais janelas isoladas, ou selecione uma
                janela existente na barra lateral.
              </p>
            </div>
          ) : (
            <>
              {/* Cabeçalho da Thread */}
              <div className="thread-header">
                <div>
                  <div className="thread-header-badges">
                    <span className="thread-spec-badge">
                      {activeSpecialist?.name || activeThread.specialist_slug}
                    </span>
                    {activeSpecialist?.is_auto_created && (
                      <span className="badge-novo">NOVO</span>
                    )}
                    {activeThread.project_id && (
                      <span className="thread-project-tag">
                        {activeThread.project_id}
                      </span>
                    )}
                  </div>
                  <h3>{activeThread.title}</h3>
                  {activeSpecialist?.role_title && (
                    <p className="thread-role-subtitle">
                      {activeSpecialist.role_title}
                    </p>
                  )}
                </div>

                {activeSpecialist && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      setEditingSpecialist({ ...activeSpecialist })
                    }
                  >
                    <FileCode2 size={14} />
                    Ver / Editar .md
                  </button>
                )}
              </div>

              {/* Pílulas de Navegação Multi-Agente + Resumo Executivo */}
              {(activeThread.consolidated_summary ||
                batchSiblingThreads.length > 1) && (
                <div className="batch-nav-bar">
                  {activeThread.consolidated_summary && (
                    <button
                      type="button"
                      className={`batch-pill batch-pill-summary ${viewingBatchSummary ? 'active' : ''}`}
                      onClick={() => setViewingBatchSummary(true)}
                    >
                      📋 Resumo Executivo do Lote
                    </button>
                  )}
                  {batchSiblingThreads.map((sib) => {
                    const sibSpec = specialistBySlug.get(sib.specialist_slug);
                    return (
                      <button
                        key={sib.id}
                        type="button"
                        className={`batch-pill ${!viewingBatchSummary && sib.id === activeThread.id ? 'active' : ''}`}
                        onClick={() => {
                          setViewingBatchSummary(false);
                          setActiveThreadId(sib.id);
                        }}
                      >
                        {getSpecialistIcon(sib.specialist_slug)}{' '}
                        {sibSpec?.name || sib.specialist_slug}
                      </button>
                    );
                  })}
                </div>
              )}

              {viewingBatchSummary && activeThread.consolidated_summary ? (
                <div className="consolidated-summary-card">
                  <div className="consolidated-summary-header">
                    <Sparkles size={15} />
                    <span>📋 Resumo Executivo do Lote (Visão Unificada)</span>
                  </div>
                  <div className="consolidated-summary-body">
                    {activeThread.consolidated_summary}
                  </div>
                </div>
              ) : (
                <>
                  {/* Histórico Isolado */}
                  <div className="thread-messages">
                    {activeMessages.map((msg) => {
                      if (msg.role === 'user' && msg.raw_input) {
                        return (
                          <details
                            key={msg.id}
                            className="orchestrator-briefing-details"
                          >
                            <summary>
                              <span>
                                Ver briefing técnico gerado pelo Orquestrador
                              </span>
                              <span className="briefing-meta-time">
                                {formatDateTime(msg.created_at)}
                              </span>
                            </summary>
                            <div className="orchestrator-briefing-body">
                              <div className="briefing-section">
                                <strong>Solicitação original:</strong>
                                <p>{msg.raw_input}</p>
                              </div>
                              <div className="briefing-section">
                                <strong>Briefing direcionado:</strong>
                                <p>{msg.content}</p>
                              </div>
                            </div>
                          </details>
                        );
                      }

                      const specIcon = getSpecialistIcon(
                        activeThread.specialist_slug
                      );
                      const specName =
                        activeSpecialist?.name || activeThread.specialist_slug;
                      const specRole =
                        activeSpecialist?.role_title || activeThread.title;
                      const needsIdeAction =
                        msg.role === 'assistant'
                          ? requiresAntigravityAction(
                              msg.content,
                              activeThread.specialist_slug
                            )
                          : false;
                      const showDirectIdeActions =
                        msg.role === 'assistant' &&
                        (dispatchingMissionMsgId === msg.id ||
                          Boolean(msg.metadata?.dispatched_at) ||
                          needsIdeAction);

                      const renderIdeActionButtons = () => (
                        <div className="thread-message-actions">
                          {dispatchingMissionMsgId === msg.id ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-exec"
                              disabled
                            >
                              <Loader2 size={13} className="spin" />
                              Compilando & enviando...
                            </button>
                          ) : msg.metadata?.dispatched_at ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-dispatched-badge"
                                disabled
                                title={
                                  msg.metadata.dispatched_mission_id
                                    ? `Mission ID: ${msg.metadata.dispatched_mission_id}`
                                    : undefined
                                }
                              >
                                {`✓ Enviado ao Antigravity (${formatDateTime(msg.metadata.dispatched_at)})`}
                              </button>
                              <button
                                type="button"
                                className="btn-resend-link"
                                disabled={Boolean(dispatchingMissionMsgId)}
                                onClick={() => void handleDispatchToIde(msg)}
                              >
                                Reenviar
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-exec"
                              disabled={Boolean(dispatchingMissionMsgId)}
                              onClick={() => void handleDispatchToIde(msg)}
                            >
                              ⚡ Executar no Antigravity
                            </button>
                          )}
                        </div>
                      );

                      return (
                        <div
                          key={msg.id}
                          className={`thread-message thread-message-${msg.role}`}
                        >
                          <div className="thread-message-header">
                            {msg.role === 'user' ? (
                              <span className="thread-message-author">Você</span>
                            ) : (
                              <span className="specialist-author-badge">
                                <span className="specialist-author-icon">
                                  {specIcon}
                                </span>
                                <span>
                                  {specName} — {specRole}
                                </span>
                              </span>
                            )}
                            <div className="thread-message-meta">
                              {msg.model_used && (
                                <span className="model-badge">
                                  {msg.model_used}
                                </span>
                              )}
                              <span>{formatDateTime(msg.created_at)}</span>
                            </div>
                          </div>

                          <div className="thread-message-content">
                            {msg.content}
                          </div>

                          {msg.role === 'assistant' &&
                            (showDirectIdeActions ? (
                              renderIdeActionButtons()
                            ) : (
                              <details className="tech-actions-details">
                                <summary>Ações Técnicas</summary>
                                {renderIdeActionButtons()}
                              </details>
                            ))}
                        </div>
                      );
                    })}
                  </div>

                  {/* Input Inferior de Conversa Contínua Isolada */}
                  <form
                    className="thread-followup-form"
                    onSubmit={(e) => void handleSendFollowUp(e)}
                  >
                    <input
                      type="text"
                      className="thread-followup-input"
                      value={followUpInput}
                      onChange={(e) => setFollowUpInput(e.target.value)}
                      placeholder={`Continuar conversa isolada com ${activeSpecialist?.name || activeThread.specialist_slug}...`}
                    />
                    <button
                      type="submit"
                      className="btn btn-ai"
                      disabled={sendingFollowUp || !followUpInput.trim()}
                    >
                      {sendingFollowUp ? (
                        <Loader2 size={15} className="spin" />
                      ) : (
                        <MessageSquare size={15} />
                      )}
                      Enviar
                    </button>
                  </form>
                </>
              )}
            </>
          )}

          {/* Barra Inferior de Missões Recentes (shev-bridge.py) */}
          {selectedProjectId && projectMissions.length > 0 && (
            <div className="boardroom-missions-strip" ref={missionsStripRef}>
              <span className="missions-strip-title">
                Missions ({resolvedAgentId}):
              </span>
              <div className="missions-strip-items">
                {projectMissions.slice(0, 5).map((m) => {
                  const meta = getMissionStatusMeta(m);
                  const isOpen = activeMissionPopoverId === m.id;
                  const summaryText =
                    m.status === 'FAILED'
                      ? m.error_reason ||
                        m.stderr_log ||
                        m.stdout_log ||
                        'Sem detalhes de erro registrados.'
                      : m.stdout_log ||
                        m.error_reason ||
                        'Sem resumo registrado.';
                  const missionTitleLine =
                    m.raw_idea.split('\n')[0]?.trim().slice(0, 110) || m.id;
                  const isUpdating = updatingMissionId === m.id;

                  return (
                    <div key={m.id} className="mission-pill-wrapper">
                      <button
                        type="button"
                        className={`mission-pill mission-pill-btn ${meta.className}${isOpen ? ' is-open' : ''}`}
                        title={m.raw_idea.slice(0, 140)}
                        onClick={() =>
                          setActiveMissionPopoverId((prev) =>
                            prev === m.id ? null : m.id
                          )
                        }
                      >
                        {meta.label} • {formatDateTime(m.created_at)}
                      </button>

                      {isOpen && (
                        <div className="mission-popover" role="dialog">
                          <div className="mission-popover-header">
                            <span className={`mission-pill ${meta.className}`}>
                              {meta.label}
                            </span>
                            <span className="mission-popover-id" title={m.id}>
                              {m.id.slice(0, 8)} • {formatDateTime(m.created_at)}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost mission-popover-close"
                              onClick={() => setActiveMissionPopoverId(null)}
                              aria-label="Fechar detalhes da missão"
                            >
                              <X size={13} />
                            </button>
                          </div>

                          <div className="mission-popover-title">
                            {missionTitleLine}
                          </div>

                          <div className="mission-popover-summary">
                            {summaryText}
                          </div>

                          <div className="mission-popover-actions">
                            <button
                              type="button"
                              className="btn btn-sm mission-action-success"
                              disabled={isUpdating || m.status === 'COMPLETED'}
                              onClick={() =>
                                void handleManualMissionStatus(m, 'COMPLETED')
                              }
                            >
                              {isUpdating ? (
                                <Loader2 size={12} className="spin" />
                              ) : (
                                <Check size={12} />
                              )}
                              Concluída
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm mission-action-error"
                              disabled={isUpdating || m.status === 'FAILED'}
                              onClick={() =>
                                void handleManualMissionStatus(m, 'FAILED')
                              }
                            >
                              {isUpdating ? (
                                <Loader2 size={12} className="spin" />
                              ) : (
                                <AlertCircle size={12} />
                              )}
                              Falhou
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Modal de Configuração de Modelos Gemini (hq_system_config) */}
      {showModelsModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-header">
              <h3>
                <Settings size={16} />
                Modelos Gemini Ativos (hq_system_config)
              </h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShowModelsModal(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <label className="modal-field-label">
                Chain Orquestrador (1 por linha, ordem de fallback):
              </label>
              <textarea
                className="modal-textarea"
                rows={4}
                value={orchestratorModelsText}
                onChange={(e) => setOrchestratorModelsText(e.target.value)}
              />

              <label className="modal-field-label">
                Chain Especialistas (1 por linha, ordem de fallback):
              </label>
              <textarea
                className="modal-textarea"
                rows={4}
                value={specialistModelsText}
                onChange={(e) => setSpecialistModelsText(e.target.value)}
              />
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setShowModelsModal(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-exec"
                disabled={savingModels}
                onClick={() => void handleSaveModelChains()}
              >
                {savingModels ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Save size={14} />
                )}
                Salvar em hq_system_config
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Visualizar / Editar .md do Especialista */}
      {editingSpecialist && (
        <div className="modal-backdrop">
          <div className="modal-card modal-card-lg">
            <div className="modal-header">
              <h3>
                <FileCode2 size={16} />
                Especialista: {editingSpecialist.slug}.md
                {editingSpecialist.is_auto_created && (
                  <span className="badge-novo">NOVO</span>
                )}
              </h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setEditingSpecialist(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <div className="modal-grid-2">
                <div>
                  <label className="modal-field-label">Nome</label>
                  <input
                    type="text"
                    className="modal-input"
                    value={editingSpecialist.name}
                    onChange={(e) =>
                      setEditingSpecialist({
                        ...editingSpecialist,
                        name: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className="modal-field-label">Cargo / Role</label>
                  <input
                    type="text"
                    className="modal-input"
                    value={editingSpecialist.role_title}
                    onChange={(e) =>
                      setEditingSpecialist({
                        ...editingSpecialist,
                        role_title: e.target.value,
                      })
                    }
                  />
                </div>
              </div>

              <label className="modal-field-label">Resumo de Foco</label>
              <input
                type="text"
                className="modal-input"
                value={editingSpecialist.focus_summary}
                onChange={(e) =>
                  setEditingSpecialist({
                    ...editingSpecialist,
                    focus_summary: e.target.value,
                  })
                }
              />

              <label className="modal-field-label">
                System Prompt (Markdown)
              </label>
              <textarea
                className="modal-textarea modal-textarea-code"
                rows={14}
                value={editingSpecialist.system_md}
                onChange={(e) =>
                  setEditingSpecialist({
                    ...editingSpecialist,
                    system_md: e.target.value,
                  })
                }
              />
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setEditingSpecialist(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-exec"
                disabled={savingSpecialist}
                onClick={() => void handleSaveSpecialistModal()}
              >
                {savingSpecialist ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Save size={14} />
                )}
                Salvar Especialista
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
