import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  DEFAULT_MODEL_ROUTING_POLICY,
  DEFAULT_OFFICE3D_DIY_CONFIG,
  type Attachment,
  type AttachmentKind,
  type ChatMessage,
  type CreateCustomAgentRequest,
  type CreateSessionRequest,
  type CustomAgentConfig,
  type DispatchTranscriptItem,
  type ExecutionReceipt,
  type MessageType,
  type ModelRoutingPolicy,
  type Office3DDiyAnimation,
  type Office3DDiyConfig,
  type Office3DDiyItem,
  type Office3DDiyMaterial,
  type Office3DDiyShape,
  type Office3DLightingMode,
  type PlanPayload,
  type PlanStatus,
  type ProjectMemory,
  type ProjectMemoryCategory,
  type ProviderConfig,
  type ProviderType,
  type RouteStage,
  type SessionDetail,
  type SessionSummary,
  type ThreadNode,
  type ThreadStatus,
  type UpdateModelRoutingPolicyRequest,
  type UpdateSessionRequest,
  type UpsertMemoryRequest,
  type UpsertProviderRequest,
} from '@agent-office/shared';

function normalizeMemoryCategory(raw: unknown): ProjectMemoryCategory {
  if (raw === 'preference' || raw === 'architecture' || raw === 'pitfall' || raw === 'experience') {
    return raw;
  }
  return 'experience';
}

function normalizeMemoryKey(text: string): string {
  return text.trim().toLowerCase().replace(/[\s,，。、；;：:！!？?`'"()（）]/g, '');
}

type DbRow = Record<string, SQLOutputValue>;

const MAX_PERSISTED_LOG_SNAPSHOT_CHARS = 16_000;
const MAX_OLD_THREAD_LOG_SNAPSHOT_CHARS = 4_000;
const MAX_DISPATCH_TRANSCRIPTS = 50;
const MAX_TRANSCRIPT_PROMPT_CHARS = 4_000;
const MAX_TRANSCRIPT_SYSTEM_CHARS = 1_500;

function trimLogTail(raw: string | undefined, maxChars = MAX_PERSISTED_LOG_SNAPSHOT_CHARS): string {
  if (!raw) return '';
  return raw.length > maxChars ? raw.slice(-maxChars) : raw;
}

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
    const rollingSummary = asOptionalString(row.rolling_summary);
    const summarizedCount = asNumber(row.summarized_count, 0);
    return {
      id: asString(row.id),
      title: asString(row.title),
      workspacePath: asString(row.workspace_path),
      supervisorAgentId: asString(row.supervisor_agent_id),
      requirePlanApproval: asNumber(row.require_plan_approval, 1) !== 0,
      planStatus: asString(row.plan_status, 'IDLE') as PlanStatus,
      progress: asNumber(row.progress, 0),
      ...(rollingSummary ? { rollingSummary } : {}),
      ...(summarizedCount > 0 ? { summarizedCount } : {}),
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

  updateSession(
    sessionId: string,
    patch: UpdateSessionRequest & {
      planStatus?: PlanStatus;
      progress?: number;
      rollingSummary?: string;
      summarizedCount?: number;
    }
  ): SessionSummary | null {
    const existing = this.getSessionById(sessionId);
    if (!existing) return null;

    const nextRolling =
      patch.rollingSummary !== undefined ? patch.rollingSummary : existing.rollingSummary;
    const nextSummarized =
      patch.summarizedCount !== undefined
        ? Math.max(0, Math.round(patch.summarizedCount))
        : (existing.summarizedCount ?? 0);

    const next: SessionSummary = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
      workspacePath: patch.workspacePath !== undefined ? patch.workspacePath.trim() || existing.workspacePath : existing.workspacePath,
      supervisorAgentId: patch.supervisorAgentId !== undefined ? patch.supervisorAgentId : existing.supervisorAgentId,
      requirePlanApproval: patch.requirePlanApproval !== undefined ? patch.requirePlanApproval : existing.requirePlanApproval,
      planStatus: patch.planStatus !== undefined ? patch.planStatus : existing.planStatus,
      progress: patch.progress !== undefined ? Math.max(0, Math.min(100, Math.round(patch.progress))) : existing.progress,
      ...(nextRolling ? { rollingSummary: nextRolling } : {}),
      ...(nextSummarized > 0 ? { summarizedCount: nextSummarized } : {}),
      updatedAt: Date.now(),
    };

    const stmt = this.db.prepare(`
      UPDATE sessions
      SET title = ?, workspace_path = ?, supervisor_agent_id = ?,
          require_plan_approval = ?, plan_status = ?, progress = ?,
          rolling_summary = ?, summarized_count = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(
      next.title,
      next.workspacePath,
      next.supervisorAgentId,
      next.requirePlanApproval ? 1 : 0,
      next.planStatus,
      next.progress,
      nextRolling ?? '',
      nextSummarized,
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
    patch: Partial<Pick<ChatMessage, 'type' | 'content' | 'skillUsed' | 'planPayload' | 'linkedThreadId'>>
  ): ChatMessage | null {
    const existing = this.getMessageById(messageId);
    if (!existing) return null;

    const next: ChatMessage = {
      ...existing,
      type: patch.type !== undefined ? patch.type : existing.type,
      content: patch.content !== undefined ? patch.content : existing.content,
      skillUsed: patch.skillUsed !== undefined ? patch.skillUsed : existing.skillUsed,
      planPayload: patch.planPayload !== undefined ? patch.planPayload : existing.planPayload,
      linkedThreadId: patch.linkedThreadId !== undefined ? patch.linkedThreadId : existing.linkedThreadId,
    };

    const stmt = this.db.prepare(`
      UPDATE messages
      SET type = ?, content = ?, skill_used = ?, plan_payload_json = ?, linked_thread_id = ?
      WHERE id = ?
    `);
    stmt.run(
      next.type,
      next.content,
      next.skillUsed ?? null,
      next.planPayload ? JSON.stringify(next.planPayload) : null,
      next.linkedThreadId ?? null,
      messageId
    );
    return next;
  }

  deleteMessage(messageId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM messages WHERE id = ?');
    const result = stmt.run(messageId);
    return Number(result.changes) > 0;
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

  /**
   * 混合 FTS5 (trigram) + SQL LIKE 全量历史消息检索（支持时间区间与同工作区跨会话查询）
   */
  searchHistoryMessages(params: {
    sessionId?: string;
    workspacePath?: string;
    query: string;
    startTs?: number;
    endTs?: number;
    includeCrossSession?: boolean;
    limit?: number;
  }): Array<ChatMessage & { sessionTitle?: string; score: number }> {
    const rawQuery = (params.query || '').trim();
    const limit = Math.max(1, Math.min(30, Math.floor(params.limit ?? 10)));
    const includeCrossSession = params.includeCrossSession !== false;

    const cleanLower = rawQuery.toLowerCase();
    const tokenSet = new Set<string>();
    for (const m of cleanLower.match(/[a-z0-9_.-]{2,}/g) ?? []) tokenSet.add(m);
    for (const h of cleanLower.match(/[a-z0-9]+[\u4e00-\u9fa5]|[\u4e00-\u9fa5][a-z0-9]+/g) ?? []) {
      tokenSet.add(h);
      if (h === '大a' || h === 'a股') {
        tokenSet.add('a股');
        tokenSet.add('大a');
        tokenSet.add('股市');
      }
    }
    for (const run of cleanLower.match(/[\u4e00-\u9fa5]{2,}/g) ?? []) {
      if (run.length <= 8) tokenSet.add(run);
      for (let i = 0; i < run.length - 1; i += 1) {
        tokenSet.add(run.slice(i, i + 2));
      }
    }
    const tokens = Array.from(tokenSet).slice(0, 24);
    const hasTimeBound = params.startTs !== undefined || params.endTs !== undefined;
    if (tokens.length === 0 && !hasTimeBound) return [];

    // 1. 先利用 FTS5 trigram 索引快速定位 3+ 字符词命中 ID（不可用时自动跳过）
    const ftsHitIds = new Set<string>();
    const ftsTokens = tokens.filter((t) => t.length >= 3).slice(0, 10);
    if (ftsTokens.length > 0) {
      try {
        const ftsExpr = ftsTokens
          .map((t) => `"${t.replace(/"/g, '""')}"`)
          .join(' OR ');
        const ftsRows = this.db
          .prepare('SELECT message_id FROM messages_fts WHERE messages_fts MATCH ? LIMIT 200')
          .all(ftsExpr) as DbRow[];
        for (const row of ftsRows) {
          const mid = asString(row.message_id);
          if (mid) ftsHitIds.add(mid);
        }
      } catch {
        // 忽略 FTS5 降级到下方 LIKE / 内存评分
      }
    }

    // 2. 从会话作用域捞取候选记录并用 LIKE / 时间边界过滤，覆盖 2 字短词如 a股 / 股市 / 走势
    const whereParts: string[] = [
      "m.type IN ('USER_TEXT', 'EXECUTION_FEEDBACK', 'PLAN_APPROVAL_CARD')",
    ];
    const bindParams: Array<string | number> = [];

    if (includeCrossSession && params.workspacePath) {
      whereParts.push('s.workspace_path = ?');
      bindParams.push(params.workspacePath);
    } else if (params.sessionId) {
      whereParts.push('m.session_id = ?');
      bindParams.push(params.sessionId);
    }

    if (params.startTs !== undefined) {
      whereParts.push('m.timestamp >= ?');
      bindParams.push(params.startTs);
    }
    if (params.endTs !== undefined) {
      whereParts.push('m.timestamp <= ?');
      bindParams.push(params.endTs);
    }

    if (tokens.length > 0) {
      const orClauses: string[] = [];
      for (const tok of tokens.slice(0, 12)) {
        orClauses.push('lower(m.content) LIKE ?');
        bindParams.push(`%${tok}%`);
      }
      if (ftsHitIds.size > 0) {
        const ftsList = Array.from(ftsHitIds).slice(0, 80);
        orClauses.push(`m.id IN (${ftsList.map(() => '?').join(',')})`);
        bindParams.push(...ftsList);
      }
      whereParts.push(`(${orClauses.join(' OR ')})`);
    }

    const sql = `
      SELECT m.*, s.title AS session_title
      FROM messages m
      LEFT JOIN sessions s ON s.id = m.session_id
      WHERE ${whereParts.join(' AND ')}
      ORDER BY m.timestamp DESC
      LIMIT 120
    `;
    const rows = this.db.prepare(sql).all(...bindParams) as DbRow[];

    const scored = rows.map((row) => {
      const msg = this.mapMessageRow(row);
      const sessionTitle = asOptionalString(row.session_title);
      const lowerContent = msg.content.toLowerCase();
      let score = ftsHitIds.has(msg.id) ? 3 : 0;
      for (const tok of tokens) {
        if (lowerContent.includes(tok)) {
          score += tok.length >= 3 ? 3 : 2;
        }
      }
      if (params.sessionId && msg.sessionId === params.sessionId) {
        score += 2;
      }
      if (hasTimeBound) {
        score += 3;
      }
      return { ...msg, sessionTitle, score };
    });

    return scored
      .filter((item) => item.score > 0 || hasTimeBound)
      .sort((a, b) => b.score - a.score || b.timestamp - a.timestamp)
      .slice(0, limit);
  }

  /**
   * 按消息 ID 读取完整未截断原文及其前后邻近对话上下文
   */
  getMessageWithContext(
    messageId: string,
    neighborRadius = 2
  ): { target: ChatMessage; sessionTitle?: string; context: ChatMessage[] } | null {
    const targetRow = this.db
      .prepare(
        `
      SELECT m.*, s.title AS session_title
      FROM messages m
      LEFT JOIN sessions s ON s.id = m.session_id
      WHERE m.id = ?
    `
      )
      .get(messageId) as DbRow | undefined;
    if (!targetRow) return null;

    const target = this.mapMessageRow(targetRow);
    const sessionTitle = asOptionalString(targetRow.session_title);
    const sessionMessages = this.listMessagesBySession(target.sessionId).filter(
      (m) =>
        m.id === target.id ||
        m.type === 'USER_TEXT' ||
        m.type === 'EXECUTION_FEEDBACK' ||
        m.type === 'PLAN_APPROVAL_CARD'
    );
    const idx = sessionMessages.findIndex((m) => m.id === target.id);
    if (idx === -1) {
      return { target, sessionTitle, context: [target] };
    }
    const radius = Math.max(0, Math.min(6, Math.floor(neighborRadius)));
    const start = Math.max(0, idx - radius);
    const end = Math.min(sessionMessages.length, idx + radius + 1);
    return {
      target,
      sessionTitle,
      context: sessionMessages.slice(start, end),
    };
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
    const recentThreshold = Math.max(0, rows.length - 8);
    return rows.map((row, index) => {
      const mapped = this.mapThreadRow(row);
      if (
        index < recentThreshold &&
        (mapped.status === 'DONE' || mapped.status === 'FAILED') &&
        mapped.logSnapshot.length > MAX_OLD_THREAD_LOG_SNAPSHOT_CHARS
      ) {
        return {
          ...mapped,
          logSnapshot: mapped.logSnapshot.slice(-MAX_OLD_THREAD_LOG_SNAPSHOT_CHARS),
        };
      }
      return mapped;
    });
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
    const boundedLogSnapshot = trimLogTail(input.logSnapshot);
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
      boundedLogSnapshot,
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
      logSnapshot: boundedLogSnapshot,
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
      logSnapshot: trimLogTail(patch.logSnapshot ?? existing.logSnapshot),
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
      category: normalizeMemoryCategory(row.category),
      pinned: asNumber(row.pinned, 0) !== 0,
      updatedAt: asNumber(row.updated_at),
    };
  }

  getMemoryById(memoryId: string): ProjectMemory | null {
    const stmt = this.db.prepare('SELECT * FROM project_memories WHERE id = ?');
    const row = stmt.get(memoryId) as DbRow | undefined;
    return row ? this.mapMemoryRow(row) : null;
  }

  listMemoriesByWorkspace(workspacePath: string): ProjectMemory[] {
    const stmt = this.db.prepare(
      'SELECT * FROM project_memories WHERE workspace_path = ? ORDER BY pinned DESC, updated_at DESC'
    );
    const rows = stmt.all(workspacePath) as DbRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  listAllMemories(): ProjectMemory[] {
    const stmt = this.db.prepare(
      'SELECT * FROM project_memories ORDER BY pinned DESC, updated_at DESC'
    );
    const rows = stmt.all() as DbRow[];
    return rows.map((row) => this.mapMemoryRow(row));
  }

  addMemory(
    workspacePath: string,
    ruleSummary: string,
    options?: { category?: ProjectMemoryCategory; pinned?: boolean }
  ): ProjectMemory {
    const trimmed = ruleSummary.trim();
    const category = normalizeMemoryCategory(options?.category);
    const pinned = Boolean(options?.pinned);
    const now = Date.now();

    // 去重：避免同工作区写入高度雷同的重复记忆
    const incomingKey = normalizeMemoryKey(trimmed);
    if (incomingKey) {
      const recent = this.listMemoriesByWorkspace(workspacePath).slice(0, 12);
      const duplicate = recent.find((m) => normalizeMemoryKey(m.ruleSummary) === incomingKey);
      if (duplicate) {
        return this.upsertMemory({
          id: duplicate.id,
          workspacePath,
          ruleSummary: trimmed,
          category: options?.category ?? duplicate.category,
          pinned: options?.pinned ?? duplicate.pinned,
        });
      }
    }

    const id = `mem_${randomUUID().slice(0, 8)}`;
    const stmt = this.db.prepare(`
      INSERT INTO project_memories (id, workspace_path, rule_summary, category, pinned, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(id, workspacePath, trimmed, category, pinned ? 1 : 0, now);
    return {
      id,
      workspacePath,
      ruleSummary: trimmed,
      category,
      pinned,
      updatedAt: now,
    };
  }

  upsertMemory(req: UpsertMemoryRequest): ProjectMemory {
    const existing = req.id ? this.getMemoryById(req.id) : null;
    if (!existing) {
      return this.addMemory(req.workspacePath, req.ruleSummary, {
        category: req.category,
        pinned: req.pinned,
      });
    }

    const now = Date.now();
    const nextSummary = req.ruleSummary.trim() || existing.ruleSummary;
    const nextCategory = normalizeMemoryCategory(req.category ?? existing.category);
    const nextPinned = req.pinned !== undefined ? Boolean(req.pinned) : Boolean(existing.pinned);
    const stmt = this.db.prepare(`
      UPDATE project_memories
      SET rule_summary = ?, category = ?, pinned = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(nextSummary, nextCategory, nextPinned ? 1 : 0, now, existing.id);
    return {
      id: existing.id,
      workspacePath: existing.workspacePath,
      ruleSummary: nextSummary,
      category: nextCategory,
      pinned: nextPinned,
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
        workerTimeoutSeconds:
          typeof parsed.workerTimeoutSeconds === 'number' &&
          Number.isFinite(parsed.workerTimeoutSeconds)
            ? parsed.workerTimeoutSeconds <= 0
              ? 0
              : Math.max(30, Math.min(7200, Math.round(parsed.workerTimeoutSeconds)))
            : DEFAULT_MODEL_ROUTING_POLICY.workerTimeoutSeconds,
        supervisorSystemPrompt:
          typeof parsed.supervisorSystemPrompt === 'string' &&
          parsed.supervisorSystemPrompt.trim()
            ? parsed.supervisorSystemPrompt
            : DEFAULT_MODEL_ROUTING_POLICY.supervisorSystemPrompt,
        workerDispatchPreface:
          typeof parsed.workerDispatchPreface === 'string' &&
          parsed.workerDispatchPreface.trim()
            ? parsed.workerDispatchPreface
            : DEFAULT_MODEL_ROUTING_POLICY.workerDispatchPreface,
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
      ...(patch.workerTimeoutSeconds !== undefined && Number.isFinite(patch.workerTimeoutSeconds)
        ? {
            workerTimeoutSeconds:
              patch.workerTimeoutSeconds <= 0
                ? 0
                : Math.max(30, Math.min(7200, Math.round(patch.workerTimeoutSeconds))),
          }
        : {}),
      ...(patch.supervisorPreferredModel !== undefined
        ? { supervisorPreferredModel: patch.supervisorPreferredModel.trim() || undefined }
        : {}),
      ...(patch.supervisorSystemPrompt !== undefined
        ? {
            supervisorSystemPrompt:
              patch.supervisorSystemPrompt.trim().slice(0, 4000) ||
              DEFAULT_MODEL_ROUTING_POLICY.supervisorSystemPrompt,
          }
        : {}),
      ...(patch.workerDispatchPreface !== undefined
        ? {
            workerDispatchPreface:
              patch.workerDispatchPreface.trim().slice(0, 4000) ||
              DEFAULT_MODEL_ROUTING_POLICY.workerDispatchPreface,
          }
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

  // ============================================================================
  // Dispatch Transcripts (持久化主控派单对话记录 + 历史 thread_nodes 回填)
  // ============================================================================

  private mapDispatchTranscriptRow(row: DbRow): DispatchTranscriptItem {
    const rawStage = asOptionalString(row.route_stage);
    const routeStage: RouteStage | undefined =
      rawStage === 'supervisor-flagship' ||
      rawStage === 'worker-free' ||
      rawStage === 'worker-cheap' ||
      rawStage === 'worker-fallback' ||
      rawStage === 'worker-default'
        ? rawStage
        : undefined;

    return {
      id: asString(row.id),
      sessionId: asString(row.session_id),
      threadId: asString(row.thread_id),
      timestamp: asNumber(row.timestamp),
      supervisorId: asString(row.supervisor_id),
      supervisorName: asString(row.supervisor_name),
      workerAgentId: asString(row.worker_agent_id),
      workerAgentName: asString(row.worker_agent_name),
      modelId: asString(row.model_id),
      ...(routeStage ? { routeStage } : {}),
      taskTitle: asString(row.task_title),
      dispatchedPrompt: asString(row.dispatched_prompt),
      ...(asOptionalString(row.system_prompt) ? { systemPrompt: asString(row.system_prompt) } : {}),
      prerequisiteSkills: safeParseJson<string[]>(row.prerequisite_skills_json, []),
      isDirectMention: asNumber(row.is_direct_mention) === 1,
    };
  }

  private resolveSupervisorDisplayName(supervisorId: string): string {
    switch (supervisorId) {
      case 'claude':
        return 'Claude Code';
      case 'codex':
        return 'Codex CLI';
      case 'gemini':
        return 'Gemini CLI';
      case 'opencode':
        return 'OpenCode';
      case 'antigravity':
      case 'agy':
        return 'Antigravity CLI';
      case 'grok':
        return 'Grok CLI';
      default:
        return supervisorId || 'Claude Code';
    }
  }

  addDispatchTranscript(item: DispatchTranscriptItem): DispatchTranscriptItem {
    const trimmedPrompt =
      item.dispatchedPrompt.length > MAX_TRANSCRIPT_PROMPT_CHARS
        ? `${item.dispatchedPrompt.slice(0, MAX_TRANSCRIPT_PROMPT_CHARS)}\n...(truncated)`
        : item.dispatchedPrompt;
    const trimmedSystem =
      item.systemPrompt && item.systemPrompt.length > MAX_TRANSCRIPT_SYSTEM_CHARS
        ? `${item.systemPrompt.slice(0, MAX_TRANSCRIPT_SYSTEM_CHARS)}\n...(truncated)`
        : item.systemPrompt;

    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO dispatch_transcripts (
        id, session_id, thread_id, timestamp,
        supervisor_id, supervisor_name,
        worker_agent_id, worker_agent_name,
        model_id, route_stage, task_title,
        dispatched_prompt, system_prompt,
        prerequisite_skills_json, is_direct_mention
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
      )
      .run(
        item.id,
        item.sessionId,
        item.threadId,
        item.timestamp,
        item.supervisorId,
        item.supervisorName,
        item.workerAgentId,
        item.workerAgentName,
        item.modelId,
        item.routeStage ?? null,
        item.taskTitle,
        trimmedPrompt,
        trimmedSystem ?? null,
        JSON.stringify(item.prerequisiteSkills ?? []),
        item.isDirectMention ? 1 : 0
      );

    // 保留最近 50 条持久化派单记录，避免无限膨胀
    this.db
      .prepare(
        `
      DELETE FROM dispatch_transcripts
      WHERE id NOT IN (
        SELECT id FROM dispatch_transcripts ORDER BY timestamp DESC LIMIT ${MAX_DISPATCH_TRANSCRIPTS}
      )
    `
      )
      .run();

    return {
      ...item,
      dispatchedPrompt: trimmedPrompt,
      ...(trimmedSystem ? { systemPrompt: trimmedSystem } : {}),
      prerequisiteSkills: [...(item.prerequisiteSkills ?? [])],
    };
  }

  listDispatchTranscripts(limit = 30, sessionId?: string): DispatchTranscriptItem[] {
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    const trimmedSessionId = sessionId?.trim() || undefined;

    const persistedRows = trimmedSessionId
      ? (this.db
          .prepare(
            `
          SELECT * FROM dispatch_transcripts
          WHERE session_id = ?
          ORDER BY timestamp DESC
          LIMIT ?
        `
          )
          .all(trimmedSessionId, safeLimit) as DbRow[])
      : (this.db
          .prepare(
            `
          SELECT * FROM dispatch_transcripts
          ORDER BY timestamp DESC
          LIMIT ?
        `
          )
          .all(safeLimit) as DbRow[]);

    const persisted = persistedRows.map((row) => this.mapDispatchTranscriptRow(row));
    if (persisted.length >= safeLimit) {
      return persisted;
    }

    const seenThreadIds = new Set(persisted.map((item) => item.threadId));
    const legacyRows = trimmedSessionId
      ? (this.db
          .prepare(
            `
          SELECT
            t.id, t.session_id, t.agent_id, t.agent_name, t.title,
            t.execution_spec, t.receipt_json, t.log_snapshot, t.created_at,
            s.supervisor_agent_id
          FROM thread_nodes t
          LEFT JOIN sessions s ON s.id = t.session_id
          WHERE t.session_id = ?
          ORDER BY t.created_at DESC
          LIMIT ?
        `
          )
          .all(trimmedSessionId, safeLimit) as DbRow[])
      : (this.db
          .prepare(
            `
          SELECT
            t.id, t.session_id, t.agent_id, t.agent_name, t.title,
            t.execution_spec, t.receipt_json, t.log_snapshot, t.created_at,
            s.supervisor_agent_id
          FROM thread_nodes t
          LEFT JOIN sessions s ON s.id = t.session_id
          ORDER BY t.created_at DESC
          LIMIT ?
        `
          )
          .all(safeLimit) as DbRow[]);

    const backfilled: DispatchTranscriptItem[] = [];
    for (const row of legacyRows) {
      const threadId = asString(row.id);
      if (!threadId || seenThreadIds.has(threadId)) continue;

      const supervisorId = asString(row.supervisor_agent_id) || 'claude';
      const receipt = safeParseJson<{ testOutput?: string } | null>(row.receipt_json, null);
      const sourceText = `${receipt?.testOutput ?? ''}\n${asString(row.log_snapshot)}`;
      const modelMatch = sourceText.match(/模型:\s*([^\s·\r\n]+)/);
      const modelId = modelMatch?.[1]?.trim() || '历史派单记录';
      const dispatchedPrompt = asString(row.execution_spec).trim() || asString(row.title);

      backfilled.push({
        id: `legacy_${threadId}`,
        sessionId: asString(row.session_id),
        threadId,
        timestamp: asNumber(row.created_at),
        supervisorId,
        supervisorName: this.resolveSupervisorDisplayName(supervisorId),
        workerAgentId: asString(row.agent_id),
        workerAgentName: asString(row.agent_name),
        modelId,
        taskTitle: asString(row.title),
        dispatchedPrompt,
        prerequisiteSkills: [],
        isDirectMention: false,
      });
    }

    return [...persisted, ...backfilled]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, safeLimit);
  }

  clearDispatchTranscripts(sessionId?: string): number {
    const trimmedSessionId = sessionId?.trim() || undefined;
    const res = trimmedSessionId
      ? this.db.prepare('DELETE FROM dispatch_transcripts WHERE session_id = ?').run(trimmedSessionId)
      : this.db.prepare('DELETE FROM dispatch_transcripts').run();
    return Number(res.changes);
  }

  // ============================================================================
  // 3D 工作室 DIY 建模与灯光模式持久化
  // ============================================================================

  private static readonly OFFICE3D_DIY_CONFIG_KEY = 'office3d_diy_config';

  private sanitizeOffice3DDiyItems(raw: unknown): Office3DDiyItem[] {
    if (!Array.isArray(raw)) return [];
    const validShapes = new Set<Office3DDiyShape>([
      'box',
      'cylinder',
      'sphere',
      'cone',
      'torus',
      'pyramid',
      'server_rack',
      'big_screen',
      'cat_bed',
      'trophy',
      'floor_lamp',
      'glb',
    ]);
    const validMaterials = new Set<Office3DDiyMaterial>(['matte', 'metal', 'glass', 'neon']);
    const validAnimations = new Set<Office3DDiyAnimation>(['none', 'spin', 'float']);
    const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };

    const clean: Office3DDiyItem[] = [];
    for (const entry of raw.slice(0, 60)) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const shape = validShapes.has(obj.shape as Office3DDiyShape)
        ? (obj.shape as Office3DDiyShape)
        : 'box';
      const material = validMaterials.has(obj.material as Office3DDiyMaterial)
        ? (obj.material as Office3DDiyMaterial)
        : 'matte';
      const animation = validAnimations.has(obj.animation as Office3DDiyAnimation)
        ? (obj.animation as Office3DDiyAnimation)
        : 'none';
      const id =
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 48)
          : `diy_${randomUUID().slice(0, 8)}`;
      const name =
        typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim().slice(0, 48)
          : shape;
      const color =
        typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color.trim())
          ? obj.color.trim()
          : '#38bdf8';

      clean.push({
        id,
        name,
        shape,
        x: clampNum(obj.x, 0.2, 15.8, 8),
        y: clampNum(obj.y, 0, 4, 0),
        z: clampNum(obj.z, 0.2, 11.8, 6),
        sx: clampNum(obj.sx, 0.2, 5, 1),
        sy: clampNum(obj.sy, 0.2, 5, 1),
        sz: clampNum(obj.sz, 0.2, 5, 1),
        rotationY: clampNum(obj.rotationY, -360, 360, 0),
        color,
        material,
        animation,
        ...(typeof obj.glbUrl === 'string' && obj.glbUrl.trim()
          ? { glbUrl: obj.glbUrl.trim().slice(0, 500) }
          : {}),
        visible: obj.visible !== false,
      });
    }
    return clean;
  }

  getOffice3DDiyConfig(): Office3DDiyConfig {
    try {
      const stmt = this.db.prepare('SELECT value_json, updated_at FROM app_settings WHERE key = ?');
      const row = stmt.get(KernelRepository.OFFICE3D_DIY_CONFIG_KEY) as DbRow | undefined;
      if (!row) {
        return { ...DEFAULT_OFFICE3D_DIY_CONFIG, items: [] };
      }
      const parsed = safeParseJson<Partial<Office3DDiyConfig>>(row.value_json, {});
      const lightingMode: Office3DLightingMode =
        parsed.lightingMode === 'on' || parsed.lightingMode === 'off' ? parsed.lightingMode : 'auto';
      const avatarGlbUrl =
        typeof parsed.avatarGlbUrl === 'string' && parsed.avatarGlbUrl.trim()
          ? parsed.avatarGlbUrl.trim().slice(0, 500)
          : undefined;
      return {
        lightingMode,
        items: this.sanitizeOffice3DDiyItems(parsed.items),
        ...(avatarGlbUrl ? { avatarGlbUrl } : {}),
        updatedAt: asNumber(row.updated_at),
      };
    } catch {
      return { ...DEFAULT_OFFICE3D_DIY_CONFIG, items: [] };
    }
  }

  saveOffice3DDiyConfig(input: Partial<Office3DDiyConfig>): Office3DDiyConfig {
    const current = this.getOffice3DDiyConfig();
    const lightingMode: Office3DLightingMode =
      input.lightingMode === 'auto' || input.lightingMode === 'on' || input.lightingMode === 'off'
        ? input.lightingMode
        : current.lightingMode;
    const items =
      input.items !== undefined ? this.sanitizeOffice3DDiyItems(input.items) : current.items;
    const avatarGlbUrl =
      input.avatarGlbUrl !== undefined
        ? typeof input.avatarGlbUrl === 'string' && input.avatarGlbUrl.trim()
          ? input.avatarGlbUrl.trim().slice(0, 500)
          : undefined
        : current.avatarGlbUrl;
    const now = Date.now();
    const next: Office3DDiyConfig = {
      lightingMode,
      items,
      ...(avatarGlbUrl ? { avatarGlbUrl } : {}),
      updatedAt: now,
    };

    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
    `
      )
      .run(KernelRepository.OFFICE3D_DIY_CONFIG_KEY, JSON.stringify(next), now);

    return next;
  }
}
