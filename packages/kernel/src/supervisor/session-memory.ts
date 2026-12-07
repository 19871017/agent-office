import type {
  ChatMessage,
  ProjectMemory,
  ProjectMemoryCategory,
  ThreadNode,
} from '@agent-office/shared';
import { stripAnsiAndControl, stripModelThinkingTags } from './cli-output-cleaner.js';

const CATEGORY_LABEL_MAP: Record<ProjectMemoryCategory, string> = {
  preference: '偏好',
  architecture: '架构',
  pitfall: '避坑',
  experience: '经验',
};

function extractSearchTokens(query?: string): string[] {
  const cleaned = (query || '').toLowerCase().trim();
  if (!cleaned) return [];
  const tokens = new Set<string>();
  const latinMatches = cleaned.match(/[a-z0-9_.-]{2,}/g) ?? [];
  for (const t of latinMatches) tokens.add(t);
  const cjkRuns = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  return Array.from(tokens).slice(0, 24);
}

/**
 * 构建工作区跨会话长期记忆块：置顶项强制优先，其余按与当前指令相关性 + 时间新鲜度排序
 */
export function buildWorkspaceLongTermMemoryBlock(params: {
  memories: ProjectMemory[];
  query?: string;
  maxItems?: number;
  maxChars?: number;
}): string {
  const memories = params.memories ?? [];
  if (memories.length === 0) return '';

  const maxItems = params.maxItems ?? 6;
  const maxChars = params.maxChars ?? 1200;
  const queryTokens = extractSearchTokens(params.query);

  const pinned = memories.filter((m) => m.pinned);
  const regular = memories.filter((m) => !m.pinned);

  const scoredRegular = regular
    .map((m, idx) => {
      const hay = m.ruleSummary.toLowerCase();
      let hits = 0;
      for (const tok of queryTokens) {
        if (hay.includes(tok)) hits += 1;
      }
      return { mem: m, hits, recencyRank: regular.length - idx };
    })
    .sort((a, b) => {
      if (b.hits !== a.hits) return b.hits - a.hits;
      return b.mem.updatedAt - a.mem.updatedAt || b.recencyRank - a.recencyRank;
    })
    .map((entry) => entry.mem);

  const ordered = [...pinned, ...scoredRegular].slice(0, maxItems);
  const lines: string[] = ['[工作区长期记忆（跨会话持久生效）]'];
  let usedChars = lines[0].length;

  for (const m of ordered) {
    const label = CATEGORY_LABEL_MAP[m.category ?? 'experience'] ?? '经验';
    const star = m.pinned ? '★ ' : '';
    const line = `- ${star}[${label}] ${truncateCompact(m.ruleSummary, 220)}`;
    if (lines.length > 1 && usedChars + line.length + 1 > maxChars) break;
    lines.push(line);
    usedChars += line.length + 1;
  }

  return lines.length > 1 ? lines.join('\n') : '';
}

/**
 * 筛选会话中用于构建记忆和滚动摘要的对话消息（按时间升序）
 */
export function getRelevantConversationMessages(
  messages: ChatMessage[],
  excludeMessageId?: string
): ChatMessage[] {
  return (messages ?? []).filter((m) => {
    if (excludeMessageId && m.id === excludeMessageId) return false;
    return (
      m.type === 'USER_TEXT' ||
      m.type === 'EXECUTION_FEEDBACK' ||
      m.type === 'PLAN_APPROVAL_CARD' ||
      m.type === 'SUPERVISOR_PLAN'
    );
  });
}

function formatConversationLine(msg: ChatMessage, userMax = 280, replyMax = 420): string | null {
  if (msg.type === 'USER_TEXT') {
    const body = truncateCompact(msg.content, userMax);
    return body ? `- 指挥官: ${body}` : null;
  }
  if (msg.type === 'PLAN_APPROVAL_CARD' || msg.type === 'SUPERVISOR_PLAN') {
    const status = msg.planPayload?.status ?? 'PENDING';
    const taskNames = (msg.planPayload?.proposedTasks ?? [])
      .map((t) => t.title)
      .slice(0, 4)
      .join(' / ');
    return `- ${msg.senderName || '主控'} (执行方案 · ${status}): ${
      taskNames ? truncateCompact(taskNames, replyMax) : truncateCompact(msg.content, replyMax)
    }`;
  }
  if (msg.type === 'EXECUTION_FEEDBACK') {
    const body = truncateCompact(msg.content, replyMax);
    return body ? `- ${msg.senderName || '主控汇报'}: ${body}` : null;
  }
  return null;
}

/**
 * 确定性滚动前情摘要：将滑出最近窗口的早期消息压缩并与已有摘要合并（AI 提炼前的即时保底与降级方案）
 */
export function buildDeterministicRollingSummary(params: {
  previousSummary?: string;
  olderMessages: ChatMessage[];
  maxChars?: number;
}): string {
  const maxChars = params.maxChars ?? 900;
  const newPoints: string[] = [];
  for (const msg of params.olderMessages) {
    const line = formatConversationLine(msg, 120, 150);
    if (line) newPoints.push(line);
  }
  const prev = (params.previousSummary || '').trim();
  if (!prev && newPoints.length === 0) return '';

  const combinedLines = [
    ...(prev ? prev.split('\n').map((l) => l.trim()).filter(Boolean) : []),
    ...newPoints,
  ];
  const kept: string[] = [];
  let usedChars = 0;
  for (let i = combinedLines.length - 1; i >= 0; i -= 1) {
    const l = combinedLines[i];
    if (kept.length > 0 && usedChars + l.length + 1 > maxChars) break;
    kept.unshift(l);
    usedChars += l.length + 1;
  }
  return kept.join('\n').trim();
}

const ACTIVE_STATUSES = new Set([
  'PENDING',
  'DISPATCHING',
  'RUNNING',
  'REVIEWING',
  'REWORKING',
]);

function truncateCompact(text: string, maxChars: number): string {
  const compact = stripModelThinkingTags(stripAnsiAndControl(text))
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (!compact) return '';
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars).trimEnd()}…`;
}

function formatDurationSec(durationMs?: number): string {
  if (!durationMs || durationMs <= 0) return '--';
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function getPendingPlanCards(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter(
    (m) => m.type === 'PLAN_APPROVAL_CARD' && m.planPayload?.status === 'PENDING'
  );
}

/**
 * 构建当前会话的实时任务台账（进行中 / 待确认方案 / 失败 / 最近已完成）
 */
export function buildSessionTaskLedger(params: {
  threads: ThreadNode[];
  messages: ChatMessage[];
  maxThreads?: number;
}): string {
  const maxThreads = params.maxThreads ?? 8;
  const pendingPlans = getPendingPlanCards(params.messages);
  const threads = params.threads ?? [];

  if (threads.length === 0 && pendingPlans.length === 0) {
    return '';
  }

  const lines: string[] = ['[当前会话任务台账]'];

  if (pendingPlans.length > 0) {
    const latestPlan = pendingPlans[pendingPlans.length - 1];
    const tasks = latestPlan.planPayload?.proposedTasks ?? [];
    const taskTitles = tasks.map((t) => `「${t.title}」(${t.agentName})`).join('、');
    lines.push(
      `- ⏳ **待指挥官确认方案**：共 ${tasks.length} 项待派发子任务${
        taskTitles ? `：${truncateCompact(taskTitles, 240)}` : ''
      }`
    );
  }

  const activeThreads = threads.filter((t) => ACTIVE_STATUSES.has(t.status));
  const failedThreads = threads.filter((t) => t.status === 'FAILED');
  const doneThreads = threads.filter((t) => t.status === 'DONE');

  // 优先保留全部进行中任务，再按时间倒序补充最近失败与已完成任务
  const selected: ThreadNode[] = [...activeThreads];
  const recentFinished = [...failedThreads, ...doneThreads].sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  for (const thr of recentFinished) {
    if (selected.length >= maxThreads) break;
    if (!selected.some((s) => s.id === thr.id)) {
      selected.push(thr);
    }
  }

  for (const thr of selected) {
    if (ACTIVE_STATUSES.has(thr.status)) {
      const detail = thr.latestLine ? ` · ${truncateCompact(thr.latestLine, 90)}` : '';
      lines.push(
        `- 🔄 **[未完成/${thr.status}]** 「${thr.title}」→ 负责: ${thr.agentName} · 进度 ${thr.progress}%${detail}`
      );
    } else if (thr.status === 'FAILED') {
      const reason =
        thr.receipt?.summary || thr.reworkReason || thr.latestLine || '执行未通过';
      lines.push(
        `- ❌ **[失败未完成]** 「${thr.title}」→ 负责: ${thr.agentName} · 原因: ${truncateCompact(reason, 120)}`
      );
    } else {
      const dur = formatDurationSec(thr.receipt?.durationMs);
      const filesInfo =
        thr.receipt && thr.receipt.filesChanged > 0
          ? `改动 ${thr.receipt.filesChanged} 个文件`
          : '无代码改动';
      const summary = thr.receipt?.summary
        ? ` · ${truncateCompact(thr.receipt.summary, 110)}`
        : '';
      lines.push(
        `- ✅ **[已完成]** 「${thr.title}」→ 负责: ${thr.agentName} · ${dur} · ${filesInfo}${summary}`
      );
    }
  }

  return lines.join('\n');
}

/**
 * 构建当前会话最近的多轮对话记忆（按时间升序，自动排除当前正在发送的消息）
 */
export function buildRecentConversationHistory(params: {
  messages: ChatMessage[];
  excludeMessageId?: string;
  maxTurns?: number;
  maxChars?: number;
}): string {
  const maxTurns = params.maxTurns ?? 10;
  const maxChars = params.maxChars ?? 2200;

  const relevant = getRelevantConversationMessages(params.messages, params.excludeMessageId);
  if (relevant.length === 0) return '';

  const sliced = relevant.slice(-maxTurns);
  const formattedLines: string[] = [];

  for (const msg of sliced) {
    const line = formatConversationLine(msg, 280, 420);
    if (line) formattedLines.push(line);
  }

  if (formattedLines.length === 0) return '';

  // 控制总字符预算：优先保留最新对话（从后往前累加）
  const kept: string[] = [];
  let usedChars = 0;
  for (let i = formattedLines.length - 1; i >= 0; i--) {
    const line = formattedLines[i];
    if (kept.length > 0 && usedChars + line.length + 1 > maxChars) {
      break;
    }
    kept.unshift(line);
    usedChars += line.length + 1;
  }

  return ['[最近对话记忆（按时间顺序）]', ...kept].join('\n');
}

/**
 * 组合工作区长期记忆、会话滚动前情提要、实时任务台账与最近多轮对话记忆，按角色裁剪预算
 */
export function buildSessionMemoryContext(params: {
  threads: ThreadNode[];
  messages: ChatMessage[];
  excludeMessageId?: string;
  role: 'supervisor' | 'worker';
  rollingSummary?: string;
  memories?: ProjectMemory[];
  currentQuery?: string;
}): string {
  const isSupervisor = params.role === 'supervisor';
  const longTerm = buildWorkspaceLongTermMemoryBlock({
    memories: params.memories ?? [],
    query: params.currentQuery,
    maxItems: isSupervisor ? 6 : 4,
    maxChars: isSupervisor ? 1200 : 550,
  });
  const rollingBlock = params.rollingSummary?.trim()
    ? `[会话前情提要（早期对话压缩记忆）]\n${truncateCompact(
        params.rollingSummary,
        isSupervisor ? 900 : 450
      )}`
    : '';
  const ledger = buildSessionTaskLedger({
    threads: params.threads,
    messages: params.messages,
    maxThreads: isSupervisor ? 8 : 5,
  });
  const history = buildRecentConversationHistory({
    messages: params.messages,
    excludeMessageId: params.excludeMessageId,
    maxTurns: isSupervisor ? 10 : 6,
    maxChars: isSupervisor ? 2200 : 1000,
  });

  return [longTerm, rollingBlock, ledger, history].filter(Boolean).join('\n\n');
}

/**
 * 识别用户是否在追问当前/之前任务的完成情况或进度（排除明确要求开发/修改的新建指令）
 */
export function isTaskStatusInquiry(text: string): boolean {
  const cleaned = (text || '').trim();
  if (!cleaned || cleaned.length > 80) return false;

  const isStatusQuestionEnding =
    /(?:是否完成|完成了吗|完成没有|做好了吗|做好了没|好了吗|好了没|做到哪了?|进展如何|进度如何|什么状态|还有没完成)[？?！!。]*$/.test(
      cleaned
    );
  if (isStatusQuestionEnding) {
    return !/^(?:帮我|请|去|给我|麻烦).*(?:并|然后).*(?:实现|开发|新增|重构|修改|编写|创建|安装|改造|修复|搭建|接入|部署)/.test(
      cleaned
    );
  }

  const hasBuildAction =
    /(?:实现|开发|新增|重构|修改|编写|创建|安装|改造|修复|搭建|接入|部署)/.test(cleaned);
  if (hasBuildAction) return false;

  return /(?:进度|进展|什么状态|之前的任务|刚才的任务|上一个任务|上次.*任务|任务.*完)/.test(
    cleaned
  );
}

/**
 * 基于真实 SQLite thread_nodes 与待审批方案生成客观准确的进度汇报（CLI 超时/异常时的强兜底）
 */
export function buildDeterministicTaskStatusReport(params: {
  threads: ThreadNode[];
  messages: ChatMessage[];
}): string {
  const threads = params.threads ?? [];
  const pendingPlans = getPendingPlanCards(params.messages ?? []);
  const activeThreads = threads.filter((t) => ACTIVE_STATUSES.has(t.status));
  const failedThreads = threads.filter((t) => t.status === 'FAILED');
  const doneThreads = threads.filter((t) => t.status === 'DONE');

  if (threads.length === 0 && pendingPlans.length === 0) {
    return '当前会话还没有派发过任务或待确认方案；如果你需要我处理某项工作，请直接说明具体目标。';
  }

  const unfinishedCount = activeThreads.length + pendingPlans.length + failedThreads.length;
  const sections: string[] = [];

  if (unfinishedCount > 0) {
    const breakdown: string[] = [];
    if (activeThreads.length > 0) breakdown.push(`${activeThreads.length} 项执行中`);
    if (pendingPlans.length > 0) breakdown.push(`${pendingPlans.length} 项待确认方案`);
    if (failedThreads.length > 0) breakdown.push(`${failedThreads.length} 项失败/中断`);
    sections.push(
      `**结论：当前仍有未完成任务**（共 ${unfinishedCount} 项：${breakdown.join('，')}）。`
    );
  } else {
    sections.push(
      `**结论：当前会话暂无未完成任务**，最近 ${doneThreads.length} 项已派发任务均已完成。`
    );
  }

  if (activeThreads.length > 0) {
    sections.push(
      '### 🔄 进行中任务\n' +
        activeThreads
          .map(
            (t) =>
              `- **${t.title}**（负责：${t.agentName} · 状态：${t.status} · 进度 ${t.progress}%）${
                t.latestLine ? `\n  > 最新状态：${truncateCompact(t.latestLine, 120)}` : ''
              }`
          )
          .join('\n')
    );
  }

  if (pendingPlans.length > 0) {
    const latest = pendingPlans[pendingPlans.length - 1];
    const tasks = latest.planPayload?.proposedTasks ?? [];
    sections.push(
      '### ⏳ 待确认执行方案\n' +
        tasks
          .map((t, idx) => `${idx + 1}. **${t.title}** → 拟委派 ${t.agentName}`)
          .join('\n')
    );
  }

  if (failedThreads.length > 0) {
    sections.push(
      '### ❌ 失败 / 未通过任务\n' +
        failedThreads
          .slice(-4)
          .reverse()
          .map((t) => {
            const reason =
              t.receipt?.summary || t.reworkReason || t.latestLine || '执行未通过';
            return `- **${t.title}**（负责：${t.agentName}）：${truncateCompact(reason, 140)}`;
          })
          .join('\n')
    );
  }

  if (doneThreads.length > 0) {
    sections.push(
      '### ✅ 最近已完成任务\n' +
        doneThreads
          .slice(-4)
          .reverse()
          .map((t) => {
            const dur = formatDurationSec(t.receipt?.durationMs);
            const summary = t.receipt?.summary
              ? ` · ${truncateCompact(t.receipt.summary, 120)}`
              : '';
            return `- **${t.title}**（负责：${t.agentName} · 用时 ${dur}）${summary}`;
          })
          .join('\n')
    );
  }

  return sections.join('\n\n');
}
