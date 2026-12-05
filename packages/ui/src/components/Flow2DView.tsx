import React, { useEffect, useMemo, useRef } from 'react';
import dagre from '@dagrejs/dagre';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Crown, Maximize2, RotateCcw } from 'lucide-react';
import type { AgentInfo, ThreadNode } from '@agent-office/shared';
import { type ResolvedTheme, useOfficeStore } from '../store/useOfficeStore';
import { getPlanStatusMeta } from '../utils/format';
import { CliBrandIcon, getCliTheme } from '../utils/cliTheme';
import { groupThreadsIntoRuns } from '../utils/threadBatches';
import { AgentTaskNode, type AgentTaskFlowNode } from './AgentTaskNode';

const SUPERVISOR_NODE_WIDTH = 260;
const SUPERVISOR_NODE_HEIGHT = 86;
const TASK_NODE_WIDTH = 268;
const TASK_NODE_HEIGHT = 172;

interface SupervisorNodeData {
  agentId: string;
  agentKind?: 'cli' | 'api';
  displayName: string;
  planStatusLabel: string;
  planStatusColor: string;
  taskCount: number;
  awaitingApproval: boolean;
  [key: string]: unknown;
}

type SupervisorFlowNode = Node<SupervisorNodeData, 'supervisorNode'>;

/** 皇冠主控枢纽自定义节点 */
const SupervisorNodeComponent: React.FC<NodeProps<SupervisorFlowNode>> = ({ data }) => {
  const cliTheme = getCliTheme(data.agentId || data.displayName, data.agentKind);

  return (
    <div className="w-[260px] bg-ao-surface border border-ao-strong rounded-lg overflow-hidden select-none shadow-sm">
      <div className="h-[3px] w-full" style={{ backgroundColor: cliTheme.brandColor }} />
      <div className="px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-5 h-5 rounded flex items-center justify-center shrink-0 border"
            style={{
              backgroundColor: cliTheme.softBg,
              borderColor: cliTheme.borderTint,
            }}
          >
            <CliBrandIcon
              agentIdOrName={data.agentId || data.displayName}
              kind={data.agentKind}
              size={12}
            />
          </span>
          <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span className="text-[12.5px] font-semibold text-ao-primary truncate">
            {data.displayName}
          </span>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-ao-elevated border border-ao-hairline text-ao-muted font-mono-tabular shrink-0">
          MCP 主控
        </span>
      </div>
      <div className="px-3 pb-2.5 flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-1.5">
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: data.planStatusColor }}
          />
          <span style={{ color: data.planStatusColor }} className="font-medium">
            {data.planStatusLabel}
          </span>
        </div>
        <span className="text-ao-muted font-mono-tabular">{data.taskCount} 线程</span>
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
};

interface DispatchEdgeData {
  threadId: string;
  status: ThreadNode['status'];
  attempt: number;
  reworkReason?: string;
  brandColor: string;
  theme: ResolvedTheme;
  [key: string]: unknown;
}

type DispatchFlowEdge = Edge<DispatchEdgeData, 'dispatchEdge'>;

/** 自定义直角折线连接线：派发流光粒子 + 返工琥珀红动态虚线回指弧线与悬停气泡/可点击微标签 */
const DispatchEdgeComponent: React.FC<EdgeProps<DispatchFlowEdge>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}) => {
  const selectThread = useOfficeStore((s) => s.selectThread);

  const [edgePath] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 8,
  });

  const threadId = data?.threadId ?? '';
  const status = data?.status ?? 'PENDING';
  const attempt = data?.attempt ?? 1;
  const reworkReason = data?.reworkReason;
  const brandColor = data?.brandColor ?? '#10B981';
  const isLight = data?.theme === 'light';

  const isStreaming =
    status === 'DISPATCHING' || status === 'RUNNING' || status === 'REVIEWING';
  // 仅当前正处于返工状态的线程显示动态返工弧线与标签，避免历史已结束节点满屏闪烁虚线
  const isReworking = status === 'REWORKING';
  const showReworkBadge =
    isReworking || (attempt > 1 && status === 'FAILED' && Boolean(reworkReason));
  const isDone = status === 'DONE';
  const isFailed = status === 'FAILED';

  const strokeColor =
    status === 'REWORKING'
      ? '#F97316'
      : isFailed
        ? '#EF4444'
        : isDone
          ? isLight
            ? 'rgba(5, 150, 105, 0.58)'
            : 'rgba(16, 185, 129, 0.48)'
          : isStreaming
            ? `${brandColor}99`
            : isLight
              ? 'rgba(15, 23, 42, 0.16)'
              : 'rgba(255, 255, 255, 0.14)';

  const reworkArc = useMemo(() => {
    if (!showReworkBadge) return null;
    const dx = targetX - sourceX;
    const sideSign = dx >= 0 ? 1 : -1;
    const curveOffset = Math.max(92, Math.abs(dx) * 0.24 + 68);
    const ctrlX = (sourceX + targetX) / 2 + sideSign * curveOffset;
    const ctrlY = (sourceY + targetY) / 2;
    const path = `M ${targetX} ${targetY} Q ${ctrlX} ${ctrlY} ${sourceX} ${sourceY}`;
    const midX = 0.25 * targetX + 0.5 * ctrlX + 0.25 * sourceX;
    const midY = 0.25 * targetY + 0.5 * ctrlY + 0.25 * sourceY;
    return { path, midX, midY };
  }, [showReworkBadge, sourceX, sourceY, targetX, targetY]);

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: isStreaming || status === 'REWORKING' ? 1.8 : 1.15,
          strokeDasharray: status === 'REWORKING' ? '6 4' : undefined,
        }}
      />

      {/* 派发 / 执行中连线上的双层流动光点粒子 */}
      {isStreaming && (
        <>
          <circle r="4.5" fill={brandColor} opacity="0.28">
            <animateMotion dur="1.65s" repeatCount="indefinite" path={edgePath} />
          </circle>
          <circle r="2.3" fill={brandColor}>
            <animateMotion dur="1.65s" repeatCount="indefinite" path={edgePath} />
          </circle>
        </>
      )}

      {/* 返工琥珀红动态虚线回指弧线 + 悬停原因气泡 & 可点击微标签 */}
      {reworkArc && (
        <>
          <path
            d={reworkArc.path}
            fill="none"
            stroke="#EA580C"
            strokeWidth={1.65}
            strokeDasharray="6 4"
            className={isReworking ? 'ao-rework-dash' : ''}
            opacity={isReworking ? 0.92 : 0.65}
          />
          {isReworking && (
            <>
              <circle r="4.2" fill="#F97316" opacity="0.28">
                <animateMotion dur="1.9s" repeatCount="indefinite" path={reworkArc.path} />
              </circle>
              <circle r="2.2" fill="#EF4444">
                <animateMotion dur="1.9s" repeatCount="indefinite" path={reworkArc.path} />
              </circle>
            </>
          )}
          <EdgeLabelRenderer>
            <div
              style={{
                position: 'absolute',
                transform: `translate(-50%, -50%) translate(${reworkArc.midX}px, ${reworkArc.midY}px)`,
                pointerEvents: 'all',
              }}
              className="nodrag nopan group/rework z-20"
            >
              <button
                type="button"
                data-testid={`rework-reason-badge-${threadId}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (threadId) {
                    selectThread(threadId, true, true, 'spec');
                  }
                }}
                className="px-2 py-0.5 rounded-full bg-ao-surface hover:bg-ao-elevated border border-red-500/55 text-red-600 dark:text-amber-400 text-[10.5px] font-medium shadow-sm flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5 shrink-0" />
                <span>返工原因</span>
                {attempt > 1 && <span className="font-mono-tabular opacity-80">#{attempt}</span>}
              </button>

              {/* 强交互 Hover/Focus 返工原因预览气泡 */}
              <div
                data-testid={`rework-popover-${threadId}`}
                className="pointer-events-none opacity-0 translate-y-1 group-hover/rework:opacity-100 group-hover/rework:translate-y-0 group-focus-within/rework:opacity-100 transition-all duration-150 absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-[236px] p-2.5 rounded-lg bg-ao-elevated border border-red-500/50 shadow-ao-card text-left"
              >
                <div className="text-[9.5px] font-mono-tabular font-bold text-red-500 dark:text-amber-400 uppercase tracking-wider mb-1">
                  REWORK REASON · #{Math.max(1, attempt)}
                </div>
                <div className="text-[11px] text-ao-secondary leading-snug line-clamp-3">
                  {reworkReason || '主控自动验收未通过，点击直接查看完整返工说明与 Spec 纠偏'}
                </div>
                <div className="mt-1.5 text-[10px] text-ao-accent font-medium">
                  点击直达调用指令纠偏 →
                </div>
              </div>
            </div>
          </EdgeLabelRenderer>
        </>
      )}
    </>
  );
};

const nodeTypes = {
  supervisorNode: SupervisorNodeComponent,
  threadNode: AgentTaskNode,
};

const edgeTypes = {
  dispatchEdge: DispatchEdgeComponent,
};

/** 使用 @dagrejs/dagre 自动计算居中的分层有向无环图布局坐标 */
function computeDagreLayout(
  supervisorNode: SupervisorFlowNode,
  taskNodes: AgentTaskFlowNode[],
  edges: DispatchFlowEdge[],
): Array<SupervisorFlowNode | AgentTaskFlowNode> {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: 'TB',
    nodesep: 44,
    ranksep: 88,
    marginx: 28,
    marginy: 28,
  });

  g.setNode(supervisorNode.id, {
    width: SUPERVISOR_NODE_WIDTH,
    height: SUPERVISOR_NODE_HEIGHT,
  });

  for (const node of taskNodes) {
    g.setNode(node.id, {
      width: TASK_NODE_WIDTH,
      height: TASK_NODE_HEIGHT,
    });
  }

  for (const edge of edges) {
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const supLayout = g.node(supervisorNode.id);
  const positionedSupervisor: SupervisorFlowNode = {
    ...supervisorNode,
    position: {
      x: supLayout ? supLayout.x - SUPERVISOR_NODE_WIDTH / 2 : 0,
      y: supLayout ? supLayout.y - SUPERVISOR_NODE_HEIGHT / 2 : 0,
    },
  };

  const positionedTasks: AgentTaskFlowNode[] = taskNodes.map((node) => {
    const pos = g.node(node.id);
    return {
      ...node,
      position: {
        x: pos ? pos.x - TASK_NODE_WIDTH / 2 : 0,
        y: pos ? pos.y - TASK_NODE_HEIGHT / 2 : 160,
      },
    };
  });

  return [positionedSupervisor, ...positionedTasks];
}

/**
 * 上方舞台视图 A：2D 精密拓扑流（支持 dagre 自动层次布局 + 容器缩放自动居中）
 */
const Flow2DInner: React.FC = () => {
  const activeSession = useOfficeStore((s) => s.activeSession);
  const agents = useOfficeStore((s) => s.agents);
  const threads = useOfficeStore((s) => s.threads);
  const selectedThreadId = useOfficeStore((s) => s.selectedThreadId);
  const selectedRunId = useOfficeStore((s) => s.selectedRunId);
  const resolvedTheme = useOfficeStore((s) => s.resolvedTheme);
  const selectThread = useOfficeStore((s) => s.selectThread);
  const setSelectedRunId = useOfficeStore((s) => s.setSelectedRunId);
  const { fitView } = useReactFlow();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const runBatches = useMemo(() => groupThreadsIntoRuns(threads), [threads]);

  const visibleThreads = useMemo(() => {
    if (threads.length === 0) return [];
    if (selectedRunId === 'all') return threads;
    if (selectedRunId === 'latest') {
      return runBatches[0]?.threads ?? [];
    }
    return runBatches.find((b) => b.runId === selectedRunId)?.threads ?? runBatches[0]?.threads ?? [];
  }, [runBatches, selectedRunId, threads]);

  const agentMap = useMemo(() => {
    const map = new Map<string, AgentInfo>();
    agents.forEach((a) => map.set(a.id, a));
    return map;
  }, [agents]);

  const supervisor = useMemo(() => {
    if (!activeSession) return agents.find((a) => a.isSupervisor) ?? agents[0];
    return (
      agents.find((a) => a.id === activeSession.supervisorAgentId) ??
      agents.find((a) => a.isSupervisor) ??
      agents[0]
    );
  }, [activeSession, agents]);

  const { nodes, edges } = useMemo(() => {
    const planMeta = getPlanStatusMeta(activeSession?.planStatus ?? 'IDLE');

    const supNode: SupervisorFlowNode = {
      id: 'supervisor-hub',
      type: 'supervisorNode',
      position: { x: 0, y: 0 },
      draggable: false,
      selectable: false,
      data: {
        agentId: supervisor?.id ?? '',
        agentKind: supervisor?.kind,
        displayName: supervisor?.displayName ?? '皇冠主控',
        planStatusLabel: planMeta.label,
        planStatusColor: planMeta.color,
        taskCount: visibleThreads.length,
        awaitingApproval: activeSession?.planStatus === 'AWAITING_PLAN_APPROVAL',
      },
    };

    const taskNodes: AgentTaskFlowNode[] = visibleThreads.map((thread) => {
      const agentObj = agentMap.get(thread.agentId);
      return {
        id: thread.id,
        type: 'threadNode',
        position: { x: 0, y: 0 },
        data: {
          thread,
          agentKind: agentObj?.kind,
          selected: thread.id === selectedThreadId,
        },
      };
    });

    const flowEdges: DispatchFlowEdge[] = visibleThreads.map((thread) => {
      const agentObj = agentMap.get(thread.agentId);
      const cliTheme = getCliTheme(thread.agentId || thread.agentName, agentObj?.kind);
      return {
        id: `edge-sup-${thread.id}`,
        source: 'supervisor-hub',
        target: thread.id,
        type: 'dispatchEdge',
        data: {
          threadId: thread.id,
          status: thread.status,
          attempt: thread.attempt,
          reworkReason: thread.reworkReason,
          brandColor: cliTheme.brandColor,
          theme: resolvedTheme,
        },
      };
    });

    const layoutedNodes = computeDagreLayout(supNode, taskNodes, flowEdges);

    return {
      nodes: layoutedNodes,
      edges: flowEdges,
    };
  }, [
    activeSession?.planStatus,
    supervisor?.id,
    supervisor?.kind,
    supervisor?.displayName,
    visibleThreads,
    selectedThreadId,
    resolvedTheme,
    agentMap,
  ]);

  const layoutSignature = useMemo(
    () =>
      `${activeSession?.id ?? ''}:${supervisor?.id ?? ''}:${selectedRunId}:${visibleThreads
        .map((t) => `${t.id}:${t.status}:${t.attempt}`)
        .join('|')}`,
    [activeSession?.id, selectedRunId, supervisor?.id, visibleThreads],
  );

  const activeRouteNames = useMemo(() => {
    const names: string[] = [];
    for (const t of visibleThreads) {
      if (!names.includes(t.agentName)) {
        names.push(t.agentName);
      }
    }
    return names;
  }, [visibleThreads]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void fitView({ padding: 0.24, duration: 280, maxZoom: 1.1 });
    });
    const settled = window.setTimeout(() => {
      void fitView({ padding: 0.24, duration: 220, maxZoom: 1.1 });
    }, 180);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settled);
    };
  }, [layoutSignature, fitView]);

  // 停靠监视栏折叠/展开或分屏变化时，自动平滑重新居中拓扑流
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: number | null = null;
    const observer = new ResizeObserver(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void fitView({ padding: 0.24, duration: 240, maxZoom: 1.1 });
      }, 160);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [fitView]);

  return (
    <div ref={containerRef} className="w-full h-full relative bg-ao-canvas">
      {/* 左上角：精密轮次筛选 HUD（默认仅展示当前最新轮次，告别历史堆叠） */}
      <div
        data-testid="flow-run-selector"
        className="pointer-events-auto absolute left-3 top-3 z-10 px-2 py-1 rounded-md bg-ao-glass backdrop-blur-md border border-ao-hairline flex items-center gap-1.5 text-[10.5px] font-mono-tabular text-ao-secondary shadow-sm"
      >
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: 'var(--ao-accent)' }}
        />
        <span className="text-ao-muted hidden md:inline">工作流</span>
        <button
          type="button"
          data-testid="flow-run-latest-btn"
          onClick={() => setSelectedRunId('latest')}
          className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
            selectedRunId === 'latest'
              ? 'bg-ao-active text-ao-primary font-medium'
              : 'text-ao-secondary hover:text-ao-primary hover:bg-ao-hover'
          }`}
        >
          当前轮次 ({runBatches[0]?.threads.length ?? 0})
        </button>

        {runBatches.length > 1 && (
          <>
            <select
              aria-label="选择历史任务轮次"
              data-testid="flow-run-history-select"
              value={
                selectedRunId !== 'latest' && selectedRunId !== 'all' ? selectedRunId : ''
              }
              onChange={(e) => {
                if (e.target.value) setSelectedRunId(e.target.value);
              }}
              className="h-5 px-1 rounded bg-ao-surface border border-ao-hairline text-[10px] text-ao-secondary outline-none cursor-pointer max-w-[130px]"
            >
              <option value="" disabled>
                历史轮次 ({runBatches.length})
              </option>
              {runBatches.map((b) => (
                <option key={b.runId} value={b.runId}>
                  {b.label} · {b.threads.length}线程
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid="flow-run-all-btn"
              onClick={() => setSelectedRunId('all')}
              className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                selectedRunId === 'all'
                  ? 'bg-ao-active text-ao-primary font-medium'
                  : 'text-ao-secondary hover:text-ao-primary hover:bg-ao-hover'
              }`}
            >
              全部 ({threads.length})
            </button>
          </>
        )}
      </div>

      {/* 左上角第二行：动态路由链路胶囊（使用哪个子 Agent 即显示哪个） */}
      <div
        data-testid="flow-active-route-summary"
        className="pointer-events-none absolute left-3 top-[46px] z-10 px-2.5 py-1 rounded-md bg-ao-glass backdrop-blur-md border border-ao-hairline text-[10.5px] font-mono-tabular text-ao-secondary shadow-sm flex items-center gap-1.5 max-w-[min(520px,76vw)]"
      >
        <span className="text-ao-muted shrink-0">动态路由:</span>
        {activeRouteNames.length > 0 ? (
          <span className="text-ao-primary truncate">
            {supervisor?.displayName ?? '主控'} → {activeRouteNames.join(' · ')}
          </span>
        ) : (
          <span className="text-ao-muted truncate">
            待命中（调度哪个子 Agent 即实时路由显示对应节点）
          </span>
        )}
      </div>

      {/* 空路由待命提示（未调用子 Agent 时不铺无关节点） */}
      {visibleThreads.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 z-10 flex justify-center">
          <div className="px-3.5 py-1.5 rounded-full bg-ao-glass backdrop-blur-md border border-ao-hairline text-[11.5px] text-ao-muted shadow-sm">
            当前仅显示皇冠主控待命节点 · 在主聊天窗口派发任务后将按实际调用的子 Agent 动态生成路由分支
          </div>
        </div>
      )}

      {/* 右上角快捷居中适应按钮 */}
      <button
        type="button"
        data-testid="flow-fit-view-button"
        onClick={() => void fitView({ padding: 0.24, duration: 280, maxZoom: 1.1 })}
        title="自动居中对齐拓扑图"
        className="absolute right-12 top-3 z-10 h-7 px-2 rounded-md bg-ao-glass backdrop-blur-md border border-ao-hairline hover:border-ao-strong text-[10.5px] font-mono-tabular text-ao-secondary hover:text-ao-primary flex items-center gap-1 transition-colors cursor-pointer"
      >
        <Maximize2 className="w-3 h-3" />
        <span className="hidden sm:inline">居中</span>
      </button>

      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.24, maxZoom: 1.1 }}
        minZoom={0.35}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, node) => {
          if (node.type === 'threadNode') {
            selectThread(node.id, true, true);
          }
        }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color={resolvedTheme === 'light' ? 'rgba(15, 23, 42, 0.1)' : 'rgba(255, 255, 255, 0.06)'}
        />
        <Controls
          position="top-right"
          showInteractive={false}
          className="!bg-ao-glass !border !border-ao-hairline !rounded-md !shadow-none [&_button]:!bg-transparent [&_button]:!border-ao-hairline [&_button]:!text-ao-muted [&_button:hover]:!bg-ao-hover [&_button:hover]:!text-ao-primary"
        />
      </ReactFlow>
    </div>
  );
};

export const Flow2DView: React.FC = () => {
  return (
    <ReactFlowProvider>
      <Flow2DInner />
    </ReactFlowProvider>
  );
};
