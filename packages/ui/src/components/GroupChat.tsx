import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpRight,
  AtSign,
  Box,
  Brain,
  Check,
  ChevronDown,
  Crown,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Paperclip,
  Pencil,
  Puzzle,
  Send,
  Sparkles,
  Terminal,
  Upload,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  assessTaskComplexity,
  getThinkingLevelMeta,
  type AgentInfo,
  type Attachment,
  type ChatMessage,
  type PlanPayload,
  type ThinkingMode,
} from '@agent-office/shared';
import { RouteStageBadge, ThinkingLevelBadge } from './ThinkingLevelBadge';
import { useOfficeStore } from '../store/useOfficeStore';
import {
  formatBytes,
  formatDuration,
  formatTimeHms,
  getAgentStatusMeta,
  getThreadStatusMeta,
  SPRING_CONFIG,
} from '../utils/format';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import { groupThreadsIntoRuns } from '../utils/threadBatches';

/**
 * 清洗主 Agent 汇报正文：剥离任何原始终端日志代码块与命令行回显，保证主聊天窗仅呈现自然工作回报
 */
function sanitizeSupervisorReport(rawContent: string): string {
  const withoutTermBlocks = (rawContent || '').replace(
    /```(?:text|bash|sh|shell|console|terminal)?\s*\n[\s\S]*?```/gi,
    '',
  );
  const cleanLines = withoutTermBlocks
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (t.startsWith('$ ')) return false;
      if (t.startsWith('[AgentOffice]')) return false;
      if (t.startsWith('[进程退出')) return false;
      return true;
    });
  return cleanLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

interface PendingAttachmentItem {
  localId: string;
  fileName: string;
  size: number;
  uploading: boolean;
  previewObjectUrl?: string;
  attachment?: Attachment;
  error?: string;
}

/** 高亮正文中的 @Agent 与 /skill:xxx 标记 */
function renderFormattedText(content: string): React.ReactNode {
  const tokens = content.split(/(@[\w.-]+|\/skill:[^\s]+)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('@')) {
      return (
        <span
          key={idx}
          className="inline-block px-1.5 py-0.2 mx-0.5 rounded bg-ao-active text-ao-primary font-mono-tabular text-[12px]"
        >
          {part}
        </span>
      );
    }
    if (part.startsWith('/skill:')) {
      return (
        <span
          key={idx}
          className="inline-block px-1.5 py-0.2 mx-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-mono-tabular text-[12px]"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/** 方案确认单精密卡片子组件（支持渐进式展开） */
const PlanApprovalCard: React.FC<{
  message: ChatMessage;
  plan: PlanPayload;
}> = ({ message, plan }) => {
  const approvePlan = useOfficeStore((s) => s.approvePlan);
  const revisePlan = useOfficeStore((s) => s.revisePlan);
  const cancelPlan = useOfficeStore((s) => s.cancelPlan);

  const [reviseMode, setReviseMode] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [planExpanded, setPlanExpanded] = useState(false);

  const isPending = plan.status === 'PENDING';
  const topLineColor =
    plan.status === 'APPROVED'
      ? '#10B981'
      : plan.status === 'CANCELLED'
        ? '#EF4444'
        : '#F59E0B';

  const statusText =
    plan.status === 'APPROVED'
      ? '已批准 · 正在派发'
      : plan.status === 'REVISION_REQUESTED'
        ? '已提交修订意见'
        : plan.status === 'CANCELLED'
          ? '方案已取消'
          : '方案待确认';

  const handleApprove = async () => {
    setSubmitting(true);
    try {
      await approvePlan(plan.planId, message.id);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitRevise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedback.trim()) return;
    setSubmitting(true);
    try {
      await revisePlan(plan.planId, feedback.trim(), message.id);
      setFeedback('');
      setReviseMode(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setSubmitting(true);
    try {
      await cancelPlan(plan.planId, message.id);
    } finally {
      setSubmitting(false);
    }
  };

  const isLongMarkdown = plan.planMarkdown.length > 380;

  return (
    <div className="bg-ao-surface border border-ao-hairline rounded-lg overflow-hidden shadow-sm">
      <div className="h-[2px] w-full" style={{ backgroundColor: topLineColor }} />

      {/* 卡片顶栏 */}
      <div className="px-3.5 py-2 border-b border-ao-hairline flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 text-[12px]">
          <Puzzle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span className="text-ao-primary font-medium truncate">
            {plan.skillName ? `已挂载 [${plan.skillName}]` : '主控执行方案书'}
          </span>
          <span className="text-ao-muted">·</span>
          <span style={{ color: topLineColor }} className="font-medium shrink-0">
            {statusText}
          </span>
          {plan.revisionCount > 0 && (
            <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-ao-elevated border border-ao-hairline text-ao-secondary font-mono-tabular">
              v{plan.revisionCount + 1}
            </span>
          )}
          {plan.thinkingLevel && (
            <ThinkingLevelBadge
              level={plan.thinkingLevel}
              reason={plan.thinkingReason}
              testId="plan-thinking-badge"
            />
          )}
          {plan.workerRoutePreview && (
            <RouteStageBadge
              stage={plan.workerRoutePreview.stage}
              modelId={plan.workerRoutePreview.modelId}
              reason={plan.workerRoutePreview.reason}
              fallbackTrail={plan.workerRoutePreview.fallbackTrail}
              testId="plan-worker-route-badge"
            />
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isLongMarkdown && (
            <button
              type="button"
              onClick={() => setPlanExpanded((v) => !v)}
              className="text-[11px] text-ao-muted hover:text-ao-primary flex items-center gap-0.5 cursor-pointer"
            >
              <span>{planExpanded ? '收起全文' : '展开全文'}</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${planExpanded ? 'rotate-180' : ''}`}
              />
            </button>
          )}
          <span className="text-[11px] text-ao-muted font-mono-tabular">
            {formatTimeHms(message.timestamp)}
          </span>
        </div>
      </div>

      {/* Markdown 方案书正文（默认紧凑高度，点击展开全文） */}
      <div
        className={`px-3.5 py-2.5 ao-markdown overflow-y-auto ${
          planExpanded ? 'max-h-[420px]' : 'max-h-[168px]'
        }`}
      >
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{plan.planMarkdown}</ReactMarkdown>
      </div>

      {/* 拟派发子任务列表 */}
      {plan.proposedTasks.length > 0 && (
        <div className="px-3.5 pb-2.5">
          <div className="text-[11px] text-ao-muted mb-1.5 flex items-center justify-between">
            <span>拟派发子任务清单</span>
            <span className="font-mono-tabular">{plan.proposedTasks.length} 项</span>
          </div>
          <div className="border border-ao-hairline rounded-md divide-y divide-ao-hairline bg-ao-canvas">
            {plan.proposedTasks.map((task, index) => {
              const cliTheme = getCliTheme(task.agentId || task.agentName);
              return (
                <div key={task.id} className="px-3 py-1.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="text-ao-muted font-mono-tabular text-[11px]">
                        #{index + 1}
                      </span>
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded border text-[10.5px] font-mono-tabular shrink-0"
                        style={{
                          color: cliTheme.brandColor,
                          backgroundColor: cliTheme.softBg,
                          borderColor: cliTheme.borderTint,
                        }}
                      >
                        <CliBrandIcon agentIdOrName={task.agentId || task.agentName} size={11} />
                        <span>{task.agentName || task.agentId}</span>
                      </span>
                      <span className="text-ao-primary font-medium truncate">{task.title}</span>
                    </div>
                    {task.targetFiles.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1 pl-6">
                        {task.targetFiles.map((file) => (
                          <span
                            key={file}
                            className="text-[10.5px] text-ao-muted font-mono-tabular px-1.5 py-0.2 rounded bg-ao-hover"
                          >
                            {file}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 历史修订意见 */}
      {plan.feedbackHistory && plan.feedbackHistory.length > 0 && (
        <div className="px-3.5 pb-2.5 space-y-1">
          {plan.feedbackHistory.map((fb, idx) => (
            <div
              key={idx}
              className="text-[11.5px] text-ao-secondary bg-ao-canvas border-l-2 border-amber-500/60 px-2.5 py-1.5 rounded-r"
            >
              <span className="text-ao-muted font-mono-tabular mr-1.5">意见 #{idx + 1}:</span>
              {fb}
            </div>
          ))}
        </div>
      )}

      {/* 底部三按钮操作栏（仅待确认状态可用） */}
      {isPending && (
        <div className="px-3.5 py-2.5 bg-ao-elevated border-t border-ao-hairline">
          {reviseMode ? (
            <form onSubmit={handleSubmitRevise} className="space-y-2">
              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={2}
                placeholder="输入修改意见，例如：将鉴权模块拆分为独立测试线程..."
                className="w-full p-2.5 rounded-md bg-ao-surface border border-ao-strong focus:border-amber-500/60 outline-none text-[12.5px] text-ao-primary resize-none"
                autoFocus
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReviseMode(false)}
                  className="h-7 px-2.5 rounded-md border border-ao-hairline text-[11.5px] text-ao-secondary hover:text-ao-primary cursor-pointer"
                >
                  取消编辑
                </button>
                <button
                  type="submit"
                  disabled={submitting || !feedback.trim()}
                  className="h-7 px-3 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-[11.5px] font-medium hover:bg-amber-500/25 disabled:opacity-40 cursor-pointer"
                >
                  提交修改意见
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleApprove()}
                className="h-7 px-3 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[12px] font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>确认方案，立即派发</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setReviseMode(true)}
                className="h-7 px-3 rounded-md bg-ao-surface hover:bg-ao-hover border border-ao-hairline text-ao-secondary hover:text-ao-primary text-[12px] flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span>提出修改意见</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCancel()}
                className="h-7 px-2.5 rounded-md bg-transparent hover:bg-red-500/10 border border-transparent hover:border-red-500/30 text-ao-muted hover:text-red-600 dark:hover:text-red-300 text-[12px] flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>取消</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * 中间靠下主聊天协作区：
 * - 顶部：横向可滚动「在岗 CLI 矩阵」精致微卡片（Micro-Badges）
 * - 中部：单列居中阅读时间轴（max-w-[820px]）
 * - 底部：居中沉浸式指令发送舱（min-h-[104px] 自动增高至 240px + 快捷键胶囊底栏）
 */
export const GroupChat: React.FC = () => {
  const activeSession = useOfficeStore((s) => s.activeSession);
  const agents = useOfficeStore((s) => s.agents);
  const messages = useOfficeStore((s) => s.messages);
  const threads = useOfficeStore((s) => s.threads);
  const skills = useOfficeStore((s) => s.skills);
  const selectedThreadId = useOfficeStore((s) => s.selectedThreadId);
  const pendingMentionInsert = useOfficeStore((s) => s.pendingMentionInsert);
  const thinkingMode = useOfficeStore((s) => s.thinkingMode);

  const selectThread = useOfficeStore((s) => s.selectThread);
  const openStageFloat = useOfficeStore((s) => s.openStageFloat);
  const openSettings = useOfficeStore((s) => s.openSettings);
  const sendMessage = useOfficeStore((s) => s.sendMessage);
  const uploadAttachment = useOfficeStore((s) => s.uploadAttachment);
  const setPreviewAttachment = useOfficeStore((s) => s.setPreviewAttachment);
  const setThinkingMode = useOfficeStore((s) => s.setThinkingMode);
  const consumePendingMention = useOfficeStore((s) => s.consumePendingMention);

  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachmentItem[]>([]);
  const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false);

  // @ / / Command 快捷补全浮层状态
  const [commandMenu, setCommandMenu] = useState<{
    trigger: '@' | '/';
    query: string;
    startIndex: number;
  } | null>(null);
  const [commandHighlight, setCommandHighlight] = useState(0);

  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const thinkingDropdownRef = useRef<HTMLDivElement | null>(null);
  const dragCounterRef = useRef(0);

  // 点击外部或按 Esc 自动收起思考档位菜单
  useEffect(() => {
    if (!thinkingMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        thinkingDropdownRef.current &&
        !thinkingDropdownRef.current.contains(e.target as Node)
      ) {
        setThinkingMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setThinkingMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [thinkingMenuOpen]);

  // 根据输入文本、附件大小与显式 Skill 实时预判复杂度
  const liveComplexity = useMemo(() => {
    const skillMatch = inputText.match(/\/skill:([^\s]+)/);
    const attachmentTotalBytes = pendingAttachments.reduce((sum, item) => sum + item.size, 0);
    return assessTaskComplexity({
      text: inputText,
      attachmentCount: pendingAttachments.length,
      attachmentTotalBytes,
      skillName: skillMatch?.[1],
      mode: thinkingMode,
    });
  }, [inputText, pendingAttachments, thinkingMode]);

  const hasComposerDraft =
    inputText.trim().length > 0 || pendingAttachments.length > 0;

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  // 监听来自全局 ⌘K 面板 / 底部栏等外部组件的文本插入事件
  useEffect(() => {
    const onInsert = (evt: Event) => {
      const detail = (evt as CustomEvent<string | { text?: string }>).detail;
      const text = typeof detail === 'string' ? detail : detail?.text;
      if (!text) return;
      setInputText((prev) => {
        const prefix = prev && !prev.endsWith(' ') ? `${prev} ` : prev;
        return `${prefix}${text}`;
      });
      requestAnimationFrame(() => textareaRef.current?.focus());
    };
    window.addEventListener('ao:insert-composer-text', onInsert);
    return () => window.removeEventListener('ao:insert-composer-text', onInsert);
  }, []);

  // 输入框随内容自动增高（104px 起步，最高 240px）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(240, Math.max(104, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [inputText]);

  useEffect(() => {
    if (!pendingMentionInsert) return;
    setInputText((prev) => {
      const prefix = prev && !prev.endsWith(' ') ? `${prev} ` : prev;
      return `${prefix}@${pendingMentionInsert} `;
    });
    consumePendingMention();
    textareaRef.current?.focus();
  }, [pendingMentionInsert, consumePendingMention]);

  useEffect(() => {
    return () => {
      pendingAttachments.forEach((item) => {
        if (item.previewObjectUrl) URL.revokeObjectURL(item.previewObjectUrl);
      });
    };
  }, []);

  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills]);
  const readyAgents = useMemo(() => agents.filter((a) => a.installed), [agents]);

  const supervisorAgent = useMemo(() => {
    if (!activeSession) return agents.find((a) => a.isSupervisor) ?? agents[0];
    return (
      agents.find((a) => a.id === activeSession.supervisorAgentId) ??
      agents.find((a) => a.isSupervisor) ??
      agents[0]
    );
  }, [agents, activeSession]);

  // 在岗 CLI 矩阵排序：主控最前 -> 已安装优先 -> 名称排序
  const matrixAgents = useMemo(() => {
    return [...agents].sort((a, b) => {
      const aSup = Number(a.id === supervisorAgent?.id);
      const bSup = Number(b.id === supervisorAgent?.id);
      if (aSup !== bSup) return bSup - aSup;
      const aInst = Number(a.installed);
      const bInst = Number(b.installed);
      if (aInst !== bInst) return bInst - aInst;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [agents, supervisorAgent?.id]);

  const commandCandidates = useMemo(() => {
    if (!commandMenu) return [];
    const q = commandMenu.query.toLowerCase();
    if (commandMenu.trigger === '@') {
      return readyAgents
        .filter(
          (a) =>
            a.name.toLowerCase().includes(q) || a.displayName.toLowerCase().includes(q),
        )
        .map((a) => ({
          id: a.id,
          agentId: a.id,
          label: a.displayName,
          subLabel: `@${a.name}`,
          insertText: `@${a.name} `,
          kind: a.kind,
        }));
    }
    return enabledSkills
      .filter((sk) => sk.name.toLowerCase().includes(q))
      .map((sk) => ({
        id: sk.id,
        agentId: undefined,
        label: sk.name,
        subLabel: sk.description || 'Skill SOP',
        insertText: `/skill:${sk.name} `,
        kind: 'skill' as const,
      }));
  }, [commandMenu, readyAgents, enabledSkills]);

  const detectCommandTrigger = (value: string, cursorPos: number) => {
    const beforeCursor = value.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)([@/])([^\s]*)$/);
    if (match) {
      const trigger = match[1] as '@' | '/';
      const query = match[2];
      const startIndex = beforeCursor.length - query.length - 1;
      setCommandMenu({ trigger, query, startIndex });
      setCommandHighlight(0);
    } else {
      setCommandMenu(null);
    }
  };

  const applyCommandCandidate = (insertText: string) => {
    if (!commandMenu || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart ?? inputText.length;
    const before = inputText.slice(0, commandMenu.startIndex);
    const after = inputText.slice(cursorPos);
    const next = `${before}${insertText}${after}`;
    setInputText(next);
    setCommandMenu(null);
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      const pos = before.length + insertText.length;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(pos, pos);
    });
  };

  const handleUploadFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      for (const file of list) {
        const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const isImage = file.type.startsWith('image/');
        const previewObjectUrl = isImage ? URL.createObjectURL(file) : undefined;

        setPendingAttachments((prev) => [
          ...prev,
          {
            localId,
            fileName: file.name,
            size: file.size,
            uploading: true,
            previewObjectUrl,
          },
        ]);

        try {
          const uploaded = await uploadAttachment(file);
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? { ...item, uploading: false, attachment: uploaded }
                : item,
            ),
          );
        } catch (err) {
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    uploading: false,
                    error: err instanceof Error ? err.message : '上传失败',
                  }
                : item,
            ),
          );
        }
      }
    },
    [uploadAttachment],
  );

  const removePendingAttachment = (localId: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.previewObjectUrl) URL.revokeObjectURL(target.previewObjectUrl);
      return prev.filter((i) => i.localId !== localId);
    });
  };

  const handleSend = async () => {
    const trimmed = inputText.trim();
    const readyAtts = pendingAttachments
      .filter((i) => !i.uploading && i.attachment)
      .map((i) => i.attachment!);

    if ((!trimmed && readyAtts.length === 0) || sending) return;
    if (pendingAttachments.some((i) => i.uploading)) return;

    let targetAgentId: string | undefined;
    const mentionMatch = trimmed.match(/@([\w.-]+)/);
    if (mentionMatch) {
      const token = mentionMatch[1].toLowerCase();
      const matched = agents.find(
        (a) =>
          a.name.toLowerCase() === token ||
          a.displayName.toLowerCase() === token ||
          a.id.toLowerCase() === token,
      );
      if (matched) targetAgentId = matched.id;
    }

    let skillName: string | undefined;
    const skillMatch = trimmed.match(/\/skill:([^\s]+)/);
    if (skillMatch) {
      skillName = skillMatch[1];
    }

    setSending(true);
    try {
      await sendMessage({
        content: trimmed || '请查收附件并开始分析。',
        attachmentIds: readyAtts.map((a) => a.id),
        targetAgentId,
        skillName,
      });
      setInputText('');
      setCommandMenu(null);
      pendingAttachments.forEach((item) => {
        if (item.previewObjectUrl) URL.revokeObjectURL(item.previewObjectUrl);
      });
      setPendingAttachments([]);
    } finally {
      setSending(false);
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (commandMenu && commandCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCommandHighlight((i) => (i + 1) % commandCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCommandHighlight((i) => (i - 1 + commandCandidates.length) % commandCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyCommandCandidate(commandCandidates[commandHighlight].insertText);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setCommandMenu(null);
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSend();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleUploadFiles(imageFiles);
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDraggingOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  const threadMap = useMemo(() => {
    const map = new Map<string, (typeof threads)[number]>();
    threads.forEach((t) => map.set(t.id, t));
    return map;
  }, [threads]);

  const agentMap = useMemo(() => {
    const map = new Map<string, AgentInfo>();
    agents.forEach((a) => map.set(a.id, a));
    return map;
  }, [agents]);

  // 主聊天仅保留：我与主 Agent 对话 + 工作任务汇总反馈（过滤子 Agent 接单卡片与内部返工刷屏）
  const mainChatMessages = useMemo(() => {
    return messages.filter((msg) => {
      if (msg.type === 'THREAD_CARD') return false;
      if (
        msg.type === 'SYSTEM_EVENT' &&
        (msg.content.includes('未通过质检') || /触发第\s*\d+\s*次返工/.test(msg.content))
      ) {
        return false;
      }
      return true;
    });
  }, [messages]);

  const runBatches = useMemo(() => groupThreadsIntoRuns(threads), [threads]);
  const latestBatch = runBatches[0] ?? null;

  const liveThreads = useMemo(
    () =>
      (latestBatch?.threads ?? []).filter((t) =>
        ['PENDING', 'DISPATCHING', 'RUNNING', 'REVIEWING', 'REWORKING'].includes(t.status),
      ),
    [latestBatch],
  );

  // 历史/旧后端兜底：如果最新轮次已全部完成且消息中未含对应的 EXECUTION_FEEDBACK，则合成一条简洁结果反馈卡
  const showSyntheticLatestFeedback = useMemo(() => {
    if (!latestBatch || latestBatch.threads.length === 0 || liveThreads.length > 0) {
      return false;
    }
    const latestThreadIds = new Set(latestBatch.threads.map((t) => t.id));
    const hasNativeFeedback = mainChatMessages.some(
      (m) =>
        m.type === 'EXECUTION_FEEDBACK' &&
        ((m.linkedThreadId && latestThreadIds.has(m.linkedThreadId)) ||
          m.timestamp >= latestBatch.startedAt),
    );
    return !hasNativeFeedback;
  }, [latestBatch, liveThreads.length, mainChatMessages]);

  /** 工具底栏点击触发 @ 点名或 / 技能补全菜单 */
  const insertTriggerChar = (trigger: '@' | '/') => {
    const el = textareaRef.current;
    const currentVal = inputText;
    const cursorPos = el ? (el.selectionStart ?? currentVal.length) : currentVal.length;
    const before = currentVal.slice(0, cursorPos);
    const after = currentVal.slice(cursorPos);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const inserted = `${needsSpace ? ' ' : ''}${trigger}`;
    const nextVal = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    setInputText(nextVal);
    detectCommandTrigger(nextVal, nextCursor);
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(nextCursor, nextCursor);
    });
  };

  /** 点击在岗 CLI 微卡片直接插入 @agentName */
  const handleInsertAgentMention = (agentName: string) => {
    setInputText((prev) => {
      const prefix = prev && !prev.endsWith(' ') ? `${prev} ` : prev;
      return `${prefix}@${agentName} `;
    });
    setCommandMenu(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const quickPrompts = [
    '梳理当前项目架构并规划优化任务',
    '结合 /skill:qa-verification 执行质量审查',
    readyAgents[0] ? `@${readyAgents[0].name} 检查仓库状态并生成简报` : '',
  ].filter(Boolean);

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-full w-full flex flex-col bg-ao-canvas overflow-hidden"
    >
      {/* 拖拽上传覆盖提示层 */}
      <AnimatePresence>
        {draggingOver && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-4 z-40 rounded-xl bg-ao-glass backdrop-blur-md border border-dashed border-ao-strong flex flex-col items-center justify-center gap-2 pointer-events-none"
          >
            <Upload className="w-6 h-6 text-ao-secondary" />
            <span className="text-[13px] text-ao-primary font-medium">
              释放以上传开发文档或 UI 截图至当前会话
            </span>
            <span className="text-[11.5px] text-ao-muted">
              CLI 主控将直接读取本机绝对路径 · API 模型自动转码注入
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 顶部「在岗 CLI 矩阵」横向微卡片条（桌面端已收敛至 LeftRail 空间导轨，仅窄屏显示以释放垂直空间） */}
      <div className="md:hidden shrink-0 w-full px-4 sm:px-6 pt-2.5 pb-2 border-b border-ao-hairline bg-ao-canvas">
        <div className="w-full max-w-[820px] mx-auto flex items-center gap-2.5">
          <div className="shrink-0 flex items-center gap-1.5 pr-1">
            <span className="text-[11px] font-medium text-ao-secondary">在岗 CLI</span>
            <span className="px-1.5 py-0.2 rounded-full bg-ao-elevated border border-ao-hairline text-[10px] font-mono-tabular text-ao-muted">
              {readyAgents.length}
            </span>
          </div>

          <div
            data-testid="on-duty-cli-matrix"
            className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5"
          >
            {matrixAgents.map((agent) => {
              const cliTheme = getCliTheme(agent.id || agent.name, agent.kind);
              const statusMeta = getAgentStatusMeta(agent.status);
              const isSupervisor = agent.id === supervisorAgent?.id;
              const isSpinning =
                agent.status === 'RUNNING' ||
                agent.status === 'PLANNING' ||
                agent.status === 'AWAITING_PLAN_APPROVAL';
              const isError = agent.status === 'REWORKING';
              const isIdleReady = agent.installed && agent.status === 'IDLE';

              return (
                <button
                  key={agent.id}
                  type="button"
                  data-testid={`cli-micro-card-${agent.id}`}
                  onClick={() => handleInsertAgentMention(agent.name)}
                  title={`点击插入 @${agent.name}（${statusMeta.label}${agent.installed ? '' : ' · 未安装'}）`}
                  className={`group shrink-0 h-8 pl-1.5 pr-2.5 rounded-lg border bg-ao-surface hover:bg-ao-elevated transition-all flex items-center gap-2 cursor-pointer ${
                    agent.installed
                      ? 'border-ao-hairline hover:border-ao-strong'
                      : 'border-ao-hairline opacity-55'
                  }`}
                >
                  {/* 品牌色 SVG 图标底板 */}
                  <span
                    className="w-5 h-5 rounded-md border flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: cliTheme.softBg,
                      borderColor: cliTheme.borderTint,
                    }}
                  >
                    <CliBrandIcon
                      agentIdOrName={agent.id || agent.name}
                      kind={agent.kind}
                      size={12}
                    />
                  </span>

                  {/* 名称 + 皇冠 */}
                  <span className="text-[11.5px] font-medium text-ao-primary whitespace-nowrap">
                    {agent.displayName}
                  </span>
                  {isSupervisor && (
                    <Crown className="w-3 h-3 text-amber-500 shrink-0" aria-label="当前主控" />
                  )}

                  {/* CLI / API 类型角标 */}
                  <span
                    className="text-[9.5px] px-1 py-0.2 rounded font-mono-tabular uppercase border leading-tight shrink-0"
                    style={{
                      color: cliTheme.brandColor,
                      backgroundColor: cliTheme.softBg,
                      borderColor: cliTheme.borderTint,
                    }}
                  >
                    {cliTheme.badgeLabel}
                  </span>

                  {/* 状态灯：运行中旋转环 / 异常红点 / 空闲绿点 / 离线灰点 */}
                  {isSpinning ? (
                    <Loader2
                      className="w-3 h-3 animate-spin shrink-0"
                      style={{ color: statusMeta.color }}
                      aria-label={statusMeta.label}
                    />
                  ) : (
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      aria-label={statusMeta.label}
                      style={{
                        backgroundColor: isError
                          ? '#EF4444'
                          : isIdleReady
                            ? '#10B981'
                            : '#71717A',
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 居中阅读时间轴区（主 Agent 对话 + 工作任务反馈） */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6">
        <div className="w-full max-w-[840px] mx-auto h-full flex flex-col">
          {mainChatMessages.length === 0 && !showSyntheticLatestFeedback ? (
            <div className="flex-1 flex flex-col items-center justify-end pb-6 text-center">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-ao-surface border border-ao-hairline text-[11.5px] text-ao-secondary mb-3 shadow-sm">
                <Crown className="w-3.5 h-3.5 text-amber-500" />
                <span>
                  主控{' '}
                  <strong className="text-ao-primary font-medium">
                    {supervisorAgent?.displayName ?? '未配置'}
                  </strong>{' '}
                  就绪
                </span>
                <span className="text-ao-muted">·</span>
                <span className="font-mono-tabular text-ao-muted">
                  {readyAgents.length} 个工位在线
                </span>
              </div>

              <h2 className="text-[16px] font-medium tracking-tight text-ao-primary">
                与主 Agent 直接对话、下达任务或按需弹出工作台浮窗
              </h2>
              <p className="text-[12.5px] text-ao-muted mt-1.5 max-w-[520px]">
                主窗口专注呈现你与主 Agent 的对话及工作任务结果反馈；需要查看 2D 路由、3D 办公室或完整成员列表时点击顶栏随时弹出浮窗。
              </p>

              {/* 按需浮窗快捷胶囊 + 快捷指令 */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openStageFloat('2d')}
                  className="h-7 px-3 rounded-full bg-ao-surface hover:bg-ao-elevated border border-ao-hairline hover:border-ao-accent text-[11.5px] text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <LayoutGrid className="w-3 h-3 text-ao-accent" />
                  <span>打开 2D 路由浮窗</span>
                </button>
                <button
                  type="button"
                  onClick={() => openStageFloat('3d')}
                  className="h-7 px-3 rounded-full bg-ao-surface hover:bg-ao-elevated border border-ao-hairline hover:border-ao-accent text-[11.5px] text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Box className="w-3 h-3 text-ao-accent" />
                  <span>打开 3D 办公室</span>
                </button>
                <button
                  type="button"
                  onClick={() => openStageFloat('list')}
                  className="h-7 px-3 rounded-full bg-ao-surface hover:bg-ao-elevated border border-ao-hairline hover:border-ao-accent text-[11.5px] text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Users className="w-3 h-3 text-emerald-500" />
                  <span>查看完整办公列表</span>
                </button>
              </div>

              {/* 快捷指令微标签 */}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                {quickPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setInputText(prompt);
                      textareaRef.current?.focus();
                    }}
                    className="h-7 px-3 rounded-full bg-ao-surface hover:bg-ao-elevated border border-ao-hairline hover:border-ao-strong text-[11.5px] text-ao-secondary hover:text-ao-primary transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="py-5 space-y-5">
              {mainChatMessages.map((msg) => {
                // 1. 用户指令条目
                if (msg.type === 'USER_TEXT') {
                  return (
                    <div
                      key={msg.id}
                      className="pl-3.5 border-l-2 border-ao-strong space-y-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono-tabular font-semibold text-ao-secondary uppercase tracking-wider">
                          USER
                        </span>
                        <span className="text-[11px] text-ao-muted font-mono-tabular">
                          {formatTimeHms(msg.timestamp)}
                        </span>
                        {msg.skillUsed && (
                          <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-ao-elevated border border-ao-hairline text-amber-700 dark:text-amber-300 font-mono-tabular">
                            /skill:{msg.skillUsed}
                          </span>
                        )}
                      </div>
                      <div className="text-[13.5px] text-ao-primary leading-[1.65] whitespace-pre-wrap break-words">
                        {renderFormattedText(msg.content)}
                      </div>

                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="pt-1 flex flex-wrap gap-1.5">
                          {msg.attachments.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => setPreviewAttachment(att)}
                              className="h-7 px-2.5 rounded-md bg-ao-surface hover:bg-ao-elevated border border-ao-hairline hover:border-ao-strong flex items-center gap-1.5 text-[11.5px] text-ao-secondary hover:text-ao-primary transition-colors cursor-pointer"
                            >
                              {att.kind === 'image' ? (
                                <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <FileText className="w-3.5 h-3.5 text-ao-muted" />
                              )}
                              <span className="truncate max-w-[180px]">{att.originalName}</span>
                              <span className="text-[10.5px] text-ao-muted font-mono-tabular">
                                {formatBytes(att.size)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }

                // 2. 方案确认单 / 主控规划卡片
                if (
                  (msg.type === 'PLAN_APPROVAL_CARD' || msg.type === 'SUPERVISOR_PLAN') &&
                  msg.planPayload
                ) {
                  const sender = agentMap.get(msg.senderId);
                  return (
                    <div key={msg.id} className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11.5px]">
                        <Crown className="w-3.5 h-3.5 text-amber-500" />
                        <span className="font-medium text-ao-primary">
                          {msg.senderName || sender?.displayName || '皇冠主控'}
                        </span>
                        <span className="text-ao-muted">提交执行方案</span>
                      </div>
                      <PlanApprovalCard message={msg} plan={msg.planPayload} />
                    </div>
                  );
                }

                // 3. 主 Agent 工作任务完成汇报卡片（纯自然语言回报，不含终端黑框）
                if (msg.type === 'EXECUTION_FEEDBACK') {
                  const hasWarning =
                    msg.content.includes('❌') ||
                    msg.content.includes('未能完成') ||
                    msg.content.includes('未能通过');
                  const cleanedReport = sanitizeSupervisorReport(msg.content);
                  const barColor = hasWarning ? '#F59E0B' : '#10B981';

                  return (
                    <div
                      key={msg.id}
                      data-testid={`feedback-card-${msg.id}`}
                      className="bg-ao-surface border border-ao-hairline rounded-lg overflow-hidden shadow-sm"
                    >
                      <div className="h-[2px] w-full" style={{ backgroundColor: barColor }} />
                      <div className="px-3.5 py-2 border-b border-ao-hairline flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[12px]">
                          <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="font-semibold text-ao-primary">
                            {msg.senderName || '主控 Agent'} · 工作任务汇报
                          </span>
                          <span className="text-[11px] text-ao-muted font-mono-tabular">
                            {formatTimeHms(msg.timestamp)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openStageFloat('2d')}
                            className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                          >
                            <LayoutGrid className="w-3 h-3 text-ao-accent" />
                            <span>2D 路由</span>
                          </button>
                          {msg.linkedThreadId && (
                            <>
                              <button
                                type="button"
                                data-testid="feedback-open-worktree-btn"
                                onClick={() =>
                                  selectThread(msg.linkedThreadId!, true, true, 'receipt')
                                }
                                className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[11px] text-emerald-600 dark:text-emerald-400 hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                <span>代码工作树</span>
                              </button>
                              <button
                                type="button"
                                data-testid="feedback-open-terminal-btn"
                                onClick={() =>
                                  selectThread(msg.linkedThreadId!, true, true, 'terminal')
                                }
                                className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                              >
                                <Terminal className="w-3 h-3 text-ao-accent" />
                                <span>实时终端</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="px-3.5 py-2.5 ao-markdown text-[12.5px] max-h-[320px] overflow-y-auto">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {cleanedReport || '工作任务已执行完毕，请在右侧工作栏查看详细代码工作树与终端信息。'}
                        </ReactMarkdown>
                      </div>
                    </div>
                  );
                }

                // 4. 必要全局系统事件条目
                return (
                  <div
                    key={msg.id}
                    className="flex items-baseline gap-2.5 text-[12px] text-ao-muted pl-1"
                  >
                    <span className="text-[10.5px] text-ao-muted font-mono-tabular shrink-0">
                      {formatTimeHms(msg.timestamp)}
                    </span>
                    <span className="leading-relaxed break-words">{msg.content}</span>
                  </div>
                );
              })}

              {/* 历史/旧内核最新轮次结果汇报兜底卡片（纯净自然语言，无终端黑框） */}
              {showSyntheticLatestFeedback && latestBatch && (
                <div
                  data-testid="synthetic-run-feedback-card"
                  className="bg-ao-surface border border-ao-hairline rounded-lg overflow-hidden shadow-sm"
                >
                  <div
                    className="h-[2px] w-full"
                    style={{
                      backgroundColor: latestBatch.threads.some((t) => t.status === 'FAILED')
                        ? '#F59E0B'
                        : '#10B981',
                    }}
                  />
                  <div className="px-3.5 py-2 border-b border-ao-hairline flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12px]">
                      <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="font-semibold text-ao-primary">
                        {supervisorAgent?.displayName || '主控 Agent'} · 工作任务汇报（
                        {latestBatch.threads.filter((t) => t.status === 'DONE').length}/
                        {latestBatch.threads.length} 项完成）
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openStageFloat('2d')}
                        className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                      >
                        <LayoutGrid className="w-3 h-3 text-ao-accent" />
                        <span>2D 路由</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openStageFloat('list')}
                        className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                      >
                        <Users className="w-3 h-3 text-emerald-500" />
                        <span>完整列表</span>
                      </button>
                    </div>
                  </div>
                  <div className="px-3.5 py-2.5 space-y-2 text-[12.5px]">
                    {latestBatch.threads.map((thr) => {
                      const st = getThreadStatusMeta(thr.status);
                      const dur = thr.receipt?.durationMs
                        ? formatDuration(thr.receipt.durationMs)
                        : '--';
                      return (
                        <div
                          key={thr.id}
                          className="p-2.5 rounded-md bg-ao-canvas border border-ao-hairline flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span
                                className="text-[11px] font-medium shrink-0"
                                style={{ color: st.color }}
                              >
                                {thr.status === 'DONE' ? '✅' : '❌'} {st.label}
                              </span>
                              <span className="font-medium text-ao-primary truncate">
                                {thr.agentName} · {thr.title}
                              </span>
                              <span className="text-[11px] text-ao-muted font-mono-tabular shrink-0">
                                ({dur})
                              </span>
                            </div>
                            {thr.receipt?.summary && (
                              <div className="text-[11.5px] text-ao-secondary">
                                {thr.receipt.summary}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                            <button
                              type="button"
                              onClick={() => selectThread(thr.id, true, true, 'receipt')}
                              className="h-6 px-2 rounded bg-ao-surface hover:bg-ao-active border border-ao-hairline text-emerald-600 dark:text-emerald-400 cursor-pointer"
                            >
                              代码工作树
                            </button>
                            <button
                              type="button"
                              onClick={() => selectThread(thr.id, true, true, 'terminal')}
                              className="h-6 px-2 rounded bg-ao-surface hover:bg-ao-active border border-ao-hairline text-ao-secondary hover:text-ao-primary cursor-pointer"
                            >
                              终端
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <div ref={timelineEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* 底部居中悬浮指令输入舱 */}
      <div className="shrink-0 w-full px-4 sm:px-6 pb-4 pt-2">
        <div className="w-full max-w-[840px] mx-auto relative space-y-2">
          {/* 实时执行中任务自然语言进度条：主聊天区不暴露终端原始命令，需要时一键展开右栏终端与工作树 */}
          {liveThreads.length > 0 && (
            <div
              data-testid="chat-live-task-bar"
              className="px-3 py-2 rounded-lg bg-ao-surface border border-ao-accent/40 shadow-sm flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500 shrink-0" />
                <span className="font-medium text-ao-primary truncate">
                  主控正在协同 {liveThreads.map((t) => t.agentName).join(' · ')} 推进工作任务...
                </span>
                <span className="text-ao-muted font-mono-tabular shrink-0">
                  {Math.round(
                    liveThreads.reduce((sum, t) => sum + t.progress, 0) / liveThreads.length,
                  )}
                  %
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="live-bar-open-2d"
                  onClick={() => openStageFloat('2d')}
                  className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[10.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <LayoutGrid className="w-3 h-3 text-ao-accent" />
                  <span>2D 路由</span>
                </button>
                <button
                  type="button"
                  data-testid="live-bar-open-3d"
                  onClick={() => openStageFloat('3d')}
                  className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[10.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <Box className="w-3 h-3 text-ao-accent" />
                  <span>3D 办公室</span>
                </button>
                <button
                  type="button"
                  data-testid="live-bar-open-terminal"
                  onClick={() => selectThread(liveThreads[0].id, true, true, 'terminal')}
                  className="h-6 px-2 rounded bg-ao-canvas hover:bg-ao-active border border-ao-hairline text-[10.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <Terminal className="w-3 h-3 text-emerald-500" />
                  <span>右侧终端与代码树</span>
                </button>
              </div>
            </div>
          )}
          {/* @ / / Command 快捷补全浮层 */}
          <AnimatePresence>
            {commandMenu && commandCandidates.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={SPRING_CONFIG}
                className="absolute left-0 right-0 bottom-full mb-2 bg-ao-surface border border-ao-strong rounded-lg shadow-ao-card overflow-hidden z-30"
              >
                <div className="px-3 py-1.5 border-b border-ao-hairline flex items-center justify-between text-[11px] text-ao-muted">
                  <span>
                    {commandMenu.trigger === '@' ? '点名直通智能体' : '挂载 Skill 技能 SOP'}
                  </span>
                  <span className="font-mono-tabular">↑↓ / ↵</span>
                </div>
                <div className="max-h-[190px] overflow-y-auto py-1">
                  {commandCandidates.map((cand, idx) => (
                    <button
                      key={cand.id}
                      type="button"
                      onMouseEnter={() => setCommandHighlight(idx)}
                      onClick={() => applyCommandCandidate(cand.insertText)}
                      className={`w-full px-3 py-1.5 flex items-center justify-between text-left text-[12.5px] cursor-pointer ${
                        idx === commandHighlight ? 'bg-ao-active' : 'hover:bg-ao-hover'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {cand.kind === 'skill' ? (
                          <Puzzle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        ) : (
                          <CliBrandIcon
                            agentIdOrName={cand.agentId || cand.label}
                            kind={cand.kind}
                            size={13}
                            className="shrink-0"
                          />
                        )}
                        <span className="text-ao-primary font-medium truncate">{cand.label}</span>
                        <span className="text-[11px] text-ao-muted font-mono-tabular truncate">
                          {cand.subLabel}
                        </span>
                      </div>
                      <span className="text-[10px] text-ao-muted font-mono-tabular uppercase shrink-0">
                        {cand.kind}
                      </span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 沉浸式悬浮指令输入舱 */}
          <div
            data-testid="immersive-composer"
            className="rounded-xl bg-ao-surface border border-ao-hairline focus-within:border-ao-strong shadow-ao-card transition-colors"
          >
            {/* 待发送附件胶囊条 */}
            <AnimatePresence>
              {pendingAttachments.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="px-3.5 pt-2.5 flex flex-wrap gap-1.5"
                >
                  {pendingAttachments.map((item) => (
                    <div
                      key={item.localId}
                      className="h-7 pl-1.5 pr-1 rounded-md bg-ao-elevated border border-ao-hairline flex items-center gap-1.5 text-[11px]"
                    >
                      {item.previewObjectUrl ? (
                        <img
                          src={item.previewObjectUrl}
                          alt={item.fileName}
                          onClick={() => item.attachment && setPreviewAttachment(item.attachment)}
                          className="w-4 h-4 rounded-sm object-cover cursor-pointer"
                        />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-ao-muted" />
                      )}

                      <button
                        type="button"
                        onClick={() => item.attachment && setPreviewAttachment(item.attachment)}
                        className="text-ao-primary truncate max-w-[140px] hover:underline cursor-pointer"
                      >
                        {item.fileName}
                      </button>

                      <span className="text-[10px] text-ao-muted font-mono-tabular">
                        {item.uploading
                          ? '上传中…'
                          : item.error
                            ? '失败'
                            : formatBytes(item.size)}
                      </span>

                      <button
                        type="button"
                        aria-label={`移除附件 ${item.fileName}`}
                        onClick={() => removePendingAttachment(item.localId)}
                        className="p-0.5 text-ao-muted hover:text-ao-primary cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>

            {/* 宽敞多行指令输入框（min-h-[104px]，随内容自动撑高至 240px） */}
            <textarea
              ref={textareaRef}
              data-testid="composer-textarea"
              aria-label="研发指令输入框"
              value={inputText}
              onChange={(e) => {
                const val = e.target.value;
                setInputText(val);
                detectCommandTrigger(val, e.target.selectionStart ?? val.length);
              }}
              onKeyDown={handleTextareaKeyDown}
              onPaste={handlePaste}
              placeholder="输入研发指令，@点名直通 Agent，/ 选择 Skill，或直接拖入 SPEC 文档与 UI 截图..."
              className="w-full min-h-[104px] max-h-[240px] bg-transparent p-3.5 text-[14px] leading-[1.6] text-ao-primary placeholder:text-ao-muted outline-none resize-none overflow-y-auto"
            />

            {/* 精细工具底栏：左侧带快捷键胶囊微按钮 + 右侧高对比度 发送 ⌘⏎ */}
            <div className="px-3.5 pb-3 pt-2 border-t border-ao-hairline flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {/* 隐藏文件选择器 */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                {/* 胶囊微按钮 1：@ 点名 */}
                <button
                  type="button"
                  data-testid="composer-pill-mention"
                  onClick={() => insertTriggerChar('@')}
                  title="插入 @ 点名直通智能体"
                  className="h-7 px-2.5 rounded-full bg-ao-elevated hover:bg-ao-active border border-ao-hairline hover:border-ao-strong text-[11.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <AtSign className="w-3.5 h-3.5 text-ao-muted" />
                  <span>点名</span>
                  <kbd className="px-1 py-0.2 rounded bg-ao-surface border border-ao-hairline text-[10px] font-mono-tabular text-ao-muted">
                    @
                  </kbd>
                </button>

                {/* 胶囊微按钮 2：技能 SOP */}
                <button
                  type="button"
                  data-testid="composer-pill-skill"
                  onClick={() => insertTriggerChar('/')}
                  title="选择或挂载 Skill 技能 SOP"
                  className="h-7 px-2.5 rounded-full bg-ao-elevated hover:bg-ao-active border border-ao-hairline hover:border-ao-strong text-[11.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Puzzle className="w-3.5 h-3.5 text-amber-500" />
                  <span>技能 SOP</span>
                  <kbd className="px-1 py-0.2 rounded bg-ao-surface border border-ao-hairline text-[10px] font-mono-tabular text-ao-muted">
                    /
                  </kbd>
                </button>

                {/* 胶囊微按钮 3：📎 文档/截图 */}
                <button
                  type="button"
                  data-testid="composer-pill-attachment"
                  aria-label="上传附件文档或截图"
                  onClick={() => fileInputRef.current?.click()}
                  title="上传开发文档或 UI 截图（支持 ⌘V 直接粘贴截图）"
                  className="h-7 px-2.5 rounded-full bg-ao-elevated hover:bg-ao-active border border-ao-hairline hover:border-ao-strong text-[11.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Paperclip className="w-3.5 h-3.5 text-ao-muted" />
                  <span>文档/截图</span>
                  <kbd className="px-1 py-0.2 rounded bg-ao-surface border border-ao-hairline text-[10px] font-mono-tabular text-ao-muted">
                    ⌘V
                  </kbd>
                </button>

                {/* 胶囊微按钮 4：思考强度自适应 / 手动档位选择器 */}
                <div ref={thinkingDropdownRef} className="relative flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="composer-thinking-selector"
                    data-thinking-mode={thinkingMode}
                    onClick={() => setThinkingMenuOpen((v) => !v)}
                    title={
                      thinkingMode === 'auto'
                        ? '自适应思考调度：根据发送内容与附件复杂度自动调节模型推理强度'
                        : `已手动锁定思考档位：${getThinkingLevelMeta(thinkingMode).label}`
                    }
                    className="h-7 px-2.5 rounded-full bg-ao-elevated hover:bg-ao-active border border-ao-hairline hover:border-ao-strong text-[11.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {thinkingMode === 'auto' ? (
                      <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    ) : thinkingMode === 'high' ? (
                      <Brain className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                    ) : thinkingMode === 'low' ? (
                      <Zap className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    )}
                    <span>
                      {thinkingMode === 'auto'
                        ? '思考: 自适应'
                        : `思考: ${getThinkingLevelMeta(thinkingMode).label}`}
                    </span>
                    <ChevronDown
                      className={`w-3 h-3 text-ao-muted transition-transform ${
                        thinkingMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {thinkingMode === 'auto' && hasComposerDraft && (
                    <ThinkingLevelBadge
                      level={liveComplexity.level}
                      prefix="自动 → "
                      reason={`复杂度评分 ${liveComplexity.score}/100 · ${liveComplexity.reasons.join('；')}`}
                      testId="composer-thinking-preview"
                    />
                  )}

                  {thinkingMenuOpen && (
                    <div
                      data-testid="composer-thinking-menu"
                      className="absolute left-0 bottom-full mb-2 z-40 w-[252px] rounded-xl bg-ao-surface border border-ao-strong shadow-ao-modal p-1.5"
                    >
                      <div className="px-2 py-1 text-[10.5px] font-medium text-ao-muted flex items-center justify-between border-b border-ao-hairline mb-1">
                        <span>思考强度与模型调度</span>
                        {thinkingMode === 'auto' && hasComposerDraft && (
                          <span className="font-mono-tabular text-ao-secondary">
                            {liveComplexity.score}分
                          </span>
                        )}
                      </div>
                      {(
                        [
                          {
                            mode: 'auto' as ThinkingMode,
                            title: '自适应调度（推荐）',
                            desc: '按需求复杂度动态匹配快速 / 均衡 / 深度推理',
                            color: '#38BDF8',
                            Icon: Sparkles,
                          },
                          {
                            mode: 'low' as ThinkingMode,
                            title: '快速响应（低推理）',
                            desc: '简短问答或单点修改，低延迟优先',
                            color: '#10B981',
                            Icon: Zap,
                          },
                          {
                            mode: 'medium' as ThinkingMode,
                            title: '均衡思考（标准）',
                            desc: '常规工程实现与缺陷修复默认策略',
                            color: '#38BDF8',
                            Icon: Sparkles,
                          },
                          {
                            mode: 'high' as ThinkingMode,
                            title: '深度思考（高强度）',
                            desc: '锁定高推理预算与更强模型进行复杂推演',
                            color: '#A855F7',
                            Icon: Brain,
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = thinkingMode === opt.mode;
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            data-testid={`thinking-option-${opt.mode}`}
                            onClick={() => {
                              setThinkingMode(opt.mode);
                              setThinkingMenuOpen(false);
                            }}
                            className={`w-full px-2 py-1.5 rounded-lg text-left flex items-start justify-between gap-2 transition-colors cursor-pointer ${
                              selected ? 'bg-ao-active' : 'hover:bg-ao-hover'
                            }`}
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <opt.Icon
                                className="w-3.5 h-3.5 mt-0.5 shrink-0"
                                style={{ color: opt.color }}
                              />
                              <div className="min-w-0">
                                <div className="text-[12px] font-medium text-ao-primary leading-tight">
                                  {opt.title}
                                </div>
                                <div className="text-[10.5px] text-ao-muted leading-snug mt-0.5">
                                  {opt.desc}
                                </div>
                              </div>
                            </div>
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-ao-accent shrink-0 mt-0.5" />
                            )}
                          </button>
                        );
                      })}
                      <div className="mt-1 pt-1 border-t border-ao-hairline">
                        <button
                          type="button"
                          data-testid="open-routing-settings-from-composer"
                          onClick={() => {
                            setThinkingMenuOpen(false);
                            openSettings('routing');
                          }}
                          className="w-full px-2 py-1 rounded-md text-left text-[11px] text-ao-secondary hover:text-ao-primary hover:bg-ao-hover flex items-center justify-between cursor-pointer"
                        >
                          <span>配置免费优先与手工兜底模型</span>
                          <ArrowUpRight className="w-3 h-3 text-ao-muted" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 右侧：高对比度主色提交按钮 */}
              <button
                type="button"
                data-testid="composer-send-button"
                disabled={
                  sending ||
                  pendingAttachments.some((i) => i.uploading) ||
                  (!inputText.trim() && pendingAttachments.length === 0)
                }
                onClick={() => void handleSend()}
                className="h-8 px-3.5 rounded-lg bg-ao-btn hover:bg-ao-btn-hover text-ao-btn-text font-medium text-[12.5px] flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>执行指令</span>
                <span className="text-[10.5px] opacity-75 font-mono-tabular">⌘⏎</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
