import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  assessTaskComplexity,
  getRouteStageMeta,
  getThinkingLevelMeta,
  selectBestSupervisorCandidate,
  selectWorkerRouteCandidate,
  type AgentInfo,
  type Attachment,
  type ChatMessage,
  type ComplexityAssessment,
  type ExecutionReceipt,
  type FileDiffEntry,
  type InterveneThreadRequest,
  type ModelRouteDecision,
  type ModelRoutingPolicy,
  type PlanApproveRequest,
  type PlanCancelRequest,
  type PlanPayload,
  type PlanReviseRequest,
  type ProjectMemory,
  type ProposedTask,
  type SendMessageRequest,
  type SkillItem,
  type ThinkingLevel,
  type ThinkingMode,
  type ThreadNode,
  type WsServerEvent,
} from '@agent-office/shared';
import type { KernelRepository } from '../db/repository.js';
import type {
  DispatchWorkerToolInput,
  InspectVerifyToolInput,
  MatchSkillToolInput,
  ProposePlanToolInput,
  SupervisorToolHandlers,
} from '../mcp/mcp-server.js';
import type { ProviderRouter } from '../providers/provider-router.js';
import type { PtyManager } from '../pty/pty-manager.js';
import { WorktreeManager, type WorktreeContext } from '../pty/worktree-manager.js';
import type { CliScanner } from '../scanner/cli-scanner.js';
import { estimateTokenCount, type ModelQuotaTracker } from '../scanner/model-quota-tracker.js';
import type { UploadManager } from '../uploads/upload-manager.js';
import type { SkillManager } from './skill-manager.js';

const execFileAsync = promisify(execFile);

interface ThreadRuntimeState {
  threadId: string;
  sessionId: string;
  agentId: string;
  worktreeCtx?: WorktreeContext;
  abortController: AbortController;
  abortedByUser: boolean;
  paused: boolean;
  startedAt: number;
  exitCode: number | null;
  logBuffer: string;
}

interface RunBatchState {
  runId: string;
  sessionId: string;
  userGoal: string;
  threadIds: string[];
  feedbackEmitted: boolean;
  startedAt: number;
}

const ACTIVE_THREAD_STATUSES = new Set([
  'PENDING',
  'DISPATCHING',
  'RUNNING',
  'REVIEWING',
  'REWORKING',
]);

/** 剥离 ANSI 控制符并提取干净可读的执行结果文本摘要 */
function extractCleanOutputExcerpt(rawLogs: string, maxChars = 900): string {
  const clean = (rawLogs || '')
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = clean.split('\n');
  const filtered: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (
      trimmed.startsWith('[AgentOffice] 启动执行成员:') ||
      trimmed.startsWith('工作目录:') ||
      trimmed.startsWith('尝试轮次:') ||
      trimmed.startsWith('$ ') ||
      trimmed.startsWith('[进程退出 code=') ||
      trimmed.startsWith('[超时保护]')
    ) {
      continue;
    }
    filtered.push(line);
  }

  const normalized = filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) return '';
  if (normalized.length <= maxChars) return normalized;
  return `…\n${normalized.slice(-maxChars).trimStart()}`;
}

/** 从清洗后的输出中提取最多 2 句自然语言结论（过滤命令行、路径和系统噪音） */
function extractNaturalBriefConclusion(rawLogs: string): string {
  const clean = extractCleanOutputExcerpt(rawLogs, 800);
  if (!clean) return '';
  const candidates = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l.length >= 6 &&
        !l.startsWith('$') &&
        !l.startsWith('>') &&
        !l.startsWith('/') &&
        !l.startsWith('{') &&
        !l.startsWith('}') &&
        !l.startsWith('[') &&
        !/^(workdir|model|provider|approval|sandbox|reasoning|session id):/i.test(l) &&
        !/^\s*(at\s+|Traceback|Error:|npm\s+ERR)/i.test(l)
    );
  if (candidates.length === 0) return '';
  return candidates.slice(0, 2).join(' ').slice(0, 220);
}

/**
 * 识别不可重试的环境/配置致命错误，避免无意义返工 3 次刷屏
 */
function isNonRetryableEnvFailure(
  exitCode: number,
  logs: string,
  durationMs: number
): string | null {
  const clean = (logs || '').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
  const lower = clean.toLowerCase();

  if (clean.includes('[CLI 未安装]')) {
    return '目标 CLI 工具尚未安装';
  }
  if (clean.includes('[配置缺失]')) {
    return '缺少有效 API Key 或服务商配置';
  }
  if (lower.includes('database is not empty')) {
    return 'OpenCode 本地数据库状态异常 (Database is not empty)';
  }
  if (lower.includes('command not found') || lower.includes('enoent')) {
    return '找不到目标可执行命令或工作目录';
  }
  if (lower.includes('eacces') || lower.includes('permission denied')) {
    return '系统权限不足 (Permission Denied)';
  }
  if (
    lower.includes('invalid api key') ||
    lower.includes('authentication failed') ||
    lower.includes('unauthorized')
  ) {
    return '模型 API 鉴权失败，请检查配置凭据';
  }
  if (
    exitCode !== 0 &&
    durationMs < 3000 &&
    (lower.includes('unexpected error') || /\berror:\s+/i.test(clean))
  ) {
    const errLine = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /error/i.test(l) && !l.startsWith('尝试轮次') && !l.startsWith('$ '));
    return errLine ? errLine.slice(0, 120) : `进程启动后快速异常退出 (code=${exitCode})`;
  }
  return null;
}

/** 判断是否需要拆分为主实现 + 验证核验双任务 */
function shouldSplitVerificationTask(
  userGoal: string,
  attachments: Attachment[],
  extractedFiles: string[]
): boolean {
  if (attachments.length > 0 || extractedFiles.length > 0) return true;
  const trimmed = userGoal.trim();
  if (trimmed.length < 28) return false;
  return /(重构|实现|开发|新增|修复|测试|迁移|架构|组件|接口|页面|对接|构建|优化|spec|refactor|implement|build|fix|test)/i.test(
    trimmed
  );
}

/**
 * 根据目标 CLI 类型、思考强度档位与可选模型覆盖构造纯净无 MCP 的执行参数
 */
export function buildPurifiedCliArgs(
  agentId: string,
  prompt: string,
  executionDir: string,
  thinkingLevel: ThinkingLevel = 'medium',
  modelOverride?: string
): { args: string[]; envPatch: Record<string, string | undefined> } {
  const model = modelOverride?.trim();
  if (agentId === 'claude') {
    const args = ['-p', prompt, '--effort', thinkingLevel, '--dangerously-skip-permissions'];
    if (model) {
      args.push('--model', model);
    }
    return {
      args,
      envPatch: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    };
  }
  if (agentId === 'codex') {
    const args = [
      'exec',
      '-c',
      `model_reasoning_effort=${thinkingLevel}`,
      '--dangerously-bypass-approvals-and-sandbox',
      '--skip-git-repo-check',
      '--cd',
      executionDir,
    ];
    if (model) {
      args.push('-m', model);
    }
    args.push(prompt);
    return {
      args,
      envPatch: {},
    };
  }
  if (agentId === 'opencode') {
    const args = ['run'];
    if (model) {
      args.push('-m', model);
    }
    args.push(prompt);
    return {
      args,
      envPatch: {},
    };
  }
  if (agentId === 'aider') {
    const args = ['--yes', '--no-auto-commits'];
    if (model) {
      args.push('--model', model);
    }
    args.push('--message', prompt);
    return {
      args,
      envPatch: {},
    };
  }
  return {
    args: [prompt],
    envPatch: {},
  };
}

interface PlanDraftResult {
  planMarkdown: string;
  proposedTasks: ProposedTask[];
}

export interface OrchestratorDeps {
  repo: KernelRepository;
  uploadManager: UploadManager;
  scanner: CliScanner;
  quotaTracker?: ModelQuotaTracker;
  ptyManager: PtyManager;
  worktreeManager: WorktreeManager;
  providerRouter: ProviderRouter;
  skillManager: SkillManager;
  broadcast: (event: WsServerEvent) => void;
  getSupervisorMcpConfigPath: () => string | undefined;
}

/**
 * 核心智能体编排与调度引擎：负责 Skill 匹配、两阶段方案审批门禁、并发派发与 Diff 验收闭环
 */
export class Orchestrator implements SupervisorToolHandlers {
  private readonly activeThreads = new Map<string, ThreadRuntimeState>();
  private readonly sessionAttachmentsCache = new Map<string, Attachment[]>();
  private readonly approvedPlanIds = new Set<string>();
  private readonly runBatches = new Map<string, RunBatchState>();
  private readonly threadRunIdMap = new Map<string, string>();
  private readonly sessionLastGoal = new Map<string, string>();
  private readonly threadThinkingMap = new Map<string, ComplexityAssessment>();
  private readonly planThinkingMap = new Map<string, ComplexityAssessment>();
  private readonly sessionLastThinking = new Map<string, ComplexityAssessment>();
  private readonly threadRouteMap = new Map<string, ModelRouteDecision>();
  private readonly threadUsageMap = new Map<
    string,
    { usedTokens: number; promptTokens: number; completionTokens: number }
  >();
  private readonly exhaustedRouteKeys = new Map<string, { reason: string; until: number }>();

  constructor(private readonly deps: OrchestratorDeps) {}

  private markRouteExhausted(route: ModelRouteDecision, reason: string): void {
    const until = Date.now() + 10 * 60_000;
    const primaryKey = `${route.targetKind}:${route.agentId}:${route.modelId}`;
    this.exhaustedRouteKeys.set(primaryKey, { reason, until });
    if (route.providerId) {
      this.exhaustedRouteKeys.set(`api:provider_${route.providerId}:${route.modelId}`, {
        reason,
        until,
      });
    }
  }

  private getActiveExhaustedKeys(): Set<string> {
    const now = Date.now();
    const active = new Set<string>();
    for (const [key, item] of this.exhaustedRouteKeys.entries()) {
      if (item.until <= now) {
        this.exhaustedRouteKeys.delete(key);
      } else {
        active.add(key);
      }
    }
    return active;
  }

  private resolveAgentForRoute(
    route: ModelRouteDecision,
    supervisorId: string
  ): AgentInfo {
    const existing = this.findAgentByIdOrName(route.agentId, supervisorId);
    if (existing) {
      return {
        ...existing,
        kind: route.targetKind,
        providerId: route.providerId ?? existing.providerId,
        modelId: route.modelId,
        installed: route.targetKind === 'api' ? true : existing.installed,
      };
    }

    if (route.targetKind === 'api' && route.providerId) {
      return {
        id: route.agentId,
        name: route.agentId,
        displayName: route.agentName,
        kind: 'api',
        installed: true,
        providerId: route.providerId,
        modelId: route.modelId,
        status: 'IDLE',
        isSupervisor: false,
        progress: 0,
        roleTag: 'API 成本路由成员',
      };
    }

    return {
      id: route.agentId,
      name: route.agentId,
      displayName: route.agentName,
      kind: route.targetKind,
      installed: false,
      providerId: route.providerId,
      modelId: route.modelId,
      status: 'OFFLINE',
      isSupervisor: false,
      progress: 0,
    };
  }

  private emit(event: WsServerEvent): void {
    if (event.type === 'THREAD_UPDATED') {
      const runId = event.thread.runId ?? this.threadRunIdMap.get(event.thread.id);
      const thinking = this.threadThinkingMap.get(event.thread.id);
      const route = this.threadRouteMap.get(event.thread.id);
      const usage = this.threadUsageMap.get(event.thread.id);
      const quota = this.deps.quotaTracker?.getAgentQuota(event.thread.agentId);
      const modelId =
        route?.modelId ??
        event.thread.modelId ??
        quota?.modelId ??
        this.deps.quotaTracker?.getAgentModelId(event.thread.agentId);
      if (runId || quota || modelId || thinking || route || usage) {
        this.deps.broadcast({
          type: 'THREAD_UPDATED',
          thread: {
            ...event.thread,
            ...(runId ? { runId } : {}),
            ...(modelId ? { modelId } : {}),
            ...(quota ? { quota } : {}),
            ...(usage
              ? {
                  usedTokens: usage.usedTokens,
                  promptTokens: usage.promptTokens,
                  completionTokens: usage.completionTokens,
                }
              : {}),
            ...(thinking
              ? {
                  thinkingLevel: thinking.level,
                  complexityScore: thinking.score,
                  thinkingReason: `${thinking.label} (${thinking.score}/100) · ${thinking.reasons.join('；')}`,
                }
              : {}),
            ...(route
              ? {
                  routeStage: route.stage,
                  routeTier: route.tier,
                  routeReason: route.reason,
                  fallbackTrail: route.fallbackTrail,
                }
              : {}),
          },
        });
        return;
      }
    }
    this.deps.broadcast(event);
  }

  /**
   * 获取当前聚合后的完整智能体列表
   */
  getAgents(supervisorAgentId: string): AgentInfo[] {
    const baseAgents = this.deps.scanner.buildAgentsList({
      cliStore: this.deps.scanner.getCachedCliStore(),
      customAgents: this.deps.repo.listCustomAgents(),
      providers: this.deps.repo.listProviders(true),
      supervisorAgentId,
    });
    const cliOverrides = this.deps.repo.getCliModelOverrides();
    if (Object.keys(cliOverrides).length === 0) {
      return baseAgents;
    }
    return baseAgents.map((agent) => {
      if (agent.kind !== 'cli') return agent;
      const overrideModel = cliOverrides[agent.id]?.trim();
      if (!overrideModel) return agent;
      return {
        ...agent,
        modelId: overrideModel,
        ...(agent.quota
          ? {
              quota: {
                ...agent.quota,
                modelId: overrideModel,
              },
            }
          : {}),
      };
    });
  }

  private broadcastAgentsUpdated(sessionId?: string): void {
    const session = sessionId
      ? this.deps.repo.getSessionById(sessionId)
      : this.deps.repo.listSessions()[0] ?? null;
    const supervisorId = session?.supervisorAgentId ?? 'claude';
    const agents = this.getAgents(supervisorId);
    this.emit({
      type: 'AGENTS_UPDATED',
      agents,
      cliStore: this.deps.scanner.getCachedCliStore(),
    });
  }

  // ============================================================================
  // MCP 统一工具实现 (4 个核心指挥棒工具)
  // ============================================================================

  async matchAndLoadSkill(input: MatchSkillToolInput): Promise<SkillItem | null> {
    return this.deps.skillManager.matchAndLoadSkill(
      input.taskDescription,
      input.explicitSkillName
    );
  }

  async proposeExecutionPlan(input: ProposePlanToolInput): Promise<PlanPayload> {
    const session = this.deps.repo.getSessionById(input.sessionId);
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    const existingApprovalMessages = this.deps.repo
      .listMessagesBySession(input.sessionId)
      .filter((m) => m.type === 'PLAN_APPROVAL_CARD');

    const revisionCount = existingApprovalMessages.length;
    const previousFeedback =
      existingApprovalMessages[existingApprovalMessages.length - 1]?.planPayload
        ?.feedbackHistory ?? [];

    const planPayload: PlanPayload = {
      planId: `plan_${randomUUID().slice(0, 8)}`,
      status: session.requirePlanApproval ? 'PENDING' : 'APPROVED',
      skillName: input.skillName,
      planMarkdown: input.planMarkdown,
      proposedTasks: input.proposedTasks,
      revisionCount,
      feedbackHistory: previousFeedback,
      ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
      ...(input.thinkingMode ? { thinkingMode: input.thinkingMode } : {}),
      ...(input.complexityScore !== undefined ? { complexityScore: input.complexityScore } : {}),
      ...(input.thinkingReason ? { thinkingReason: input.thinkingReason } : {}),
      ...(input.routingDecision ? { routingDecision: input.routingDecision } : {}),
      ...(input.workerRoutePreview ? { workerRoutePreview: input.workerRoutePreview } : {}),
    };
    if (input.thinkingLevel) {
      const meta = getThinkingLevelMeta(input.thinkingLevel);
      this.planThinkingMap.set(planPayload.planId, {
        mode: input.thinkingMode ?? 'auto',
        level: input.thinkingLevel,
        score: input.complexityScore ?? 50,
        label: meta.label,
        shortLabel: meta.shortLabel,
        reasons: input.thinkingReason ? [input.thinkingReason] : [meta.description],
      });
    }

    const supervisor = this.findAgentByIdOrName(session.supervisorAgentId, session.supervisorAgentId);
    const msg = this.deps.repo.addMessage({
      sessionId: input.sessionId,
      senderId: session.supervisorAgentId,
      senderName: supervisor?.displayName ?? session.supervisorAgentId,
      type: session.requirePlanApproval ? 'PLAN_APPROVAL_CARD' : 'SUPERVISOR_PLAN',
      content: input.planMarkdown,
      attachments: [],
      skillUsed: input.skillName,
      planPayload,
    });
    this.emit({ type: 'MESSAGE_ADDED', message: msg });

    if (session.requirePlanApproval) {
      const updatedSession = this.deps.repo.updateSession(input.sessionId, {
        planStatus: 'AWAITING_PLAN_APPROVAL',
      });
      this.deps.scanner.setAgentRuntimeOverlay(session.supervisorAgentId, {
        status: 'AWAITING_PLAN_APPROVAL',
        progress: 25,
        currentTaskTitle: '等待方案确认',
      });
      if (updatedSession) {
        this.emit({ type: 'SESSION_UPDATED', session: updatedSession });
      }
      this.broadcastAgentsUpdated(input.sessionId);
    }

    return planPayload;
  }

  async dispatchWorker(
    input: DispatchWorkerToolInput,
    batchContext?: {
      runId: string;
      assessment?: ComplexityAssessment;
      routeDecision?: ModelRouteDecision;
      respectAgentId?: boolean;
    }
  ): Promise<ThreadNode> {
    const session = this.deps.repo.getSessionById(input.sessionId);
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }

    const policy: ModelRoutingPolicy = this.deps.repo.getModelRoutingPolicy();
    const providers = this.deps.repo.listProviders(true);
    const availableAgents = this.getAgents(session.supervisorAgentId);

    let routeDecision: ModelRouteDecision | undefined = batchContext?.routeDecision;
    if (!routeDecision) {
      if (batchContext?.respectAgentId) {
        const directAgent = this.findAgentByIdOrName(input.agentId, session.supervisorAgentId);
        const directModel =
          directAgent?.quota?.modelId ?? directAgent?.modelId ?? 'default-model';
        routeDecision = {
          stage: 'worker-default',
          tier: 'standard',
          targetKind: directAgent?.kind ?? 'cli',
          agentId: directAgent?.id ?? input.agentId,
          agentName: directAgent?.displayName ?? input.agentId,
          providerId: directAgent?.providerId,
          modelId: directModel,
          fallbackTrail: ['@点名直通指定执行成员'],
          reason: `直通指定成员 ${directAgent?.displayName ?? input.agentId}`,
        };
      } else {
        routeDecision = selectWorkerRouteCandidate({
          supervisorAgentId: session.supervisorAgentId,
          agents: availableAgents,
          providers,
          policy,
          preferredAgentId: input.agentId,
          exhaustedKeys: this.getActiveExhaustedKeys(),
        });
      }
    }

    const targetAgent = this.resolveAgentForRoute(routeDecision, session.supervisorAgentId);

    // 幂等防重：同会话、同 Agent、同任务标题且仍在运行中时，直接复用已有线程而不重复拉起
    const duplicate = this.deps.repo
      .listThreadsBySession(input.sessionId)
      .find(
        (t) =>
          t.agentId === targetAgent.id &&
          t.title === input.taskTitle &&
          ACTIVE_THREAD_STATUSES.has(t.status)
      );
    if (duplicate) {
      return duplicate;
    }

    const attachments = this.sessionAttachmentsCache.get(input.sessionId) ?? [];

    const runId = batchContext?.runId ?? `run_${randomUUID().slice(0, 8)}`;
    if (!this.runBatches.has(runId)) {
      this.runBatches.set(runId, {
        runId,
        sessionId: input.sessionId,
        userGoal: this.sessionLastGoal.get(input.sessionId) ?? input.taskTitle,
        threadIds: [],
        feedbackEmitted: false,
        startedAt: Date.now(),
      });
    }

    const created = this.deps.repo.createThread({
      sessionId: input.sessionId,
      agentId: targetAgent.id,
      agentName: targetAgent.displayName,
      title: input.taskTitle,
      status: 'DISPATCHING',
      progress: 5,
      executionSpec: input.executionSpec,
      targetFiles: input.targetFiles,
      attachments,
      latestLine: `正在为 ${targetAgent.displayName} (${routeDecision.modelId}) 分配隔离工作区...`,
      logSnapshot: '',
      attempt: 1,
      maxAttempts: 3,
    });

    const resolvedAssessment =
      batchContext?.assessment ??
      this.sessionLastThinking.get(input.sessionId) ??
      assessTaskComplexity({
        text: `${input.taskTitle}\n${input.executionSpec}`,
        attachmentCount: attachments.length,
        attachmentTotalBytes: attachments.reduce((sum, a) => sum + a.size, 0),
        targetFilesCount: input.targetFiles?.length ?? 0,
      });
    this.threadThinkingMap.set(created.id, resolvedAssessment);
    this.threadRouteMap.set(created.id, routeDecision);
    this.deps.quotaTracker?.setAgentThinkingLevel(
      targetAgent.id,
      resolvedAssessment.level,
      routeDecision.modelId !== 'default-model' ? routeDecision.modelId : undefined
    );

    this.threadRunIdMap.set(created.id, runId);
    const batch = this.runBatches.get(runId);
    if (batch && !batch.threadIds.includes(created.id)) {
      batch.threadIds.push(created.id);
    }

    const thread: ThreadNode = {
      ...created,
      runId,
      modelId: routeDecision.modelId,
      thinkingLevel: resolvedAssessment.level,
      complexityScore: resolvedAssessment.score,
      thinkingReason: `${resolvedAssessment.label} (${resolvedAssessment.score}/100) · ${resolvedAssessment.reasons.join('；')}`,
      routeStage: routeDecision.stage,
      routeTier: routeDecision.tier,
      routeReason: routeDecision.reason,
      fallbackTrail: routeDecision.fallbackTrail,
    };

    this.emit({ type: 'THREAD_UPDATED', thread });

    const stageMeta = getRouteStageMeta(routeDecision.stage);
    const cardMsg = this.deps.repo.addMessage({
      sessionId: input.sessionId,
      senderId: targetAgent.id,
      senderName: targetAgent.displayName,
      type: 'THREAD_CARD',
      content: `${targetAgent.displayName} [${stageMeta.label} · ${routeDecision.modelId}] 已接单：${input.taskTitle}`,
      attachments: [],
      linkedThreadId: thread.id,
    });
    this.emit({ type: 'MESSAGE_ADDED', message: cardMsg });

    // 异步执行，不阻塞批量派发调用
    void this.runThreadLifecycle(thread.id, targetAgent, session.workspacePath, routeDecision, 0);
    return thread;
  }

  async inspectAndVerify(input: InspectVerifyToolInput): Promise<ExecutionReceipt> {
    const thread = this.deps.repo.getThreadById(input.threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${input.threadId}`);
    }
    const runtime = this.activeThreads.get(input.threadId);
    const startedAt = runtime?.startedAt ?? thread.createdAt;
    const durationMs = Math.max(100, Date.now() - startedAt);

    let files: FileDiffEntry[] = [];
    if (runtime?.worktreeCtx) {
      files = await this.deps.worktreeManager.collectDiff(runtime.worktreeCtx);
    }

    const additions = files.reduce((acc, f) => acc + f.additions, 0);
    const deletions = files.reduce((acc, f) => acc + f.deletions, 0);

    const isAborted = runtime?.abortedByUser ?? false;
    const exitCode = runtime?.exitCode ?? 0;
    const logs = runtime?.logBuffer ?? thread.logSnapshot;
    const outputExcerpt = extractCleanOutputExcerpt(logs);
    const hasFatalError =
      isAborted ||
      (exitCode !== 0 &&
        files.length === 0 &&
        !logs.includes('[AgentOffice 执行完成]'));

    const envFailureReason = !isAborted
      ? isNonRetryableEnvFailure(exitCode, logs, durationMs)
      : null;

    if (hasFatalError && envFailureReason) {
      if (runtime?.worktreeCtx) {
        await this.deps.worktreeManager.cleanupWorktree(runtime.worktreeCtx);
      }
      return {
        status: 'FAILED',
        durationMs,
        filesChanged: files.length,
        additions,
        deletions,
        summary: `执行失败：${envFailureReason}（已快速熔断）`,
        outputExcerpt,
        testOutput: logs.slice(-1500),
        files,
        verifiedAt: Date.now(),
      };
    }

    if (hasFatalError && !isAborted && thread.attempt < thread.maxAttempts) {
      const reason = this.buildReworkReason(exitCode, logs);
      const receipt: ExecutionReceipt = {
        status: 'NEEDS_REWORK',
        durationMs,
        filesChanged: files.length,
        additions,
        deletions,
        summary: `第 ${thread.attempt} 次执行未通过验收：${reason}`,
        outputExcerpt,
        testOutput: logs.slice(-1500),
        files,
        verifiedAt: Date.now(),
      };
      return receipt;
    }

    if (hasFatalError) {
      if (runtime?.worktreeCtx) {
        await this.deps.worktreeManager.cleanupWorktree(runtime.worktreeCtx);
      }
      return {
        status: 'FAILED',
        durationMs,
        filesChanged: files.length,
        additions,
        deletions,
        summary: isAborted
          ? '任务已被用户手动终止'
          : `执行失败（已尝试 ${thread.attempt}/${thread.maxAttempts} 次）`,
        outputExcerpt,
        testOutput: logs.slice(-1500),
        files,
        verifiedAt: Date.now(),
      };
    }

    let mergeNote: string | undefined;
    if (runtime?.worktreeCtx) {
      const finalizeRes = await this.deps.worktreeManager.finalizeAndCleanup(runtime.worktreeCtx);
      mergeNote = finalizeRes.note;
    }

    const timedOut = logs.includes('[超时保护]');
    const summaryParts = [
      files.length > 0
        ? `已落地 ${files.length} 个文件变更 (+${additions} / -${deletions})`
        : timedOut
          ? '已输出阶段性结果（触发 90s 超时保护收尾）'
          : '已完成规范校验与执行输出',
    ];
    if (mergeNote) summaryParts.push(mergeNote);

    return {
      status: 'PASSED',
      durationMs,
      filesChanged: files.length,
      additions,
      deletions,
      summary: summaryParts.join(' · '),
      outputExcerpt,
      testOutput: logs.slice(-1500),
      files,
      verifiedAt: Date.now(),
    };
  }

  // ============================================================================
  // 用户消息入口 & 两阶段审批操作
  // ============================================================================

  async handleUserMessage(
    sessionId: string,
    req: SendMessageRequest
  ): Promise<ChatMessage> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const attachments = this.deps.repo.getAttachmentsByIds(req.attachmentIds ?? []);
    if (attachments.length > 0) {
      this.sessionAttachmentsCache.set(sessionId, attachments);
    }

    const parsed = this.parseUserDirective(req, session.supervisorAgentId);

    const userMsg = this.deps.repo.addMessage({
      sessionId,
      senderId: 'user',
      senderName: '指挥官',
      type: 'USER_TEXT',
      content: req.content,
      attachments,
      skillUsed: parsed.explicitSkillName,
    });
    this.emit({ type: 'MESSAGE_ADDED', message: userMsg });

    // 异步进入调度流程
    void this.orchestrateUserDirective(sessionId, parsed, attachments).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'ERROR', message: msg, sessionId });
    });

    return userMsg;
  }

  private parseUserDirective(
    req: SendMessageRequest,
    supervisorAgentId: string
  ): {
    cleanContent: string;
    targetAgentId?: string;
    explicitSkillName?: string;
    thinkingMode: ThinkingMode;
  } {
    let text = req.content.trim();
    let explicitSkillName = req.skillName?.trim();
    let targetAgentId = req.targetAgentId?.trim();
    const thinkingMode: ThinkingMode = req.thinkingMode ?? 'auto';

    // 提取 /skill:技能名
    const skillMatch = text.match(/\/skill:([a-zA-Z0-9._\-\u4e00-\u9fa5]+)/i);
    if (skillMatch) {
      if (!explicitSkillName) {
        explicitSkillName = skillMatch[1];
      }
      text = text.replace(skillMatch[0], '').trim();
    }

    // 若未显式传入 targetAgentId，尝试解析 @Agent 名称
    if (!targetAgentId) {
      const atMatches = Array.from(text.matchAll(/@([a-zA-Z0-9._\-\u4e00-\u9fa5]+)/g));
      const allAgents = this.getAgents(supervisorAgentId);
      for (const match of atMatches) {
        const token = match[1].toLowerCase();
        const found = allAgents.find(
          (a) =>
            a.id.toLowerCase() === token ||
            a.name.toLowerCase() === token ||
            a.displayName.toLowerCase().replace(/\s+/g, '') === token
        );
        if (found) {
          targetAgentId = found.id;
          text = text.replace(match[0], '').trim();
          break;
        }
      }
    }

    return {
      cleanContent: text || req.content.trim(),
      targetAgentId,
      explicitSkillName,
      thinkingMode,
    };
  }

  private async orchestrateUserDirective(
    sessionId: string,
    parsed: {
      cleanContent: string;
      targetAgentId?: string;
      explicitSkillName?: string;
      thinkingMode: ThinkingMode;
    },
    attachments: Attachment[]
  ): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) return;

    this.sessionLastGoal.set(sessionId, parsed.cleanContent);
    const attachmentTotalBytes = attachments.reduce((sum, a) => sum + a.size, 0);
    const targetFilesFromText = this.extractFilePathsFromText(parsed.cleanContent);
    const initialAssessment = assessTaskComplexity({
      text: parsed.cleanContent,
      attachmentCount: attachments.length,
      attachmentTotalBytes,
      targetFilesCount: targetFilesFromText.length,
      skillName: parsed.explicitSkillName,
      mode: parsed.thinkingMode,
    });
    this.sessionLastThinking.set(sessionId, initialAssessment);

    // 1. @ 点名直通车：跳过主控规划，直接拉起目标 Agent
    if (parsed.targetAgentId) {
      this.deps.quotaTracker?.setAgentThinkingLevel(
        parsed.targetAgentId,
        initialAssessment.level
      );
      this.broadcastAgentsUpdated(sessionId);

      const updated = this.deps.repo.updateSession(sessionId, {
        planStatus: 'EXECUTING',
        progress: 10,
      });
      if (updated) {
        this.emit({ type: 'SESSION_UPDATED', session: updated });
      }

      const runId = `run_${randomUUID().slice(0, 8)}`;
      this.runBatches.set(runId, {
        runId,
        sessionId,
        userGoal: parsed.cleanContent,
        threadIds: [],
        feedbackEmitted: false,
        startedAt: Date.now(),
      });

      const cliAttHint = this.deps.uploadManager.formatAttachmentsForCli(attachments);
      const spec = cliAttHint
        ? `${parsed.cleanContent}\n\n${cliAttHint}`
        : parsed.cleanContent;

      await this.dispatchWorker(
        {
          sessionId,
          agentId: parsed.targetAgentId,
          taskTitle: parsed.cleanContent.slice(0, 60) || '直通执行任务',
          executionSpec: spec,
          targetFiles: targetFilesFromText,
        },
        { runId, assessment: initialAssessment, respectAgentId: true }
      );
      return;
    }

    // 2. 皇冠主控规划流程（启用分层成本路由时，主控强制优先最强的思考旗舰模型）
    const supervisorId = session.supervisorAgentId;
    const matchedSkill = await this.matchAndLoadSkill({
      taskDescription: parsed.cleanContent,
      explicitSkillName: parsed.explicitSkillName,
    });

    const policy = this.deps.repo.getModelRoutingPolicy();
    const providers = this.deps.repo.listProviders(true);
    const availableAgents = this.getAgents(supervisorId);
    const exhaustedKeys = this.getActiveExhaustedKeys();

    const finalAssessment = assessTaskComplexity({
      text: parsed.cleanContent,
      attachmentCount: attachments.length,
      attachmentTotalBytes,
      targetFilesCount: targetFilesFromText.length,
      skillName: matchedSkill?.name ?? parsed.explicitSkillName,
      mode: parsed.thinkingMode,
    });
    this.sessionLastThinking.set(sessionId, finalAssessment);

    // 仅常规/复杂需求需要拆解时锁定主控旗舰模型；轻量问答保留低思考快速响应
    const supervisorRoute =
      policy.enabled && policy.supervisorUseBestThinking && finalAssessment.level !== 'low'
        ? selectBestSupervisorCandidate({
            supervisorAgentId: supervisorId,
            agents: availableAgents,
            providers,
            policy,
            exhaustedKeys,
          }) ?? undefined
        : undefined;

    const workerRoutePreview = policy.enabled
      ? selectWorkerRouteCandidate({
          supervisorAgentId: supervisorId,
          agents: availableAgents,
          providers,
          policy,
          exhaustedKeys,
        })
      : undefined;

    this.deps.quotaTracker?.setAgentThinkingLevel(
      supervisorRoute?.agentId ?? supervisorId,
      finalAssessment.level,
      supervisorRoute?.modelId
    );

    const updatedPlanning = this.deps.repo.updateSession(sessionId, {
      planStatus: 'PLANNING',
      progress: 10,
    });
    if (updatedPlanning) {
      this.emit({ type: 'SESSION_UPDATED', session: updatedPlanning });
    }
    this.deps.scanner.setAgentRuntimeOverlay(supervisorId, {
      status: 'PLANNING',
      progress: 15,
      currentTaskTitle: supervisorRoute
        ? `旗舰模型 ${supervisorRoute.modelId} 深度拆解中`
        : `正在规划方案 (${finalAssessment.label})`,
    });
    this.broadcastAgentsUpdated(sessionId);

    const memories = this.deps.repo.listMemoriesByWorkspace(session.workspacePath);

    const draft = await this.generateExecutionPlanDraft({
      session,
      supervisorId,
      userGoal: parsed.cleanContent,
      attachments,
      matchedSkill,
      memories,
      availableAgents,
      feedbackHistory: [],
      assessment: finalAssessment,
      supervisorRoute,
      workerRoutePreview,
    });

    const plan = await this.proposeExecutionPlan({
      sessionId,
      planMarkdown: draft.planMarkdown,
      proposedTasks: draft.proposedTasks,
      skillName: matchedSkill?.name,
      thinkingLevel: finalAssessment.level,
      thinkingMode: finalAssessment.mode,
      complexityScore: finalAssessment.score,
      thinkingReason: `${finalAssessment.label} (${finalAssessment.score}/100) · ${finalAssessment.reasons.join('；')}`,
      routingDecision: supervisorRoute,
      workerRoutePreview,
    });

    // 若关闭两阶段方案确认，立即自动派发
    if (!session.requirePlanApproval) {
      this.approvedPlanIds.add(plan.planId);
      await this.dispatchProposedTasks(
        sessionId,
        plan.proposedTasks,
        parsed.cleanContent,
        finalAssessment
      );
    }
  }

  /**
   * 用户点击 [✓ 确认方案，立即派发]（严格幂等防重复派发）
   */
  async approvePlan(sessionId: string, req: PlanApproveRequest): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const msg = req.messageId
      ? this.deps.repo.getMessageById(req.messageId)
      : this.deps.repo.findMessageByPlanId(sessionId, req.planId);

    if (!msg || !msg.planPayload) {
      throw new Error(`Plan approval card not found: ${req.planId}`);
    }

    // 幂等保护：防止重复点击或网络重试重复创建子线程
    if (
      msg.planPayload.status === 'APPROVED' ||
      this.approvedPlanIds.has(req.planId)
    ) {
      return;
    }
    this.approvedPlanIds.add(req.planId);

    const finalTasks =
      req.editedTasks && req.editedTasks.length > 0
        ? req.editedTasks
        : msg.planPayload.proposedTasks;

    const updatedMsg = this.deps.repo.updateMessage(msg.id, {
      planPayload: {
        ...msg.planPayload,
        status: 'APPROVED',
        proposedTasks: finalTasks,
      },
    });
    if (updatedMsg) {
      this.emit({ type: 'MESSAGE_UPDATED', message: updatedMsg });
    }

    const planAssessment =
      this.planThinkingMap.get(req.planId) ??
      (msg.planPayload.thinkingLevel
        ? {
            mode: msg.planPayload.thinkingMode ?? 'auto',
            level: msg.planPayload.thinkingLevel,
            score: msg.planPayload.complexityScore ?? 50,
            label: getThinkingLevelMeta(msg.planPayload.thinkingLevel).label,
            shortLabel: getThinkingLevelMeta(msg.planPayload.thinkingLevel).shortLabel,
            reasons: msg.planPayload.thinkingReason
              ? [msg.planPayload.thinkingReason]
              : ['方案锁定思考强度'],
          }
        : this.sessionLastThinking.get(sessionId));

    await this.dispatchProposedTasks(
      sessionId,
      finalTasks,
      this.sessionLastGoal.get(sessionId),
      planAssessment
    );
  }

  /**
   * 用户点击 [✎ 提出修改意见]
   */
  async revisePlan(sessionId: string, req: PlanReviseRequest): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const msg = req.messageId
      ? this.deps.repo.getMessageById(req.messageId)
      : this.deps.repo.findMessageByPlanId(sessionId, req.planId);

    if (!msg || !msg.planPayload) {
      throw new Error(`Plan approval card not found: ${req.planId}`);
    }

    const feedbackHistory = [
      ...(msg.planPayload.feedbackHistory ?? []),
      req.feedback.trim(),
    ].filter(Boolean);

    const prevUpdated = this.deps.repo.updateMessage(msg.id, {
      planPayload: {
        ...msg.planPayload,
        status: 'REVISION_REQUESTED',
        feedbackHistory,
      },
    });
    if (prevUpdated) {
      this.emit({ type: 'MESSAGE_UPDATED', message: prevUpdated });
    }

    // 在时间轴追加用户的修改意见条目
    const feedbackMsg = this.deps.repo.addMessage({
      sessionId,
      senderId: 'user',
      senderName: '指挥官',
      type: 'USER_TEXT',
      content: `修改意见：${req.feedback.trim()}`,
      attachments: [],
    });
    this.emit({ type: 'MESSAGE_ADDED', message: feedbackMsg });

    const planningSession = this.deps.repo.updateSession(sessionId, {
      planStatus: 'PLANNING',
    });
    if (planningSession) {
      this.emit({ type: 'SESSION_UPDATED', session: planningSession });
    }

    this.deps.scanner.setAgentRuntimeOverlay(session.supervisorAgentId, {
      status: 'PLANNING',
      progress: 20,
      currentTaskTitle: '正在根据反馈修订执行方案',
    });
    this.broadcastAgentsUpdated(sessionId);

    // 提取原始需求上下文与最近附件
    const allMessages = this.deps.repo.listMessagesBySession(sessionId);
    const firstUserMsg = allMessages.find((m) => m.type === 'USER_TEXT');
    const attachments =
      this.sessionAttachmentsCache.get(sessionId) ?? firstUserMsg?.attachments ?? [];
    const matchedSkill = await this.matchAndLoadSkill({
      taskDescription: `${firstUserMsg?.content ?? ''}\n${req.feedback}`,
      explicitSkillName: msg.planPayload.skillName,
    });
    const memories = this.deps.repo.listMemoriesByWorkspace(session.workspacePath);
    const availableAgents = this.getAgents(session.supervisorAgentId);
    const policy = this.deps.repo.getModelRoutingPolicy();
    const providers = this.deps.repo.listProviders(true);
    const exhaustedKeys = this.getActiveExhaustedKeys();

    const revisedAssessment = assessTaskComplexity({
      text: `${firstUserMsg?.content ?? ''}\n${req.feedback}`,
      attachmentCount: attachments.length,
      attachmentTotalBytes: attachments.reduce((sum, a) => sum + a.size, 0),
      targetFilesCount: this.extractFilePathsFromText(
        `${firstUserMsg?.content ?? ''}\n${req.feedback}`
      ).length,
      skillName: matchedSkill?.name ?? msg.planPayload.skillName,
      mode: msg.planPayload.thinkingMode ?? 'auto',
    });
    this.sessionLastThinking.set(sessionId, revisedAssessment);

    const supervisorRoute =
      policy.enabled && policy.supervisorUseBestThinking && revisedAssessment.level !== 'low'
        ? selectBestSupervisorCandidate({
            supervisorAgentId: session.supervisorAgentId,
            agents: availableAgents,
            providers,
            policy,
            exhaustedKeys,
          }) ?? undefined
        : undefined;
    const workerRoutePreview = policy.enabled
      ? selectWorkerRouteCandidate({
          supervisorAgentId: session.supervisorAgentId,
          agents: availableAgents,
          providers,
          policy,
          exhaustedKeys,
        })
      : undefined;

    this.deps.quotaTracker?.setAgentThinkingLevel(
      supervisorRoute?.agentId ?? session.supervisorAgentId,
      revisedAssessment.level,
      supervisorRoute?.modelId
    );

    const revisedDraft = await this.generateExecutionPlanDraft({
      session,
      supervisorId: session.supervisorAgentId,
      userGoal: firstUserMsg?.content ?? req.feedback,
      attachments,
      matchedSkill,
      memories,
      availableAgents,
      feedbackHistory,
      assessment: revisedAssessment,
      supervisorRoute,
      workerRoutePreview,
    });

    const newPayload: PlanPayload = {
      planId: `plan_${randomUUID().slice(0, 8)}`,
      status: 'PENDING',
      skillName: matchedSkill?.name ?? msg.planPayload.skillName,
      planMarkdown: revisedDraft.planMarkdown,
      proposedTasks: revisedDraft.proposedTasks,
      revisionCount: msg.planPayload.revisionCount + 1,
      feedbackHistory,
      thinkingLevel: revisedAssessment.level,
      thinkingMode: revisedAssessment.mode,
      complexityScore: revisedAssessment.score,
      thinkingReason: `${revisedAssessment.label} (${revisedAssessment.score}/100) · ${revisedAssessment.reasons.join('；')}`,
      ...(supervisorRoute ? { routingDecision: supervisorRoute } : {}),
      ...(workerRoutePreview ? { workerRoutePreview } : {}),
    };
    this.planThinkingMap.set(newPayload.planId, revisedAssessment);

    const supervisor = this.findAgentByIdOrName(
      session.supervisorAgentId,
      session.supervisorAgentId
    );
    const nextCard = this.deps.repo.addMessage({
      sessionId,
      senderId: session.supervisorAgentId,
      senderName: supervisor?.displayName ?? session.supervisorAgentId,
      type: 'PLAN_APPROVAL_CARD',
      content: revisedDraft.planMarkdown,
      attachments: [],
      skillUsed: newPayload.skillName,
      planPayload: newPayload,
    });
    this.emit({ type: 'MESSAGE_ADDED', message: nextCard });

    const awaitingSession = this.deps.repo.updateSession(sessionId, {
      planStatus: 'AWAITING_PLAN_APPROVAL',
    });
    if (awaitingSession) {
      this.emit({ type: 'SESSION_UPDATED', session: awaitingSession });
    }
    this.deps.scanner.setAgentRuntimeOverlay(session.supervisorAgentId, {
      status: 'AWAITING_PLAN_APPROVAL',
      progress: 25,
      currentTaskTitle: `方案已修订 (#${newPayload.revisionCount})，等待确认`,
    });
    this.broadcastAgentsUpdated(sessionId);
  }

  /**
   * 用户点击 [✕ 取消]
   */
  async cancelPlan(sessionId: string, req: PlanCancelRequest): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const msg = req.messageId
      ? this.deps.repo.getMessageById(req.messageId)
      : this.deps.repo.findMessageByPlanId(sessionId, req.planId);

    if (msg?.planPayload) {
      const updatedMsg = this.deps.repo.updateMessage(msg.id, {
        planPayload: {
          ...msg.planPayload,
          status: 'CANCELLED',
        },
      });
      if (updatedMsg) {
        this.emit({ type: 'MESSAGE_UPDATED', message: updatedMsg });
      }
    }

    const sysMsg = this.deps.repo.addMessage({
      sessionId,
      senderId: 'system',
      senderName: '系统',
      type: 'SYSTEM_EVENT',
      content: req.reason?.trim()
        ? `方案已取消：${req.reason.trim()}`
        : '执行方案已取消，指挥舱恢复空闲待命状态。',
      attachments: [],
    });
    this.emit({ type: 'MESSAGE_ADDED', message: sysMsg });

    this.deps.scanner.setAgentRuntimeOverlay(session.supervisorAgentId, null);
    const updatedSession = this.deps.repo.updateSession(sessionId, {
      planStatus: 'IDLE',
      progress: 0,
    });
    if (updatedSession) {
      this.emit({ type: 'SESSION_UPDATED', session: updatedSession });
    }
    this.broadcastAgentsUpdated(sessionId);
  }

  private async dispatchProposedTasks(
    sessionId: string,
    tasks: ProposedTask[],
    userGoal?: string,
    thinkingAssessment?: ComplexityAssessment
  ): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) return;

    const runId = `run_${randomUUID().slice(0, 8)}`;
    this.runBatches.set(runId, {
      runId,
      sessionId,
      userGoal: userGoal || tasks[0]?.title || '协作任务',
      threadIds: [],
      feedbackEmitted: false,
      startedAt: Date.now(),
    });

    this.deps.scanner.setAgentRuntimeOverlay(session.supervisorAgentId, null);
    const executingSession = this.deps.repo.updateSession(sessionId, {
      planStatus: 'EXECUTING',
      progress: 15,
    });
    if (executingSession) {
      this.emit({ type: 'SESSION_UPDATED', session: executingSession });
    }
    this.broadcastAgentsUpdated(sessionId);

    const sortedTasks = [...tasks].sort(
      (a, b) => (a.estimatedOrder ?? 0) - (b.estimatedOrder ?? 0)
    );
    const assessment = thinkingAssessment ?? this.sessionLastThinking.get(sessionId);

    for (const task of sortedTasks) {
      const taskAssessment =
        assessment && (assessment.mode !== 'auto' || assessment.level === 'low')
          ? assessment
          : assessTaskComplexity({
              text: `${task.title}\n${task.executionSpec}`,
              targetFilesCount: task.targetFiles?.length ?? 0,
              mode: 'auto',
            });
      await this.dispatchWorker(
        {
          sessionId,
          agentId: task.agentId,
          taskTitle: task.title,
          executionSpec: task.executionSpec,
          targetFiles: task.targetFiles ?? [],
        },
        { runId, assessment: taskAssessment }
      );
    }
  }

  // ============================================================================
  // 终止全部与单线程干预
  // ============================================================================

  async stopAll(sessionId: string): Promise<void> {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) return;

    for (const [threadId, runtime] of this.activeThreads.entries()) {
      if (runtime.sessionId !== sessionId) continue;
      runtime.abortedByUser = true;
      runtime.abortController.abort();
      this.deps.ptyManager.kill(threadId);
    }

    this.deps.scanner.clearAllRuntimeOverlays();

    const sysMsg = this.deps.repo.addMessage({
      sessionId,
      senderId: 'system',
      senderName: '系统',
      type: 'SYSTEM_EVENT',
      content: '已紧急终止当前会话全部活跃执行线程。',
      attachments: [],
    });
    this.emit({ type: 'MESSAGE_ADDED', message: sysMsg });

    const updated = this.deps.repo.updateSession(sessionId, {
      planStatus: 'IDLE',
    });
    if (updated) {
      this.emit({ type: 'SESSION_UPDATED', session: updated });
    }
    this.broadcastAgentsUpdated(sessionId);
  }

  /**
   * 服务关闭前中止全部活跃 PTY/API 线程，避免数据库关闭后尾流触发异常
   */
  async shutdown(): Promise<void> {
    for (const [threadId, runtime] of this.activeThreads.entries()) {
      runtime.abortedByUser = true;
      runtime.abortController.abort();
      try {
        this.deps.ptyManager.kill(threadId);
      } catch {
        // ignore
      }
    }
    this.activeThreads.clear();
  }

  async interveneThread(
    threadId: string,
    req: InterveneThreadRequest
  ): Promise<ThreadNode> {
    const thread = this.deps.repo.getThreadById(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    const runtime = this.activeThreads.get(threadId);

    if (req.action === 'pause') {
      if (runtime) {
        runtime.paused = true;
        this.deps.ptyManager.pause(threadId);
        this.appendThreadLog(threadId, '\r\n[指挥官干预] 线程已暂停\r\n');
      }
      return this.deps.repo.getThreadById(threadId) ?? thread;
    }

    if (req.action === 'resume') {
      if (runtime) {
        runtime.paused = false;
        this.deps.ptyManager.resume(threadId);
        this.appendThreadLog(threadId, '\r\n[指挥官干预] 线程已恢复运行\r\n');
      }
      return this.deps.repo.getThreadById(threadId) ?? thread;
    }

    if (req.action === 'input' && req.input !== undefined) {
      const text = req.input;
      this.appendThreadLog(threadId, `\r\n[指挥官纠偏输入] ${text}\r\n`);
      this.deps.ptyManager.write(threadId, `${text}\n`);
      return this.deps.repo.getThreadById(threadId) ?? thread;
    }

    if (req.action === 'abort') {
      if (runtime) {
        runtime.abortedByUser = true;
        runtime.abortController.abort();
        this.deps.ptyManager.kill(threadId);
      }
      const updated = this.deps.repo.updateThread(threadId, {
        status: 'FAILED',
        latestLine: '已由指挥官手动终止',
        reworkReason: '用户手动终止',
      });
      if (updated) {
        this.emit({ type: 'THREAD_UPDATED', thread: updated });
        return updated;
      }
      return thread;
    }

    if (req.action === 'retry') {
      if (runtime) {
        runtime.abortedByUser = true;
        runtime.abortController.abort();
        this.deps.ptyManager.kill(threadId);
        this.activeThreads.delete(threadId);
      }

      const session = this.deps.repo.getSessionById(thread.sessionId);
      const agent = this.findAgentByIdOrName(
        thread.agentId,
        session?.supervisorAgentId ?? 'claude'
      );
      const updated = this.deps.repo.updateThread(threadId, {
        status: 'DISPATCHING',
        progress: 10,
        attempt: Math.min(thread.maxAttempts, thread.attempt + 1),
        reworkReason: '用户手动触发重新执行',
        latestLine: '正在准备重新派发...',
      });
      if (updated && agent && session) {
        const existingRunId = this.threadRunIdMap.get(updated.id);
        if (existingRunId) {
          const batch = this.runBatches.get(existingRunId);
          if (batch) batch.feedbackEmitted = false;
        }
        this.emit({ type: 'THREAD_UPDATED', thread: updated });
        void this.runThreadLifecycle(updated.id, agent, session.workspacePath);
        return updated;
      }
      return updated ?? thread;
    }

    return thread;
  }

  handlePtyInput(threadId: string, data: string): void {
    this.deps.ptyManager.write(threadId, data);
  }

  handlePtyResize(threadId: string, cols: number, rows: number): void {
    this.deps.ptyManager.resize(threadId, cols, rows);
  }

  // ============================================================================
  // 子线程生命周期与最多 3 次自动返工状态机
  // ============================================================================

  private async runThreadLifecycle(
    threadId: string,
    agent: AgentInfo,
    workspacePath: string,
    routeDecision?: ModelRouteDecision,
    cascadeDepth = 0
  ): Promise<void> {
    const thread = this.deps.repo.getThreadById(threadId);
    if (!thread) return;

    const activeRoute = routeDecision ?? this.threadRouteMap.get(threadId);
    const abortController = new AbortController();
    const runtime: ThreadRuntimeState = {
      threadId,
      sessionId: thread.sessionId,
      agentId: agent.id,
      abortController,
      abortedByUser: false,
      paused: false,
      startedAt: Date.now(),
      exitCode: null,
      logBuffer: thread.logSnapshot || '',
    };
    this.activeThreads.set(threadId, runtime);

    try {
      // 1. 准备 Git Worktree 隔离目录
      const worktreeCtx = await this.deps.worktreeManager.prepareWorktree(
        workspacePath,
        thread.sessionId,
        threadId
      );
      runtime.worktreeCtx = worktreeCtx;

      const runningThread = this.deps.repo.updateThread(threadId, {
        status: 'RUNNING',
        progress: 20,
        worktreePath: worktreeCtx.executionPath,
        latestLine: activeRoute
          ? `${agent.displayName} [${getRouteStageMeta(activeRoute.stage).label} · ${activeRoute.modelId}] 执行中`
          : `${agent.displayName} 已进入隔离工作区执行任务`,
      });
      if (runningThread) {
        this.emit({ type: 'THREAD_UPDATED', thread: runningThread });
      }

      this.deps.scanner.setAgentRuntimeOverlay(agent.id, {
        status: thread.attempt > 1 ? 'REWORKING' : 'RUNNING',
        progress: 25,
        currentTaskTitle: thread.title,
      });
      this.broadcastAgentsUpdated(thread.sessionId);

      const routeMeta = activeRoute ? getRouteStageMeta(activeRoute.stage) : null;
      this.appendThreadLog(
        threadId,
        `\x1b[36m[AgentOffice]\x1b[0m 启动执行成员: ${agent.displayName} (${agent.kind.toUpperCase()})\r\n` +
          (activeRoute && routeMeta
            ? `\x1b[36m[成本路由]\x1b[0m ${routeMeta.label} · 模型: ${activeRoute.modelId} · ${activeRoute.reason}\r\n`
            : '') +
          `\x1b[90m工作目录: ${worktreeCtx.executionPath}\x1b[0m\r\n` +
          `\x1b[90m尝试轮次: ${thread.attempt}/${thread.maxAttempts}\x1b[0m\r\n\r\n`
      );

      // 2. 纯净模式执行（严禁挂载主控 MCP 工具）
      if (agent.kind === 'api') {
        runtime.exitCode = await this.executeApiWorker(
          runtime,
          agent,
          runningThread ?? thread,
          activeRoute
        );
      } else {
        runtime.exitCode = await this.executeCliWorker(
          runtime,
          agent,
          runningThread ?? thread,
          worktreeCtx.executionPath,
          activeRoute
        );
      }

      // 3. 进入验收审查
      const reviewingThread = this.deps.repo.updateThread(threadId, {
        status: 'REVIEWING',
        progress: 88,
        latestLine: '正在抓取 Diff 并进行质量验收...',
        logSnapshot: runtime.logBuffer,
      });
      if (reviewingThread) {
        this.emit({ type: 'THREAD_UPDATED', thread: reviewingThread });
      }

      const receipt = await this.inspectAndVerify({ threadId });

      // 4a. 三级成本路由运行时自动降级（免费失败 -> 便宜模型 -> 手工兜底模型）
      if (
        receipt.status !== 'PASSED' &&
        !runtime.abortedByUser &&
        activeRoute &&
        (activeRoute.stage === 'worker-free' || activeRoute.stage === 'worker-cheap') &&
        cascadeDepth < 2
      ) {
        const policy = this.deps.repo.getModelRoutingPolicy();
        if (policy.enabled) {
          this.markRouteExhausted(activeRoute, receipt.summary);
          const session = this.deps.repo.getSessionById(thread.sessionId);
          const supervisorId = session?.supervisorAgentId ?? 'claude';
          const nextRoute = selectWorkerRouteCandidate({
            supervisorAgentId: supervisorId,
            agents: this.getAgents(supervisorId),
            providers: this.deps.repo.listProviders(true),
            policy,
            exhaustedKeys: this.getActiveExhaustedKeys(),
          });

          const isDifferentRoute =
            nextRoute.agentId !== activeRoute.agentId ||
            nextRoute.modelId !== activeRoute.modelId ||
            nextRoute.stage !== activeRoute.stage;

          if (isDifferentRoute) {
            const nextMeta = getRouteStageMeta(nextRoute.stage);
            this.appendThreadLog(
              threadId,
              `\r\n\x1b[33m[路由自动降级]\x1b[0m ${activeRoute.agentName}(${activeRoute.modelId}) 未通过（${receipt.summary}），立即切换至 ${nextRoute.agentName} (${nextRoute.modelId} · ${nextMeta.label})\r\n\r\n`
            );

            const nextRouteWithTrail: ModelRouteDecision = {
              ...nextRoute,
              fallbackTrail: [
                ...activeRoute.fallbackTrail,
                `${activeRoute.modelId} 执行失败 → 自动降级至 ${nextRoute.agentName} (${nextRoute.modelId})`,
              ],
            };
            this.threadRouteMap.set(threadId, nextRouteWithTrail);
            const nextAgent = this.resolveAgentForRoute(nextRouteWithTrail, supervisorId);

            const assessment = this.threadThinkingMap.get(threadId);
            this.deps.quotaTracker?.setAgentThinkingLevel(
              nextAgent.id,
              assessment?.level ?? 'medium',
              nextRouteWithTrail.modelId !== 'default-model' ? nextRouteWithTrail.modelId : undefined
            );

            const cascaded = this.deps.repo.updateThread(threadId, {
              agentId: nextAgent.id,
              agentName: nextAgent.displayName,
              status: 'REWORKING',
              progress: 30,
              reworkReason: `${activeRoute.modelId} 不可用，已切换为 ${nextMeta.label} (${nextRouteWithTrail.modelId})`,
              latestLine: `已降级至 ${nextMeta.label} (${nextRouteWithTrail.modelId}) 重新执行...`,
              logSnapshot: runtime.logBuffer,
            });
            if (cascaded) {
              this.emit({ type: 'THREAD_UPDATED', thread: cascaded });
            }

            if (runtime.worktreeCtx) {
              await this.deps.worktreeManager.cleanupWorktree(runtime.worktreeCtx);
            }
            this.activeThreads.delete(threadId);
            this.deps.scanner.setAgentRuntimeOverlay(agent.id, null);
            await this.runThreadLifecycle(
              threadId,
              nextAgent,
              workspacePath,
              nextRouteWithTrail,
              cascadeDepth + 1
            );
            return;
          }
        }
      }

      // 4b. 自动返工状态机 (最多 3 次)
      if (receipt.status === 'NEEDS_REWORK' && !runtime.abortedByUser) {
        const nextAttempt = thread.attempt + 1;
        const reason = this.buildReworkReason(runtime.exitCode ?? 1, runtime.logBuffer);
        const reworked = this.deps.repo.updateThread(threadId, {
          status: 'REWORKING',
          progress: 35,
          attempt: nextAttempt,
          reworkReason: reason,
          latestLine: `触发自动返工 (#${nextAttempt}/${thread.maxAttempts})：${reason}`,
          logSnapshot: runtime.logBuffer,
          receipt,
        });
        if (reworked) {
          this.emit({ type: 'THREAD_UPDATED', thread: reworked });
        }

        const reworkMsg = this.deps.repo.addMessage({
          sessionId: thread.sessionId,
          senderId: 'system',
          senderName: '验收质检',
          type: 'SYSTEM_EVENT',
          content: `${agent.displayName}「${thread.title}」未通过质检，触发第 ${nextAttempt} 次返工：${reason}`,
          attachments: [],
          linkedThreadId: threadId,
        });
        this.emit({ type: 'MESSAGE_ADDED', message: reworkMsg });

        if (runtime.worktreeCtx) {
          await this.deps.worktreeManager.cleanupWorktree(runtime.worktreeCtx);
        }
        this.activeThreads.delete(threadId);
        await this.runThreadLifecycle(threadId, agent, workspacePath, activeRoute, cascadeDepth);
        return;
      }

      // 5. 终态落盘（DONE / FAILED）
      const finalStatus = receipt.status === 'PASSED' ? 'DONE' : 'FAILED';
      const finalThread = this.deps.repo.updateThread(threadId, {
        status: finalStatus,
        progress: finalStatus === 'DONE' ? 100 : thread.progress,
        latestLine: receipt.summary,
        logSnapshot: runtime.logBuffer,
        receipt,
      });
      if (finalThread) {
        this.emit({ type: 'THREAD_UPDATED', thread: finalThread });
      }

      const doneText = `${agent.displayName} · ${thread.title} · ${(receipt.durationMs / 1000).toFixed(1)}s · [${
        finalStatus === 'DONE' ? '已落地 ✓' : '未通过 ✕'
      }]`;
      const existingCard = this.deps.repo
        .listMessagesBySession(thread.sessionId)
        .find((m) => m.type === 'THREAD_CARD' && m.linkedThreadId === threadId);

      if (existingCard) {
        const updatedCard = this.deps.repo.updateMessage(existingCard.id, {
          content: doneText,
        });
        if (updatedCard) {
          this.emit({ type: 'MESSAGE_UPDATED', message: updatedCard });
        }
      } else {
        const doneMsg = this.deps.repo.addMessage({
          sessionId: thread.sessionId,
          senderId: agent.id,
          senderName: agent.displayName,
          type: 'THREAD_CARD',
          content: doneText,
          attachments: [],
          linkedThreadId: threadId,
        });
        this.emit({ type: 'MESSAGE_ADDED', message: doneMsg });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.appendThreadLog(threadId, `\r\n\x1b[31m[执行异常]\x1b[0m ${msg}\r\n`);
      const failed = this.deps.repo.updateThread(threadId, {
        status: 'FAILED',
        latestLine: msg,
        logSnapshot: runtime.logBuffer,
      });
      if (failed) {
        this.emit({ type: 'THREAD_UPDATED', thread: failed });
      }
    } finally {
      this.activeThreads.delete(threadId);
      try {
        this.deps.scanner.setAgentRuntimeOverlay(agent.id, null);
        this.recomputeSessionCompletion(thread.sessionId);
        this.broadcastAgentsUpdated(thread.sessionId);
        this.maybeEmitRunFeedback(thread.sessionId, threadId);
      } catch {
        // 忽略服务关闭后异步收尾触发的数据库已关闭异常
      }
    }
  }

  /** 当同一派发批次中的所有线程进入终态时，自动向群聊发送清晰结构化执行反馈报告 */
  private maybeEmitRunFeedback(sessionId: string, finishedThreadId: string): void {
    const runId = this.threadRunIdMap.get(finishedThreadId);
    if (!runId) return;
    const batch = this.runBatches.get(runId);
    if (!batch || batch.feedbackEmitted || batch.threadIds.length === 0) return;

    const batchThreads = batch.threadIds
      .map((id) => this.deps.repo.getThreadById(id))
      .filter((t): t is ThreadNode => Boolean(t));
    if (batchThreads.length === 0) return;

    const allDone = batchThreads.every((t) => t.status === 'DONE' || t.status === 'FAILED');
    if (!allDone) return;

    batch.feedbackEmitted = true;
    const session = this.deps.repo.getSessionById(sessionId);
    const supervisorId = session?.supervisorAgentId ?? 'claude';
    const supervisor = this.findAgentByIdOrName(supervisorId, supervisorId);

    const passedCount = batchThreads.filter((t) => t.status === 'DONE').length;
    const failedCount = batchThreads.length - passedCount;
    const totalDurationSec = ((Date.now() - batch.startedAt) / 1000).toFixed(1);

    const lines: string[] = [
      failedCount === 0
        ? `本轮工作任务已全部完成（${passedCount}/${batchThreads.length} 项落地，用时 ${totalDurationSec}s）：`
        : `本轮工作任务已结束（${passedCount}/${batchThreads.length} 项完成，${failedCount} 项未通过，用时 ${totalDurationSec}s）：`,
    ];

    for (const thr of batchThreads) {
      const dur = thr.receipt?.durationMs
        ? `${(thr.receipt.durationMs / 1000).toFixed(1)}s`
        : '--';

      if (thr.status === 'DONE') {
        if (thr.receipt && thr.receipt.filesChanged > 0) {
          const fileList = thr.receipt.files
            .slice(0, 5)
            .map((f) => `\`${f.path}\``)
            .join('、');
          const more =
            thr.receipt.filesChanged > 5 ? ` 等 ${thr.receipt.filesChanged} 个文件` : '';
          lines.push(
            `- ✅ **${thr.agentName}** 已完成「${thr.title}」（${dur}）：更新 ${thr.receipt.filesChanged} 个文件（+${thr.receipt.additions} / -${thr.receipt.deletions}），涉及 ${fileList}${more}。`
          );
        } else {
          const brief = extractNaturalBriefConclusion(thr.logSnapshot);
          const summaryText = thr.receipt?.summary || '已完成任务执行';
          lines.push(
            `- ✅ **${thr.agentName}** 已完成「${thr.title}」（${dur}）：${summaryText}${
              brief ? ` — ${brief}` : '。'
            }`
          );
        }
      } else {
        const failReason = thr.receipt?.summary || thr.latestLine || '执行未通过';
        lines.push(`- ❌ **${thr.agentName}**「${thr.title}」未能完成（${dur}）：${failReason}`);
      }
    }

    lines.push('如需查看实时终端输出或本次具体代码工作树，可在右侧工作栏直接查看。');

    const primaryThread = batchThreads[0];
    const feedbackMsg = this.deps.repo.addMessage({
      sessionId,
      senderId: supervisorId,
      senderName: supervisor?.displayName ?? '执行汇报',
      type: 'EXECUTION_FEEDBACK',
      content: lines.join('\n'),
      attachments: [],
      linkedThreadId: primaryThread.id,
    });
    this.emit({ type: 'MESSAGE_ADDED', message: feedbackMsg });
  }

  private async executeApiWorker(
    runtime: ThreadRuntimeState,
    agent: AgentInfo,
    thread: ThreadNode,
    routeDecision?: ModelRouteDecision
  ): Promise<number> {
    const customAgent = this.deps.repo.getCustomAgentById(agent.id);
    const providerId = routeDecision?.providerId ?? customAgent?.providerId ?? agent.providerId;
    const provider = providerId ? this.deps.repo.getProviderRawById(providerId) : null;

    if (!provider || !provider.apiKey) {
      this.appendThreadLog(
        runtime.threadId,
        `\x1b[31m[配置缺失]\x1b[0m 未找到有效第三方服务商或 API Key，请在右上角 ⚙️ 设置中配置。\r\n`
      );
      return 1;
    }

    const modelId =
      (routeDecision?.modelId && routeDecision.modelId !== 'default-model'
        ? routeDecision.modelId
        : undefined) ??
      customAgent?.modelId ??
      agent.modelId ??
      provider.selectedModel ??
      'gpt-4o';
    const lockModelId = Boolean(
      routeDecision &&
        ['worker-free', 'worker-cheap', 'worker-fallback'].includes(routeDecision.stage)
    );
    const assessment =
      this.threadThinkingMap.get(thread.id) ??
      this.sessionLastThinking.get(thread.sessionId);
    const thinkingLevel: ThinkingLevel = assessment?.level ?? thread.thinkingLevel ?? 'medium';
    const thinkingMeta = getThinkingLevelMeta(thinkingLevel);
    const systemPrompt =
      customAgent?.systemPrompt ||
      `你是 ${agent.displayName}（${agent.roleTag ?? '工程师'}）。请严格按照任务规范输出高质量实现方案、代码补丁与验收总结。`;

    let effectiveModelId = modelId;
    const workerPromptText = this.buildWorkerPrompt(thread, thinkingLevel);
    const estPromptTokens =
      this.deps.quotaTracker?.recordPromptTokens(
        agent.id,
        `${systemPrompt}\n${workerPromptText}`,
        modelId
      ) ?? estimateTokenCount(`${systemPrompt}\n${workerPromptText}`);
    let estCompletionTokens = 0;
    let lastStreamBroadcastAt = 0;
    let telemetryReconciled = false;

    const prevThreadUsage = this.threadUsageMap.get(thread.id) ?? {
      usedTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
    this.threadUsageMap.set(thread.id, {
      promptTokens: prevThreadUsage.promptTokens + estPromptTokens,
      completionTokens: prevThreadUsage.completionTokens,
      usedTokens: prevThreadUsage.usedTokens + estPromptTokens,
    });
    this.broadcastAgentsUpdated(thread.sessionId);

    try {
      this.appendThreadLog(
        runtime.threadId,
        `\x1b[32m[API 推理]\x1b[0m 模型: ${modelId} (${provider.name})\r\n` +
          `\x1b[36m[思考调度]\x1b[0m ${thinkingMeta.label} (${thinkingLevel.toUpperCase()})${
            assessment ? ` · 评分 ${assessment.score}/100 · ${assessment.reasons.join('；')}` : ''
          }\r\n\r\n`
      );

      await this.deps.providerRouter.generateResponse({
        provider,
        modelId,
        thinkingLevel,
        lockModelId,
        systemPrompt,
        userPrompt: workerPromptText,
        attachments: thread.attachments,
        abortSignal: runtime.abortController.signal,
        onEffectiveModel: (resolution) => {
          effectiveModelId = resolution.modelId;
          this.deps.quotaTracker?.setAgentThinkingLevel(
            agent.id,
            thinkingLevel,
            resolution.modelId
          );
          if (resolution.switched && resolution.switchReason) {
            this.appendThreadLog(
              runtime.threadId,
              `\x1b[35m[模型自适应切换]\x1b[0m ${resolution.switchReason}\r\n\r\n`
            );
            const curThread = this.deps.repo.getThreadById(runtime.threadId);
            if (curThread) {
              this.emit({
                type: 'THREAD_UPDATED',
                thread: {
                  ...curThread,
                  modelId: resolution.modelId,
                },
              });
            }
          }
          this.broadcastAgentsUpdated(thread.sessionId);
        },
        onChunk: (delta) => {
          this.appendThreadLog(runtime.threadId, delta.replace(/\n/g, '\r\n'));
          const deltaTok =
            this.deps.quotaTracker?.recordStreamDeltaTokens(agent.id, delta, effectiveModelId) ??
            estimateTokenCount(delta);
          estCompletionTokens += deltaTok;
          const curUsage = this.threadUsageMap.get(thread.id) ?? {
            usedTokens: 0,
            promptTokens: 0,
            completionTokens: 0,
          };
          this.threadUsageMap.set(thread.id, {
            promptTokens: curUsage.promptTokens,
            completionTokens: curUsage.completionTokens + deltaTok,
            usedTokens: curUsage.usedTokens + deltaTok,
          });
          const now = Date.now();
          if (now - lastStreamBroadcastAt >= 500) {
            lastStreamBroadcastAt = now;
            this.broadcastAgentsUpdated(thread.sessionId);
            const curThread = this.deps.repo.getThreadById(runtime.threadId);
            if (curThread) {
              this.emit({ type: 'THREAD_UPDATED', thread: curThread });
            }
          }
        },
        onTelemetry: (telemetry) => {
          telemetryReconciled = true;
          this.deps.quotaTracker?.reconcileApiTelemetry(
            agent.id,
            effectiveModelId,
            telemetry,
            estPromptTokens,
            estCompletionTokens
          );
          const actualPrompt = telemetry.promptTokens ?? estPromptTokens;
          const actualCompletion = telemetry.completionTokens ?? estCompletionTokens;
          const actualTotal = telemetry.totalTokens ?? actualPrompt + actualCompletion;
          const curUsage = this.threadUsageMap.get(thread.id) ?? {
            usedTokens: 0,
            promptTokens: 0,
            completionTokens: 0,
          };
          const calibratedPrompt = Math.max(
            0,
            curUsage.promptTokens + (actualPrompt - estPromptTokens)
          );
          const calibratedCompletion = Math.max(
            0,
            curUsage.completionTokens + (actualCompletion - estCompletionTokens)
          );
          const calibratedTotal = Math.max(
            0,
            curUsage.usedTokens + (actualTotal - (estPromptTokens + estCompletionTokens))
          );
          this.threadUsageMap.set(thread.id, {
            promptTokens: calibratedPrompt,
            completionTokens: calibratedCompletion,
            usedTokens: calibratedTotal,
          });
          this.broadcastAgentsUpdated(thread.sessionId);
          const curThread = this.deps.repo.getThreadById(runtime.threadId);
          if (curThread) {
            this.emit({ type: 'THREAD_UPDATED', thread: curThread });
          }
        },
      });

      this.appendThreadLog(runtime.threadId, `\r\n\r\n\x1b[32m[AgentOffice 执行完成]\x1b[0m\r\n`);
      return 0;
    } catch (err) {
      // 请求在未产生任何输出 token 前即失败（如 404/429/500），回滚本轮预估 Prompt 用量避免污染累计统计
      if (!telemetryReconciled && estCompletionTokens === 0 && estPromptTokens > 0) {
        this.deps.quotaTracker?.reconcileApiTelemetry(
          agent.id,
          effectiveModelId,
          {
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
          },
          estPromptTokens,
          0
        );
        const curUsage = this.threadUsageMap.get(thread.id);
        if (curUsage) {
          this.threadUsageMap.set(thread.id, {
            promptTokens: Math.max(0, curUsage.promptTokens - estPromptTokens),
            completionTokens: curUsage.completionTokens,
            usedTokens: Math.max(0, curUsage.usedTokens - estPromptTokens),
          });
        }
        this.broadcastAgentsUpdated(thread.sessionId);
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.appendThreadLog(runtime.threadId, `\r\n\x1b[31m[API 调用失败]\x1b[0m ${msg}\r\n`);
      return 1;
    }
  }

  private async executeCliWorker(
    runtime: ThreadRuntimeState,
    agent: AgentInfo,
    thread: ThreadNode,
    executionDir: string,
    routeDecision?: ModelRouteDecision
  ): Promise<number> {
    if (!agent.installed || !agent.executablePath) {
      this.appendThreadLog(
        runtime.threadId,
        `\x1b[33m[CLI 未安装]\x1b[0m 本机未检测到 ${agent.displayName} (${agent.name})，请在「⚙️ 设置 -> CLI 招聘商店」点击一键安装。\r\n`
      );
      return 1;
    }

    const assessment =
      this.threadThinkingMap.get(thread.id) ??
      this.sessionLastThinking.get(thread.sessionId);
    const thinkingLevel: ThinkingLevel = assessment?.level ?? thread.thinkingLevel ?? 'medium';
    const thinkingMeta = getThinkingLevelMeta(thinkingLevel);
    const explicitCliOverride = this.deps.repo.getCliModelOverrides()[agent.id]?.trim();
    const modelOverride =
      explicitCliOverride ||
      (routeDecision?.targetKind === 'cli' &&
      routeDecision.modelId &&
      routeDecision.modelId !== 'default-model' &&
      routeDecision.modelId !== agent.quota?.modelId
        ? routeDecision.modelId
        : routeDecision?.stage === 'worker-fallback'
          ? routeDecision.modelId
          : undefined);

    const cliPrompt = this.buildWorkerPrompt(thread, thinkingLevel);
    const cliEffectiveModel =
      modelOverride ?? agent.quota?.modelId ?? agent.modelId ?? undefined;
    const cliPromptTokens =
      this.deps.quotaTracker?.recordPromptTokens(agent.id, cliPrompt, cliEffectiveModel) ??
      estimateTokenCount(cliPrompt);
    const prevCliUsage = this.threadUsageMap.get(thread.id) ?? {
      usedTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
    this.threadUsageMap.set(thread.id, {
      promptTokens: prevCliUsage.promptTokens + cliPromptTokens,
      completionTokens: prevCliUsage.completionTokens,
      usedTokens: prevCliUsage.usedTokens + cliPromptTokens,
    });
    this.broadcastAgentsUpdated(thread.sessionId);

    const { args, envPatch } = buildPurifiedCliArgs(
      agent.id,
      cliPrompt,
      executionDir,
      thinkingLevel,
      modelOverride
    );
    const effortFlagPreview =
      agent.id === 'claude'
        ? `--effort ${thinkingLevel}${modelOverride ? ` --model ${modelOverride}` : ''}`
        : agent.id === 'codex'
          ? `-c model_reasoning_effort=${thinkingLevel}${modelOverride ? ` -m ${modelOverride}` : ''}`
          : modelOverride
            ? `-m ${modelOverride}`
            : '';

    this.appendThreadLog(
      runtime.threadId,
      `\x1b[36m[思考调度]\x1b[0m ${thinkingMeta.label} (${thinkingLevel.toUpperCase()})${
        assessment ? ` · 评分 ${assessment.score}/100 · ${assessment.reasons.join('；')}` : ''
      }\r\n` +
        `\x1b[90m$ ${agent.executablePath} ${effortFlagPreview ? `${effortFlagPreview} ` : ''}${args.slice(0, 2).join(' ')} ...\x1b[0m\r\n`
    );

    return new Promise<number>((resolve) => {
      let settled = false;
      let lastQuotaBroadcastAt = 0;
      const timeoutTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.appendThreadLog(
          runtime.threadId,
          `\r\n\x1b[33m[超时保护]\x1b[0m 子 CLI 执行超过 90 秒，安全收尾当前输出。\r\n`
        );
        this.deps.ptyManager.kill(runtime.threadId);
        resolve(0);
      }, 90_000);

      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        this.deps.ptyManager.kill(runtime.threadId);
        resolve(1);
      };
      runtime.abortController.signal.addEventListener('abort', onAbort, { once: true });

      void this.deps.ptyManager
        .spawnProcess({
          id: runtime.threadId,
          command: agent.executablePath as string,
          args,
          cwd: executionDir,
          closeStdin: true,
          env: {
            ...envPatch,
            // 显式清空主控标识，防止子进程递归获取指挥权
            AGENT_OFFICE_ROLE: 'worker',
          },
          onData: (chunk) => {
            this.appendThreadLog(runtime.threadId, chunk);
            const quotaChanged = this.deps.quotaTracker?.ingestPtyChunk(agent.id, chunk) ?? false;
            const outDelta = estimateTokenCount(chunk);
            if (outDelta > 0) {
              const curUsage = this.threadUsageMap.get(thread.id) ?? {
                usedTokens: 0,
                promptTokens: 0,
                completionTokens: 0,
              };
              this.threadUsageMap.set(thread.id, {
                promptTokens: curUsage.promptTokens,
                completionTokens: curUsage.completionTokens + outDelta,
                usedTokens: curUsage.usedTokens + outDelta,
              });
            }
            if (quotaChanged) {
              const now = Date.now();
              if (now - lastQuotaBroadcastAt >= 600) {
                lastQuotaBroadcastAt = now;
                this.broadcastAgentsUpdated(thread.sessionId);
              }
            }
            try {
              const current = this.deps.repo.getThreadById(runtime.threadId);
              if (current && current.status === 'RUNNING') {
                const nextProgress = Math.min(82, current.progress + 3);
                const updated = this.deps.repo.updateThread(runtime.threadId, {
                  progress: nextProgress,
                });
                if (updated) {
                  this.emit({ type: 'THREAD_UPDATED', thread: updated });
                }
              }
            } catch {
              // 忽略内核关闭后残留流触发的数据库关闭异常
            }
          },
          onExit: (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutTimer);
            runtime.abortController.signal.removeEventListener('abort', onAbort);
            this.appendThreadLog(
              runtime.threadId,
              `\r\n\x1b[90m[进程退出 code=${code}]\x1b[0m\r\n`
            );
            this.broadcastAgentsUpdated(thread.sessionId);
            resolve(code);
          },
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutTimer);
          const msg = err instanceof Error ? err.message : String(err);
          this.appendThreadLog(runtime.threadId, `\r\n\x1b[31m[启动失败]\x1b[0m ${msg}\r\n`);
          resolve(1);
        });
    });
  }

  private buildWorkerPrompt(thread: ThreadNode, thinkingLevel: ThinkingLevel = 'medium'): string {
    const cliAttachments = this.deps.uploadManager.formatAttachmentsForCli(thread.attachments);
    const thinkingHint =
      thinkingLevel === 'high'
        ? '[推理模式: 深度思考] 请充分推演架构边界、异常路径与潜在副作用，确保实现严谨完备。'
        : thinkingLevel === 'low'
          ? '[推理模式: 快速响应] 请直接切入主题并给出精炼准确的结果或最小必要修改。'
          : '';
    const parts = [
      thinkingHint,
      `任务标题: ${thread.title}`,
      thread.targetFiles.length > 0 ? `目标文件: ${thread.targetFiles.join(', ')}` : '',
      thread.reworkReason ? `上次返工纠偏要求: ${thread.reworkReason}` : '',
      `执行规范:\n${thread.executionSpec}`,
      cliAttachments,
    ];
    return parts.filter(Boolean).join('\n\n');
  }

  private appendThreadLog(threadId: string, chunk: string): void {
    const runtime = this.activeThreads.get(threadId);
    if (runtime) {
      runtime.logBuffer = (runtime.logBuffer + chunk).slice(-120_000);
    }

    const stripped = chunk
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const latestLine = stripped[stripped.length - 1];

    try {
      const thread = this.deps.repo.getThreadById(threadId);
      if (thread) {
        this.deps.repo.updateThread(threadId, {
          latestLine: latestLine ? latestLine.slice(0, 140) : thread.latestLine,
          logSnapshot: runtime?.logBuffer ?? (thread.logSnapshot + chunk).slice(-120_000),
        });

        this.emit({
          type: 'PTY_DATA',
          threadId,
          sessionId: thread.sessionId,
          data: chunk,
          timestamp: Date.now(),
        });
      }
    } catch {
      // 忽略服务关闭后残留子进程输出的日志写库异常
    }
  }

  private buildReworkReason(exitCode: number, logs: string): string {
    const lower = logs.toLowerCase();
    if (lower.includes('api key') || lower.includes('unauthorized') || lower.includes('login')) {
      return '目标 CLI 缺少有效的模型 API 认证凭据';
    }
    if (lower.includes('enoent') || lower.includes('not found')) {
      return '目标文件或命令行依赖不存在';
    }
    if (lower.includes('type') && lower.includes('error')) {
      return '存在 TypeScript 类型校验错误需要修复';
    }
    return `子任务进程非正常退出 (exitCode=${exitCode})，需核验输出并重试`;
  }

  private recomputeSessionCompletion(sessionId: string): void {
    const session = this.deps.repo.getSessionById(sessionId);
    if (!session) return;
    const threads = this.deps.repo.listThreadsBySession(sessionId);
    if (threads.length === 0) return;

    const totalProgress = threads.reduce((sum, t) => sum + t.progress, 0);
    const avgProgress = Math.round(totalProgress / threads.length);
    const allFinished = threads.every((t) => t.status === 'DONE' || t.status === 'FAILED');

    const updated = this.deps.repo.updateSession(sessionId, {
      progress: allFinished && threads.every((t) => t.status === 'DONE') ? 100 : avgProgress,
      planStatus: allFinished ? 'COMPLETED' : 'EXECUTING',
    });

    if (updated) {
      this.emit({ type: 'SESSION_UPDATED', session: updated });
    }

    if (allFinished) {
      this.distillProjectMemory(session.workspacePath, threads);
    }
  }

  private distillProjectMemory(workspacePath: string, threads: ThreadNode[]): void {
    const passed = threads.filter((t) => t.status === 'DONE');
    if (passed.length === 0) return;

    const changedFiles = Array.from(
      new Set(
        passed.flatMap((t) => [
          ...(t.receipt?.files.map((f) => f.path) ?? []),
          ...t.targetFiles,
        ])
      )
    ).slice(0, 6);

    const taskTitles = passed.map((t) => t.title).slice(0, 3).join('、');
    const fileNote = changedFiles.length > 0 ? `，涉及核心文件：${changedFiles.join(', ')}` : '';
    const summary = `已完成「${taskTitles}」${fileNote}；遵循单向 MCP 指挥棒与 Worktree 隔离验收流程。`;

    const memory: ProjectMemory = this.deps.repo.addMemory(workspacePath, summary);
    this.emit({ type: 'MEMORY_ADDED', memory });
  }

  // ============================================================================
  // 主控技术执行方案生成（真实结合 Skill、记忆、附件 + 可靠超时与结构化兜底）
  // ============================================================================

  private async generateExecutionPlanDraft(params: {
    session: { id: string; workspacePath: string };
    supervisorId: string;
    userGoal: string;
    attachments: Attachment[];
    matchedSkill: SkillItem | null;
    memories: ProjectMemory[];
    availableAgents: AgentInfo[];
    feedbackHistory: string[];
    assessment: ComplexityAssessment;
    supervisorRoute?: ModelRouteDecision;
    workerRoutePreview?: ModelRouteDecision;
  }): Promise<PlanDraftResult> {
    const supervisor = this.findAgentByIdOrName(params.supervisorId, params.supervisorId);
    const workers = this.selectCandidateWorkers(params.availableAgents, params.supervisorId);
    const prompt = this.buildSupervisorPlanningPrompt(params, workers);
    const thinkingLevel = params.assessment.level;

    // 轻量问答且无附件/历史修订/Skill 约束时直接走快速结构化方案，避免冗余拉起一次主控规划进程
    if (
      thinkingLevel === 'low' &&
      params.attachments.length === 0 &&
      params.feedbackHistory.length === 0 &&
      !params.matchedSkill
    ) {
      return this.buildDeterministicPlanDraft(params, workers);
    }

    // 1. 优先通过最强思考模型所在的第三方 API 服务商生成完整拆解方案
    const useApiPlanner =
      params.supervisorRoute?.targetKind === 'api' || supervisor?.kind === 'api';
    if (useApiPlanner) {
      const apiAgentId =
        params.supervisorRoute?.targetKind === 'api'
          ? params.supervisorRoute.agentId
          : supervisor?.id;
      const customAgent = apiAgentId ? this.deps.repo.getCustomAgentById(apiAgentId) : null;
      const providerId =
        params.supervisorRoute?.providerId ?? customAgent?.providerId ?? supervisor?.providerId;
      const provider = providerId ? this.deps.repo.getProviderRawById(providerId) : null;
      if (provider && provider.apiKey) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 25_000);
          const plannerModelId =
            params.supervisorRoute?.modelId ??
            customAgent?.modelId ??
            provider.selectedModel ??
            'gpt-4o';
          let effectivePlannerModelId = plannerModelId;
          const plannerSystemPrompt =
            customAgent?.systemPrompt ||
            '你是 AgentOffice 的皇冠主控架构师，正在使用最强思考模型进行完整项目架构设计与任务拆解。请先输出完整可执行蓝图与文件边界，再交给经济型子 Agent 落地，严格输出 JSON 格式。';
          const estPlannerPrompt =
            this.deps.quotaTracker?.recordPromptTokens(
              apiAgentId ?? params.supervisorId,
              `${plannerSystemPrompt}\n${prompt}`,
              plannerModelId
            ) ?? estimateTokenCount(`${plannerSystemPrompt}\n${prompt}`);
          const responseText = await this.deps.providerRouter.generateResponse({
            provider,
            modelId: plannerModelId,
            thinkingLevel,
            lockModelId: Boolean(params.supervisorRoute?.modelId),
            systemPrompt: plannerSystemPrompt,
            userPrompt: prompt,
            attachments: params.attachments,
            abortSignal: controller.signal,
            onEffectiveModel: (resolution) => {
              effectivePlannerModelId = resolution.modelId;
              this.deps.quotaTracker?.setAgentThinkingLevel(
                apiAgentId ?? params.supervisorId,
                thinkingLevel,
                resolution.modelId
              );
              this.broadcastAgentsUpdated(params.session.id);
            },
            onTelemetry: (telemetry) => {
              this.deps.quotaTracker?.reconcileApiTelemetry(
                apiAgentId ?? params.supervisorId,
                effectivePlannerModelId,
                telemetry,
                estPlannerPrompt,
                0
              );
              this.broadcastAgentsUpdated(params.session.id);
            },
          });
          clearTimeout(timer);
          const parsed = this.tryParsePlanJson(responseText, workers);
          if (parsed) return parsed;
        } catch {
          // 降级到 CLI 规划或结构化方案生成器
        }
      }
    }

    // 2. 若主控或选出的最强模型对应已安装本地 CLI，尝试带 MCP 配置的非交互规划（12 秒超时保护）
    const plannerCliAgent =
      (params.supervisorRoute?.targetKind === 'cli'
        ? this.findAgentByIdOrName(params.supervisorRoute.agentId, params.supervisorId)
        : undefined) ?? supervisor;
    if (
      plannerCliAgent?.kind === 'cli' &&
      plannerCliAgent.installed &&
      plannerCliAgent.executablePath
    ) {
      const cliModelOverride =
        params.supervisorRoute?.targetKind === 'cli' &&
        params.supervisorRoute.modelId &&
        params.supervisorRoute.modelId !== 'default-model'
          ? params.supervisorRoute.modelId
          : undefined;
      const cliOutput = await this.tryRunCliPlanner(
        plannerCliAgent,
        prompt,
        params.session.workspacePath,
        thinkingLevel,
        cliModelOverride
      );
      if (cliOutput) {
        const parsed = this.tryParsePlanJson(cliOutput, workers);
        if (parsed) return parsed;
      }
    }

    // 3. 高质量结构化方案兜底（真实整合已上传文档/图片信息、Skill 框架、项目记忆与分层成本路由）
    return this.buildDeterministicPlanDraft(params, workers);
  }

  private async tryRunCliPlanner(
    supervisor: AgentInfo,
    prompt: string,
    cwd: string,
    thinkingLevel: ThinkingLevel = 'medium',
    modelOverride?: string
  ): Promise<string | null> {
    if (!supervisor.executablePath) return null;
    const mcpConfigPath = this.deps.getSupervisorMcpConfigPath();
    const model = modelOverride?.trim();

    let args: string[];
    if (supervisor.id === 'claude') {
      args = ['-p', prompt, '--effort', thinkingLevel, '--output-format', 'text'];
      if (model) {
        args.push('--model', model);
      }
      if (mcpConfigPath && fs.existsSync(mcpConfigPath)) {
        args.push('--mcp-config', mcpConfigPath);
      }
    } else if (supervisor.id === 'codex') {
      args = [
        'exec',
        '-c',
        `model_reasoning_effort=${thinkingLevel}`,
        '--skip-git-repo-check',
        '--cd',
        cwd,
      ];
      if (model) {
        args.push('-m', model);
      }
      args.push(prompt);
    } else if (supervisor.id === 'opencode') {
      args = ['run'];
      if (model) {
        args.push('-m', model);
      }
      args.push(prompt);
    } else {
      return null;
    }

    const plannerTimeoutMs =
      thinkingLevel === 'high' ? 60_000 : thinkingLevel === 'medium' ? 30_000 : 15_000;

    try {
      const { stdout } = await execFileAsync(supervisor.executablePath, args, {
        cwd,
        timeout: plannerTimeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          AGENT_OFFICE_ROLE: 'supervisor',
        },
      });
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  private buildSupervisorPlanningPrompt(
    params: {
      session: { workspacePath: string };
      userGoal: string;
      attachments: Attachment[];
      matchedSkill: SkillItem | null;
      memories: ProjectMemory[];
      feedbackHistory: string[];
      supervisorRoute?: ModelRouteDecision;
      workerRoutePreview?: ModelRouteDecision;
    },
    workers: AgentInfo[]
  ): string {
    const cliAtt = this.deps.uploadManager.formatAttachmentsForCli(params.attachments);
    const memoryBlock =
      params.memories.length > 0
        ? params.memories
            .slice(0, 5)
            .map((m) => `- ${m.ruleSummary}`)
            .join('\n')
        : '暂无历史项目记忆';

    const workerList = workers
      .map((w) => `- ${w.id} (${w.displayName}, ${w.roleTag ?? w.kind})`)
      .join('\n');

    const feedbackBlock =
      params.feedbackHistory.length > 0
        ? `\n[用户修改意见历史]\n${params.feedbackHistory.map((f, i) => `${i + 1}. ${f}`).join('\n')}`
        : '';

    return [
      `你正在为工作区 ${params.session.workspacePath} 制定《技术执行与任务拆解方案书》。`,
      params.supervisorRoute
        ? `[分层成本调度规范]\n主控当前使用最强思考模型（${params.supervisorRoute.modelId}）。请务必先把系统设计、数据流边界、目标文件清单与完整执行规范拆解清楚，再分派给下游低成本子 Agent（${params.workerRoutePreview ? `${params.workerRoutePreview.agentName} / ${params.workerRoutePreview.modelId}` : '经济/免费模型'}）直接落地代码。`
        : '',
      `[用户目标]\n${params.userGoal}`,
      matchedSkillSection(params.matchedSkill),
      `[项目长期记忆]\n${memoryBlock}`,
      cliAtt,
      `[可派发成员清单]\n${workerList}`,
      feedbackBlock,
      `请严格返回 JSON 对象（不要额外解释）：
{
  "planMarkdown": "## 技术执行方案书\\n...",
  "proposedTasks": [
    {
      "agentId": "成员id",
      "title": "子任务标题",
      "executionSpec": "详细执行规范",
      "targetFiles": ["path/to/file"]
    }
  ]
}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private tryParsePlanJson(
    rawText: string,
    workers: AgentInfo[]
  ): PlanDraftResult | null {
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        planMarkdown?: unknown;
        proposedTasks?: Array<{
          agentId?: unknown;
          title?: unknown;
          executionSpec?: unknown;
          targetFiles?: unknown;
        }>;
      };

      if (typeof parsed.planMarkdown !== 'string' || !Array.isArray(parsed.proposedTasks)) {
        return null;
      }

      const fallbackWorker = workers[0];
      const tasks: ProposedTask[] = parsed.proposedTasks
        .filter((t) => typeof t.title === 'string' && t.title.trim().length > 0)
        .map((t, idx) => {
          const requestedId = typeof t.agentId === 'string' ? t.agentId : '';
          const matchedWorker =
            workers.find((w) => w.id === requestedId || w.name === requestedId) ??
            fallbackWorker;
          const targetFiles = Array.isArray(t.targetFiles)
            ? t.targetFiles.filter((f): f is string => typeof f === 'string')
            : [];
          return {
            id: `task_${idx + 1}`,
            agentId: matchedWorker?.id ?? 'claude',
            agentName: matchedWorker?.displayName ?? 'Claude Code',
            title: String(t.title).trim(),
            executionSpec:
              typeof t.executionSpec === 'string' && t.executionSpec.trim()
                ? t.executionSpec.trim()
                : String(t.title).trim(),
            targetFiles,
            estimatedOrder: idx + 1,
          };
        });

      if (tasks.length === 0) return null;
      return {
        planMarkdown: parsed.planMarkdown.trim(),
        proposedTasks: tasks,
      };
    } catch {
      return null;
    }
  }

  private buildDeterministicPlanDraft(
    params: {
      session: { workspacePath: string };
      supervisorId: string;
      userGoal: string;
      attachments: Attachment[];
      matchedSkill: SkillItem | null;
      memories: ProjectMemory[];
      feedbackHistory: string[];
      assessment: ComplexityAssessment;
      supervisorRoute?: ModelRouteDecision;
      workerRoutePreview?: ModelRouteDecision;
    },
    workers: AgentInfo[]
  ): PlanDraftResult {
    const primaryWorker = params.workerRoutePreview
      ? {
          id: params.workerRoutePreview.agentId,
          name: params.workerRoutePreview.agentId,
          displayName: params.workerRoutePreview.agentName,
          roleTag: '成本路由主力',
        }
      : workers[0] ?? {
          id: params.supervisorId,
          name: params.supervisorId,
          displayName: params.supervisorId,
          roleTag: '全栈架构师',
        };
    const secondaryWorker = workers.find((w) => w.id !== primaryWorker.id) ?? primaryWorker;

    const extractedFiles = this.extractFilePathsFromText(
      [
        params.userGoal,
        ...params.attachments.map((a) => a.previewText ?? ''),
      ].join('\n')
    );

    const attachmentNotes = params.attachments.map((att) => {
      const preview = att.previewText
        ? `\n  > 摘录：${att.previewText.slice(0, 180).replace(/\n+/g, ' ')}…`
        : '';
      return `- \`${att.originalName}\` (${att.kind}, ${(att.size / 1024).toFixed(1)} KB · \`${att.localPath}\`)${preview}`;
    });

    const memoryLines = params.memories
      .slice(0, 3)
      .map((m) => `- ${m.ruleSummary}`);

    const feedbackLines = params.feedbackHistory.map(
      (f, idx) => `- 修订轮次 #${idx + 1}：${f}`
    );

    const isRevised = params.feedbackHistory.length > 0;
    const revisionInstruction = isRevised
      ? `\n\n### 修订补充要求\n${params.feedbackHistory[params.feedbackHistory.length - 1]}`
      : '';

    const needVerificationSplit = shouldSplitVerificationTask(
      params.userGoal,
      params.attachments,
      extractedFiles
    );

    const proposedTasks: ProposedTask[] = [
      {
        id: 'task_1',
        agentId: primaryWorker.id,
        agentName: primaryWorker.displayName,
        title: needVerificationSplit
          ? `核心实现：${params.userGoal.slice(0, 38)}`
          : params.userGoal.trim().slice(0, 46) || '指令执行',
        executionSpec: needVerificationSplit
          ? `基于目标需求「${params.userGoal}」在工作区 ${params.session.workspacePath} 落地核心代码实现。` +
            (params.matchedSkill ? `\n严格遵循技能规范 [${params.matchedSkill.name}]。` : '') +
            revisionInstruction
          : `请直接响应用户指令「${params.userGoal}」，并输出清晰、完整的结果反馈（若无明确代码改动要求则无需扫描或修改无关文件）。` +
            (params.matchedSkill ? `\n可参考技能规范 [${params.matchedSkill.name}]。` : '') +
            revisionInstruction,
        targetFiles: extractedFiles.slice(0, 4),
        estimatedOrder: 1,
      },
    ];

    if (needVerificationSplit) {
      proposedTasks.push({
        id: 'task_2',
        agentId: secondaryWorker.id,
        agentName: secondaryWorker.displayName,
        title: '类型检查、边界验证与变更核验',
        executionSpec:
          `对本次核心改动执行静态类型检查、异常边界核验与 Diff 验收，确保无回归问题。` +
          revisionInstruction,
        targetFiles: extractedFiles.slice(0, 2),
        estimatedOrder: 2,
      });
    }

    const mdSections: string[] = [
      `## 技术执行与任务拆解方案书${isRevised ? `（修订版 #${params.feedbackHistory.length}）` : ''}`,
      `### 1. 需求目标与工作区`,
      `- **工作区路径**：\`${params.session.workspacePath}\``,
      `- **思考强度调度**：${params.assessment.label} (${params.assessment.level.toUpperCase()} · 评分 ${params.assessment.score}/100 · ${params.assessment.reasons.join('；')})`,
      ...(params.supervisorRoute
        ? [
            `- **主控旗舰模型**：${params.supervisorRoute.agentName} (\`${params.supervisorRoute.modelId}\`) — 负责先完整拆解工程设计与接口边界`,
          ]
        : []),
      ...(params.workerRoutePreview
        ? [
            `- **子任务成本路由**：\`${getRouteStageMeta(params.workerRoutePreview.stage).label}\` · ${params.workerRoutePreview.agentName} (\`${params.workerRoutePreview.modelId}\`) — ${params.workerRoutePreview.reason}`,
          ]
        : []),
      `- **挂载 Skill**：${params.matchedSkill ? `\`${params.matchedSkill.name}\` — ${params.matchedSkill.description}` : '默认工程规范'}`,
      `- **核心任务**：${params.userGoal}`,
    ];

    if (attachmentNotes.length > 0) {
      mdSections.push(`### 2. 已解析的多模态附件上下文\n${attachmentNotes.join('\n')}`);
    }

    if (memoryLines.length > 0) {
      mdSections.push(`### 3. 注入的项目长期经验记忆\n${memoryLines.join('\n')}`);
    }

    if (feedbackLines.length > 0) {
      mdSections.push(`### 4. 指挥官修订反馈记录\n${feedbackLines.join('\n')}`);
    }

    mdSections.push(
      `### 拟派发子任务清单\n` +
        proposedTasks
          .map(
            (t, idx) =>
              `${idx + 1}. **${t.title}** → 委派 \`${t.agentName}\` ${
                t.targetFiles.length > 0 ? `(目标文件: \`${t.targetFiles.join('`, `')}\`)` : ''
              }`
          )
          .join('\n')
    );

    return {
      planMarkdown: mdSections.join('\n\n'),
      proposedTasks,
    };
  }

  private selectCandidateWorkers(
    agents: AgentInfo[],
    supervisorId: string
  ): AgentInfo[] {
    const installed = agents.filter((a) => a.installed);
    if (installed.length > 0) {
      // 优先让非主控成员干活；若仅安装主控一个，则由主控降级承担纯净子任务
      const nonSupervisor = installed.filter((a) => a.id !== supervisorId);
      return nonSupervisor.length > 0 ? nonSupervisor : installed;
    }
    const supervisor = agents.find((a) => a.id === supervisorId);
    return supervisor ? [supervisor] : agents.slice(0, 2);
  }

  private findAgentByIdOrName(idOrName: string, supervisorId: string): AgentInfo | undefined {
    const all = this.getAgents(supervisorId);
    const lower = idOrName.toLowerCase();
    return all.find(
      (a) =>
        a.id.toLowerCase() === lower ||
        a.name.toLowerCase() === lower ||
        a.displayName.toLowerCase() === lower
    );
  }

  private extractFilePathsFromText(text: string): string[] {
    const matches = text.match(/(?:packages|src|apps)\/[a-zA-Z0-9_.\-/]+\.[a-zA-Z0-9]+/g);
    if (!matches) return [];
    return Array.from(new Set(matches)).slice(0, 8);
  }
}

function matchedSkillSection(skill: SkillItem | null): string {
  if (!skill) return '';
  return `[挂载 Skill: ${skill.name}]\n${skill.content.slice(0, 2500)}`;
}
