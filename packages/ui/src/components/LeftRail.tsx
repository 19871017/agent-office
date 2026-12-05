import React, { useMemo } from 'react';
import {
  Command,
  Crown,
  History,
  Loader2,
  Monitor,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Settings,
  Sun,
} from 'lucide-react';
import { type ThemeMode, useOfficeStore } from '../store/useOfficeStore';
import { getAgentStatusMeta } from '../utils/format';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import { formatShortModelName, formatUsedTokensLabel } from '../utils/modelQuota';

const NEXT_THEME: Record<ThemeMode, ThemeMode> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const THEME_SHORT_LABEL: Record<ThemeMode, string> = {
  system: '外观 · 跟随系统',
  light: '外观 · 浅色',
  dark: '外观 · 深色',
};

/**
 * 左侧可伸展空间工作导轨（LeftSpaceRail）：
 * - 收起态 (56px)：极窄图标导轨 + Hover 右侧悬浮名片
 * - 展开态 (228px)：完整工具导航栏（历史会话、在岗智能体模型与实时 Token 用量、⌘K、本地中转、Skill 库、主题与设置）
 */
export const LeftRail: React.FC = () => {
  const activeSession = useOfficeStore((s) => s.activeSession);
  const sessions = useOfficeStore((s) => s.sessions);
  const agents = useOfficeStore((s) => s.agents);
  const historyDrawerOpen = useOfficeStore((s) => s.historyDrawerOpen);
  const commandPaletteOpen = useOfficeStore((s) => s.commandPaletteOpen);
  const themeMode = useOfficeStore((s) => s.themeMode);
  const resolvedTheme = useOfficeStore((s) => s.resolvedTheme);
  const leftRailExpanded = useOfficeStore((s) => s.leftRailExpanded);

  const setHistoryDrawerOpen = useOfficeStore((s) => s.setHistoryDrawerOpen);
  const toggleCommandPalette = useOfficeStore((s) => s.toggleCommandPalette);
  const openSettings = useOfficeStore((s) => s.openSettings);
  const setThemeMode = useOfficeStore((s) => s.setThemeMode);
  const requestInsertMention = useOfficeStore((s) => s.requestInsertMention);
  const toggleLeftRail = useOfficeStore((s) => s.toggleLeftRail);

  const supervisorId = activeSession?.supervisorAgentId;

  // 排序：当前皇冠主控最前 -> 已安装优先 -> 名称稳定排序
  const orderedAgents = useMemo(() => {
    return [...agents].sort((a, b) => {
      const aSup = Number(a.id === supervisorId);
      const bSup = Number(b.id === supervisorId);
      if (aSup !== bSup) return bSup - aSup;
      const aInst = Number(a.installed);
      const bInst = Number(b.installed);
      if (aInst !== bInst) return bInst - aInst;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [agents, supervisorId]);

  const installedCount = useMemo(
    () => orderedAgents.filter((a) => a.installed).length,
    [orderedAgents],
  );

  const ThemeIcon = themeMode === 'system' ? Monitor : themeMode === 'light' ? Sun : Moon;
  const themeLabel =
    themeMode === 'system'
      ? `外观主题：跟随系统（${resolvedTheme === 'dark' ? '深色' : '浅色'}）`
      : themeMode === 'light'
        ? '外观主题：浅色实验室（点击切至跟随系统）'
        : '外观主题：深色主战（点击切至浅色）';

  return (
    <aside
      data-testid="left-space-rail"
      data-expanded={leftRailExpanded ? 'true' : 'false'}
      aria-label="左侧空间工作导轨"
      className={`shrink-0 bg-ao-rail border-r border-ao-hairline py-2.5 flex flex-col justify-between gap-2.5 select-none relative z-30 transition-[width] duration-200 ease-out ${
        leftRailExpanded
          ? 'w-[228px] items-stretch px-2.5 overflow-hidden'
          : 'w-[56px] items-center px-0 overflow-visible'
      }`}
    >
      {/* 顶部区域：伸展开关 + 历史会话 + 在岗智能体 */}
      <div
        className={`flex flex-col gap-2 min-h-0 flex-1 ${
          leftRailExpanded ? 'w-full items-stretch' : 'w-full items-center'
        }`}
      >
        {/* 伸展 / 收起开关栏 */}
        {leftRailExpanded ? (
          <div className="flex items-center justify-between px-1 pb-1 border-b border-ao-hairline shrink-0">
            <span className="text-[11px] font-medium text-ao-secondary tracking-wide whitespace-nowrap">
              工具导航
            </span>
            <button
              type="button"
              data-testid="rail-expand-toggle"
              aria-expanded={true}
              aria-label="收起左侧工具栏"
              title="收起左侧工具栏"
              onClick={toggleLeftRail}
              className="w-7 h-7 rounded-md border border-ao-hairline bg-ao-surface text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-testid="rail-expand-toggle"
            aria-expanded={false}
            aria-label="展开左侧工具栏"
            title="展开左侧工具栏"
            onClick={toggleLeftRail}
            className="w-9 h-7 rounded-md border border-ao-hairline bg-ao-surface text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <PanelLeftOpen className="w-3.5 h-3.5" />
          </button>
        )}

        {/* 历史会话与项目记忆入口 */}
        <button
          type="button"
          data-testid="rail-history-button"
          aria-label="展开或收起历史会话与项目记忆"
          aria-expanded={historyDrawerOpen}
          onClick={() => setHistoryDrawerOpen(!historyDrawerOpen)}
          title="历史会话与项目记忆"
          className={`rounded-lg border flex items-center transition-all cursor-pointer shrink-0 ${
            leftRailExpanded
              ? 'w-full h-8 px-2.5 justify-between gap-2'
              : 'w-9 h-9 justify-center'
          } ${
            historyDrawerOpen
              ? 'bg-ao-active border-ao-accent text-ao-primary'
              : 'bg-ao-surface border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 shrink-0" />
            {leftRailExpanded && (
              <span className="text-[12px] font-medium text-ao-primary whitespace-nowrap truncate">
                历史会话与记忆
              </span>
            )}
          </span>
          {leftRailExpanded && (
            <span className="px-1.5 py-0.5 rounded bg-ao-elevated border border-ao-hairline text-[10px] font-mono-tabular text-ao-secondary shrink-0">
              {sessions.length}
            </span>
          )}
        </button>

        <div
          className={`h-[1px] bg-ao-hairline shrink-0 ${
            leftRailExpanded ? 'w-full my-0.5' : 'w-6 my-0.5'
          }`}
        />

        <div
          className={`shrink-0 ${
            leftRailExpanded
              ? 'px-1 flex items-center justify-between text-[10.5px] font-medium text-ao-muted whitespace-nowrap'
              : 'text-[9.5px] font-medium text-ao-muted tracking-wide'
          }`}
        >
          <span>
            {leftRailExpanded ? `在岗智能体 (${installedCount}/${orderedAgents.length})` : '在岗'}
          </span>
          {leftRailExpanded && (
            <span className="text-[9.5px] text-ao-muted/80 font-mono-tabular">点击 @点名</span>
          )}
        </div>

        {/* 在岗智能体列表：收起态允许 tooltip 溢出，展开态支持纵向滚动 */}
        <div
          data-testid="rail-cli-slots"
          className={`flex flex-col w-full min-h-0 flex-1 ${
            leftRailExpanded
              ? 'gap-1.5 overflow-y-auto pr-0.5'
              : 'gap-2.5 items-center overflow-visible'
          }`}
        >
          {orderedAgents.map((agent) => {
            const cliTheme = getCliTheme(agent.id || agent.name, agent.kind);
            const statusMeta = getAgentStatusMeta(agent.status);
            const isSupervisor = agent.id === supervisorId;
            const isSpinning =
              agent.status === 'RUNNING' ||
              agent.status === 'PLANNING' ||
              agent.status === 'AWAITING_PLAN_APPROVAL';
            const isReworking = agent.status === 'REWORKING';
            const dotColor = isReworking
              ? '#F97316'
              : agent.installed && agent.status !== 'OFFLINE'
                ? '#10B981'
                : '#64748B';

            const activeModelId = agent.quota?.modelId || agent.modelId || 'default';
            const shortModel = formatShortModelName(activeModelId);
            const usedTokLabel = formatUsedTokensLabel(agent.quota?.usedTokens);

            if (leftRailExpanded) {
              return (
                <button
                  key={agent.id}
                  type="button"
                  data-testid={`rail-cli-slot-${agent.id}`}
                  aria-label={`点击插入 @${agent.name}`}
                  onClick={() => requestInsertMention(agent.name)}
                  className={`w-full p-2 rounded-lg border text-left flex items-center gap-2 transition-all duration-150 cursor-pointer bg-ao-surface hover:bg-ao-hover shrink-0 ${
                    !agent.installed ? 'opacity-50' : ''
                  }`}
                  style={{
                    borderColor: isSupervisor ? cliTheme.brandColor : undefined,
                    boxShadow: isSupervisor
                      ? `0 0 10px -5px ${cliTheme.brandColor}70`
                      : undefined,
                  }}
                >
                  <div
                    className="relative w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: cliTheme.softBg,
                      border: `1px solid ${
                        isSupervisor ? cliTheme.brandColor : cliTheme.borderTint
                      }`,
                    }}
                  >
                    <CliBrandIcon
                      agentIdOrName={agent.id || agent.name}
                      kind={agent.kind}
                      size={14}
                    />
                    <span
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-ao-surface flex items-center justify-center"
                      aria-hidden="true"
                    >
                      {isSpinning ? (
                        <Loader2
                          className="w-2 h-2 animate-spin"
                          style={{ color: statusMeta.color }}
                        />
                      ) : (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: dotColor }}
                        />
                      )}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1 min-w-0">
                        <span className="text-[11.5px] font-medium text-ao-primary whitespace-nowrap truncate">
                          {agent.displayName}
                        </span>
                        {isSupervisor && (
                          <Crown className="w-3 h-3 text-amber-500 shrink-0" />
                        )}
                      </span>
                      <span
                        className="text-[9.5px] font-medium whitespace-nowrap shrink-0"
                        style={{ color: agent.installed ? statusMeta.color : '#64748B' }}
                      >
                        {agent.installed ? statusMeta.label : '未安装'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono-tabular text-ao-muted">
                      <span className="truncate">{shortModel}</span>
                      <span className="whitespace-nowrap shrink-0 text-ao-secondary">
                        已用 {usedTokLabel}
                      </span>
                    </div>
                  </div>
                </button>
              );
            }

            return (
              <div key={agent.id} className="relative group/slot">
                <button
                  type="button"
                  data-testid={`rail-cli-slot-${agent.id}`}
                  aria-label={`点击插入 @${agent.name}`}
                  onClick={() => requestInsertMention(agent.name)}
                  className={`relative w-9 h-9 rounded-[9px] flex items-center justify-center transition-all duration-150 cursor-pointer hover:-translate-y-[1px] ${
                    !agent.installed ? 'opacity-45' : ''
                  }`}
                  style={{
                    backgroundColor: cliTheme.softBg,
                    border: `${isSupervisor ? '1.5px' : '1px'} solid ${
                      isSupervisor ? cliTheme.brandColor : cliTheme.borderTint
                    }`,
                    boxShadow: isSupervisor ? `0 0 12px -4px ${cliTheme.brandColor}80` : undefined,
                  }}
                >
                  <CliBrandIcon
                    agentIdOrName={agent.id || agent.name}
                    kind={agent.kind}
                    size={16}
                  />

                  {/* 右上角实时状态呼吸灯 */}
                  <span
                    className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-ao-rail flex items-center justify-center"
                    aria-hidden="true"
                  >
                    {isSpinning ? (
                      <Loader2
                        className="w-2.5 h-2.5 animate-spin"
                        style={{ color: statusMeta.color }}
                      />
                    ) : (
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                    )}
                  </span>
                </button>

                {/* Hover 右侧悬浮名片 */}
                <div
                  role="tooltip"
                  className="pointer-events-none opacity-0 translate-x-1 group-hover/slot:opacity-100 group-hover/slot:translate-x-0 transition-all duration-150 absolute left-[48px] top-1/2 -translate-y-1/2 z-50 w-max max-w-[230px] px-2.5 py-2 rounded-lg bg-ao-surface border border-ao-strong shadow-ao-card"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-semibold text-ao-primary whitespace-nowrap">
                      {agent.displayName}
                    </span>
                    {isSupervisor && <Crown className="w-3 h-3 text-amber-500 shrink-0" />}
                    <span
                      className="text-[9.5px] px-1 py-0.2 rounded font-mono-tabular uppercase border"
                      style={{
                        color: cliTheme.brandColor,
                        backgroundColor: cliTheme.softBg,
                        borderColor: cliTheme.borderTint,
                      }}
                    >
                      {cliTheme.badgeLabel}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[10.5px] text-ao-muted whitespace-nowrap">
                    <span style={{ color: statusMeta.color }} className="font-medium">
                      ● {agent.installed ? statusMeta.label : '未安装'}
                    </span>
                    <span>·</span>
                    <span className="font-mono-tabular">点击插入 @{agent.name}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 下区：⌘K 快捷面板 + 本地中转 + Skill 库 + 外观切换 + 系统设置 */}
      <div
        className={`flex flex-col gap-1.5 w-full shrink-0 pt-2 border-t border-ao-hairline ${
          leftRailExpanded ? 'items-stretch' : 'items-center'
        }`}
      >
        <button
          type="button"
          data-testid="rail-cmd-palette-button"
          aria-label="打开全局快捷指令面板 (⌘K)"
          onClick={toggleCommandPalette}
          title="全局快捷指令面板 (⌘K)"
          className={`rounded-lg border flex transition-colors cursor-pointer ${
            leftRailExpanded
              ? 'w-full h-8 px-2.5 items-center justify-between gap-2'
              : 'w-9 h-9 flex-col items-center justify-center'
          } ${
            commandPaletteOpen
              ? 'bg-ao-active border-ao-accent text-ao-accent'
              : 'bg-ao-surface border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong'
          }`}
        >
          {leftRailExpanded ? (
            <>
              <span className="flex items-center gap-2 min-w-0">
                <Command className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[12px] text-ao-primary whitespace-nowrap truncate">
                  快捷指令面板
                </span>
              </span>
              <span className="px-1.5 py-0.5 rounded bg-ao-elevated border border-ao-hairline text-[9.5px] font-mono-tabular text-ao-secondary shrink-0">
                ⌘K
              </span>
            </>
          ) : (
            <>
              <Command className="w-3.5 h-3.5" />
              <span className="text-[8.5px] font-mono-tabular leading-none mt-0.5">⌘K</span>
            </>
          )}
        </button>

        <button
          type="button"
          data-testid="rail-relays-button"
          aria-label="打开本地中转网关配置"
          onClick={() => openSettings('relays')}
          title="本地中转网关 (Magpie / CC Switch)"
          className={`rounded-lg bg-ao-surface border border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center transition-colors cursor-pointer ${
            leftRailExpanded ? 'w-full h-8 px-2.5 gap-2 justify-start' : 'w-9 h-9 justify-center'
          }`}
        >
          <Network className="w-4 h-4 shrink-0" />
          {leftRailExpanded && (
            <span className="text-[12px] text-ao-primary whitespace-nowrap truncate">
              本地中转网关
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="rail-skills-button"
          aria-label="打开 Skill 技能库管理"
          onClick={() => openSettings('skills')}
          title="Skill 技能库管理"
          className={`rounded-lg bg-ao-surface border border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center transition-colors cursor-pointer ${
            leftRailExpanded ? 'w-full h-8 px-2.5 gap-2 justify-start' : 'w-9 h-9 justify-center'
          }`}
        >
          <Puzzle className="w-4 h-4 shrink-0" />
          {leftRailExpanded && (
            <span className="text-[12px] text-ao-primary whitespace-nowrap truncate">
              Skill 技能库
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="rail-theme-button"
          aria-label="切换外观主题亮度"
          onClick={() => setThemeMode(NEXT_THEME[themeMode])}
          title={themeLabel}
          className={`rounded-lg bg-ao-surface border border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center transition-colors cursor-pointer ${
            leftRailExpanded ? 'w-full h-8 px-2.5 gap-2 justify-start' : 'w-9 h-9 justify-center'
          }`}
        >
          <ThemeIcon className="w-4 h-4 shrink-0" />
          {leftRailExpanded && (
            <span className="text-[12px] text-ao-primary whitespace-nowrap truncate">
              {THEME_SHORT_LABEL[themeMode]}
            </span>
          )}
        </button>

        <button
          type="button"
          data-testid="rail-settings-button"
          aria-label="打开系统设置"
          onClick={() => openSettings('providers')}
          title="系统设置（模型 / 路由 / Skill / CLI 商店）"
          className={`rounded-lg bg-ao-surface border border-ao-hairline text-ao-muted hover:text-ao-primary hover:border-ao-strong flex items-center transition-colors cursor-pointer ${
            leftRailExpanded ? 'w-full h-8 px-2.5 gap-2 justify-start' : 'w-9 h-9 justify-center'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {leftRailExpanded && (
            <span className="text-[12px] text-ao-primary whitespace-nowrap truncate">
              系统设置
            </span>
          )}
        </button>
      </div>
    </aside>
  );
};
