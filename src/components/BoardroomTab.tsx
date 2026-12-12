import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  Check,
  Clock,
  Cpu,
  Edit3,
  FileCode2,
  FolderGit2,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  Rocket,
  Save,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { BOARDROOM_PROJECTS } from '../data/departments';
import {
  getModelChains,
  rollbackModelChains,
  updateModelChains,
} from '../lib/modelRegistry';
import {
  appendMandatoryClosingProtocol,
  compileTechnicalSpecForAntigravity,
  dispatchToOrchestrator,
  loadSpecialists,
  parseDecisionBlock,
  saveSpecialistSystemMd,
  sendMessageInThread,
} from '../lib/orchestratorAi';
import { supabase } from '../lib/supabase';
import type {
  Agent,
  AgentMessage,
  AgentMessageMetadata,
  AgentThread,
  DecisionCardData,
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

interface ConfirmApprovalState {
  msg: AgentMessage;
  decision: DecisionCardData;
  targetProjId: string;
  targetProjLabel: string;
  targetAgentId: string;
  specialistName: string;
}

interface MissionOriginInfo {
  slug: string;
  name: string;
  threadTitle?: string;
}

function getProjectLabelByAgentId(agentId: string): string {
  const found = BOARDROOM_PROJECTS.find((p) => p.agentId === agentId);
  return found ? found.label : agentId;
}

function extractMissionTitle(rawIdea: string): string {
  const firstLine = rawIdea.split('\n')[0]?.trim() || rawIdea.trim();
  return firstLine.replace(/^\[Boardroom\s*•\s*[^\]]+\]\s*/i, '').trim() || firstLine;
}

function extractBoardroomSpecialistFromIdea(rawIdea: string): string | null {
  const match = rawIdea.match(/^\[Boardroom\s*•\s*([^\]]+)\]/i);
  return match?.[1]?.trim() || null;
}

const NON_CODE_SPECIALIST_SLUGS = new Set([
  'comercial',
  'financeiro',
  'marketing',
  'ops',
  'strategy',
]);

const CODE_INFRA_SCOPE_REGEX =
  /\b(código|codigo|arquitetura|infraestrutura|devops|backend|frontend|fullstack|software|engenharia|database|banco de dados|api|deploy|ci\/cd|segurança|security|antigravity|repositório|repositorio|git|typescript|python|react|sql)\b/i;

function isTechOrCodeSpecialist(
  slug: string,
  specialist?: Specialist | null
): boolean {
  if (slug === 'tech') return true;
  if (NON_CODE_SPECIALIST_SLUGS.has(slug)) return false;
  if (specialist?.is_auto_created) {
    const scopeText = [
      specialist.role_title,
      specialist.focus_summary,
      specialist.system_md,
    ]
      .filter(Boolean)
      .join(' ');
    return CODE_INFRA_SCOPE_REGEX.test(scopeText);
  }
  return false;
}

const WHATSAPP_CONTEXT_REGEX =
  /\b(whatsapp|wpp|zap|mensagem|script|abordagem|follow-up|followup|prospecção|prospeccao|cobrança|cobranca|envio|enviar|modelo|texto)\b/i;

function extractWhatsAppBlockquote(content: string): string | null {
  if (!content) return null;
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: Array<{ text: string; hasContextHint: boolean }> = [];

  let i = 0;
  while (i < lines.length) {
    if (/^\s*>/.test(lines[i])) {
      const startIdx = i;
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }

      const cleaned = quoteLines.join('\n').trim();
      if (!cleaned) continue;

      const isCallout =
        /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(cleaned) ||
        /^\*{0,2}(nota|observação|observacao|dica|aviso|atenção|atencao)\s*:/i.test(
          cleaned
        );
      if (isCallout) continue;

      const precedingContext = lines
        .slice(Math.max(0, startIdx - 4), startIdx)
        .join(' ');
      const hasContextHint = WHATSAPP_CONTEXT_REGEX.test(precedingContext);

      blocks.push({ text: cleaned, hasContextHint });
    } else {
      i++;
    }
  }

  if (blocks.length === 0) return null;

  const hinted = blocks.filter((b) => b.hasContextHint);
  if (hinted.length > 0) {
    return hinted.sort((a, b) => b.text.length - a.text.length)[0].text;
  }

  if (WHATSAPP_CONTEXT_REGEX.test(content)) {
    return blocks.sort((a, b) => b.text.length - a.text.length)[0].text;
  }

  const substantive = blocks.filter(
    (b) => b.text.includes('\n') || b.text.length >= 20
  );
  if (substantive.length > 0) {
    return substantive.sort((a, b) => b.text.length - a.text.length)[0].text;
  }

  return null;
}

export function BoardroomTab({ agents, onMissionCreated }: BoardroomTabProps) {
  // View Mode ('workspace' | 'history')
  const [viewMode, setViewMode] = useState<'workspace' | 'history'>('workspace');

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
  const [copiedButtonKey, setCopiedButtonKey] = useState<string | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);

  // Feedback
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Model Chains Modal
  const [showModelsModal, setShowModelsModal] = useState(false);
  const [orchestratorModelsText, setOrchestratorModelsText] = useState('');
  const [specialistModelsText, setSpecialistModelsText] = useState('');
  const [workerModelsText, setWorkerModelsText] = useState('');
  const [savingModels, setSavingModels] = useState(false);

  // Specialist .md Editor Modal
  const [editingSpecialist, setEditingSpecialist] = useState<Specialist | null>(
    null
  );
  const [savingSpecialist, setSavingSpecialist] = useState(false);

  // Explicit Approval Confirmation Modal
  const [confirmApprovalModal, setConfirmApprovalModal] =
    useState<ConfirmApprovalState | null>(null);

  // Audit History State
  const [allMissions, setAllMissions] = useState<Mission[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [historyProjectFilter, setHistoryProjectFilter] =
    useState<string>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('all');
  const [missionOriginById, setMissionOriginById] = useState<
    Record<string, MissionOriginInfo>
  >({});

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

  const loadAllMissionsAndOrigins = useCallback(async () => {
    setLoadingHistory(true);
    const [missionsRes, msgsRes] = await Promise.all([
      supabase
        .from('missions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('hq_agent_messages')
        .select('thread_id, metadata')
        .not('metadata', 'is', null)
        .order('created_at', { ascending: false })
        .limit(300),
    ]);

    if (!missionsRes.error && Array.isArray(missionsRes.data)) {
      setAllMissions(missionsRes.data as Mission[]);
    }

    if (!msgsRes.error && Array.isArray(msgsRes.data)) {
      const threadMap = new Map(threads.map((t) => [t.id, t]));
      const origins: Record<string, MissionOriginInfo> = {};
      for (const row of msgsRes.data as Array<{
        thread_id: string;
        metadata: AgentMessageMetadata | null;
      }>) {
        const mId =
          row.metadata?.mission_id || row.metadata?.dispatched_mission_id;
        if (!mId || origins[mId]) continue;
        const thread = threadMap.get(row.thread_id);
        if (thread) {
          const spec = specialistBySlug.get(thread.specialist_slug);
          origins[mId] = {
            slug: thread.specialist_slug,
            name: spec?.name || thread.specialist_slug,
            threadTitle: thread.title,
          };
        }
      }
      setMissionOriginById(origins);
    }
    setLoadingHistory(false);
  }, [threads, specialistBySlug]);

  const missionsById = useMemo(() => {
    const map = new Map<string, Mission>();
    for (const m of allMissions) {
      map.set(m.id, m);
    }
    for (const m of projectMissions) {
      map.set(m.id, m);
    }
    return map;
  }, [allMissions, projectMissions]);

  const filteredHistoryMissions = useMemo(() => {
    return allMissions.filter((m) => {
      if (
        historyProjectFilter !== 'all' &&
        m.agent_id !== historyProjectFilter
      ) {
        return false;
      }
      if (historyStatusFilter === 'COMPLETED' && m.status !== 'COMPLETED') {
        return false;
      }
      if (historyStatusFilter === 'FAILED' && m.status !== 'FAILED') {
        return false;
      }
      if (
        historyStatusFilter === 'ACTIVE' &&
        (m.status === 'COMPLETED' || m.status === 'FAILED')
      ) {
        return false;
      }
      return true;
    });
  }, [allMissions, historyProjectFilter, historyStatusFilter]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    void loadAllMissionsAndOrigins();
  }, [loadAllMissionsAndOrigins]);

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

    const globalChannel = supabase
      .channel('boardroom-missions-global')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'missions',
        },
        () => {
          void loadAllMissionsAndOrigins();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
      void supabase.removeChannel(globalChannel);
    };
  }, [resolvedAgentId, loadProjectMissions, loadAllMissionsAndOrigins]);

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

  const handleOpenApprovalModal = (
    msg: AgentMessage,
    decision: DecisionCardData
  ) => {
    if (!activeThread || dispatchingMissionMsgId) return;
    const spec = specialistBySlug.get(activeThread.specialist_slug);
    if (!isTechOrCodeSpecialist(activeThread.specialist_slug, spec)) return;

    const targetProjId = activeThread.project_id || selectedProjectId || 'ct4';
    const targetProj =
      BOARDROOM_PROJECTS.find((p) => p.id === targetProjId) ||
      BOARDROOM_PROJECTS[0];
    const specialistName = spec?.name || activeThread.specialist_slug;

    setConfirmApprovalModal({
      msg,
      decision,
      targetProjId,
      targetProjLabel: targetProj.label,
      targetAgentId: targetProj.agentId,
      specialistName,
    });
  };

  const handleCopyToClipboard = useCallback(
    async (key: string, text: string) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
        }
        setCopiedButtonKey(key);
        if (copyTimeoutRef.current !== null) {
          window.clearTimeout(copyTimeoutRef.current);
        }
        copyTimeoutRef.current = window.setTimeout(() => {
          setCopiedButtonKey((prev) => (prev === key ? null : prev));
        }, 2000);
      } catch (err) {
        console.error('Erro ao copiar texto:', err);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const handleDispatchToIde = async (
    msg: AgentMessage,
    decision?: DecisionCardData
  ) => {
    if (!activeThread || dispatchingMissionMsgId) return;
    const specForDispatch = specialistBySlug.get(activeThread.specialist_slug);
    if (!isTechOrCodeSpecialist(activeThread.specialist_slug, specForDispatch)) {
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

      const titleText =
        decision?.action_title?.trim() || activeThread.title.slice(0, 100);
      const missionTitle = `[Boardroom • ${specialistName}] ${titleText.slice(0, 120)}`;

      const { data: insertedMission, error } = await supabase
        .from('missions')
        .insert({
          agent_id: targetProj.agentId,
          task_type: 'AUTO_EXEC',
          raw_idea: `${missionTitle}\n\n${msg.content}`,
          generated_spec: technicalSpec,
          status: 'PENDING',
        })
        .select('*')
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

      const approvedAt = new Date().toISOString();
      const updatedMetadata: AgentMessageMetadata = {
        ...(msg.metadata ?? {}),
        technical_spec: finalTechnicalSpec,
        mission_id: insertedMission.id,
        approved_at: approvedAt,
        dispatched_mission_id: insertedMission.id,
        dispatched_at: approvedAt,
        ...(decision ? { decision_card: decision } : {}),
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

      setAllMissions((prev) => [insertedMission as Mission, ...prev]);
      setConfirmApprovalModal(null);
      onMissionCreated?.();
      void loadProjectMissions();
      void loadAllMissionsAndOrigins();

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
        `Aprovado e enviado ao Antigravity (${targetProj.agentId}) via shev-bridge.py.`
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
    setWorkerModelsText(chains.worker.join('\n'));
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
        worker: parseList(workerModelsText),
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

  const handleRollbackModelChains = async () => {
    setSavingModels(true);
    setErrorMessage(null);
    try {
      const restored = await rollbackModelChains(0);
      setOrchestratorModelsText(restored.orchestrator.join('\n'));
      setSpecialistModelsText(restored.specialist.join('\n'));
      setWorkerModelsText(restored.worker.join('\n'));
      setStatusFeedback(
        'Configuração anterior de modelos Gemini restaurada via rollback.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao restaurar rollback.'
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
              className={`btn btn-sm ${viewMode === 'history' ? 'btn-ai' : 'btn-ghost'}`}
              onClick={() => {
                const nextMode = viewMode === 'history' ? 'workspace' : 'history';
                setViewMode(nextMode);
                if (nextMode === 'history') {
                  void loadAllMissionsAndOrigins();
                }
              }}
              title="Visualizar histórico auditável de todas as implementações"
            >
              <History size={14} />
              📜 Histórico de Implementações ({allMissions.length})
            </button>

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

      {viewMode === 'history' ? (
        <section className="audit-history-panel">
          <div className="audit-history-header">
            <div>
              <h3>
                <History size={18} />
                📜 Histórico Auditável de Implementações
              </h3>
              <p>
                Registro completo em ordem cronológica reversa de todas as
                missões enviadas ao Antigravity, cruzadas com o especialista de
                origem.
              </p>
            </div>
            <div className="audit-history-controls">
              <select
                className="input-select"
                value={historyProjectFilter}
                onChange={(e) => setHistoryProjectFilter(e.target.value)}
                aria-label="Filtrar histórico por projeto"
              >
                <option value="all">Todos os Projetos</option>
                {BOARDROOM_PROJECTS.map((p) => (
                  <option key={p.agentId} value={p.agentId}>
                    {p.label}
                  </option>
                ))}
              </select>

              <select
                className="input-select"
                value={historyStatusFilter}
                onChange={(e) => setHistoryStatusFilter(e.target.value)}
                aria-label="Filtrar histórico por status"
              >
                <option value="all">Todos os Status</option>
                <option value="ACTIVE">Em Andamento / Pendente</option>
                <option value="COMPLETED">Concluídas (COMPLETED)</option>
                <option value="FAILED">Falhas (FAILED)</option>
              </select>

              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={loadingHistory}
                onClick={() => void loadAllMissionsAndOrigins()}
              >
                <RefreshCw
                  size={13}
                  className={loadingHistory ? 'spin' : undefined}
                />
                Atualizar
              </button>

              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setViewMode('workspace')}
              >
                <ArrowLeft size={13} />
                Voltar ao Orquestrador
              </button>
            </div>
          </div>

          {loadingHistory && allMissions.length === 0 ? (
            <div className="audit-history-empty">
              <Loader2 size={22} className="spin" />
              <span>Carregando histórico de implementações...</span>
            </div>
          ) : filteredHistoryMissions.length === 0 ? (
            <div className="audit-history-empty">
              <span>Nenhuma missão encontrada para os filtros selecionados.</span>
            </div>
          ) : (
            <div className="audit-history-list">
              {filteredHistoryMissions.map((m) => {
                const origin = missionOriginById[m.id];
                const ideaSpecName = extractBoardroomSpecialistFromIdea(
                  m.raw_idea
                );
                const specialistLabel = origin
                  ? `${getSpecialistIcon(origin.slug)} ${origin.name}`
                  : ideaSpecName
                    ? `🤖 ${ideaSpecName}`
                    : '⚙️ Origem Direta / Sistema';
                const projectLabel = getProjectLabelByAgentId(m.agent_id);
                const titleSummary = extractMissionTitle(m.raw_idea);
                const statusMeta = getMissionStatusMeta(m);
                const executionSummary =
                  m.status === 'FAILED'
                    ? m.error_reason ||
                      m.stderr_log ||
                      m.stdout_log ||
                      'Falha sem log detalhado.'
                    : m.stdout_log ||
                      m.error_reason ||
                      'Aguardando execução / sem resumo registrado ainda.';

                return (
                  <article key={m.id} className="audit-history-card">
                    <div className="audit-history-card-top">
                      <div className="audit-history-badges">
                        <span className={`mission-pill ${statusMeta.className}`}>
                          {m.status}
                        </span>
                        <span className="thread-project-tag">
                          {projectLabel}
                        </span>
                        <span className="thread-spec-badge">
                          {specialistLabel}
                        </span>
                      </div>
                      <div className="audit-history-meta">
                        <span title={m.id}>ID: {m.id.slice(0, 8)}</span>
                        <span>
                          <Clock size={11} /> {formatDateTime(m.created_at)}
                        </span>
                      </div>
                    </div>

                    <div className="audit-history-title">{titleSummary}</div>

                    <div
                      className={`audit-history-log ${m.status === 'FAILED' ? 'is-error' : ''}`}
                    >
                      <strong>
                        {m.status === 'FAILED'
                          ? 'Motivo / Erro:'
                          : 'Resumo da Execução:'}
                      </strong>{' '}
                      <span>{executionSummary}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* Workspace Principal: Sidebar + Janela Isolada */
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

                      const parsedDecision =
                        msg.role === 'assistant'
                          ? parseDecisionBlock(
                              msg.content,
                              activeThread.specialist_slug,
                              activeThread.title
                            )
                          : null;

                      const decision =
                        msg.metadata?.decision_card || parsedDecision?.decision;
                      const displayContent =
                        parsedDecision?.cleanContent ?? msg.content;

                      const linkedMissionId =
                        msg.metadata?.mission_id ||
                        msg.metadata?.dispatched_mission_id;
                      const linkedMission = linkedMissionId
                        ? missionsById.get(linkedMissionId)
                        : undefined;
                      const approvedAt =
                        msg.metadata?.approved_at ||
                        msg.metadata?.dispatched_at;
                      const isDispatched = Boolean(
                        approvedAt || linkedMissionId
                      );

                      const canDispatchToIde = isTechOrCodeSpecialist(
                        activeThread.specialist_slug,
                        activeSpecialist
                      );
                      const whatsappMessage =
                        !canDispatchToIde && msg.role === 'assistant'
                          ? extractWhatsAppBlockquote(displayContent)
                          : null;

                      const renderDecisionCard = () => {
                        if (!canDispatchToIde || !decision) return null;

                        if (isDispatched) {
                          const isCompleted =
                            linkedMission?.status === 'COMPLETED';
                          const isFailed = linkedMission?.status === 'FAILED';

                          return (
                            <div
                              className={`decision-card ${
                                isCompleted
                                  ? 'decision-card-completed'
                                  : isFailed
                                    ? 'decision-card-failed'
                                    : 'decision-card-running'
                              }`}
                            >
                              <div className="decision-card-header">
                                {isCompleted ? (
                                  <span className="decision-badge decision-badge-completed">
                                    ✅ Implementado
                                  </span>
                                ) : isFailed ? (
                                  <span className="decision-badge decision-badge-failed">
                                    ❌ Falhou na Execução
                                  </span>
                                ) : (
                                  <span className="decision-badge decision-badge-running">
                                    🚀 Em Execução no Antigravity
                                  </span>
                                )}
                                <div className="decision-card-meta">
                                  {linkedMission && (
                                    <span
                                      className={`mission-pill ${getMissionStatusMeta(linkedMission).className}`}
                                    >
                                      {linkedMission.status}
                                    </span>
                                  )}
                                  {linkedMissionId && (
                                    <span
                                      className="decision-mission-id"
                                      title={linkedMissionId}
                                    >
                                      #{linkedMissionId.slice(0, 8)}
                                    </span>
                                  )}
                                  {approvedAt && (
                                    <span>{formatDateTime(approvedAt)}</span>
                                  )}
                                </div>
                              </div>

                              <div className="decision-card-title">
                                {decision.action_title}
                              </div>

                              {isCompleted && linkedMission?.stdout_log && (
                                <div className="decision-card-log">
                                  <strong>Resultado:</strong>{' '}
                                  {linkedMission.stdout_log}
                                </div>
                              )}

                              {isFailed && (
                                <div className="decision-card-log is-error">
                                  <strong>Erro:</strong>{' '}
                                  {linkedMission?.error_reason ||
                                    linkedMission?.stderr_log ||
                                    'Falha registrada na missão.'}
                                </div>
                              )}

                              {isFailed && (
                                <div className="decision-card-footer">
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-exec"
                                    disabled={Boolean(dispatchingMissionMsgId)}
                                    onClick={() =>
                                      handleOpenApprovalModal(msg, decision)
                                    }
                                  >
                                    Reenviar para Antigravity
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        }

                        if (decision.requires_approval) {
                          return (
                            <div className="decision-card decision-card-pending">
                              <div className="decision-card-header">
                                <span className="decision-badge decision-badge-pending">
                                  ⏳ Aguardando sua Aprovação
                                </span>
                              </div>

                              <div className="decision-card-title">
                                {decision.action_title}
                              </div>

                              {decision.scope_items.length > 0 && (
                                <div className="decision-card-scope">
                                  <div className="decision-card-scope-label">
                                    O que será feito:
                                  </div>
                                  <ul>
                                    {decision.scope_items.map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {decision.manual_user_step && (
                                <div className="decision-card-manual">
                                  <strong>👤 Sua ação manual:</strong>{' '}
                                  {decision.manual_user_step}
                                </div>
                              )}

                              <div className="decision-card-footer">
                                <button
                                  type="button"
                                  className="btn btn-approve-implement"
                                  disabled={Boolean(dispatchingMissionMsgId)}
                                  onClick={() =>
                                    handleOpenApprovalModal(msg, decision)
                                  }
                                >
                                  {dispatchingMissionMsgId === msg.id ? (
                                    <>
                                      <Loader2 size={14} className="spin" />
                                      Enviando...
                                    </>
                                  ) : (
                                    <>✅ Aprovar e Mandar Implementar</>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="decision-card decision-card-info">
                            <div className="decision-card-header">
                              <span className="decision-badge decision-badge-info">
                                ℹ️ Demanda Estratégica / Sem Alteração de Código
                              </span>
                            </div>

                            {decision.manual_user_step && (
                              <div className="decision-card-manual">
                                <strong>👤 Sua ação agora:</strong>{' '}
                                {decision.manual_user_step}
                              </div>
                            )}

                            <details className="tech-actions-details">
                              <summary>
                                Ações Técnicas (Forçar Execução no Antigravity)
                              </summary>
                              <div className="thread-message-actions">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-exec"
                                  disabled={Boolean(dispatchingMissionMsgId)}
                                  onClick={() =>
                                    handleOpenApprovalModal(msg, {
                                      ...decision,
                                      requires_approval: true,
                                    })
                                  }
                                >
                                  ⚡ Aprovar e Mandar Implementar
                                </button>
                              </div>
                            </details>
                          </div>
                        );
                      };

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
                            {displayContent}
                          </div>

                          {msg.role === 'assistant' &&
                            (canDispatchToIde ? (
                              renderDecisionCard()
                            ) : (
                              <div className="thread-message-actions">
                                {whatsappMessage && (
                                  <button
                                    type="button"
                                    className={`btn btn-sm btn-copy-whatsapp${
                                      copiedButtonKey === `${msg.id}:whatsapp`
                                        ? ' is-copied'
                                        : ''
                                    }`}
                                    onClick={() =>
                                      void handleCopyToClipboard(
                                        `${msg.id}:whatsapp`,
                                        whatsappMessage
                                      )
                                    }
                                  >
                                    {copiedButtonKey === `${msg.id}:whatsapp`
                                      ? '✓ Copiado!'
                                      : '💬 Copiar Mensagem WhatsApp'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`btn btn-sm btn-ghost btn-copy-text${
                                    copiedButtonKey === `${msg.id}:text`
                                      ? ' is-copied'
                                      : ''
                                  }`}
                                  onClick={() =>
                                    void handleCopyToClipboard(
                                      `${msg.id}:text`,
                                      displayContent
                                    )
                                  }
                                >
                                  {copiedButtonKey === `${msg.id}:text`
                                    ? '✓ Copiado!'
                                    : '📋 Copiar Texto'}
                                </button>
                              </div>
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
      )}

      {/* Modal de Confirmação de Aprovação Explícita */}
      {confirmApprovalModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-header">
              <h3>
                <ShieldCheck size={16} />
                Confirmar Implementação no Antigravity
              </h3>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={Boolean(dispatchingMissionMsgId)}
                onClick={() => setConfirmApprovalModal(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <div className="approval-modal-row">
                <span className="modal-field-label">Título da Ação:</span>
                <div className="approval-modal-value">
                  {confirmApprovalModal.decision.action_title}
                </div>
              </div>

              <div className="modal-grid-2">
                <div className="approval-modal-row">
                  <span className="modal-field-label">Projeto Destino:</span>
                  <div className="approval-modal-value">
                    {confirmApprovalModal.targetProjLabel}{' '}
                    <span className="thread-project-tag">
                      {confirmApprovalModal.targetAgentId}
                    </span>
                  </div>
                </div>
                <div className="approval-modal-row">
                  <span className="modal-field-label">Especialista:</span>
                  <div className="approval-modal-value">
                    {confirmApprovalModal.specialistName}
                  </div>
                </div>
              </div>

              {confirmApprovalModal.decision.scope_items.length > 0 && (
                <div className="approval-modal-row">
                  <span className="modal-field-label">
                    Itens do Escopo (O que será feito):
                  </span>
                  <ul className="approval-modal-scope-list">
                    {confirmApprovalModal.decision.scope_items.map(
                      (item, idx) => (
                        <li key={idx}>{item}</li>
                      )
                    )}
                  </ul>
                </div>
              )}

              {confirmApprovalModal.decision.manual_user_step && (
                <div className="approval-modal-manual">
                  <strong>👤 Ação manual sua fora do código:</strong>{' '}
                  {confirmApprovalModal.decision.manual_user_step}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={Boolean(dispatchingMissionMsgId)}
                onClick={() => setConfirmApprovalModal(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-approve-implement"
                disabled={Boolean(dispatchingMissionMsgId)}
                onClick={() =>
                  void handleDispatchToIde(
                    confirmApprovalModal.msg,
                    confirmApprovalModal.decision
                  )
                }
              >
                {dispatchingMissionMsgId === confirmApprovalModal.msg.id ? (
                  <>
                    <Loader2 size={14} className="spin" />
                    Compilando & Executando...
                  </>
                ) : (
                  <>
                    <Rocket size={14} />
                    Confirmar e Executar no Antigravity
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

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

              <label className="modal-field-label">
                Chain Worker (Tarefas mecânicas — 1 por linha, fallback para cima):
              </label>
              <textarea
                className="modal-textarea"
                rows={4}
                value={workerModelsText}
                onChange={(e) => setWorkerModelsText(e.target.value)}
              />
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={savingModels}
                onClick={() => void handleRollbackModelChains()}
              >
                Restaurar anterior
              </button>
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
