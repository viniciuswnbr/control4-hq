import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, HelpCircle, Loader2, Play } from 'lucide-react';
import { resolveProjectConfig, type ProjectConfig } from '../lib/projectLauncher';
import { supabase } from '../lib/supabase';
import type { Agent, ExecutionLog, Mission } from '../types/hq';

interface LessonLearned {
  id: string;
  project_id: string | null;
  category: string | null;
  symptom: string | null;
  prevention_rule: string | null;
  created_at: string;
}

export interface LaunchFeedback {
  state: 'idle' | 'starting' | 'active' | 'offline' | 'error';
  message?: string;
}

interface CommandCenterTabProps {
  agents: Agent[];
  missions: Mission[];
  logs: ExecutionLog[];
  quickInputs: Record<string, string>;
  launchFeedbacks: Record<string, LaunchFeedback>;
  onQuickInputChange: (agentId: string, value: string) => void;
  onQuickAddIdea: (agentId: string) => void;
  onPromoteToIDE: (missionId: string) => void;
  onCompleteMission: (missionId: string, agentId: string) => void;
  onDeleteMission: (missionId: string) => void;
  onAuditProject: (agentId: string) => void;
  onLaunchProject: (agent: Agent, config: ProjectConfig) => void;
  onOpenFallbackModal: (config: ProjectConfig, bridgeOffline?: boolean) => void;
}

function getActiveMissionBadge(status: Mission['status']): {
  tag: string;
  itemClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'CLAIMED':
      return {
        tag: '[CAPTURADA]',
        itemClass: 'status-claimed',
        badgeClass: 'exec-badge-claimed',
      };
    case 'RUNNING':
      return {
        tag: '[EXECUTANDO]',
        itemClass: 'status-running',
        badgeClass: 'exec-badge-running',
      };
    case 'VALIDATING':
      return {
        tag: '[VALIDANDO]',
        itemClass: 'status-validating',
        badgeClass: 'exec-badge-validating',
      };
    case 'FAILED':
      return {
        tag: '[FALHOU]',
        itemClass: 'status-failed',
        badgeClass: 'exec-badge-failed',
      };
    case 'IN_IDE':
      return {
        tag: '[NA IDE]',
        itemClass: 'active-ide',
        badgeClass: 'exec-badge-in-ide',
      };
    default:
      return {
        tag: '[NA FILA]',
        itemClass: 'active-ide',
        badgeClass: 'exec-badge-pending',
      };
  }
}

export function CommandCenterTab({
  agents,
  missions,
  logs,
  quickInputs,
  launchFeedbacks,
  onQuickInputChange,
  onQuickAddIdea,
  onPromoteToIDE,
  onCompleteMission,
  onDeleteMission,
  onAuditProject,
  onLaunchProject,
  onOpenFallbackModal,
}: CommandCenterTabProps) {
  const [lessons, setLessons] = useState<LessonLearned[]>([]);
  const [lessonsOpen, setLessonsOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const loadLessons = async () => {
      try {
        const { data, error } = await supabase
          .from('hq_lessons_learned')
          .select('id, project_id, category, symptom, prevention_rule, created_at')
          .order('created_at', { ascending: false })
          .limit(8);
        if (!error && data && active) {
          setLessons(data as LessonLearned[]);
        }
      } catch {
        // Tabela hq_lessons_learned pode ainda não existir no Supabase
      }
    };
    void loadLessons();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="layout">
      <div className="projects-grid">
        {agents.map((agent) => {
          const projectMissions = missions.filter(
            (m) => m.agent_id === agent.id && !m.raw_idea.startsWith('[GENERATE_IDEAS]')
          );
          const activeItems = projectMissions.filter((m) =>
            ['DRAFTING', 'PENDING', 'CLAIMED', 'RUNNING', 'IN_IDE', 'VALIDATING', 'FAILED'].includes(
              m.status
            )
          );
          const backlogItems = projectMissions.filter((m) => m.status === 'BACKLOG');

          const statusLabel =
            agent.status === 'WORKING'
              ? '⚡ Em Execução'
              : agent.status === 'ERROR'
                ? '🚨 Alerta'
                : 'Pronto';
          const cardClass =
            agent.status === 'WORKING'
              ? 'card working'
              : agent.status === 'ERROR'
                ? 'card error'
                : 'card';

          const folderName = agent.local_path
            ? agent.local_path.split('\\').pop() || agent.local_path
            : agent.id;

          const resolvedConfig: ProjectConfig = resolveProjectConfig(
            agent.id,
            agent.project_name
          ) || {
            slug: agent.id,
            agent_ids: [agent.id],
            nome: agent.project_name,
            tipo: agent.url && agent.url.startsWith('https://') ? 'cloud' : 'local',
            modo: agent.url && agent.url.startsWith('http') ? 'web' : 'script',
            url_destino: agent.url && agent.url.startsWith('http') ? agent.url : '',
            diretorio_local: agent.local_path || '',
            comando_start: 'python main.py',
            instrucoes_fallback: 'Abra o terminal na pasta local do projeto e inicie manualmente.',
          };

          const feedback = launchFeedbacks[agent.id] || { state: 'idle' };
          const isStarting = feedback.state === 'starting';

          return (
            <div key={agent.id} className={cardClass}>
              <div className="card-header">
                <div>
                  <h3 className="card-title">{agent.project_name}</h3>
                  <div className="card-meta">
                    {agent.room} •{' '}
                    {resolvedConfig.tipo === 'cloud' && resolvedConfig.url_destino ? (
                      <a
                        href={resolvedConfig.url_destino}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#60a5fa', textDecoration: 'none' }}
                      >
                        ☁️ Cloud
                      </a>
                    ) : resolvedConfig.porta ? (
                      <span>🖥️ Porta {resolvedConfig.porta}</span>
                    ) : (
                      <span>📁 {folderName}</span>
                    )}
                  </div>
                </div>
                <span className={`status-badge st-${agent.status}`}>{statusLabel}</span>
              </div>

              <div className="stack-line">{agent.stack || 'Stack Padrão'}</div>

              <div className="launch-row">
                <button
                  type="button"
                  className={`btn btn-sm btn-launch ${
                    resolvedConfig.tipo === 'cloud' ? 'btn-launch-cloud' : 'btn-launch-local'
                  }`}
                  disabled={isStarting}
                  onClick={() => onLaunchProject(agent, resolvedConfig)}
                >
                  {isStarting ? (
                    <Loader2 size={14} className="spin-icon" />
                  ) : resolvedConfig.tipo === 'cloud' ? (
                    <ExternalLink size={14} />
                  ) : (
                    <Play size={14} />
                  )}
                  {isStarting ? 'Iniciando...' : 'Abrir Sistema'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost btn-help-icon"
                  title="Instruções manuais e comando de execução"
                  aria-label={`Instruções manuais para ${agent.project_name}`}
                  onClick={() => onOpenFallbackModal(resolvedConfig, false)}
                >
                  <HelpCircle size={14} />
                </button>
              </div>

              {feedback.state !== 'idle' && feedback.message && (
                <div className={`launch-feedback launch-${feedback.state}`}>
                  {feedback.message}
                </div>
              )}

              <div className="backlog-box">
                <div className="backlog-header">
                  <span>Fila de Melhorias ({backlogItems.length})</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ai"
                    onClick={() => onAuditProject(agent.id)}
                  >
                    ✨ Sugerir Melhorias
                  </button>
                </div>

                <div className="backlog-list">
                  {activeItems.map((m) => {
                    const meta = getActiveMissionBadge(m.status);
                    return (
                      <div key={m.id} className={`backlog-item ${meta.itemClass}`}>
                        <div className="backlog-text">
                          <span className={`exec-status-badge ${meta.badgeClass}`}>{meta.tag}</span>{' '}
                          {m.raw_idea}
                          {m.status === 'FAILED' && m.error_reason && (
                            <div className="mission-error-reason">{m.error_reason}</div>
                          )}
                        </div>
                        <div className="item-actions">
                          {m.status === 'FAILED' ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-sm btn-exec"
                                title="Reenviar para fila do Bridge"
                                onClick={() => onPromoteToIDE(m.id)}
                              >
                                ↻
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                title="Remover missão"
                                onClick={() => onDeleteMission(m.id)}
                              >
                                ✕
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              title="Marcar como concluído"
                              onClick={() => onCompleteMission(m.id, agent.id)}
                            >
                              ✓
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {backlogItems.map((m) => (
                    <div key={m.id} className="backlog-item">
                      <div className="backlog-text">{m.raw_idea}</div>
                      <div className="item-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-exec"
                          title="Enviar agora para Antigravity IDE"
                          onClick={() => onPromoteToIDE(m.id)}
                        >
                          ▶ IDE
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          title="Remover ideia"
                          onClick={() => onDeleteMission(m.id)}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}

                  {activeItems.length === 0 && backlogItems.length === 0 && (
                    <div
                      style={{
                        fontSize: '0.78rem',
                        color: '#6b7280',
                        padding: '8px',
                        textAlign: 'center',
                      }}
                    >
                      Nenhuma melhoria pendente. Adicione abaixo ou clique em Sugerir.
                    </div>
                  )}
                </div>
              </div>

              <div className="quick-add">
                <input
                  type="text"
                  value={quickInputs[agent.id] || ''}
                  onChange={(e) => onQuickInputChange(agent.id, e.target.value)}
                  placeholder="+ Anotar ideia de melhoria..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onQuickAddIdea(agent.id);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => onQuickAddIdea(agent.id)}
                >
                  Add
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <aside className="sidebar">
        <h2>📡 Telemetria & War Room</h2>
        <div style={{ marginBottom: '10px' }}>
          <button
            type="button"
            onClick={() => setLessonsOpen((prev) => !prev)}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 10px',
              borderRadius: '6px',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              background: 'rgba(15, 23, 42, 0.45)',
              color: '#cbd5e1',
              fontSize: '0.75rem',
              cursor: 'pointer',
            }}
          >
            <span>🧠 Lições Aprendidas ({lessons.length})</span>
            {lessonsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          {lessonsOpen && (
            <div
              style={{
                marginTop: '6px',
                padding: '8px',
                borderRadius: '6px',
                background: 'rgba(15, 23, 42, 0.35)',
                border: '1px solid rgba(148, 163, 184, 0.15)',
                maxHeight: '180px',
                overflowY: 'auto',
                fontSize: '0.72rem',
                color: '#94a3b8',
              }}
            >
              {lessons.length === 0 ? (
                <div>Nenhuma lição registrada em hq_lessons_learned.</div>
              ) : (
                lessons.map((lesson) => (
                  <div
                    key={lesson.id}
                    style={{
                      paddingBottom: '6px',
                      marginBottom: '6px',
                      borderBottom: '1px solid rgba(148, 163, 184, 0.12)',
                    }}
                  >
                    <div style={{ color: '#e2e8f0', fontWeight: 600 }}>
                      [{lesson.category || 'GERAL'}] {lesson.project_id || 'global'}
                    </div>
                    {lesson.symptom && <div>{lesson.symptom}</div>}
                    {lesson.prevention_rule && (
                      <div style={{ color: '#86efac', marginTop: '2px' }}>
                        Prevenção: {lesson.prevention_rule}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
        <div className="log-list">
          {logs.map((l) => {
            const time = new Date(l.created_at).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            return (
              <div key={l.id} className={`log-item ${l.level}`}>
                <div className="log-time">
                  {time} • <strong>{l.agent_id || 'SISTEMA'}</strong>
                </div>
                <div>{l.message}</div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
