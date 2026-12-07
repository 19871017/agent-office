import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { AttachmentPreviewModal } from './components/AttachmentPreviewModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import {
  DockedWorkspacePanel,
  FloatingWorkspaceWindow,
} from './components/FloatingWorkspaceWindow';
import { GroupChat } from './components/GroupChat';
import { HistoryDrawer } from './components/HistoryDrawer';
import { InspectorPane } from './components/InspectorPane';
import { LeftRail } from './components/LeftRail';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';
import { WorkStatusFooter } from './components/WorkStatusFooter';
import { useOfficeStore } from './store/useOfficeStore';

/**
 * AgentOffice 极简浮窗化驾驶舱主布局：
 * - TopBar (52px)：品牌遥测条 + 按需浮窗入口（2D / 3D / 完整办公列表 / 分屏）+ 皇冠主控 + 方案确认 + ⌘K
 * - 主工作区：
 *   1. LeftRail (56px)：历史 + 在岗 CLI 呼吸槽位 + ⌘K/Skill/亮度/设置
 *   2. CenterCockpitColumn：纯净全高主聊天窗口（仅主 Agent 对话与工作任务反馈）
 *   3. DockedTelemetryInspector：按需停靠右侧实时终端与代码监视栏（默认收起，支持调宽）
 * - FloatingWorkspaceWindow：可拖动、随时关闭的工作台与办公室多视图浮窗
 * - WorkStatusFooter (34px)：底部各 Agent 当前使用模型与剩余额度遥测条
 */
export const App: React.FC = () => {
  const bootstrapped = useOfficeStore((s) => s.bootstrapped);
  const loading = useOfficeStore((s) => s.loading);
  const inspectorOpen = useOfficeStore((s) => s.inspectorOpen);
  const inspectorWidthPx = useOfficeStore((s) => s.inspectorWidthPx);
  const errorBanner = useOfficeStore((s) => s.errorBanner);

  const bootstrap = useOfficeStore((s) => s.bootstrap);
  const clearError = useOfficeStore((s) => s.clearError);
  const syncSystemTheme = useOfficeStore((s) => s.syncSystemTheme);
  const closeStageFloat = useOfficeStore((s) => s.closeStageFloat);
  const setInspectorOpen = useOfficeStore((s) => s.setInspectorOpen);
  const setInspectorWidthPx = useOfficeStore((s) => s.setInspectorWidthPx);
  const setCommandPaletteOpen = useOfficeStore((s) => s.setCommandPaletteOpen);
  const toggleCommandPalette = useOfficeStore((s) => s.toggleCommandPalette);

  const [resizingInspector, setResizingInspector] = useState(false);
  const [isDesktopDock, setIsDesktopDock] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 监听响应式断点：桌面端使用非遮挡停靠分栏，窄屏降级为浮层抽屉
  useEffect(() => {
    const onResize = () => setIsDesktopDock(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 实时监听系统深浅色切换（跟随系统模式）
  useEffect(() => {
    syncSystemTheme();
    if (!window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => syncSystemTheme();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [syncSystemTheme]);

  // 全局快捷键：⌘K / Ctrl+K 呼出指令面板，Esc 按层级收起浮层与浮窗
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
        return;
      }
      if (e.key !== 'Escape') return;
      const {
        commandPaletteOpen,
        previewAttachment,
        settingsModalOpen,
        stageFloatOpen,
        historyDrawerOpen,
        inspectorOpen: isOpen,
      } = useOfficeStore.getState();

      if (commandPaletteOpen) {
        e.stopPropagation();
        setCommandPaletteOpen(false);
        return;
      }
      if (stageFloatOpen && !previewAttachment && !settingsModalOpen) {
        e.stopPropagation();
        closeStageFloat();
        return;
      }
      if (!previewAttachment && !settingsModalOpen && !historyDrawerOpen && isOpen) {
        setInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeStageFloat, setCommandPaletteOpen, setInspectorOpen, toggleCommandPalette]);

  // 左右拖拽调整右侧停靠监视栏宽度
  const handleStartResizeInspector = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = useOfficeStore.getState().inspectorWidthPx;
    setResizingInspector(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const delta = startX - moveEvent.clientX;
      setInspectorWidthPx(startW + delta);
    };

    const onPointerUp = () => {
      setResizingInspector(false);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-ao-canvas text-ao-primary overflow-hidden">
      {/* 顶部 52px 精密遥测指挥栏 */}
      <TopBar />

      {/* 极简系统错误 / 连接提示横幅 */}
      {errorBanner && (
        <div className="shrink-0 px-4 py-1.5 bg-red-500/10 border-b border-red-500/25 flex items-center justify-between gap-2 text-[12px] text-red-600 dark:text-red-300">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{errorBanner}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!bootstrapped && (
              <button
                type="button"
                onClick={() => void bootstrap()}
                className="h-5 px-2 rounded bg-red-500/20 hover:bg-red-500/30 text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>重连内核</span>
              </button>
            )}
            <button
              type="button"
              aria-label="关闭错误提示"
              onClick={clearError}
              className="p-0.5 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 主工作区 */}
      {!bootstrapped && loading ? (
        <div className="flex-1 flex items-center justify-center bg-ao-canvas">
          <div className="flex items-center gap-2.5 px-4 py-2 rounded-md bg-ao-surface border border-ao-hairline text-[12px] text-ao-muted font-mono-tabular shadow-ao-card">
            <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-500" />
            <span>正在连接 AgentOffice 调度内核并恢复工作现场...</span>
          </div>
        </div>
      ) : (
        <main className="relative flex-1 min-h-0 flex overflow-hidden">
          {/* 1. 左侧 56px 极窄空间导轨 */}
          <LeftRail />

          {/* 2. 中央主作业区：全高纯净主聊天窗（主 Agent 对话与工作任务反馈） */}
          <div
            data-testid="center-cockpit-column"
            className="flex-1 min-w-[300px] flex flex-col overflow-hidden bg-ao-canvas"
          >
            <GroupChat />
          </div>

          {/* 2.5. 按需侧边铺满工作台（首次点击顶栏视图时在此自适应铺满，二次点击可拉出为独立浮窗） */}
          <DockedWorkspacePanel />

          {/* 3. 右侧停靠式遥测与代码监视栏（桌面端 Flex 停靠不遮挡节点；窄屏降级滑出） */}
          {isDesktopDock ? (
            inspectorOpen && (
              <aside
                data-testid="docked-telemetry-inspector"
                style={{ width: `${inspectorWidthPx}px` }}
                className={`relative shrink-0 h-full bg-ao-surface border-l border-ao-hairline flex flex-col min-h-0 ${
                  resizingInspector ? '' : 'transition-[width] duration-200 ease-out'
                }`}
              >
                {/* 左侧宽度拖拽条 */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="拖动调整右侧监视停靠栏宽度"
                  onPointerDown={handleStartResizeInspector}
                  onDoubleClick={() => setInspectorWidthPx(460)}
                  title="左右拖动调整监视栏宽度（双击恢复 460px）"
                  className="absolute top-0 bottom-0 -left-[3px] w-[6px] cursor-col-resize z-20 hover:bg-ao-active transition-colors"
                />
                <InspectorPane />
              </aside>
            )
          ) : (
            <AnimatePresence>
              {inspectorOpen && (
                <motion.aside
                  key="inspector-drawer"
                  data-testid="docked-telemetry-inspector"
                  initial={{ x: 540, opacity: 0.6 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: 540, opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute top-0 right-0 bottom-0 z-30 w-full sm:w-[460px] max-w-[94vw] bg-ao-glass backdrop-blur-md border-l border-ao-hairline shadow-ao-drawer flex flex-col min-h-0"
                >
                  <InspectorPane />
                </motion.aside>
              )}
            </AnimatePresence>
          )}
        </main>
      )}

      {/* 工作窗口底部：各 Agent 当前使用模型与剩余额度精密状态栏 */}
      <WorkStatusFooter />

      {/* 按需弹出浮窗：2D 拓扑路由 / 3D 办公室 / 完整办公列表 / 分屏协同 */}
      <FloatingWorkspaceWindow />

      {/* 全局指令面板、抽屉与精密模态框 */}
      <CommandPaletteModal />
      <HistoryDrawer />
      <SettingsModal />
      <AttachmentPreviewModal />
    </div>
  );
};

export default App;
