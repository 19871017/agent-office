import React, { useMemo, useRef, useState } from 'react';
import { Crown, Loader2, RefreshCw } from 'lucide-react';
import type { AgentInfo, AgentModelQuota, ThreadNode } from '@agent-office/shared';
import { useOfficeStore } from '../store/useOfficeStore';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import {
  formatResetCountdown,
  formatShortModelName,
  formatTokenCount,
  formatUsedTokensLabel,
  getQuotaSourceLabel,
  getUsageVisualTone,
  resolveAgentQuota,
} from '../utils/modelQuota';
import { ThinkingLevelBadge } from './ThinkingLevelBadge';

interface AgentQuotaItem {
  agent: AgentInfo;
  quota: AgentModelQuota;
  activeThread?: ThreadNode;
  latestThread?: ThreadNode;
  isBusy: boolean;
}

interface TooltipAnchorState {
  item: AgentQuotaItem;
  centerX: number;
  topY: number;
}

const ACTIVE_AGENT_STATUSES = new Set([
  'RUNNING',
  'REWORKING',
  'PLANNING',
  'AWAITING_PLAN_APPROVAL',
]);

const ACTIVE_THREAD_STATUSES = new Set([
  'DISPATCHING',
  'RUNNING',
  'REVIEWING',
  'REWORKING',
]);

/**
 * 工作窗口底部极简 IDE 状态栏（26px）：
 * - 左区承接 MCP / 内核实时连接呼吸灯（断线可点击重连）与运行态计数
 * - 中区扁平呈现各个 Agent 当前模型与实时已用 Token，悬停弹出 fixed 详情浮卡
 * - 点击状态项聚焦关联工作线程或向输入框插入 @Agent 点名
 */
export const WorkStatusFooter: React.FC = () => {
  const agents = useOfficeStore((s) => s.agents);
  const providers = useOfficeStore((s) => s.providers);
  const customAgents = useOfficeStore((s) => s.customAgents);
  const threads = useOfficeStore((s) => s.threads);
  const ptyBuffers = useOfficeStore((s) => s.ptyBuffers);
  const refreshingQuotas = useOfficeStore((s) => s.refreshingQuotas);
  const wsStatus = useOfficeStore((s) => s.wsStatus);
  const bootstrap = useOfficeStore((s) => s.bootstrap);
  const selectThread = useOfficeStore((s) => s.selectThread);
  const refreshAgentQuotas = useOfficeStore((s) => s.refreshAgentQuotas);

  const [hovered, setHovered] = useState<TooltipAnchorState | null>(null);
  const hoverClearTimer = useRef<number | null>(null);

  const items = useMemo<AgentQuotaItem[]>(() => {
    const mapped = agents.map((agent) => {
      const agentThreads = threads
        .filter((t) => t.agentId === agent.id)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const activeThread = agentThreads.find((t) => ACTIVE_THREAD_STATUSES.has(t.status));
      const latestThread = agentThreads[0];
      const isBusy = ACTIVE_AGENT_STATUSES.has(agent.status) || Boolean(activeThread);
      const quota = resolveAgentQuota({
        agent,
        thread: activeThread ?? latestThread,
        providers,
        customAgents,
        threads,
        ptyBuffers,
      });
      return {
        agent,
        quota,
        activeThread,
        latestThread,
        isBusy,
      };
    });

    // 若全部已离线则展示全部以便用户感知配置，否则隐藏未安装且无历史线程的离线项保持精简
    const hasReady = mapped.some((i) => i.agent.installed || i.isBusy || i.latestThread);
    const visible = hasReady
      ? mapped.filter((i) => i.agent.installed || i.isBusy || Boolean(i.latestThread))
      : mapped;

    return visible.sort((a, b) => {
      if (a.isBusy !== b.isBusy) return a.isBusy ? -1 : 1;
      if (a.agent.isSupervisor !== b.agent.isSupervisor) return a.agent.isSupervisor ? -1 : 1;
      if (a.agent.installed !== b.agent.installed) return a.agent.installed ? -1 : 1;
      return a.agent.displayName.localeCompare(b.agent.displayName);
    });
  }, [agents, customAgents, providers, ptyBuffers, threads]);

  const busyCount = items.filter((i) => i.isBusy).length;
  const readyCount = items.filter((i) => i.agent.installed).length;

  const openTooltipForEl = (item: AgentQuotaItem, el: HTMLElement) => {
    if (hoverClearTimer.current !== null) {
      window.clearTimeout(hoverClearTimer.current);
      hoverClearTimer.current = null;
    }
    const rect = el.getBoundingClientRect();
    const minCenter = 152;
    const maxCenter =
      typeof window !== 'undefined' ? Math.max(minCenter, window.innerWidth - 152) : rect.left;
    const centerX = Math.min(maxCenter, Math.max(minCenter, rect.left + rect.width / 2));
    setHovered({
      item,
      centerX,
      topY: rect.top,
    });
  };

  const scheduleTooltipClose = () => {
    if (hoverClearTimer.current !== null) {
      window.clearTimeout(hoverClearTimer.current);
    }
    hoverClearTimer.current = window.setTimeout(() => {
      setHovered(null);
      hoverClearTimer.current = null;
    }, 80);
  };

  const handleChipClick = (item: AgentQuotaItem) => {
    const targetThread = item.activeThread ?? item.latestThread;
    if (targetThread) {
      selectThread(targetThread.id, true, true, 'terminal');
      return;
    }
    window.dispatchEvent(
      new CustomEvent('ao:insert-composer-text', {
        detail: { text: `@${item.agent.name} ` },
      }),
    );
  };

  const hoveredTone = hovered
    ? getUsageVisualTone(hovered.item.quota.usedTokens, hovered.item.isBusy)
    : null;
  const hoveredReset = hovered ? formatResetCountdown(hovered.item.quota.resetAt) : null;

  const syncMeta =
    wsStatus === 'connected'
      ? { color: '#10B981', text: 'MCP 已连接', pulse: true }
      : wsStatus === 'connecting'
        ? { color: '#F59E0B', text: '重连中', pulse: true }
        : { color: '#EF4444', text: '离线 · 点击重连', pulse: false };

  return (
    <footer
      data-testid="work-status-footer"
      className="h-[26px] shrink-0 bg-ao-rail border-t border-ao-hairline px-2.5 flex items-center justify-between gap-2 text-[11px] select-none z-20"
    >
      {/* 左侧：MCP 连接态呼吸灯 + 活跃进程计数 */}
      <div className="flex items-center gap-2 shrink-0">
        {wsStatus === 'disconnected' ? (
          <button
            type="button"
            onClick={() => void bootstrap()}
            title="连接已断开，点击重新连接调度内核"
            className="h-[20px] px-1.5 rounded hover:bg-ao-hover flex items-center gap-1.5 text-[10.5px] font-medium cursor-pointer transition-colors"
            style={{ color: syncMeta.color }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: syncMeta.color }}
            />
            <span>{syncMeta.text}</span>
          </button>
        ) : (
          <div
            className="flex items-center gap-1.5 text-[10.5px] text-ao-secondary font-medium"
            title={`调度内核状态: ${syncMeta.text}`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${syncMeta.pulse ? 'animate-pulse' : ''}`}
              style={{ backgroundColor: syncMeta.color }}
            />
            <span className="hidden sm:inline">{syncMeta.text}</span>
          </div>
        )}

        <span className="h-3 w-[1px] bg-ao-hairline hidden sm:inline-block" aria-hidden="true" />

        <span className="hidden sm:inline text-[10.5px] font-mono-tabular text-ao-muted">
          运行 {busyCount}/{readyCount}
        </span>
      </div>

      {/* 中央 Agent 模型与实时已用 Token 扁平遥测条 */}
      <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar">
        {items.length === 0 ? (
          <span className="text-[10.5px] text-ao-muted font-mono-tabular">
            暂无已注册的 Agent 成员
          </span>
        ) : (
          items.map((item) => {
            const { agent, quota, isBusy } = item;
            const theme = getCliTheme(agent.id || agent.name, agent.kind);
            const tone = getUsageVisualTone(quota.usedTokens, isBusy);
            const usedLabel = formatUsedTokensLabel(quota.usedTokens);

            return (
              <button
                key={agent.id}
                type="button"
                data-testid={`footer-agent-quota-${agent.id}`}
                data-active={isBusy ? 'true' : 'false'}
                data-quota-level={tone.level}
                onClick={() => handleChipClick(item)}
                onMouseEnter={(e) => openTooltipForEl(item, e.currentTarget)}
                onMouseLeave={scheduleTooltipClose}
                onFocus={(e) => openTooltipForEl(item, e.currentTarget)}
                onBlur={scheduleTooltipClose}
                className="h-[20px] px-1.5 rounded hover:bg-ao-hover transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                style={{
                  backgroundColor: isBusy ? theme.softBg : undefined,
                }}
              >
                {/* 品牌图标 + 活跃状态指示 */}
                <span className="relative flex items-center justify-center shrink-0">
                  <CliBrandIcon
                    agentIdOrName={agent.id || agent.name}
                    kind={agent.kind}
                    size={11}
                  />
                  {isBusy && (
                    <Loader2
                      className="w-2.5 h-2.5 animate-spin ml-0.5 shrink-0"
                      style={{ color: theme.brandColor }}
                    />
                  )}
                </span>

                {/* Agent 名称 + 皇冠 */}
                <span className="text-[10.5px] font-medium text-ao-primary flex items-center gap-0.5 shrink-0">
                  <span>{agent.displayName}</span>
                  {agent.isSupervisor && (
                    <Crown className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                  )}
                </span>

                {isBusy && (
                  <span
                    className="px-1 py-[1px] rounded text-[9px] font-medium leading-none shrink-0"
                    style={{
                      color: theme.brandColor,
                    }}
                  >
                    使用中
                  </span>
                )}

                <span className="text-ao-muted text-[10px]">·</span>

                {/* 当前使用模型 */}
                <span
                  data-testid={`footer-agent-model-${agent.id}`}
                  className="text-[10.5px] font-mono-tabular text-ao-secondary truncate max-w-[116px]"
                  title={quota.modelId}
                >
                  {formatShortModelName(quota.modelId)}
                </span>

                {(item.activeThread?.thinkingLevel ??
                  item.latestThread?.thinkingLevel ??
                  quota.thinkingLevel) && (
                  <ThinkingLevelBadge
                    level={
                      (item.activeThread?.thinkingLevel ??
                        item.latestThread?.thinkingLevel ??
                        quota.thinkingLevel)!
                    }
                    compact
                    reason={
                      item.activeThread?.thinkingReason ?? item.latestThread?.thinkingReason
                    }
                    testId={`footer-agent-thinking-${agent.id}`}
                  />
                )}

                {/* 实时已用 Token 文本 */}
                <span
                  data-testid={`footer-agent-usage-${agent.id}`}
                  className="text-[10.5px] font-mono-tabular font-medium shrink-0"
                  style={{ color: tone.color }}
                >
                  {usedLabel}
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* 右侧手动刷新按钮 */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          data-testid="refresh-quotas-btn"
          aria-label="刷新模型用量"
          title="刷新各 Agent 当前模型与实时 Token 用量"
          disabled={refreshingQuotas}
          onClick={() => void refreshAgentQuotas()}
          className="h-[20px] px-1.5 rounded hover:bg-ao-hover text-[10.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${refreshingQuotas ? 'animate-spin text-ao-accent' : ''}`} />
          <span className="hidden md:inline">刷新用量</span>
        </button>
      </div>

      {/* 悬停遥测详情浮卡（fixed 定位，防止被底部滚动条裁切） */}
      {hovered && hoveredTone && (
        <div
          data-testid="footer-quota-tooltip"
          onMouseEnter={() => {
            if (hoverClearTimer.current !== null) {
              window.clearTimeout(hoverClearTimer.current);
              hoverClearTimer.current = null;
            }
          }}
          onMouseLeave={scheduleTooltipClose}
          style={{
            left: `${hovered.centerX}px`,
            top: `${Math.max(12, hovered.topY - 8)}px`,
            transform: 'translate(-50%, -100%)',
          }}
          className="fixed z-50 w-[292px] rounded-lg bg-ao-surface border border-ao-strong shadow-ao-modal p-3 text-[11.5px] pointer-events-auto"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-ao-hairline">
            <div className="flex items-center gap-1.5 min-w-0">
              <CliBrandIcon
                agentIdOrName={hovered.item.agent.id || hovered.item.agent.name}
                kind={hovered.item.agent.kind}
                size={13}
              />
              <span className="font-semibold text-ao-primary truncate">
                {hovered.item.agent.displayName}
              </span>
              <span className="px-1 py-0.2 rounded bg-ao-elevated border border-ao-hairline text-[9.5px] font-mono-tabular text-ao-muted uppercase">
                {hovered.item.agent.kind}
              </span>
            </div>
            <span
              className="text-[10.5px] font-medium shrink-0"
              style={{ color: hoveredTone.color }}
            >
              {hoveredTone.statusText}
            </span>
          </div>

          <div className="mt-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-ao-muted shrink-0">当前模型</span>
              <span className="font-mono-tabular text-ao-primary truncate">
                {hovered.item.quota.modelId}
              </span>
            </div>

            {(hovered.item.activeThread?.thinkingLevel ??
              hovered.item.latestThread?.thinkingLevel ??
              hovered.item.quota.thinkingLevel) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-ao-muted shrink-0">思考强度</span>
                <ThinkingLevelBadge
                  level={
                    (hovered.item.activeThread?.thinkingLevel ??
                      hovered.item.latestThread?.thinkingLevel ??
                      hovered.item.quota.thinkingLevel)!
                  }
                  reason={
                    hovered.item.activeThread?.thinkingReason ??
                    hovered.item.latestThread?.thinkingReason
                  }
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-ao-muted shrink-0">累计已用</span>
              <span
                className="font-mono-tabular font-semibold"
                style={{ color: hoveredTone.color }}
              >
                {formatUsedTokensLabel(hovered.item.quota.usedTokens)}
              </span>
            </div>

            {(hovered.item.quota.promptTokens !== undefined ||
              hovered.item.quota.completionTokens !== undefined) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-ao-muted shrink-0">输入 / 输出</span>
                <span className="font-mono-tabular text-ao-secondary">
                  {formatTokenCount(hovered.item.quota.promptTokens ?? 0)} /{' '}
                  {formatTokenCount(hovered.item.quota.completionTokens ?? 0)}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-ao-muted shrink-0">额度模式</span>
              <span className="font-mono-tabular text-ao-secondary">
                {hovered.item.quota.unlimited !== false ? '无限额 · 实时累计' : '限额监测'}
              </span>
            </div>

            {hoveredReset && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-ao-muted shrink-0">窗口重置</span>
                <span className="font-mono-tabular text-ao-secondary">{hoveredReset}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-ao-muted shrink-0">数据来源</span>
              <span className="text-ao-secondary">
                {getQuotaSourceLabel(hovered.item.quota.source)}
              </span>
            </div>
          </div>

          <div className="mt-2 pt-1.5 border-t border-ao-hairline text-[10.5px] text-ao-muted">
            {hovered.item.activeThread || hovered.item.latestThread
              ? '点击此状态项可立即定位至该 Agent 实时终端'
              : `点击可快捷插入 @${hovered.item.agent.name}`}
          </div>
        </div>
      )}
    </footer>
  );
};
