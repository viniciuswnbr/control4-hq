export type AgentStatus = 'LOUNGE' | 'WORKING' | 'ERROR';

export interface Agent {
  id: string;
  project_name: string;
  room: string;
  stack: string | null;
  url: string | null;
  local_path: string;
  agent_context: string | null;
  status: AgentStatus;
  current_task_summary: string | null;
  updated_at?: string;
}

export type MissionStatus =
  | 'BACKLOG'
  | 'DRAFTING'
  | 'PENDING'
  | 'CLAIMED'
  | 'RUNNING'
  | 'IN_IDE'
  | 'VALIDATING'
  | 'COMPLETED'
  | 'FAILED';

export type TaskType = 'FEATURE' | 'BUGFIX' | 'REFACTOR' | 'BOT' | 'AUTO_EXEC';

export interface Mission {
  id: string;
  agent_id: string;
  task_type: TaskType;
  raw_idea: string;
  status: MissionStatus;
  generated_spec?: string | null;
  spec_filename?: string | null;
  claimed_by?: string | null;
  started_at?: string | null;
  stdout_log?: string | null;
  stderr_log?: string | null;
  error_reason?: string | null;
  completed_at?: string | null;
  created_at: string;
}

export interface ExecutionLog {
  id: string;
  agent_id: string | null;
  source?: string;
  level: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  message: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export type StrategicIdeaStatus = 'pending' | 'implemented' | 'discarded';

export interface StrategicIdea {
  id: string;
  project_id: string;
  category: string;
  prompt_template: string;
  idea_text?: string;
  title?: string;
  description?: string;
  content?: string;
  status: StrategicIdeaStatus;
  created_at?: string;
}

export type DepartmentId =
  | 'strategy'
  | 'tech'
  | 'design'
  | 'marketing'
  | 'content'
  | 'ops';

export interface PeerReviewItem {
  id: string;
  department: DepartmentId;
  content: string;
  created_at: string;
}

export type BoardroomSessionStatus = 'draft' | 'approved' | 'discarded';

export interface BoardroomSession {
  id: string;
  project_id: string;
  lead_department: DepartmentId;
  focus_context: string | null;
  proposal_text: string;
  peer_reviews: PeerReviewItem[] | null;
  final_spec: string | null;
  status: BoardroomSessionStatus;
  created_at: string;
  updated_at?: string | null;
}

export interface ProjectContext {
  project_id: string;
  repo_summary: string;
  token_count: number;
  updated_at: string;
}

export type ModelTier = 'orchestrator' | 'specialist' | 'worker';

export type MechanicalTaskType =
  | 'ocr_catalog'
  | 'triage_suggestions'
  | 'log_summary';

export interface ModelChainsConfig {
  orchestrator: string[];
  specialist: string[];
  worker?: string[];
}

export interface ModelChainsHistoryEntry {
  timestamp: string;
  reason: string;
  chains: ModelChainsConfig;
}

export interface ModelCallTelemetry {
  timestamp: string;
  task_type: string;
  resolved_tier: ModelTier;
  model_used: string;
  attempted_models: string[];
  fallback_occurred: boolean;
  latency_ms: number;
  status: 'success' | 'fallback_success' | 'error';
  context_pack_version?: string;
  error_message?: string;
}

export interface Specialist {
  slug: string;
  name: string;
  role_title: string;
  focus_summary: string;
  system_md: string;
  is_auto_created?: boolean;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface AgentThread {
  id: string;
  specialist_slug: string;
  project_id: string | null;
  title: string;
  status?: string | null;
  parent_batch_id: string | null;
  consolidated_summary: string | null;
  created_at: string;
  updated_at?: string;
}

export interface DecisionCardData {
  requires_approval: boolean;
  action_title: string;
  scope_items: string[];
  manual_user_step: string;
}

export interface AgentMessageMetadata {
  technical_spec?: string;
  dispatched_mission_id?: string;
  dispatched_at?: string;
  mission_id?: string;
  approved_at?: string;
  decision_card?: DecisionCardData;
  [key: string]: unknown;
}

export interface AgentMessage {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  raw_input?: string | null;
  content: string;
  model_used?: string | null;
  metadata?: AgentMessageMetadata | null;
  created_at: string;
}

export interface OrchestratorCreateSpecialist {
  slug: string;
  name: string;
  role_title: string;
  focus_summary: string;
  system_md: string;
}

export interface OrchestratorTaskPlan {
  specialist_slug: string;
  thread_title: string;
  refined_prompt: string;
}

export interface OrchestratorPlan {
  mode: 'single' | 'multi';
  reasoning: string;
  create_specialist: OrchestratorCreateSpecialist | null;
  tasks: OrchestratorTaskPlan[];
}
