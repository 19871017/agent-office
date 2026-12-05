import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  DEFAULT_MODEL_ROUTING_POLICY,
  type Attachment,
  type AttachmentKind,
  type ChatMessage,
  type CreateCustomAgentRequest,
  type CreateSessionRequest,
  type CustomAgentConfig,
  type ExecutionReceipt,
  type MessageType,
  type ModelRoutingPolicy,
  type PlanPayload,
  type PlanStatus,
  type ProjectMemory,
  type ProviderConfig,
  type ProviderType,
  type SessionDetail,
  type SessionSummary,
  type ThreadNode,
  type ThreadStatus,
  type UpdateModelRoutingPolicyRequest,
  type UpdateSessionRequest,
  type UpsertProviderRequest,
} from '@agent-office/shared';

type DbRow = Record<string, SQLOutputValue>;

function asString(val: SQLOutputValue | undefined, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asOptionalString(val: SQLOutputValue | undefined): string | undefined {
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function asNumber(val: SQLOutputValue | undefined, fallback = 0): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'bigint') return Number(val);
  return fallback;
}

function safeParseJson<T>(raw: SQLOutputValue | undefined, fallback: T): T {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * 将 API Key 脱敏处理（例如 sk-****1234）
 */
export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}****`;
  }
  const prefix = trimmed.slice(0, Math.min(4, trimmed.length - 4));
  const suffix = trimmed.slice(-4);
  return `${prefix}****${suffix}`;
}

/**
 * 基于 SQLite 的完整持久化仓库
 */
export class KernelRepository {
  constructor(private readonly db: DatabaseSync) {}

  // ============================================================================
  // Sessions
  // ============================================================================

  private mapSessionRow(row: DbRow): SessionSummary {
    return {
      id: asString(row.id),
      title: asString(row.title),
      workspacePath: asString(row.workspace_path),
      supervisorAgentId: asString(row.supervisor_agent_id),
      requirePlanApproval: asNumber(row.require_plan_approval, 1) !== 0,
      planStatus: asString(row.plan_status, 'IDLE') as PlanStatus,
      progress: asNumber(row.progress, 0),
      createdAt: asNumber(row.created_at),
      updatedAt: asNumber(row.updated_at),
    };
  }

  listSessions(): SessionSummary[] {
    const stmt = this.db.prepare(
      'SELECT * FROM sessions ORDER BY updated_at DESC, created_at DESC'
    );
    const rows = stmt.all() as DbRow[];
    return rows.map((row) => this.mapSessionRow(row));
  }

  getSessionById(sessionId: string): SessionSummary | null {
    const stmt = this.db.prepare('SELECT * FROM sessions WHERE id = ?');
    const row = stmt.get(sessionId) as DbRow | undefined;
    return row ? this.mapSessionRow(row) : null;
  }

  createSession(input: CreateSessionRequest, defaultWorkspacePath: string, defaultSupervisorId: string): SessionSummary {
    const now = Date.now();
    const id = `sess_${randomUUID().slice(0, 8)}`;
    const workspacePath = input.workspacePath?.trim() || defaultWorkspacePath;
    const title = input.title?.trim() || `工作区 · ${workspacePath.split(/[\\/]/).filter(Boolean).pop() ?? '默认会话'}`;
    const supervisorAgentId = input.supervisorAgentId?.trim() || defaultSupervisorId;
    const requirePlanApproval = input.requirePlanApproval ?? true;

    const stmt = this.db.prepare(`
      INSERT INTO sessions (
        id, title, workspace_path, supervisor_agent_id,
        require_plan_approval, plan_status, progress, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'IDLE', 0, ?, ?)
    `);
    stmt.run(
      id,
      title,
      workspacePath,
      supervisorAgentId,
      requirePlanApproval ? 1 : 0,
      now,
      now
    );

    const created = this.getSessionById(id);
    if (!created) {
      throw new Error('Failed to retrieve created session');
    }
    return created;
  }

  updateSession(sessionId: string, patch: UpdateSessionRequest & { planStatus?: PlanStatus; progress?: number }): SessionSummary | null {
    const existing = this.getSessionById(sessionId);
    if (!existing) return null;

    const next: SessionSummary = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
      workspacePath: patch.workspacePath !== undefined ? patch.workspacePath.trim() || existing.workspacePath : existing.workspacePath,
      supervisorAgentId: patch.supervisorAgentId !== undefined ? patch.supervisorAgentId : existing.supervisorAgentId,
      requirePlanApproval: patch.requirePlanApproval !== undefined ? patch.requirePlanApproval : existing.requirePlanApproval,
      planStatus: patch.planStatus !== undefined ? patch.planStatus : existing.planStatus,
      progress: patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : existing.progress,
      updatedAt: Date.now(),
    };

    const stmt = this.db.prepare(`
      UPDATE sessions
      SET title = ?, workspace_path = ?, supervisor_agent_id = ?,
          require_plan_approval = ?, plan_status = ?, progress = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      next.title,
      next.workspacePath,
      next.supervisorAgentId,
      next.requirePlanApproval ? 1 : 0,
      next.planStatus,
      next.progress,
      next.updatedAt,
      sessionId
    );
    return next;
  }

  deleteSession(sessionId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM sessions WHERE id = ?');
    const result = stmt.run(sessionId);
    return Number(result.changes) > 0;
  }

  ensureDefaultSession(defaultWorkspacePath: string, defaultSupervisorId: string): SessionSummary {
    const sessions = this.listSessions();
    if (sessions.length > 0) {
      return sessions[0];
    }
    return this.createSession(
      {
        title: '默认指挥室会话',
        workspacePath: defaultWorkspacePath,
        supervisorAgentId: defaultSupervisorId,
        requirePlanApproval: true,
      },
      defaultWorkspacePath,
      defaultSupervisorId
    );
  }

  getSessionDetail(sessionId: string): SessionDetail | null {
    const session = this.getSessionById(sessionId);
    if (!session) return null;

    const messages = this.listMessagesBySession(sessionId);
    const threads = this.listThreadsBySession(sessionId);
    const memories = this.listMemoriesByWorkspace(session.workspacePath);
    return {
      session,
      messages,
      threads,
      memories,
    };
  }

  // ============================================================================
  // Messages
  // ============================================================================

  private mapMessageRow(row: DbRow): ChatMessage {
    const attachments = safeParseJson<Attachment[]>(row.attachments_json, []);
    const planPayload = safeParseJson<PlanPayload | undefined>(row.plan_payload_json, undefined);
    return {
      id: asString(row.id),
      sessionId: asString(row.session_id),
      senderId: asString(row.sender_id),
      senderName: asOptionalString(row.sender_name),
      type: asString(row.type, 'USER_TEXT') as MessageType,
      content: asString(row.content),
      attachments,
      skillUsed: asOptionalString(row.skill_used),
      planPayload,
      linkedThreadId: asOptionalString(row.linked_thread_id),
      timestamp: asNumber(row.timestamp),
    };
  }

  listMessagesBySession(sessionId: string): ChatMessage[] {
    const stmt = this.db.prepare(
      'SELECT * FROM messages WHERE session_id = ? ORDER BY timestamp ASC'
    );
    const rows = stmt.all(sessionId) as DbRow[];
    return rows.map((row) => this.mapMessageRow(row));
  }

  getMessageById(messageId: string): ChatMessage | null {
    const stmt = this.db.prepare('SELECT * FROM messages WHERE id = ?');
    const row = stmt.get(messageId) as DbRow | undefined;
    return row ? this.mapMessageRow(row) : null;
  }

  addMessage(input: Omit<ChatMessage, 'id' | 'timestamp'> & { id?: string; timestamp?: number }): ChatMessage {
    const id = input.id ?? `msg_${randomUUID().slice(0, 10)}`;
    const timestamp = input.timestamp ?? Date.now();
    const stmt = this.db.prepare(`
      INSERT INTO messages (
        id, session_id, sender_id, sender_name, type, content,
        attachments_json, skill_used, plan_payload_json, linked_thread_id, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.sessionId,
      input.senderId,
      input.senderName ?? null,
      input.type,
      input.content,
      JSON.stringify(input.attachments ?? []),
      input.skillUsed ?? null,
      input.planPayload ? JSON.stringify(input.planPayload) : null,
      input.linkedThreadId ?? null,
      timestamp
    );

    // 同步刷新会话 updated_at
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(timestamp, input.sessionId);

    return {
      id,
      sessionId: input.sessionId,
      senderId: input.senderId,
      senderName: input.senderName,
      type: input.type,
      content: input.content,
      attachments: input.attachments ?? [],
      skillUsed: input.skillUsed,
      planPayload: input.planPayload,
      linkedThreadId: input.linkedThreadId,
      timestamp,
    };
  }

  updateMessage(
    messageId: string,
    patch: Partial<Pick<ChatMessage, 'content' | 'skillUsed' | 'planPayload' | 'linkedThreadId'>>
  ): ChatMessage | null {
    const existing = this.getMessageById(messageId);
    if (!existing) return null;

    const next: ChatMessage = {
      ...existing,
      content: patch.content !== undefined ? patch.content : existing.content,
      skillUsed: patch.skillUsed !== undefined ? patch.skillUsed : existing.skillUsed,
      planPayload: patch.planPayload !== undefined ? patch.planPayload : existing.planPayload,
      linkedThreadId: patch.linkedThreadId !== undefined ? patch.linkedThreadId : existing.linkedThreadId,
    };

    const stmt = this.db.prepare(`
      UPDATE messages
      SET content = ?, skill_used = ?, plan_payload_json = ?, linked_thread_id = ?
      WHERE id = ?
    `);
    stmt.run(
      next.content,
      next.skillUsed ?? null,
      next.planPayload ? JSON.stringify(next.planPayload) : null,
      next.linkedThreadId ?? null,
      messageId
    );
    return next;
  }

  findMessageByPlanId(sessionId: string, planId: string): ChatMessage | null {
    const messages = this.listMessagesBySession(sessionId);
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].planPayload?.planId === planId) {
        return messages[i];
      }
    }
    return null;
  }

  // ============================================================================
  // Thread Nodes
  // ============================================================================

  private mapThreadRow(row: DbRow): ThreadNode {
    const targetFiles = safeParseJson<string[]>(row.target_files_json, []);
    const attachments = safeParseJson<Attachment[]>(row.attachments_json, []);
    const receipt = safeParseJson<ExecutionReceipt | undefined>(row.receipt_json, undefined);
    return {
      id: asString(row.id),
      sessionId: asString(row.session_id),
      agentId: asString(row.agent_id),
      agentName: asString(row.agent_name),
      title: asString(row.title),
      status: asString(row.status, 'PENDING') as ThreadStatus,
      progress: asNumber(row.progress, 0),
      executionSpec: asString(row.execution_spec),
      targetFiles,
      attachments,
      latestLine: asString(row.latest_line),
      logSnapshot: asString(row.log_snapshot),
      receipt,
      attempt: asNumber(row.attempt, 1),
      maxAttempts: asNumber(row.max_attempts, 3),
      reworkReason: asOptionalString(row.rework_reason),
      worktreePath: asOptionalString(row.worktree_path),
      createdAt: asNumber(row.created_at),
      updatedAt: asNumber(row.updated_at),
    };
  }

  listThreadsBySession(sessionId: string): ThreadNode[] {
    const stmt = this.db.prepare(
      'SELECT * FROM thread_nodes WHERE session_id = ? ORDER BY created_at ASC'
    );
    const rows = stmt.all(sessionId) as DbRow[];
    return rows.map((row) => this.mapThreadRow(row));
  }

  getThreadById(threadId: string): ThreadNode | null {
    const stmt = this.db.prepare('SELECT * FROM thread_nodes WHERE id = ?');
    const row = stmt.get(threadId) as DbRow | undefined;
    return row ? this.mapThreadRow(row) : null;
  }

  createThread(
    input: Omit<ThreadNode, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): ThreadNode {
    const now = Date.now();
    const id = input.id ?? `thr_${randomUUID().slice(0, 8)}`;
    const stmt = this.db.prepare(`
      INSERT INTO thread_nodes (
        id, session_id, agent_id, agent_name, title, status, progress,
        execution_spec, target_files_json, attachments_json, latest_line,
        log_snapshot, receipt_json, attempt, max_attempts, rework_reason,
        worktree_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      id,
      input.sessionId,
      input.agentId,
      input.agentName,
      input.title,
      input.status,
      input.progress,
      input.executionSpec,
      JSON.stringify(input.targetFiles ?? []),
      JSON.stringify(input.attachments ?? []),
      input.latestLine ?? '',
      input.logSnapshot ?? '',
      input.receipt ? JSON.stringify(input.receipt) : null,
      input.attempt ?? 1,
      input.maxAttempts ?? 3,
      input.reworkReason ?? null,
      input.worktreePath ?? null,
      now,
      now
    );
    return {
      ...input,
      id,
      createdAt: now,
      updatedAt: now,
    };
  }

  updateThread(
    threadId: string,
    patch: Partial<
      Pick<
        ThreadNode,
        | 'agentId'
        | 'agentName'
        | 'status'
        | 'progress'
        | 'executionSpec'
        | 'targetFiles'
        | 'latestLine'
        | 'logSnapshot'
        | 'receipt'
        | 'attempt'
        | 'reworkReason'
        | 'worktreePath'
      >
    >
  ): ThreadNode | null {
    const existing = this.getThreadById(threadId);
    if (!existing) return null;

    const next: ThreadNode = {
      ...existing,
      agentId: patch.agentId ?? existing.agentId,
      agentName: patch.agentName ?? existing.agentName,
      status: patch.status ?? existing.status,
      progress: patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : existing.progress,
      executionSpec: patch.executionSpec ?? existing.executionSpec,
      targetFiles: patch.targetFiles ?? existing.targetFiles,
      latestLine: patch.latestLine ?? existing.latestLine,
      logSnapshot: patch.logSnapshot ?? existing.logSnapshot,
      receipt: patch.receipt !== undefined ? patch.receipt : existing.receipt,
      attempt: patch.attempt ?? existing.attempt,
      reworkReason: patch.reworkReason !== undefined ? patch.reworkReason : existing.reworkReason,
      worktreePath: patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath,
      updatedAt: Date.now(),
    };

    const stmt = this.db.prepare(`
      UPDATE thread_nodes
      SET agent_id = ?, agent_name = ?, status = ?, progress = ?, execution_spec = ?,
          target_files_json = ?, latest_line = ?, log_snapshot = ?, receipt_json = ?,
          attempt = ?, rework_reason = ?, worktree_path = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      next.agentId,
      next.agentName,
      next.status,
      next.progress,
      next.executionSpec,
      JSON.stringify(next.targetFiles),
      next.latestLine,
      next.logSnapshot,
      next.receipt ? JSON.stringify(next.receipt) : null,
      next.attempt,
      next.reworkReason ?? null,
      next.worktreePath ?? null,
      next.updatedAt,
      threadId
    );
    return next;
  }

  // ============================================================================
  // Attachments
  // ============================================================================

  private mapAttachmentRow(row: DbRow): Attachment {
    return {
      id: asString(row.id),
      sessionId: asString(row.session_id),
      filename: asString(row.filename),
      originalName: asString(row.original_name),
      mimeType: asString(row.mime_type),
      size: asNumber(row.size, 0),
      kind: asString(row.kind, 'document') as AttachmentKind,
      localPath: asString(row.local_path),
      url: asString(row.url),
      previewText: asOptionalString(row.preview_text),
      createdAt: asNumber(row.created_at),
    };
  }

  saveAttachment(attachment: Attachment): Attachment {
    const stmt = this.db.prepare(`
      INSERT INTO attachments (
        id, session_id, filename, original_name, mime_type,
        size, kind, local_path, url, preview_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      attachment.id,
      attachment.sessionId,
      attachment.filename,
      attachment.originalName,
      attachment.mimeType,
      attachment.size,
      attachment.kind,
      attachment.localPath,
      attachment.url,
      attachment.previewText ?? null,
      attachment.createdAt
    );
    return attachment;
  }

  getAttachmentsByIds(ids: string[]): Attachment[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const stmt = this.db.prepare(`SELECT * FROM attachments WHERE id IN (${placeholders})`);
    const rows = stmt.all(...ids) as DbRow[];
    return rows.map((row) => this.mapAttachmentRow(row));
  }

  // ============================================================================
  // Project Memories
  // ============================================================================

  private mapMemoryRow(row: DbRow): ProjectMemory {
    return {
      id: asString(row.id),
      workspacePath: asString(row.workspace_path),
      ruleSummary: asString(row.rule_summary),
      updatedAt: asNumber(row.updated_at),
    };
  }

  listMemoriesByWorkspace(workspacePath: string): ProjectMemory[] {
    const stmt = this.db.prepare(
      'SELECT * FROM project_memories WHERE workspace_path = ? ORDER BY updated_at DESC'
    );
    const rows = stmt.all(workspacePath) as DbRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  listAllMemories(): ProjectMemory[] {
    const stmt = this.db.prepare('SELECT * FROM project_memories ORDER BY updated_at DESC');
    const rows = stmt.all() as DbRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  addMemory(workspacePath: string, ruleSummary: string): ProjectMemory {
    const now = Date.now();
    const id = `mem_${randomUUID().slice(0, 8)}`;
    const stmt = this.db.prepare(`
      INSERT INTO project_memories (id, workspace_path, rule_summary, updated_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(id, workspacePath, ruleSummary.trim(), now);
    return {
      id,
      workspacePath,
      ruleSummary: ruleSummary.trim(),
      updatedAt: now,
    };
  }

  deleteMemory(memoryId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM project_memories WHERE id = ?');
    const res = stmt.run(memoryId);
    return Number(res.changes) > 0;
  }

  // ============================================================================
  // Providers
  // ============================================================================

  private mapProviderRow(row: DbRow, maskKey: boolean): ProviderConfig {
    const rawKey = asString(row.api_key);
    const masked = maskApiKey(rawKey);
    return {
      id: asString(row.id),
      name: asString(row.name),
      type: asString(row.type, 'openai-compatible') as ProviderType,
      baseUrl: asString(row.base_url),
      apiKey: maskKey ? masked : rawKey,
      maskedApiKey: masked,
      models: safeParseJson<string[]>(row.models_json, []),
      selectedModel: asOptionalString(row.selected_model),
      isVerified: asNumber(row.is_verified, 0) !== 0,
      updatedAt: asNumber(row.updated_at),
    };
  }

  listProviders(maskKey = true): ProviderConfig[] {
    const stmt = this.db.prepare('SELECT * FROM providers ORDER BY updated_at DESC');
    const rows = stmt.all() as DbRow[];
    return rows.map((row) => this.mapProviderRow(row, maskKey));
  }

  getProviderRawById(providerId: string): ProviderConfig | null {
    const stmt = this.db.prepare('SELECT * FROM providers WHERE id = ?');
    const row = stmt.get(providerId) as DbRow | undefined;
    return row ? this.mapProviderRow(row, false) : null;
  }

  upsertProvider(input: UpsertProviderRequest & { isVerified?: boolean }): ProviderConfig {
    const now = Date.now();
    const existing = input.id ? this.getProviderRawById(input.id) : null;
    const id = existing ? existing.id : input.id ?? `prov_${randomUUID().slice(0, 8)}`;

    // 编辑时如果传入空字符串或包含 **** 的脱敏占位符，则保留原有 API Key
    const incomingKey = input.apiKey.trim();
    const shouldKeepExistingKey =
      existing !== null && (incomingKey.length === 0 || incomingKey.includes('****'));
    const finalApiKey = shouldKeepExistingKey ? existing.apiKey : incomingKey;

    const models = input.models && input.models.length > 0
      ? input.models
      : existing?.models ?? [];
    const selectedModel = input.selectedModel ?? existing?.selectedModel ?? models[0];
    const isVerified = input.isVerified ?? existing?.isVerified ?? false;

    if (existing) {
      const stmt = this.db.prepare(`
        UPDATE providers
        SET name = ?, type = ?, base_url = ?, api_key = ?,
            models_json = ?, selected_model = ?, is_verified = ?, updated_at = ?
        WHERE id = ?
      `);
      stmt.run(
        input.name.trim(),
        input.type,
        input.baseUrl.trim(),
        finalApiKey,
        JSON.stringify(models),
        selectedModel ?? null,
        isVerified ? 1 : 0,
        now,
        id
      );
    } else {
      const stmt = this.db.prepare(`
        INSERT INTO providers (
          id, name, type, base_url, api_key, models_json, selected_model, is_verified, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        id,
        input.name.trim(),
        input.type,
        input.baseUrl.trim(),
        finalApiKey,
        JSON.stringify(models),
        selectedModel ?? null,
        isVerified ? 1 : 0,
        now
      );
    }

    const saved = this.getProviderRawById(id);
    if (!saved) {
      throw new Error('Failed to load saved provider');
    }
    return {
      ...saved,
      apiKey: saved.maskedApiKey ?? maskApiKey(saved.apiKey),
    };
  }

  deleteProvider(providerId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM providers WHERE id = ?');
    const res = stmt.run(providerId);
    return Number(res.changes) > 0;
  }

  // ============================================================================
  // Custom Agents
  // ============================================================================

  private mapCustomAgentRow(row: DbRow): CustomAgentConfig {
    return {
      id: asString(row.id),
      name: asString(row.name),
      displayName: asString(row.display_name),
      providerId: asString(row.provider_id),
      modelId: asString(row.model_id),
      systemPrompt: asOptionalString(row.system_prompt),
      roleTag: asOptionalString(row.role_tag),
      createdAt: asNumber(row.created_at),
    };
  }

  listCustomAgents(): CustomAgentConfig[] {
    const stmt = this.db.prepare('SELECT * FROM custom_agents ORDER BY created_at ASC');
    const rows = stmt.all() as DbRow[];
    return rows.map((row) => this.mapCustomAgentRow(row));
  }

  getCustomAgentById(agentId: string): CustomAgentConfig | null {
    const stmt = this.db.prepare('SELECT * FROM custom_agents WHERE id = ?');
    const row = stmt.get(agentId) as DbRow | undefined;
    return row ? this.mapCustomAgentRow(row) : null;
  }

  upsertCustomAgent(input: CreateCustomAgentRequest): CustomAgentConfig {
    const existing = input.id ? this.getCustomAgentById(input.id) : null;
    const id = existing ? existing.id : input.id ?? `api_${randomUUID().slice(0, 8)}`;
    const now = existing ? existing.createdAt : Date.now();

    if (existing) {
      const stmt = this.db.prepare(`
        UPDATE custom_agents
        SET name = ?, display_name = ?, provider_id = ?, model_id = ?,
            system_prompt = ?, role_tag = ?
        WHERE id = ?
      `);
      stmt.run(
        input.name.trim(),
        input.displayName.trim(),
        input.providerId,
        input.modelId,
        input.systemPrompt?.trim() ?? null,
        input.roleTag?.trim() ?? null,
        id
      );
    } else {
      const stmt = this.db.prepare(`
        INSERT INTO custom_agents (
          id, name, display_name, provider_id, model_id, system_prompt, role_tag, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(
        id,
        input.name.trim(),
        input.displayName.trim(),
        input.providerId,
        input.modelId,
        input.systemPrompt?.trim() ?? null,
        input.roleTag?.trim() ?? null,
        now
      );
    }

    const saved = this.getCustomAgentById(id);
    if (!saved) {
      throw new Error('Failed to load saved custom agent');
    }
    return saved;
  }

  deleteCustomAgent(agentId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM custom_agents WHERE id = ?');
    const res = stmt.run(agentId);
    return Number(res.changes) > 0;
  }

  // ============================================================================
  // App Settings & Model Routing Policy
  // ============================================================================

  private static readonly MODEL_ROUTING_POLICY_KEY = 'model_routing_policy';

  getModelRoutingPolicy(): ModelRoutingPolicy {
    try {
      const stmt = this.db.prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?');
      const row = stmt.get(KernelRepository.MODEL_ROUTING_POLICY_KEY) as DbRow | undefined;
      if (!row) {
        return { ...DEFAULT_MODEL_ROUTING_POLICY };
      }
      const parsed = safeParseJson<Partial<ModelRoutingPolicy>>(row.value_json, {});
      return {
        ...DEFAULT_MODEL_ROUTING_POLICY,
        ...parsed,
        exhaustedThresholdPercent:
          typeof parsed.exhaustedThresholdPercent === 'number' &&
          Number.isFinite(parsed.exhaustedThresholdPercent)
            ? Math.max(0, Math.min(90, parsed.exhaustedThresholdPercent))
            : DEFAULT_MODEL_ROUTING_POLICY.exhaustedThresholdPercent,
        maxTokensPerModel:
          typeof parsed.maxTokensPerModel === 'number' &&
          Number.isFinite(parsed.maxTokensPerModel)
            ? Math.max(0, Math.round(parsed.maxTokensPerModel))
            : DEFAULT_MODEL_ROUTING_POLICY.maxTokensPerModel,
        workerCliOnly:
          typeof parsed.workerCliOnly === 'boolean'
            ? parsed.workerCliOnly
            : DEFAULT_MODEL_ROUTING_POLICY.workerCliOnly,
        updatedAt: asNumber(row.updated_at, parsed.updatedAt ?? 0),
      };
    } catch {
      return { ...DEFAULT_MODEL_ROUTING_POLICY };
    }
  }

  saveModelRoutingPolicy(patch: UpdateModelRoutingPolicyRequest): ModelRoutingPolicy {
    const current = this.getModelRoutingPolicy();
    const now = Date.now();
    const next: ModelRoutingPolicy = {
      ...current,
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.supervisorUseBestThinking !== undefined
        ? { supervisorUseBestThinking: Boolean(patch.supervisorUseBestThinking) }
        : {}),
      ...(patch.preferFreeForWorkers !== undefined
        ? { preferFreeForWorkers: Boolean(patch.preferFreeForWorkers) }
        : {}),
      ...(patch.fallbackToCheapForWorkers !== undefined
        ? { fallbackToCheapForWorkers: Boolean(patch.fallbackToCheapForWorkers) }
        : {}),
      ...(patch.exhaustedThresholdPercent !== undefined &&
      Number.isFinite(patch.exhaustedThresholdPercent)
        ? {
            exhaustedThresholdPercent: Math.max(
              0,
              Math.min(90, Math.round(patch.exhaustedThresholdPercent))
            ),
          }
        : {}),
      ...(patch.maxTokensPerModel !== undefined && Number.isFinite(patch.maxTokensPerModel)
        ? {
            maxTokensPerModel: Math.max(0, Math.round(patch.maxTokensPerModel)),
          }
        : {}),
      ...(patch.workerCliOnly !== undefined
        ? { workerCliOnly: Boolean(patch.workerCliOnly) }
        : {}),
      ...(patch.supervisorPreferredModel !== undefined
        ? { supervisorPreferredModel: patch.supervisorPreferredModel.trim() || undefined }
        : {}),
      ...(patch.manualFallback !== undefined ? { manualFallback: patch.manualFallback } : {}),
      updatedAt: now,
    };

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(KernelRepository.MODEL_ROUTING_POLICY_KEY, JSON.stringify(next), now);
    return next;
  }

  private static readonly CLI_MODEL_OVERRIDES_KEY = 'cli_model_overrides';

  getCliModelOverrides(): Record<string, string> {
    try {
      const stmt = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?');
      const row = stmt.get(KernelRepository.CLI_MODEL_OVERRIDES_KEY) as DbRow | undefined;
      if (!row) return {};
      const parsed = safeParseJson<Record<string, unknown>>(row.value_json, {});
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) {
          clean[k] = v.trim();
        }
      }
      return clean;
    } catch {
      return {};
    }
  }

  setCliModelOverride(agentId: string, modelId: string | null): Record<string, string> {
    const current = this.getCliModelOverrides();
    const id = agentId.trim();
    if (!id) return current;

    if (modelId && modelId.trim()) {
      current[id] = modelId.trim();
    } else {
      delete current[id];
    }

    const now = Date.now();
    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
    `
      )
      .run(KernelRepository.CLI_MODEL_OVERRIDES_KEY, JSON.stringify(current), now);
    return current;
  }
}
