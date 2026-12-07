import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Coins,
  Crown,
  Leaf,
  MessageSquareText,
  Play,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_SUPERVISOR_SYSTEM_PROMPT,
  DEFAULT_WORKER_DISPATCH_PREFACE,
  summarizeRoutingPool,
  type ManualFallbackModel,
  type RoutingSimulationReport,
  type UpdateModelRoutingPolicyRequest,
} from '@agent-office/shared';
import { useOfficeStore } from '../store/useOfficeStore';
import { formatUsedTokensLabel } from '../utils/modelQuota';
import { RouteStageBadge } from './ThinkingLevelBadge';

/**
 * 设置中心页签：智能路由与兜底（主控旗舰深度规划 + 子 Agent 免费优先 -> 便宜次选 -> 手工兜底模型 + 一键三级演练测试）
 */
export const RoutingPolicyTab: React.FC = () => {
  const agents = useOfficeStore((s) => s.agents);
  const providers = useOfficeStore((s) => s.providers);
  const skills = useOfficeStore((s) => s.skills);
  const activeSession = useOfficeStore((s) => s.activeSession);
  const routingPolicy = useOfficeStore((s) => s.routingPolicy);
  const refreshRoutingPolicy = useOfficeStore((s) => s.refreshRoutingPolicy);
  const updateRoutingPolicy = useOfficeStore((s) => s.updateRoutingPolicy);
  const simulateRoutingPolicy = useOfficeStore((s) => s.simulateRoutingPolicy);
  const setSettingsTab = useOfficeStore((s) => s.setSettingsTab);

  const [enabled, setEnabled] = useState(routingPolicy.enabled);
  const [supervisorUseBestThinking, setSupervisorUseBestThinking] = useState(
    routingPolicy.supervisorUseBestThinking,
  );
  const [preferFreeForWorkers, setPreferFreeForWorkers] = useState(
    routingPolicy.preferFreeForWorkers,
  );
  const [fallbackToCheapForWorkers, setFallbackToCheapForWorkers] = useState(
    routingPolicy.fallbackToCheapForWorkers,
  );
  const [maxTokensPerModel, setMaxTokensPerModel] = useState(
    routingPolicy.maxTokensPerModel ?? 0,
  );
  const [workerCliOnly, setWorkerCliOnly] = useState(routingPolicy.workerCliOnly ?? true);
  const [workerTimeoutSeconds, setWorkerTimeoutSeconds] = useState(
    routingPolicy.workerTimeoutSeconds ?? 600,
  );
  const [supervisorPreferredModel, setSupervisorPreferredModel] = useState(
    routingPolicy.supervisorPreferredModel ?? '',
  );
  const [supervisorSystemPrompt, setSupervisorSystemPrompt] = useState(
    routingPolicy.supervisorSystemPrompt ?? DEFAULT_SUPERVISOR_SYSTEM_PROMPT,
  );
  const [workerDispatchPreface, setWorkerDispatchPreface] = useState(
    routingPolicy.workerDispatchPreface ?? DEFAULT_WORKER_DISPATCH_PREFACE,
  );

  // 手工兜底模型配置草稿状态
  const [fbKind, setFbKind] = useState<'api' | 'cli'>(
    routingPolicy.manualFallback?.targetKind ?? (providers.length > 0 ? 'api' : 'cli'),
  );
  const [fbProviderId, setFbProviderId] = useState(
    routingPolicy.manualFallback?.providerId ?? providers[0]?.id ?? '',
  );
  const [fbAgentId, setFbAgentId] = useState(
    routingPolicy.manualFallback?.agentId ??
      agents.find((a) => a.kind === 'cli' && a.installed)?.id ??
      'claude',
  );
  const [fbModelId, setFbModelId] = useState(
    routingPolicy.manualFallback?.modelId ??
      (routingPolicy.manualFallback?.targetKind === 'api'
        ? providers[0]?.selectedModel || providers[0]?.models?.[0] || ''
        : 'claude-sonnet-4-20250514'),
  );
  const [fbLabel, setFbLabel] = useState(routingPolicy.manualFallback?.label ?? '');

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simulationReport, setSimulationReport] = useState<RoutingSimulationReport | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    void refreshRoutingPolicy();
  }, [refreshRoutingPolicy]);

  useEffect(() => {
    setEnabled(routingPolicy.enabled);
    setSupervisorUseBestThinking(routingPolicy.supervisorUseBestThinking);
    setPreferFreeForWorkers(routingPolicy.preferFreeForWorkers);
    setFallbackToCheapForWorkers(routingPolicy.fallbackToCheapForWorkers);
    setMaxTokensPerModel(routingPolicy.maxTokensPerModel ?? 0);
    setWorkerCliOnly(routingPolicy.workerCliOnly ?? true);
    setWorkerTimeoutSeconds(routingPolicy.workerTimeoutSeconds ?? 600);
    setSupervisorPreferredModel(routingPolicy.supervisorPreferredModel ?? '');
    setSupervisorSystemPrompt(
      routingPolicy.supervisorSystemPrompt ?? DEFAULT_SUPERVISOR_SYSTEM_PROMPT,
    );
    setWorkerDispatchPreface(
      routingPolicy.workerDispatchPreface ?? DEFAULT_WORKER_DISPATCH_PREFACE,
    );
    if (routingPolicy.manualFallback) {
      setFbKind(routingPolicy.manualFallback.targetKind);
      if (routingPolicy.manualFallback.providerId) {
        setFbProviderId(routingPolicy.manualFallback.providerId);
      }
      if (routingPolicy.manualFallback.agentId) {
        setFbAgentId(routingPolicy.manualFallback.agentId);
      }
      setFbModelId(routingPolicy.manualFallback.modelId);
      setFbLabel(routingPolicy.manualFallback.label ?? '');
    }
  }, [routingPolicy]);

  const cliAgents = useMemo(() => agents.filter((a) => a.kind === 'cli'), [agents]);
  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === fbProviderId),
    [providers, fbProviderId],
  );

  const buildDraftPatch = (clearFallback = false): UpdateModelRoutingPolicyRequest => {
    let manualFallback: ManualFallbackModel | null = null;
    if (!clearFallback && fbModelId.trim()) {
      manualFallback = {
        targetKind: fbKind,
        ...(fbKind === 'api' ? { providerId: fbProviderId } : { agentId: fbAgentId }),
        modelId: fbModelId.trim(),
        ...(fbLabel.trim() ? { label: fbLabel.trim() } : {}),
      };
    }
    return {
      enabled,
      supervisorUseBestThinking,
      preferFreeForWorkers,
      fallbackToCheapForWorkers,
      maxTokensPerModel,
      workerCliOnly,
      workerTimeoutSeconds,
      supervisorPreferredModel: supervisorPreferredModel.trim() || undefined,
      supervisorSystemPrompt:
        supervisorSystemPrompt.trim() || DEFAULT_SUPERVISOR_SYSTEM_PROMPT,
      workerDispatchPreface:
        workerDispatchPreface.trim() || DEFAULT_WORKER_DISPATCH_PREFACE,
      manualFallback,
    };
  };

  // 即时本地四层候选池视图（随表单草稿即时更新）
  const livePool = useMemo(() => {
    const draftPatch = buildDraftPatch(false);
    const mergedPolicy = {
      ...routingPolicy,
      ...draftPatch,
      manualFallback:
        draftPatch.manualFallback !== undefined
          ? draftPatch.manualFallback
          : routingPolicy.manualFallback,
    };
    return summarizeRoutingPool({
      supervisorAgentId: activeSession?.supervisorAgentId ?? 'claude',
      agents,
      providers,
      policy: mergedPolicy,
    });
  }, [
    activeSession?.supervisorAgentId,
    agents,
    providers,
    routingPolicy,
    enabled,
    supervisorUseBestThinking,
    preferFreeForWorkers,
    fallbackToCheapForWorkers,
    maxTokensPerModel,
    workerCliOnly,
    workerTimeoutSeconds,
    supervisorPreferredModel,
    fbKind,
    fbProviderId,
    fbAgentId,
    fbModelId,
    fbLabel,
  ]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(null);
    try {
      await updateRoutingPolicy(buildDraftPatch(false));
      setSavedNotice('路由策略与手工兜底模型已保存生效');
    } finally {
      setSaving(false);
    }
  };

  const handleClearFallback = async () => {
    setFbModelId('');
    setFbLabel('');
    setSaving(true);
    setSavedNotice(null);
    try {
      await updateRoutingPolicy(buildDraftPatch(true));
      setSavedNotice('已清空手工兜底模型配置');
    } finally {
      setSaving(false);
    }
  };

  const handleRunSimulation = async () => {
    setSimulating(true);
    try {
      const res = await simulateRoutingPolicy(buildDraftPatch(false));
      setSimulationReport(res.report);
    } finally {
      setSimulating(false);
    }
  };

  const inputClass =
    'w-full h-7 px-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[12px] text-ao-primary placeholder:text-ao-muted';

  return (
    <div className="space-y-5">
      {/* 标题说明 */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-medium text-ao-primary flex items-center gap-1.5">
            <Route className="w-4 h-4 text-sky-500" />
            <span>成本感知分层模型路由（旗舰拆解 + 免费优先 + 兜底接管）</span>
          </h3>
          <p className="text-[11.5px] text-ao-muted mt-0.5 leading-relaxed">
            主控始终选用池中最强思考模型完成完整设计拆解；子任务按「免费模型 → 便宜经济模型 → 手工兜底模型」依次路由与失败自动降级。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshRoutingPolicy()}
          className="h-7 px-2.5 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>刷新模型池</span>
        </button>
      </div>

      {/* 四层实时候选池总览 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="p-2.5 rounded-lg bg-ao-canvas border border-ao-hairline">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium text-ao-primary">
              <Crown className="w-3.5 h-3.5 text-purple-500" />
              <span>主控最强思考模型</span>
            </span>
            <span className="text-[10px] font-mono-tabular text-ao-muted">
              候选 {livePool.flagshipCandidates.length}
            </span>
          </div>
          <div className="mt-1.5 text-[11.5px] font-mono-tabular text-ao-primary truncate">
            {livePool.supervisorBest
              ? `${livePool.supervisorBest.agentName} · ${livePool.supervisorBest.modelId}`
              : '暂无可用模型'}
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-ao-canvas border border-ao-hairline">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium text-ao-primary">
              <Leaf className="w-3.5 h-3.5 text-emerald-500" />
              <span>Tier 1 · 免费模型池</span>
            </span>
            <span className="text-[10px] font-mono-tabular text-emerald-600 dark:text-emerald-400">
              可用 {livePool.freeCandidates.filter((c) => c.available).length}/
              {livePool.freeCandidates.length}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono-tabular text-ao-secondary truncate">
            {livePool.freeCandidates.length > 0
              ? livePool.freeCandidates
                  .slice(0, 2)
                  .map(
                    (c) =>
                      `${c.modelId}${c.usedTokens ? ` (${formatUsedTokensLabel(c.usedTokens)})` : ''}`,
                  )
                  .join(', ')
              : '未探测到带 :free / -free 免费模型'}
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-ao-canvas border border-ao-hairline">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium text-ao-primary">
              <Coins className="w-3.5 h-3.5 text-sky-500" />
              <span>Tier 2 · 便宜经济模型池</span>
            </span>
            <span className="text-[10px] font-mono-tabular text-sky-600 dark:text-sky-400">
              可用 {livePool.cheapCandidates.filter((c) => c.available).length}/
              {livePool.cheapCandidates.length}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono-tabular text-ao-secondary truncate">
            {livePool.cheapCandidates.length > 0
              ? livePool.cheapCandidates
                  .slice(0, 2)
                  .map(
                    (c) =>
                      `${c.modelId}${c.usedTokens ? ` (${formatUsedTokensLabel(c.usedTokens)})` : ''}`,
                  )
                  .join(', ')
              : '未探测到 flash / mini / haiku / chat 模型'}
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-ao-canvas border border-ao-hairline">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium text-ao-primary">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>Tier 3 · 手工兜底模型</span>
            </span>
            <span
              className={`text-[10px] font-medium ${
                livePool.manualFallbackReady
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-ao-muted'
              }`}
            >
              {livePool.manualFallbackReady ? '已就绪' : '未就绪'}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-mono-tabular text-ao-secondary truncate">
            {livePool.manualFallbackSummary}
          </div>
        </div>
      </div>

      {/* 策略开关与手工兜底表单 */}
      <form
        data-testid="manual-fallback-form"
        onSubmit={(e) => void handleSave(e)}
        className="p-3.5 rounded-lg bg-ao-canvas border border-ao-hairline space-y-3.5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              data-testid="routing-enabled-checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="rounded border-ao-hairline"
            />
            <span className="text-ao-primary">启用成本感知分层模型路由</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={supervisorUseBestThinking}
              onChange={(e) => setSupervisorUseBestThinking(e.target.checked)}
              className="rounded border-ao-hairline"
            />
            <span className="text-ao-primary">常规/复杂任务由主控旗舰模型先完整拆解（轻量问答自动快速响应）</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={preferFreeForWorkers}
              onChange={(e) => setPreferFreeForWorkers(e.target.checked)}
              className="rounded border-ao-hairline"
            />
            <span className="text-ao-primary">子 Agent 优先调度免费模型</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={fallbackToCheapForWorkers}
              onChange={(e) => setFallbackToCheapForWorkers(e.target.checked)}
              className="rounded border-ao-hairline"
            />
            <span className="text-ao-primary">无免费或耗尽时自动切换便宜模型</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
            <input
              type="checkbox"
              data-testid="routing-worker-cli-only-checkbox"
              checked={workerCliOnly}
              onChange={(e) => setWorkerCliOnly(e.target.checked)}
              className="rounded border-ao-hairline"
            />
            <span className="text-ao-primary">
              子 Agent 仅调度本机 CLI（不自动调用第三方 API 中转服务商）
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-ao-hairline">
          <div>
            <label className="block text-[11px] text-ao-secondary mb-1">
              主控偏好旗舰模型（留空则自动选池中最强）
            </label>
            <input
              type="text"
              value={supervisorPreferredModel}
              onChange={(e) => setSupervisorPreferredModel(e.target.value)}
              placeholder="例如：claude-opus-4-20250514 / gpt-6.2-sol / o3"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>

          <div>
            <label className="block text-[11px] text-ao-secondary mb-1">
              单模型 Token 用量切流上限（0 = 无限额按量统计）
            </label>
            <input
              type="number"
              min={0}
              step={1000}
              data-testid="routing-max-tokens-input"
              value={maxTokensPerModel}
              onChange={(e) =>
                setMaxTokensPerModel(Math.max(0, Math.round(Number(e.target.value) || 0)))
              }
              className={`${inputClass} font-mono-tabular`}
            />
          </div>

          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-[11px] text-ao-secondary">
                子 Agent 单任务超时保护（秒，0 = 不限时）
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { label: '5分钟 (300s)', value: 300 },
                  { label: '10分钟 (600s)', value: 600 },
                  { label: '30分钟 (1800s)', value: 1800 },
                  { label: '不限时 (0)', value: 0 },
                ].map((preset) => {
                  const active = workerTimeoutSeconds === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setWorkerTimeoutSeconds(preset.value)}
                      className={`px-1.5 py-0.5 rounded text-[10px] border cursor-pointer transition-colors ${
                        active
                          ? 'bg-ao-surface border-sky-500/45 text-ao-primary font-medium'
                          : 'bg-transparent border-ao-hairline text-ao-muted hover:text-ao-primary'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <input
              type="number"
              min={0}
              max={7200}
              step={30}
              data-testid="routing-worker-timeout-input"
              value={workerTimeoutSeconds}
              onChange={(e) => {
                const raw = Math.round(Number(e.target.value) || 0);
                setWorkerTimeoutSeconds(raw <= 0 ? 0 : Math.min(7200, raw));
              }}
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
        </div>

        {/* 手工兜底模型设置 */}
        <div className="pt-2.5 border-t border-ao-hairline space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[12px] font-medium text-ao-primary flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>手工设置兜底模型（免费与便宜均无或耗尽时接管）</span>
            </div>
            {fbModelId && (
              <button
                type="button"
                onClick={() => void handleClearFallback()}
                className="text-[11px] text-ao-muted hover:text-red-500 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>清空兜底</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">兜底载体类型</label>
              <select
                data-testid="fallback-target-kind"
                value={fbKind}
                onChange={(e) => {
                  const nextKind = e.target.value as 'api' | 'cli';
                  setFbKind(nextKind);
                  if (nextKind === 'api' && providers.length > 0) {
                    const pid = fbProviderId || providers[0].id;
                    setFbProviderId(pid);
                    const prov = providers.find((p) => p.id === pid);
                    if (prov) {
                      setFbModelId(prov.selectedModel || prov.models[0] || fbModelId);
                    }
                  }
                }}
                className={inputClass}
              >
                <option value="cli">本地 CLI 工具</option>
                <option value="api">第三方 API 服务商</option>
              </select>
            </div>

            {fbKind === 'api' ? (
              <div>
                <label className="block text-[11px] text-ao-secondary mb-1">绑定服务商</label>
                <select
                  data-testid="fallback-provider-select"
                  value={fbProviderId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setFbProviderId(pid);
                    const prov = providers.find((p) => p.id === pid);
                    if (prov) {
                      setFbModelId(prov.selectedModel || prov.models[0] || '');
                    }
                  }}
                  className={inputClass}
                >
                  {providers.length === 0 ? (
                    <option value="">请先在「模型与服务商」添加</option>
                  ) : (
                    providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] text-ao-secondary mb-1">指定 CLI 工具</label>
                <select
                  data-testid="fallback-cli-select"
                  value={fbAgentId}
                  onChange={(e) => setFbAgentId(e.target.value)}
                  className={inputClass}
                >
                  {cliAgents.map((cli) => (
                    <option key={cli.id} value={cli.id}>
                      {cli.displayName} {cli.installed ? '(已就绪)' : '(未安装)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">兜底模型 ID</label>
              {fbKind === 'api' && selectedProvider && selectedProvider.models.length > 0 ? (
                <select
                  data-testid="fallback-model-input"
                  value={fbModelId}
                  onChange={(e) => setFbModelId(e.target.value)}
                  className={`${inputClass} font-mono-tabular`}
                >
                  {!selectedProvider.models.includes(fbModelId) && fbModelId && (
                    <option value={fbModelId}>{fbModelId}</option>
                  )}
                  {selectedProvider.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  data-testid="fallback-model-input"
                  value={fbModelId}
                  onChange={(e) => setFbModelId(e.target.value)}
                  placeholder="例如：claude-sonnet-4 / deepseek-chat"
                  className={`${inputClass} font-mono-tabular`}
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <input
              type="text"
              value={fbLabel}
              onChange={(e) => setFbLabel(e.target.value)}
              placeholder="可选：兜底模型备注名称（例如 个人备用主力）"
              className="flex-1 min-w-[200px] h-7 px-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[11.5px] text-ao-primary placeholder:text-ao-muted"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="simulate-routing-btn"
                disabled={simulating}
                onClick={() => void handleRunSimulation()}
                className="h-7 px-3 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11.5px] text-ao-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play className={`w-3 h-3 text-emerald-500 ${simulating ? 'animate-pulse' : ''}`} />
                <span>{simulating ? '演练中…' : '一键测试三级降级链路'}</span>
              </button>

              <button
                type="submit"
                data-testid="save-routing-policy-btn"
                disabled={saving}
                className="h-7 px-3 rounded-md bg-ao-btn hover:bg-ao-btn-hover text-ao-btn-text text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? '保存中…' : '保存路由与兜底'}</span>
              </button>
            </div>
          </div>

          {/* 主控管理者人设与派单前置话术配置 */}
          <div className="pt-3 border-t border-ao-hairline space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="text-[12px] font-medium text-ao-primary">
                  主控管理者人设与派单前置话术
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSettingsTab('dispatch')}
                  className="h-6 px-2 rounded bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-sky-600 dark:text-sky-400 hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <MessageSquareText className="w-3 h-3" />
                  <span>查看派单记录</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen((v) => !v)}
                  className="h-6 px-2 rounded bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <span>{previewOpen ? '收起派单预览' : '预览派单结构'}</span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${previewOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSupervisorSystemPrompt(DEFAULT_SUPERVISOR_SYSTEM_PROMPT);
                    setWorkerDispatchPreface(DEFAULT_WORKER_DISPATCH_PREFACE);
                  }}
                  className="h-6 px-2 rounded bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary hover:text-ao-primary flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>恢复默认</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-ao-secondary mb-1">
                  皇冠主控管理者人设（Supervisor Prompt）
                </label>
                <textarea
                  rows={3}
                  value={supervisorSystemPrompt}
                  onChange={(e) => setSupervisorSystemPrompt(e.target.value)}
                  placeholder="定义皇冠主控的架构统筹风格与任务拆解原则..."
                  className="w-full p-2 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[11.5px] leading-relaxed text-ao-primary resize-y"
                />
              </div>
              <div>
                <label className="block text-[11px] text-ao-secondary mb-1">
                  派发给子 Agent 的前置交代（Worker Dispatch Preface）
                </label>
                <textarea
                  rows={3}
                  value={workerDispatchPreface}
                  onChange={(e) => setWorkerDispatchPreface(e.target.value)}
                  placeholder="主控每次向子 Agent 派单时统一附在最前面的管理者嘱托..."
                  className="w-full p-2 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[11.5px] leading-relaxed text-ao-primary resize-y"
                />
              </div>
            </div>

            {previewOpen && (
              <div className="p-2.5 rounded-md bg-ao-surface border border-ao-hairline text-[11px] text-ao-secondary font-mono-tabular whitespace-pre-wrap leading-relaxed">
                {[
                  '[推理模式: 均衡思考 / 深度思考]',
                  workerDispatchPreface.trim() || DEFAULT_WORKER_DISPATCH_PREFACE,
                  `[前置工程纪律: ${
                    skills
                      .filter(
                        (s) =>
                          s.enabled &&
                          s.isPrerequisite &&
                          (s.prerequisiteScope ?? 'both') !== 'supervisor',
                      )
                      .map((s) => s.name)
                      .join('、') || '暂无启用中的执行前置技能'
                  }]`,
                  '任务标题: <主控拆解的子任务标题>',
                  '目标文件: <主控锁定的目标文件清单>',
                  '执行规范:\n<主控结合规划方案下发的详细任务要求>',
                ].join('\n\n')}
              </div>
            )}
          </div>

          {savedNotice && (
            <div
              data-testid="routing-saved-notice"
              className="px-2.5 py-1.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[11.5px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}
        </div>
      </form>

      {/* 一键测试三级降级仿真结果 */}
      {simulationReport && (
        <div
          data-testid="routing-simulation-results"
          className="p-3.5 rounded-lg bg-ao-canvas border border-ao-strong space-y-2.5"
        >
          <div className="flex items-center justify-between border-b border-ao-hairline pb-2">
            <span className="text-[12px] font-medium text-ao-primary">
              三级降级仿真演练报告
            </span>
            {simulationReport.supervisor && (
              <span className="text-[11px] font-mono-tabular text-ao-secondary">
                主控旗舰：{simulationReport.supervisor.agentName} ·{' '}
                {simulationReport.supervisor.modelId}
              </span>
            )}
          </div>

          <div className="space-y-2">
            {simulationReport.scenarios.map((sc) => (
              <div
                key={sc.id}
                data-testid={`simulation-scenario-${sc.id}`}
                data-route-stage={sc.decision.stage}
                className="p-2.5 rounded-md bg-ao-surface border border-ao-hairline space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {sc.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                    )}
                    <span className="text-[12px] font-medium text-ao-primary truncate">
                      {sc.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <RouteStageBadge
                      stage={sc.decision.stage}
                      modelId={sc.decision.modelId}
                      reason={sc.decision.reason}
                      fallbackTrail={sc.decision.fallbackTrail}
                    />
                    <span className="text-[11px] font-mono-tabular text-ao-primary">
                      {sc.decision.agentName} · {sc.decision.modelId}
                    </span>
                  </div>
                </div>
                <div className="text-[10.5px] text-ao-muted pl-5">
                  {sc.decision.fallbackTrail.join(' → ')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
