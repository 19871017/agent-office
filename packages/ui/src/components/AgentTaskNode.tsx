import React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Cpu, FileDiff, Loader2, RotateCcw, Terminal } from 'lucide-react';
import type { ThreadNode } from '@agent-office/shared';
import { useOfficeStore } from '../store/useOfficeStore';
import { formatDuration, getThreadStatusMeta } from '../utils/format';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import {
  formatShortModelName,
  formatTokenCount,
  formatUsedTokensLabel,
  getUsageVisualTone,
  resolveAgentQuota,
} from '../utils/modelQuota';
import { extractLatestLogLines } from '../utils/threadBatches';
import { RouteStageBadge, ThinkingLevelBadge } from './ThinkingLevelBadge';

export interface AgentTaskNodeData {
  thread: ThreadNode;
  agentKind?: 'cli' | 'api';
  selected: boolean;
  [key: string]: unknown;
}

export type AgentTaskFlowNode = Node<AgentTaskNodeData, 'threadNode'>;

/**
 * 2D 工作流高质感自定义任务节点（宽度 268px，对标 Figma 02）：
 * - 顶部 3px 对应 CLI 品牌色边条
 * - 头部：CLI 品牌图标 + 名称 + 状态胶囊与耗时
 * - 中部：加粗任务标题 + 1 行等宽黑底实时终端日志摘要
 * - 底部：平滑动画进度条
 * - 悬停交互：节点微抬升 2px + 右上角上浮操作坞 [终端][Diff][重试]
 */
export const AgentTaskNode: React.FC<NodeProps<AgentTaskFlowNode>> = ({ data }) => {
  const { thread, agentKind, selected } = data;
  const selectThread = useOfficeStore((s) => s.selectThread);
  const interveneThread = useOfficeStore((s) => s.interveneThread);
  const agents = useOfficeStore((s) => s.agents);
  const providers = useOfficeStore((s) => s.providers);
  const customAgents = useOfficeStore((s) => s.customAgents);
  const threads = useOfficeStore((s) => s.threads);
  const ptyBuffers = useOfficeStore((s) => s.ptyBuffers);

  const meta = getThreadStatusMeta(thread.status);
  const cliTheme = getCliTheme(thread.agentId || thread.agentName, agentKind);
  const agentObj = agents.find((a) => a.id === thread.agentId);
  const quota = resolveAgentQuota({
    agent: agentObj,
    thread,
    providers,
    customAgents,
    threads,
    ptyBuffers,
  });
  const isRunningActive =
    thread.status === 'RUNNING' ||
    thread.status === 'DISPATCHING' ||
    thread.status === 'REVIEWING' ||
    thread.status === 'REWORKING';
  const threadUsedTokens = thread.usedTokens ?? quota.usedTokens ?? 0;
  const usageTone = getUsageVisualTone(threadUsedTokens, isRunningActive);
  const usedTokensText = formatUsedTokensLabel(threadUsedTokens);
  const progress =
    thread.status === 'DONE' ? 100 : Math.min(100, Math.max(0, Math.round(thread.progress)));

  const durationMs =
    thread.receipt?.durationMs ??
    (thread.updatedAt > thread.createdAt ? thread.updatedAt - thread.createdAt : undefined);

  const progressBarColor =
    thread.status === 'FAILED'
      ? '#EF4444'
      : thread.status === 'REWORKING'
        ? '#F97316'
        : thread.status === 'DONE'
          ? '#10B981'
          : cliTheme.brandColor;

  const liveLogLines = extractLatestLogLines(
    ptyBuffers[thread.id] || thread.logSnapshot,
    2,
  );
  const displayLogLines =
    liveLogLines.length > 0 ? liveLogLines : [thread.latestLine || meta.label];

  return (
    <div
      data-testid={`agent-task-node-${thread.id}`}
      className="group relative w-[268px] rounded-[10px] bg-ao-surface border transition-all duration-150 hover:-translate-y-[2px] cursor-pointer select-none"
      style={
        selected
          ? {
              borderColor: cliTheme.brandColor,
              boxShadow: `0 0 0 1px ${cliTheme.brandColor}, 0 8px 24px -10px ${cliTheme.brandColor}70`,
            }
          : {
              borderColor:
                thread.status === 'REWORKING'
                  ? 'rgba(249, 115, 22, 0.55)'
                  : 'var(--ao-border-hairline)',
              boxShadow: '0 4px 14px rgba(0, 0, 0, 0.14)',
            }
      }
    >
      <Handle type="target" position={Position.Top} />

      {/* 悬停右上角快捷操作坞（完全悬浮于节点上缘外部，不遮挡节点头部耗时与状态） */}
      <div
        data-testid={`node-quick-actions-${thread.id}`}
        className="nodrag nopan absolute -top-8 right-1.5 z-20 opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-within:opacity-100 focus-within:translate-y-0 transition-all duration-150 flex items-center gap-0.5 p-0.5 rounded-md bg-ao-elevated border border-ao-strong shadow-ao-card"
      >
        <button
          type="button"
          data-testid={`node-action-terminal-${thread.id}`}
          aria-label="查看终端"
          title="查看终端"
          onClick={(e) => {
            e.stopPropagation();
            selectThread(thread.id, true, true, 'terminal');
          }}
          className="h-6 px-1.5 rounded hover:bg-ao-active text-ao-secondary hover:text-ao-primary flex items-center gap-1 text-[10.5px] transition-colors cursor-pointer"
        >
          <Terminal className="w-3 h-3 text-ao-accent" />
          <span>终端</span>
        </button>

        <button
          type="button"
          data-testid={`node-action-diff-${thread.id}`}
          aria-label="查看 Diff"
          title="查看 Diff"
          onClick={(e) => {
            e.stopPropagation();
            selectThread(thread.id, true, true, 'receipt');
          }}
          className="h-6 px-1.5 rounded hover:bg-ao-active text-ao-secondary hover:text-ao-primary flex items-center gap-1 text-[10.5px] transition-colors cursor-pointer"
        >
          <FileDiff className="w-3 h-3 text-emerald-500" />
          <span>Diff</span>
        </button>

        <button
          type="button"
          data-testid={`node-action-retry-${thread.id}`}
          aria-label="重试"
          title="重试"
          onClick={(e) => {
            e.stopPropagation();
            void interveneThread(thread.id, { action: 'retry' });
          }}
          className="h-6 w-6 rounded hover:bg-ao-active text-ao-secondary hover:text-ao-primary flex items-center justify-center transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* 内层裁剪容器，确保顶部 3px 品牌条贴合圆角 */}
      <div className="rounded-[9px] overflow-hidden">
        {/* 顶部 3px 对应 CLI 品牌色边条 */}
        <div
          data-testid={`node-brand-strip-${thread.id}`}
          className="h-[3px] w-full"
          style={{ backgroundColor: cliTheme.brandColor }}
        />

        <div className="px-3 py-2.5 space-y-2">
          {/* 1. 头部区：CLI 品牌图标 + 名称 + 状态胶囊与耗时 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-5 h-5 rounded flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: cliTheme.softBg,
                  borderColor: cliTheme.borderTint,
                }}
              >
                <CliBrandIcon
                  agentIdOrName={thread.agentId || thread.agentName}
                  kind={agentKind}
                  size={12}
                />
              </span>
              <span className="text-[11.5px] font-medium text-ao-secondary truncate">
                {thread.agentName}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-ao-elevated border border-ao-hairline text-[10px] font-medium"
                style={{ color: meta.color }}
              >
                {isRunningActive ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                ) : (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: meta.color }}
                  />
                )}
                <span>{meta.label}</span>
              </span>
              <span className="text-[10.5px] text-ao-muted font-mono-tabular">
                {formatDuration(durationMs)}
              </span>
            </div>
          </div>

          {/* 2. 中部区：加粗任务标题 + 1 行等宽实时终端日志摘要 */}
          <div>
            <div
              className="text-[12.5px] font-semibold text-ao-primary truncate leading-snug"
              title={thread.title}
            >
              {thread.title}
            </div>
            <div
              data-testid={`node-model-quota-${thread.id}`}
              className="mt-1 flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular"
              title={`当前模型: ${quota.modelId} · 累计已用 ${usedTokensText}${
                (thread.promptTokens ?? quota.promptTokens) !== undefined
                  ? ` (输入 ${formatTokenCount(thread.promptTokens ?? quota.promptTokens ?? 0)} / 输出 ${formatTokenCount(
                      thread.completionTokens ?? quota.completionTokens ?? 0,
                    )})`
                  : ''
              }`}
            >
              <span className="flex items-center gap-1 min-w-0 text-ao-secondary">
                <Cpu className="w-2.5 h-2.5 shrink-0 text-ao-accent" />
                <span className="truncate">{formatShortModelName(quota.modelId)}</span>
                {(thread.thinkingLevel ?? quota.thinkingLevel) && (
                  <ThinkingLevelBadge
                    level={(thread.thinkingLevel ?? quota.thinkingLevel)!}
                    compact
                    reason={thread.thinkingReason}
                    testId={`node-thinking-level-${thread.id}`}
                  />
                )}
              </span>
              <span className="shrink-0 font-medium" style={{ color: usageTone.color }}>
                已用 {usedTokensText}
              </span>
            </div>
            <div
              data-testid={`node-terminal-preview-${thread.id}`}
              className="mt-1.5 px-2 py-1.5 rounded bg-ao-terminal border border-white/10 text-[10px] leading-[1.45] font-mono-tabular text-zinc-200 space-y-0.5 overflow-hidden"
            >
              {displayLogLines.map((line, idx) => (
                <div key={idx} className="flex items-center gap-1.5 min-w-0">
                  {idx === displayLogLines.length - 1 ? (
                    <span
                      className={`shrink-0 ${
                        isRunningActive
                          ? 'w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse'
                          : 'text-emerald-400'
                      }`}
                    >
                      {isRunningActive ? '' : '$'}
                    </span>
                  ) : (
                    <span className="text-zinc-500 shrink-0">›</span>
                  )}
                  <span className="truncate">{line}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 3. 底部区：路由阶梯徽章 + 平滑动画进度条 + 百分比 */}
          <div className="flex items-center gap-2 pt-0.5">
            {thread.routeStage && (
              <RouteStageBadge
                stage={thread.routeStage}
                modelId={thread.modelId}
                reason={thread.routeReason}
                fallbackTrail={thread.fallbackTrail}
                compact
                testId={`node-route-stage-${thread.id}`}
              />
            )}
            <div className="flex-1 h-[4px] rounded-full bg-ao-elevated overflow-hidden">
              <div
                className="h-full rounded-full transition-[width] duration-300 ease-out"
                style={{
                  width: `${progress}%`,
                  backgroundColor: progressBarColor,
                }}
              />
            </div>
            <div className="flex items-center gap-1 text-[10.5px] font-mono-tabular text-ao-secondary shrink-0">
              {thread.attempt > 1 && (
                <span className="text-amber-600 dark:text-amber-400">#{thread.attempt}</span>
              )}
              <span>{progress}%</span>
            </div>
          </div>
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} />
    </div>
  );
};
