import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown,
  Command,
  Crown,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { type ViewMode, useOfficeStore } from '../store/useOfficeStore';
import { SPRING_CONFIG, formatWorkspaceSegments, getAgentStatusMeta } from '../utils/format';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import { groupThreadsIntoRuns } from '../utils/threadBatches';

const VIEW_MODE_TABS: ReadonlyArray<{ key: ViewMode; label: string }> = [
  { key: '2d', label: '2D 编排拓扑' },
  { key: '3d', label: '3D 沙盘办公室' },
  { key: 'list', label: '完整办公列表' },
  { key: 'split', label: '分屏协同' },
];

/**
 * 顶部精密遥测指挥栏（固定高度 52px，对应 Figma TopTelemetryBar）：
 * - 左区：几何品牌徽标 + 工作区上下文 + MCP SYNC 心跳胶囊 + CLI 扫描
 * - 中区：按需浮窗触发分段器（2D 编排拓扑 | 3D 沙盘办公室 | 完整办公列表 | 分屏协同）
 * - 右区：皇冠主控切换 + 方案确认开关 + 全局进度微轨 + 急停 + ⌘K + 停靠监视栏开关
 */
export const TopBar: React.FC = () => {
  const activeSession = useOfficeStore((s) => s.activeSession);
  const agents = useOfficeStore((s) => s.agents);
  const threads = useOfficeStore((s) => s.threads);
  const workspacePath = useOfficeStore((s) => s.workspacePath);
  const viewMode = useOfficeStore((s) => s.viewMode);
  const stageFloatOpen = useOfficeStore((s) => s.stageFloatOpen);
  const stageDisplayMode = useOfficeStore((s) => s.stageDisplayMode);
  const inspectorOpen = useOfficeStore((s) => s.inspectorOpen);
  const scanningAgents = useOfficeStore((s) => s.scanningAgents);
  const wsStatus = useOfficeStore((s) => s.wsStatus);

  const toggleInspector = useOfficeStore((s) => s.toggleInspector);
  const toggleCommandPalette = useOfficeStore((s) => s.toggleCommandPalette);
  const scanAgents = useOfficeStore((s) => s.scanAgents);
  const stopAll = useOfficeStore((s) => s.stopAll);
  const toggleStageFloat = useOfficeStore((s) => s.toggleStageFloat);
  const updateActiveSession = useOfficeStore((s) => s.updateActiveSession);

  // 皇冠主控 Command Palette 状态（向下弹出）
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteHighlight, setPaletteHighlight] = useState(0);
  const paletteRef = useRef<HTMLDivElement | null>(null);

  const supervisorAgent = useMemo(() => {
    if (!activeSession) return agents.find((a) => a.isSupervisor) ?? agents[0];
    return (
      agents.find((a) => a.id === activeSession.supervisorAgentId) ??
      agents.find((a) => a.isSupervisor) ??
      agents[0]
    );
  }, [agents, activeSession]);

  const sortedAgents = useMemo(() => {
    return [...agents].sort((a, b) => Number(b.installed) - Number(a.installed));
  }, [agents]);

  useEffect(() => {
    if (!paletteOpen) return;
    const currentIdx = sortedAgents.findIndex((a) => a.id === supervisorAgent?.id);
    setPaletteHighlight(currentIdx >= 0 ? currentIdx : 0);

    const onPointerDown = (e: MouseEvent) => {
      if (paletteRef.current && !paletteRef.current.contains(e.target as Node)) {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [paletteOpen, sortedAgents, supervisorAgent?.id]);

  const handleSelectSupervisor = async (agentId: string) => {
    setPaletteOpen(false);
    if (!activeSession || activeSession.supervisorAgentId === agentId) return;
    await updateActiveSession({ supervisorAgentId: agentId });
  };

  const handlePaletteKeyDown = (e: React.KeyboardEvent) => {
    if (!paletteOpen || sortedAgents.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPaletteHighlight((i) => (i + 1) % sortedAgents.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPaletteHighlight((i) => (i - 1 + sortedAgents.length) % sortedAgents.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = sortedAgents[paletteHighlight];
      if (target && target.installed) {
        void handleSelectSupervisor(target.id);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setPaletteOpen(false);
    }
  };

  const currentBatchThreads = useMemo(() => {
    const batches = groupThreadsIntoRuns(threads);
    return batches[0]?.threads ?? [];
  }, [threads]);

  const totalThreads = currentBatchThreads.length;
  const doneThreads = currentBatchThreads.filter((t) => t.status === 'DONE').length;
  const runningThreads = currentBatchThreads.filter((t) =>
    ['RUNNING', 'DISPATCHING', 'REVIEWING', 'REWORKING'].includes(t.status),
  ).length;

  const globalProgress = useMemo(() => {
    if (totalThreads === 0) return Math.round(activeSession?.progress ?? 0);
    const sum = currentBatchThreads.reduce(
      (acc, t) => acc + (t.status === 'DONE' ? 100 : t.progress),
      0,
    );
    return Math.round(sum / totalThreads);
  }, [activeSession?.progress, currentBatchThreads, totalThreads]);

  const fullPath = activeSession?.workspacePath || workspacePath || '当前工作区';
  const pathSegments = useMemo(() => formatWorkspaceSegments(fullPath), [fullPath]);
  const shortWorkspace =
    pathSegments.length >= 2
      ? `${pathSegments[pathSegments.length - 2]}/${pathSegments[pathSegments.length - 1]}`
      : pathSegments[0] || 'workspace';

  const showProgressRail =
    totalThreads > 0 || (activeSession && activeSession.planStatus !== 'IDLE');

  const requireApproval = activeSession?.requirePlanApproval ?? true;

  const supTheme = getCliTheme(
    supervisorAgent?.id || supervisorAgent?.name,
    supervisorAgent?.kind,
  );

  const syncMeta =
    wsStatus === 'connected'
      ? { color: '#10B981', text: 'MCP SYNC', bg: 'rgba(16, 185, 129, 0.12)', bd: 'rgba(16, 185, 129, 0.32)' }
      : wsStatus === 'connecting'
        ? { color: '#F59E0B', text: 'SYNCING', bg: 'rgba(245, 158, 11, 0.12)', bd: 'rgba(245, 158, 11, 0.32)' }
        : { color: '#EF4444', text: 'OFFLINE', bg: 'rgba(239, 68, 68, 0.12)', bd: 'rgba(239, 68, 68, 0.32)' };

  return (
    <header className="h-[52px] shrink-0 bg-ao-rail border-b border-ao-hairline px-3.5 flex items-center justify-between gap-3 select-none relative z-40">
      {/* 左侧：几何品牌 Logo + 工作区路径 + MCP SYNC 心跳 + 扫描刷新 */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          {/* AgentOffice 精密几何指挥室品牌 Logo */}
          <svg
            width="22"
            height="22"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.5"
              y="1.5"
              width="25"
              height="25"
              rx="6.5"
              fill="var(--ao-bg-surface)"
              stroke="var(--ao-border-hairline)"
              strokeWidth="1.2"
            />
            <polygon
              points="14,5.2 21.5,9.5 21.5,18.5 14,22.8 6.5,18.5 6.5,9.5"
              stroke="var(--ao-accent)"
              strokeWidth="1.4"
              strokeOpacity="0.55"
              strokeLinejoin="round"
            />
            <path
              d="M14 7.8L19.4 18.6H16.6L14 13.1L11.4 18.6H8.6L14 7.8Z"
              fill="var(--ao-text-primary)"
            />
            <circle cx="14" cy="17.8" r="2.1" fill="#10B981" />
          </svg>
          <span className="text-[13px] font-semibold tracking-tight text-ao-primary shrink-0">
            AgentOffice
          </span>
          <span className="text-ao-muted text-[12px] hidden lg:inline">/</span>
          <span
            title={fullPath}
            className="hidden lg:inline-block text-[11.5px] text-ao-muted font-mono-tabular truncate max-w-[170px] xl:max-w-[220px]"
          >
            {shortWorkspace}
          </span>
        </div>

        {/* MCP SYNC 实时遥测胶囊 */}
        <div
          className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-mono-tabular font-medium shrink-0"
          style={{
            backgroundColor: syncMeta.bg,
            borderColor: syncMeta.bd,
            color: syncMeta.color,
          }}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              wsStatus === 'connected' ? 'animate-pulse' : ''
            }`}
            style={{ backgroundColor: syncMeta.color }}
          />
          <span>{syncMeta.text}</span>
        </div>

        <button
          type="button"
          aria-label="重新扫描本地 CLI 智能体"
          onClick={() => void scanAgents()}
          disabled={scanningAgents}
          title="重新扫描本地 CLI 智能体"
          className="h-6 w-6 shrink-0 flex items-center justify-center rounded text-ao-muted hover:text-ao-primary hover:bg-ao-hover transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw
            className={`w-3 h-3 ${scanningAgents ? 'animate-spin text-emerald-500' : ''}`}
          />
        </button>
      </div>

      {/* 中央：2D 编排拓扑 | 3D 沙盘办公室 | 完整办公列表 | 分屏协同 按需浮窗滑块 */}
      <div className="flex items-center justify-center shrink-0">
        <div
          role="tablist"
          aria-label="工作台浮窗视图入口"
          className="h-8 p-0.5 rounded-lg bg-ao-canvas border border-ao-hairline flex items-center relative"
        >
          {VIEW_MODE_TABS.map((item) => {
            const active = stageFloatOpen && viewMode === item.key;
            const isFloating = active && stageDisplayMode === 'floating';
            const titleText = !stageFloatOpen
              ? `点击在侧边铺满显示「${item.label}」`
              : !active
                ? `切换至「${item.label}」`
                : isFloating
                  ? `再次点击关闭「${item.label}」浮窗`
                  : `再次点击将「${item.label}」弹出为可拉动浮窗`;
            return (
              <button
                key={item.key}
                role="tab"
                data-testid={`view-tab-${item.key}`}
                aria-selected={active}
                type="button"
                title={titleText}
                onClick={() => toggleStageFloat(item.key)}
                className={`relative px-2.5 h-full rounded-[6px] text-[11.5px] font-medium transition-colors z-10 cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  active ? 'text-ao-primary' : 'text-ao-muted hover:text-ao-secondary'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="view-mode-pill"
                    transition={SPRING_CONFIG}
                    className="absolute inset-0 bg-ao-elevated border border-ao-accent rounded-[6px] shadow-sm -z-10"
                  />
                )}
                <span>{item.label}</span>
                {isFloating && (
                  <PictureInPicture2
                    className="w-3 h-3 text-sky-500 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 右侧：皇冠主控 + 方案确认 + 进度遥测 + 急停 + ⌘K + 停靠监视器 */}
      <div className="flex items-center justify-end gap-2 flex-1 min-w-0">
        {/* 皇冠主控切换器 */}
        <div className="relative shrink-0" ref={paletteRef} onKeyDown={handlePaletteKeyDown}>
          <button
            type="button"
            data-testid="topbar-supervisor-trigger"
            aria-label="切换皇冠主控大脑"
            aria-expanded={paletteOpen}
            onClick={() => setPaletteOpen((v) => !v)}
            title="切换皇冠主控大脑 (MCP)"
            className={`h-7 px-2 rounded-md border flex items-center gap-1.5 text-[11.5px] transition-colors cursor-pointer ${
              paletteOpen
                ? 'bg-ao-active border-ao-strong text-ao-primary'
                : 'bg-ao-surface border-ao-hairline hover:border-ao-strong text-ao-primary'
            }`}
          >
            <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <CliBrandIcon
              agentIdOrName={supervisorAgent?.id || supervisorAgent?.name}
              kind={supervisorAgent?.kind}
              size={12}
              className="shrink-0"
            />
            <span className="font-medium truncate max-w-[92px] hidden md:inline">
              {supervisorAgent?.displayName ?? '未选择主控'}
            </span>
            <span
              className="hidden 2xl:inline-block text-[9.5px] px-1 py-0.2 rounded font-mono-tabular uppercase border"
              style={{
                color: supTheme.brandColor,
                backgroundColor: supTheme.softBg,
                borderColor: supTheme.borderTint,
              }}
            >
              {supTheme.badgeLabel}
            </span>
            <ChevronDown
              className={`w-3 h-3 text-ao-muted transition-transform shrink-0 ${
                paletteOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <AnimatePresence>
            {paletteOpen && (
              <motion.div
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.14 }}
                role="menu"
                aria-label="选择皇冠主控大脑"
                className="absolute right-0 top-[34px] w-[292px] bg-ao-surface border border-ao-strong rounded-lg shadow-ao-card overflow-hidden z-50"
              >
                <div className="px-3 py-1.5 border-b border-ao-hairline flex items-center justify-between text-[11px] text-ao-muted">
                  <span>选择皇冠主控大脑 (MCP)</span>
                  <span className="font-mono-tabular">↑↓ / ↵</span>
                </div>
                <div className="max-h-[260px] overflow-y-auto py-1">
                  {sortedAgents.length === 0 ? (
                    <div className="px-3 py-4 text-[12px] text-ao-muted text-center">
                      暂无可用智能体
                    </div>
                  ) : (
                    sortedAgents.map((agent, idx) => {
                      const isCurrent = agent.id === supervisorAgent?.id;
                      const isHighlighted = idx === paletteHighlight;
                      const statusMeta = getAgentStatusMeta(agent.status);
                      const cliMeta = getCliTheme(agent.id || agent.name, agent.kind);
                      return (
                        <button
                          key={agent.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          disabled={!agent.installed}
                          onMouseEnter={() => setPaletteHighlight(idx)}
                          onClick={() => void handleSelectSupervisor(agent.id)}
                          className={`w-full px-3 py-2 flex items-center justify-between text-left text-[12px] transition-colors ${
                            isHighlighted ? 'bg-ao-active' : 'hover:bg-ao-hover'
                          } ${!agent.installed ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-5 h-5 rounded flex items-center justify-center shrink-0 border"
                              style={{
                                backgroundColor: cliMeta.softBg,
                                borderColor: cliMeta.borderTint,
                              }}
                            >
                              <CliBrandIcon
                                agentIdOrName={agent.id || agent.name}
                                kind={agent.kind}
                                size={12}
                              />
                            </span>
                            <span className="text-ao-primary truncate font-medium">
                              {agent.displayName}
                            </span>
                            {isCurrent && <Crown className="w-3 h-3 text-amber-500 shrink-0" />}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              title={statusMeta.label}
                              style={{ backgroundColor: statusMeta.color }}
                            />
                            <span
                              className="text-[10px] px-1.5 py-0.2 rounded font-mono-tabular uppercase border"
                              style={{
                                color: cliMeta.brandColor,
                                backgroundColor: cliMeta.softBg,
                                borderColor: cliMeta.borderTint,
                              }}
                            >
                              {cliMeta.badgeLabel}
                            </span>
                            {!agent.installed && (
                              <span className="text-[10px] text-ao-muted">未安装</span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 方案确认门禁开关 */}
        <button
          type="button"
          data-testid="topbar-plan-approval-toggle"
          aria-label="切换方案确认门禁开关"
          aria-pressed={requireApproval}
          onClick={() => void updateActiveSession({ requirePlanApproval: !requireApproval })}
          title="切换主控规划后是否暂停等待人工确认"
          className="h-7 px-2 rounded-md bg-ao-surface hover:bg-ao-hover border border-ao-hairline flex items-center gap-1.5 text-[11px] transition-colors shrink-0 cursor-pointer"
        >
          <ShieldCheck
            className={`w-3.5 h-3.5 shrink-0 ${
              requireApproval ? 'text-amber-500' : 'text-emerald-500'
            }`}
          />
          <span className="text-ao-muted hidden xl:inline">方案确认</span>
          <span
            className={
              requireApproval
                ? 'text-amber-600 dark:text-amber-300 font-medium font-mono-tabular'
                : 'text-emerald-600 dark:text-emerald-400 font-medium font-mono-tabular'
            }
          >
            {requireApproval ? 'ON' : 'OFF'}
          </span>
        </button>

        {/* 全局进度遥测与急停 */}
        {showProgressRail && (
          <div className="hidden xl:flex items-center gap-2 pl-0.5">
            <div className="w-[62px] h-[4px] bg-ao-elevated rounded-full overflow-hidden">
              <motion.div
                className="h-full rounded-full"
                style={{ backgroundColor: 'var(--ao-accent)' }}
                initial={false}
                animate={{ width: `${Math.min(100, Math.max(0, globalProgress))}%` }}
                transition={SPRING_CONFIG}
              />
            </div>
            <span className="text-[11px] text-ao-secondary font-mono-tabular whitespace-nowrap">
              {globalProgress}%
              {totalThreads > 0 && (
                <span className="text-ao-muted ml-1">
                  ({doneThreads}/{totalThreads})
                </span>
              )}
            </span>

            {(runningThreads > 0 || activeSession?.planStatus === 'EXECUTING') && (
              <button
                type="button"
                aria-label="终止全部运行中任务"
                onClick={() => void stopAll()}
                title="终止全部运行中任务"
                className="h-6 w-6 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-600 dark:text-red-400 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
              </button>
            )}
          </div>
        )}

        {/* ⌘K 全局指令快捷键胶囊 */}
        <button
          type="button"
          data-testid="topbar-cmd-palette-button"
          aria-label="打开全局快捷指令面板 (⌘K)"
          onClick={toggleCommandPalette}
          title="全局快捷指令面板 (⌘K)"
          className="hidden sm:flex h-7 px-2 rounded-md bg-ao-surface hover:bg-ao-hover border border-ao-hairline hover:border-ao-accent text-[11px] text-ao-muted hover:text-ao-primary items-center gap-1 font-mono-tabular transition-colors shrink-0 cursor-pointer"
        >
          <Command className="w-3 h-3 text-ao-accent" />
          <span>⌘K</span>
        </button>

        {/* 右侧工作栏展开/折叠按钮（实时终端与代码工作树） */}
        <button
          type="button"
          data-testid="topbar-inspector-toggle"
          aria-label="展开或折叠右侧工作栏（实时终端与代码工作树）"
          aria-expanded={inspectorOpen}
          onClick={toggleInspector}
          title={
            inspectorOpen
              ? '收起右侧工作栏（实时终端与代码工作树）'
              : '展开右侧工作栏（实时终端与代码工作树）'
          }
          className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[11.5px] transition-colors border cursor-pointer shrink-0 ${
            inspectorOpen
              ? 'bg-ao-active border-ao-accent text-ao-primary'
              : 'bg-ao-surface border-ao-hairline text-ao-secondary hover:text-ao-primary hover:border-ao-strong'
          }`}
        >
          {runningThreads > 0 && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
          )}
          {inspectorOpen ? (
            <PanelRightClose className="w-3.5 h-3.5 text-ao-accent" />
          ) : (
            <PanelRightOpen className="w-3.5 h-3.5 text-ao-muted" />
          )}
          {totalThreads > 0 && (
            <span className="text-[10.5px] font-mono-tabular text-ao-muted">
              {totalThreads}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
