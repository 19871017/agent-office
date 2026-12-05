import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Columns2,
  GripHorizontal,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Users,
  X,
} from 'lucide-react';
import { type ViewMode, useOfficeStore } from '../store/useOfficeStore';
import { groupThreadsIntoRuns } from '../utils/threadBatches';
import { Flow2DView } from './Flow2DView';
import { Office3DView } from './Office3DView';
import { OfficeDirectoryView } from './OfficeDirectoryView';

const FLOAT_VIEW_TABS: ReadonlyArray<{
  key: ViewMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: '2d', label: '2D 编排拓扑', icon: LayoutGrid },
  { key: '3d', label: '3D 沙盘办公室', icon: Box },
  { key: 'list', label: '完整办公列表', icon: Users },
  { key: 'split', label: '分屏协同', icon: Columns2 },
];

const ACTIVE_STATUS_SET = new Set([
  'PENDING',
  'DISPATCHING',
  'RUNNING',
  'REVIEWING',
  'REWORKING',
]);

/**
 * 可按需弹出/关闭、支持标题栏拖拽与独立四视图切换的工作台浮窗：
 * - 2D 编排拓扑：仅动态呈现当前使用的子 Agent 路由
 * - 3D 沙盘办公室：可视化 Magpie 3D 办公沙盘
 * - 完整办公列表：全量智能体花名册 + 额度 + 任务执行台账
 * - 分屏协同：2D 路由与 3D 沙盘并排协同
 */
export const FloatingWorkspaceWindow: React.FC = () => {
  const stageFloatOpen = useOfficeStore((s) => s.stageFloatOpen);
  const stageFloatMaximized = useOfficeStore((s) => s.stageFloatMaximized);
  const viewMode = useOfficeStore((s) => s.viewMode);
  const threads = useOfficeStore((s) => s.threads);
  const selectedRunId = useOfficeStore((s) => s.selectedRunId);

  const setViewMode = useOfficeStore((s) => s.setViewMode);
  const closeStageFloat = useOfficeStore((s) => s.closeStageFloat);
  const toggleStageFloatMaximized = useOfficeStore((s) => s.toggleStageFloatMaximized);

  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!stageFloatOpen || stageFloatMaximized) {
      setDragOffset({ x: 0, y: 0 });
    }
  }, [stageFloatOpen, stageFloatMaximized]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const runBatches = useMemo(() => groupThreadsIntoRuns(threads), [threads]);
  const currentThreads = useMemo(() => {
    if (selectedRunId === 'all') return threads;
    if (selectedRunId === 'latest') return runBatches[0]?.threads ?? [];
    return runBatches.find((b) => b.runId === selectedRunId)?.threads ?? runBatches[0]?.threads ?? [];
  }, [runBatches, selectedRunId, threads]);

  const activeCount = currentThreads.filter((t) => ACTIVE_STATUS_SET.has(t.status)).length;

  const handleTitlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stageFloatMaximized) return;
    if ((e.target as HTMLElement).closest('button, input, select, [data-no-drag="true"]')) {
      return;
    }
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { ...dragOffset };

    const maxOffsetX = Math.max(120, Math.round(window.innerWidth * 0.35));
    const maxOffsetY = Math.max(80, Math.round(window.innerHeight * 0.25));

    const onMove = (moveEvt: PointerEvent) => {
      const nextX = Math.max(-maxOffsetX, Math.min(maxOffsetX, origin.x + (moveEvt.clientX - startX)));
      const nextY = Math.max(-64, Math.min(maxOffsetY, origin.y + (moveEvt.clientY - startY)));
      setDragOffset({ x: nextX, y: nextY });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current?.();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    dragCleanupRef.current = onUp;
  };

  if (!stageFloatOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-40 pointer-events-none flex items-center justify-center ${
        stageFloatMaximized ? 'p-3' : 'p-4'
      }`}
    >
      <section
        data-testid="floating-workspace-window"
        role="dialog"
        aria-label="工作台与办公室浮窗"
        style={
          stageFloatMaximized
            ? undefined
            : {
                transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
              }
        }
        className={
          stageFloatMaximized
            ? 'pointer-events-auto w-full h-full rounded-xl bg-ao-surface border border-ao-strong shadow-ao-modal flex flex-col overflow-hidden'
            : 'pointer-events-auto w-[min(1080px,92vw)] h-[min(680px,82vh)] rounded-xl bg-ao-surface border border-ao-strong shadow-ao-modal flex flex-col overflow-hidden'
        }
      >
          {/* 浮窗可拖拽标题栏 + 四视图切换 */}
          <div
            onPointerDown={handleTitlePointerDown}
            onDoubleClick={toggleStageFloatMaximized}
            className={`h-[44px] shrink-0 px-3 bg-ao-rail border-b border-ao-hairline flex items-center justify-between gap-2 select-none ${
              stageFloatMaximized ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
            }`}
          >
            {/* 左侧标题与运行态指示 */}
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-4 h-4 text-ao-muted shrink-0" />
              <span className="text-[12.5px] font-semibold text-ao-primary truncate">
                工作台与办公室浮窗
              </span>
              {activeCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-mono-tabular text-emerald-500 shrink-0">
                  {activeCount} 线程执行中
                </span>
              )}
            </div>

            {/* 中央：2D / 3D / 完整办公列表 / 分屏 独立切换器 */}
            <div
              data-no-drag="true"
              className="h-7 p-0.5 rounded-md bg-ao-canvas border border-ao-hairline flex items-center gap-0.5 relative overflow-x-auto no-scrollbar"
            >
              {FLOAT_VIEW_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = viewMode === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    data-testid={`float-tab-${tab.key}`}
                    onClick={() => setViewMode(tab.key)}
                    className={`relative px-2.5 h-full rounded-[5px] text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
                      active
                        ? 'bg-ao-elevated border-ao-accent text-ao-primary shadow-sm'
                        : 'border-transparent text-ao-muted hover:text-ao-secondary'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* 右侧：最大化 / 还原 + 关闭浮窗 */}
            <div data-no-drag="true" className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="float-maximize-btn"
                aria-label={stageFloatMaximized ? '还原浮窗尺寸' : '最大化浮窗'}
                title={stageFloatMaximized ? '还原浮窗尺寸' : '最大化浮窗'}
                onClick={toggleStageFloatMaximized}
                className="h-7 w-7 rounded-md bg-ao-surface hover:bg-ao-hover border border-ao-hairline text-ao-muted hover:text-ao-primary flex items-center justify-center transition-colors cursor-pointer"
              >
                {stageFloatMaximized ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                data-testid="float-close-btn"
                aria-label="关闭工作台浮窗"
                title="关闭浮窗 (Esc)"
                onClick={closeStageFloat}
                className="h-7 px-2 rounded-md bg-ao-surface hover:bg-red-500/15 border border-ao-hairline hover:border-red-500/40 text-ao-secondary hover:text-red-500 text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">关闭</span>
              </button>
            </div>
          </div>

          {/* 浮窗主内容区 */}
          <div className="flex-1 min-h-0 w-full relative overflow-hidden bg-ao-canvas">
            {viewMode === '2d' && <Flow2DView />}
            {viewMode === '3d' && <Office3DView />}
            {viewMode === 'list' && <OfficeDirectoryView />}
            {viewMode === 'split' && (
              <div
                data-testid="split-stage-container"
                className="w-full h-full flex overflow-hidden"
              >
                <div className="w-1/2 h-full min-w-0 border-r border-ao-hairline">
                  <Flow2DView />
                </div>
                <div className="w-1/2 h-full min-w-0">
                  <Office3DView />
                </div>
              </div>
            )}
          </div>
      </section>
    </div>
  );
};
