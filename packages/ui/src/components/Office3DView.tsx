import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Sparkles, Users } from 'lucide-react';
import type { AgentInfo, PlanStatus, ThreadNode } from '@agent-office/shared';
import { useOfficeStore } from '../store/useOfficeStore';
import { SIGNAL_COLORS, getThreadStatusMeta } from '../utils/format';
import { getCliTheme } from '../utils/cliTheme';
import { groupThreadsIntoRuns } from '../utils/threadBatches';
import {
  MAGPIE_SCENES,
  loadMagpieScene3D,
  type MagpieAnchor,
  type MagpieQuality,
  type MagpieScene3DInstance,
  type MagpieSceneAgent,
  type MagpieSceneId,
} from '../vendor/magpieScene3dBridge';

// ============================================================================
// WebGL ErrorBoundary：防止受限环境异常导致页面白屏
// ============================================================================

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class Office3DErrorBoundary extends Component<
  { children: React.ReactNode; onFallbackTo2D: () => void },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(err: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: err.message || 'WebGL 3D 办公室渲染环境不可用',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-full bg-ao-canvas flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-sm border border-ao-hairline bg-ao-surface rounded-lg p-5 shadow-ao-card">
            <div className="text-[13px] font-medium text-ao-primary mb-1.5">
              3D 办公室渲染受限
            </div>
            <p className="text-[11.5px] text-ao-muted leading-relaxed mb-4">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.props.onFallbackTo2D}
              className="h-7 px-3 rounded-md bg-ao-btn text-ao-btn-text text-[12px] font-medium hover:bg-ao-btn-hover transition-colors cursor-pointer"
            >
              切换回 2D 拓扑流
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ============================================================================
// 状态映射与品牌配色
// ============================================================================

function resolveAgentColor(agentId: string, name: string): string {
  return getCliTheme(`${agentId} ${name}`).brandColor;
}

function mapThreadToMagpieStatus(status: ThreadNode['status']): MagpieSceneAgent['status'] {
  switch (status) {
    case 'DISPATCHING':
    case 'RUNNING':
    case 'REVIEWING':
      return 'executing';
    case 'REWORKING':
    case 'FAILED':
      return 'error';
    case 'DONE':
      return 'done';
    case 'PENDING':
      return 'waiting';
    default:
      return 'idle';
  }
}

function mapSupervisorToMagpieStatus(planStatus: PlanStatus): MagpieSceneAgent['status'] {
  switch (planStatus) {
    case 'PLANNING':
      return 'thinking';
    case 'AWAITING_PLAN_APPROVAL':
      return 'waiting';
    case 'EXECUTING':
      return 'executing';
    case 'COMPLETED':
      return 'done';
    default:
      return 'idle';
  }
}

interface WorkerTagMeta {
  key: string;
  label: string;
  subLabel?: string;
  dotColor: string;
  isSupervisor: boolean;
  threadId?: string;
  agentName: string;
  progress?: number;
}

interface MappedSceneData {
  sceneAgents: MagpieSceneAgent[];
  metaByKey: Map<string, WorkerTagMeta>;
}

/**
 * 将 AgentOffice 的已安装智能体与当前会话线程映射为 Magpie 3D 办公室小人列表
 */
function buildMagpieSceneData(
  agents: AgentInfo[],
  threads: ThreadNode[],
  supervisorAgentId: string | undefined,
  planStatus: PlanStatus,
  workspacePath: string,
  routeOnly = false,
): MappedSceneData {
  const sceneAgents: MagpieSceneAgent[] = [];
  const metaByKey = new Map<string, WorkerTagMeta>();

  const agentsWithThreads = new Set(threads.map((t) => t.agentId));
  const agentLookup = new Map(agents.map((a) => [a.id, a]));

  // 1. 每个已派发子任务线程映射为一位独立工作小人
  for (const thread of threads) {
    const key = `thread:${thread.id}`;
    const agent = agentLookup.get(thread.agentId);
    const meta = getThreadStatusMeta(thread.status);
    const color = resolveAgentColor(thread.agentId, thread.agentName);
    const progress = thread.status === 'DONE' ? 100 : Math.round(thread.progress);

    sceneAgents.push({
      key,
      agent: thread.agentId,
      brand: {
        name: thread.agentName,
        color,
      },
      status: mapThreadToMagpieStatus(thread.status),
      title: thread.title,
      project: workspacePath,
      step: thread.latestLine,
    });

    metaByKey.set(key, {
      key,
      label: thread.agentName,
      subLabel: thread.title,
      dotColor: meta.color,
      isSupervisor: false,
      threadId: thread.id,
      agentName: agent?.name ?? thread.agentName,
      progress,
    });
  }

  // 2. 在岗成员（若开启「仅本次路由成员」，则只保留主控与有任务的成员）
  const installed = agents.filter((a) => a.installed);
  for (const agent of installed) {
    const isSup = agent.id === supervisorAgentId || agent.isSupervisor;
    if (routeOnly && !isSup && !agentsWithThreads.has(agent.id)) continue;
    // 主控始终显示在办公室指挥或休息；非主控若已在执行线程则避免重复占位
    if (!isSup && agentsWithThreads.has(agent.id)) continue;

    const key = `agent:${agent.id}`;
    const magpieStatus = isSup ? mapSupervisorToMagpieStatus(planStatus) : 'idle';
    const dotColor =
      magpieStatus === 'executing'
        ? SIGNAL_COLORS.running
        : magpieStatus === 'thinking' || magpieStatus === 'waiting'
          ? SIGNAL_COLORS.thinking
          : magpieStatus === 'done'
            ? SIGNAL_COLORS.running
            : SIGNAL_COLORS.idle;

    sceneAgents.push({
      key,
      agent: agent.id,
      brand: {
        name: agent.displayName,
        color: resolveAgentColor(agent.id, agent.name),
      },
      status: magpieStatus,
      title: isSup ? '皇冠主控' : agent.roleTag || '待命工位',
      project: workspacePath,
      idle: magpieStatus === 'idle',
    });

    metaByKey.set(key, {
      key,
      label: agent.displayName,
      subLabel: isSup && planStatus === 'AWAITING_PLAN_APPROVAL' ? '方案待确认' : undefined,
      dotColor,
      isSupervisor: isSup,
      agentName: agent.name,
    });
  }

  return { sceneAgents, metaByKey };
}

// ============================================================================
// 主组件：Magpie 真 3D 办公室视图
// ============================================================================

const Office3DInner: React.FC = () => {
  const activeSession = useOfficeStore((s) => s.activeSession);
  const agents = useOfficeStore((s) => s.agents);
  const threads = useOfficeStore((s) => s.threads);
  const selectedThreadId = useOfficeStore((s) => s.selectedThreadId);
  const selectedRunId = useOfficeStore((s) => s.selectedRunId);
  const workspacePath = useOfficeStore((s) => s.workspacePath);
  const stageHeightMode = useOfficeStore((s) => s.stageHeightMode);
  const stageCustomHeightPx = useOfficeStore((s) => s.stageCustomHeightPx);
  const inspectorOpen = useOfficeStore((s) => s.inspectorOpen);
  const stageFloatMaximized = useOfficeStore((s) => s.stageFloatMaximized);
  const resolvedTheme = useOfficeStore((s) => s.resolvedTheme);
  const officeSceneTheme = useOfficeStore((s) => s.officeSceneTheme);
  const officeSceneQuality = useOfficeStore((s) => s.officeSceneQuality);

  const selectThread = useOfficeStore((s) => s.selectThread);
  const requestInsertMention = useOfficeStore((s) => s.requestInsertMention);
  const setViewMode = useOfficeStore((s) => s.setViewMode);
  const setOfficeSceneTheme = useOfficeStore((s) => s.setOfficeSceneTheme);
  const setOfficeSceneQuality = useOfficeStore((s) => s.setOfficeSceneQuality);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<MagpieScene3DInstance | null>(null);
  const labelRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [initError, setInitError] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [routeOnly, setRouteOnly] = useState(false);

  const scopedThreads = useMemo(() => {
    if (threads.length === 0) return [];
    if (selectedRunId === 'all') return threads;
    const batches = groupThreadsIntoRuns(threads);
    if (selectedRunId === 'latest') return batches[0]?.threads ?? [];
    return batches.find((b) => b.runId === selectedRunId)?.threads ?? batches[0]?.threads ?? [];
  }, [selectedRunId, threads]);

  const mappedData = useMemo(
    () =>
      buildMagpieSceneData(
        agents,
        scopedThreads,
        activeSession?.supervisorAgentId,
        activeSession?.planStatus ?? 'IDLE',
        activeSession?.workspacePath || workspacePath,
        routeOnly,
      ),
    [
      agents,
      scopedThreads,
      activeSession?.supervisorAgentId,
      activeSession?.planStatus,
      activeSession?.workspacePath,
      workspacePath,
      routeOnly,
    ],
  );

  const metaByKeyRef = useRef(mappedData.metaByKey);
  metaByKeyRef.current = mappedData.metaByKey;

  const workerTags = useMemo(
    () => Array.from(mappedData.metaByKey.values()),
    [mappedData.metaByKey],
  );

  // 60fps 帧回调：直接更新悬浮名牌 transform，不触发 React 重渲染
  const handleFrame = useCallback((anchors: MagpieAnchor[]) => {
    const visibleKeys = new Set<string>();
    for (const anchor of anchors) {
      visibleKeys.add(anchor.key);
      const el = labelRefs.current.get(anchor.key);
      if (!el) continue;
      if (!anchor.visible) {
        el.style.display = 'none';
      } else {
        el.style.display = 'flex';
        el.style.transform = `translate3d(${Math.round(anchor.x)}px, ${Math.round(anchor.y)}px, 0) translate(-50%, -100%)`;
      }
    }
    labelRefs.current.forEach((el, key) => {
      if (!visibleKeys.has(key)) {
        el.style.display = 'none';
      }
    });
  }, []);

  // 点击小人或名牌的统一响应
  const handleActivateKey = useCallback(
    (key: string) => {
      const meta = metaByKeyRef.current.get(key);
      if (!meta) return;
      sceneRef.current?.setSelected(key);
      if (meta.threadId) {
        selectThread(meta.threadId, true, true);
      } else {
        requestInsertMention(meta.agentName);
      }
    },
    [selectThread, requestInsertMention],
  );

  // 初始化 Magpie Three.js 3D 办公室引擎
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let instance: MagpieScene3DInstance | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const mountScene = async () => {
      try {
        const Scene3D = await loadMagpieScene3D();
        if (cancelled) return;

        if (!Scene3D.isSupported()) {
          setInitError('当前浏览器不支持 WebGL 3D 渲染');
          return;
        }

        const state = useOfficeStore.getState();
        instance = new Scene3D(canvas, {
          scene: state.officeSceneTheme,
          quality: state.officeSceneQuality,
          zoom: 1.05,
          now: state.resolvedTheme === 'light' ? new Date(2026, 5, 1, 12, 30, 0) : new Date(),
          onFrame: handleFrame,
        });

        if (cancelled) {
          instance.dispose();
          return;
        }

        if (!instance.available) {
          setInitError(instance.error?.message || 'WebGL 3D 上下文初始化失败');
          instance.dispose();
          return;
        }

        sceneRef.current = instance;
        setInitError(null);
        setSceneReady(true);

        instance.resize();
        instance.setAgents(mappedData.sceneAgents);
        if (state.selectedThreadId) {
          instance.setSelected(`thread:${state.selectedThreadId}`);
        }

        resizeObserver = new ResizeObserver(() => {
          instance?.resize();
        });
        resizeObserver.observe(container);
      } catch (err) {
        if (!cancelled) {
          setInitError(err instanceof Error ? err.message : '加载 3D 办公室引擎失败');
        }
      }
    };

    void mountScene();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      if (instance) {
        instance.dispose();
      }
      if (sceneRef.current === instance) {
        sceneRef.current = null;
      }
      setSceneReady(false);
    };
  }, [handleFrame]);

  // 实时同步 Agent 与线程状态至 3D 场景
  useEffect(() => {
    if (!sceneReady || !sceneRef.current) return;
    sceneRef.current.setAgents(mappedData.sceneAgents);
  }, [sceneReady, mappedData.sceneAgents]);

  // 同步选中光环
  useEffect(() => {
    if (!sceneReady || !sceneRef.current) return;
    sceneRef.current.setSelected(selectedThreadId ? `thread:${selectedThreadId}` : null);
  }, [sceneReady, selectedThreadId]);

  // 同步 11 种主题切换
  useEffect(() => {
    if (!sceneReady || !sceneRef.current) return;
    if (sceneRef.current.id !== officeSceneTheme) {
      sceneRef.current.setScene(officeSceneTheme);
    }
  }, [sceneReady, officeSceneTheme]);

  // 同步画质切换
  useEffect(() => {
    if (!sceneReady || !sceneRef.current) return;
    sceneRef.current.setQuality(officeSceneQuality);
  }, [sceneReady, officeSceneQuality]);

  // 浅色模式同步正午明亮天光，深色模式恢复真实昼夜时间
  useEffect(() => {
    if (!sceneReady || !sceneRef.current) return;
    sceneRef.current.setTime(
      resolvedTheme === 'light' ? new Date(2026, 5, 1, 12, 30, 0) : new Date(),
    );
  }, [sceneReady, resolvedTheme]);

  // 舞台高度、浮窗最大化或监视抽屉开闭后触发 resize 贴合容器
  useEffect(() => {
    const timer = window.setTimeout(() => {
      sceneRef.current?.resize();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [stageHeightMode, stageCustomHeightPx, inspectorOpen, stageFloatMaximized]);

  // Canvas 点击命中检测（区分拖拽与点击）
  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const scene = sceneRef.current;
    const canvas = canvasRef.current;
    if (!scene || !canvas || scene.dragged) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const hitKey = scene.hit(px, py);
    if (hitKey) {
      handleActivateKey(hitKey);
    }
  };

  if (initError) {
    return (
      <div className="w-full h-full bg-ao-canvas flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm border border-ao-hairline bg-ao-surface rounded-lg p-5 shadow-ao-card">
          <div className="text-[13px] font-medium text-ao-primary mb-1.5">
            3D 办公室 WebGL 不可用
          </div>
          <p className="text-[11.5px] text-ao-muted leading-relaxed mb-4">{initError}</p>
          <button
            type="button"
            onClick={() => setViewMode('2d')}
            className="h-7 px-3 rounded-md bg-ao-btn text-ao-btn-text text-[12px] font-medium hover:bg-ao-btn-hover transition-colors cursor-pointer"
          >
            切换回 2D 拓扑流
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full h-full relative bg-ao-canvas overflow-hidden select-none">
      {/* Three.js 真 3D 办公室 Canvas */}
      <canvas
        ref={canvasRef}
        onPointerUp={handleCanvasPointerUp}
        className="w-full h-full block"
      />

      {/* 60fps 投影小人名牌层 */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden z-[5]">
        {workerTags.map((tag) => {
          const isSelected = Boolean(tag.threadId && tag.threadId === selectedThreadId);
          return (
            <button
              key={tag.key}
              ref={(node) => {
                if (node) labelRefs.current.set(tag.key, node);
                else labelRefs.current.delete(tag.key);
              }}
              type="button"
              onClick={() => handleActivateKey(tag.key)}
              style={{ display: 'none', left: 0, top: 0 }}
              title={tag.subLabel ? `${tag.label} · ${tag.subLabel}` : tag.label}
              className={`pointer-events-auto absolute items-center gap-1.5 px-2 py-0.5 rounded-full backdrop-blur-md border text-[11px] transition-colors cursor-pointer whitespace-nowrap shadow-md ${
                isSelected
                  ? 'bg-ao-surface border-ao-primary text-ao-primary ring-1 ring-ao-strong'
                  : 'bg-ao-glass border-ao-hairline hover:border-ao-strong text-ao-primary'
              }`}
            >
              {tag.isSupervisor && <Crown className="w-3 h-3 text-amber-500 shrink-0" />}
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: tag.dotColor }}
              />
              <span className="font-medium max-w-[110px] truncate">{tag.label}</span>
              {tag.subLabel && (
                <span className="text-[10px] text-ao-muted max-w-[110px] truncate hidden sm:inline">
                  · {tag.subLabel}
                </span>
              )}
              {typeof tag.progress === 'number' && (
                <span className="text-[10px] font-mono-tabular text-ao-muted">
                  {tag.progress}%
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 左上角极简场景提示 + 全部/路由切换 + 打开完整列表快捷按钮 */}
      <div className="pointer-events-auto absolute top-2.5 left-3 z-10 flex flex-wrap items-center gap-1.5">
        <div className="px-2 py-1 rounded bg-ao-glass backdrop-blur-sm border border-ao-hairline text-[10.5px] text-ao-secondary font-mono-tabular flex items-center gap-2">
          <span>MAGPIE 3D</span>
          <span>·</span>
          <span>{workerTags.length} 位成员</span>
        </div>

        <button
          type="button"
          data-testid="office3d-route-filter"
          onClick={() => setRouteOnly((v) => !v)}
          className={`h-6 px-2 rounded bg-ao-glass backdrop-blur-sm border text-[10.5px] font-medium transition-colors cursor-pointer ${
            routeOnly
              ? 'border-ao-accent text-ao-primary bg-ao-active'
              : 'border-ao-hairline text-ao-secondary hover:text-ao-primary'
          }`}
        >
          {routeOnly ? '仅本次路由成员' : '全部在岗成员'}
        </button>

        <button
          type="button"
          data-testid="office3d-open-list-btn"
          onClick={() => setViewMode('list')}
          className="h-6 px-2 rounded bg-ao-glass backdrop-blur-sm border border-ao-hairline hover:border-ao-strong text-[10.5px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 transition-colors cursor-pointer"
        >
          <Users className="w-3 h-3 text-ao-accent" />
          <span>完整列表</span>
        </button>
      </div>

      {/* 右上角极简 11 场景与画质切换条 */}
      <div className="pointer-events-auto absolute top-2.5 right-3 z-10 flex items-center gap-1.5">
        <div className="h-7 px-2 rounded-md bg-ao-glass backdrop-blur-md border border-ao-hairline flex items-center gap-1.5 shadow-sm">
          <Sparkles className="w-3 h-3 text-ao-muted shrink-0" />
          <select
            aria-label="选择 3D 办公室场景"
            value={officeSceneTheme}
            onChange={(e) => setOfficeSceneTheme(e.target.value as MagpieSceneId)}
            className="bg-transparent text-[11.5px] text-ao-primary outline-none cursor-pointer pr-1"
          >
            {MAGPIE_SCENES.map((sc) => (
              <option key={sc.id} value={sc.id} className="bg-ao-surface text-ao-primary">
                {sc.label}
              </option>
            ))}
          </select>
        </div>

        <div className="hidden sm:flex h-7 p-0.5 rounded-md bg-ao-glass backdrop-blur-md border border-ao-hairline items-center shadow-sm">
          {(
            [
              { id: 'high', label: '高' },
              { id: 'medium', label: '中' },
              { id: 'low', label: '低' },
            ] as const
          ).map((q) => {
            const active = officeSceneQuality === q.id;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setOfficeSceneQuality(q.id as MagpieQuality)}
                title={`3D 渲染画质：${q.label}`}
                className={`px-2 h-full rounded-[4px] text-[10.5px] font-medium transition-colors cursor-pointer ${
                  active ? 'bg-ao-active text-ao-primary' : 'text-ao-muted hover:text-ao-primary'
                }`}
              >
                {q.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const Office3DView: React.FC = () => {
  const setViewMode = useOfficeStore((s) => s.setViewMode);
  return (
    <Office3DErrorBoundary onFallbackTo2D={() => setViewMode('2d')}>
      <Office3DInner />
    </Office3DErrorBoundary>
  );
};
