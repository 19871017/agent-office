import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bot,
  CheckCircle2,
  Cpu,
  Download,
  FileUp,
  Layers,
  MessageSquareText,
  Monitor,
  Moon,
  Network,
  Plus,
  RefreshCw,
  Route,
  Save,
  Sun,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type {
  PrerequisiteScope,
  ProviderType,
  SkillItem,
  TestProviderResult,
} from '@agent-office/shared';
import { apiClient } from '../api/client';
import {
  type SettingsTab,
  type ThemeMode,
  useOfficeStore,
} from '../store/useOfficeStore';
import { SPRING_CONFIG } from '../utils/format';
import { DispatchLogsTab } from './DispatchLogsTab';
import { LocalRelaysTab } from './LocalRelaysTab';
import { RoutingPolicyTab } from './RoutingPolicyTab';

// ============================================================================
// Tab 1: 模型与服务商（Providers + 自定义 API 虚拟群成员）
// ============================================================================

const ProvidersTab: React.FC = () => {
  const providers = useOfficeStore((s) => s.providers);
  const customAgents = useOfficeStore((s) => s.customAgents);
  const upsertProvider = useOfficeStore((s) => s.upsertProvider);
  const deleteProvider = useOfficeStore((s) => s.deleteProvider);
  const upsertCustomAgent = useOfficeStore((s) => s.upsertCustomAgent);
  const deleteCustomAgent = useOfficeStore((s) => s.deleteCustomAgent);

  const [editingProviderId, setEditingProviderId] = useState<string | undefined>(undefined);
  const [provName, setProvName] = useState('');
  const [provType, setProvType] = useState<ProviderType>('openai-compatible');
  const [provBaseUrl, setProvBaseUrl] = useState('https://api.openai.com/v1');
  const [provApiKey, setProvApiKey] = useState('');
  const [provModels, setProvModels] = useState<string[]>([]);
  const [provSelectedModel, setProvSelectedModel] = useState('');
  const [testResult, setTestResult] = useState<TestProviderResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [savingProv, setSavingProv] = useState(false);

  const [agentName, setAgentName] = useState('');
  const [agentDisplayName, setAgentDisplayName] = useState('');
  const [agentProviderId, setAgentProviderId] = useState('');
  const [agentModelId, setAgentModelId] = useState('');
  const [agentRoleTag, setAgentRoleTag] = useState('');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [savingAgent, setSavingAgent] = useState(false);

  useEffect(() => {
    if (!agentProviderId && providers.length > 0) {
      setAgentProviderId(providers[0].id);
      setAgentModelId(providers[0].selectedModel || providers[0].models[0] || '');
    }
  }, [providers, agentProviderId]);

  const resetProviderForm = () => {
    setEditingProviderId(undefined);
    setProvName('');
    setProvType('openai-compatible');
    setProvBaseUrl('https://api.openai.com/v1');
    setProvApiKey('');
    setProvModels([]);
    setProvSelectedModel('');
    setTestResult(null);
  };

  const selectProviderForEdit = (id: string) => {
    const found = providers.find((p) => p.id === id);
    if (!found) return;
    setEditingProviderId(found.id);
    setProvName(found.name);
    setProvType(found.type);
    setProvBaseUrl(found.baseUrl);
    setProvApiKey('');
    setProvModels(found.models ?? []);
    setProvSelectedModel(found.selectedModel || found.models?.[0] || '');
    setTestResult(null);
  };

  const handleTestProvider = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiClient.testProvider({
        providerId: editingProviderId,
        type: provType,
        baseUrl: provBaseUrl.trim(),
        apiKey: provApiKey.trim(),
        modelId: provSelectedModel || undefined,
      });
      setTestResult(res);
      if (res.ok && res.models && res.models.length > 0) {
        setProvModels(res.models);
        if (!provSelectedModel || !res.models.includes(provSelectedModel)) {
          setProvSelectedModel(res.models[0]);
        }
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: '连通性测试失败',
        error: err instanceof Error ? err.message : '网络请求异常',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provName.trim() || !provBaseUrl.trim()) return;
    setSavingProv(true);
    try {
      await upsertProvider({
        id: editingProviderId,
        name: provName.trim(),
        type: provType,
        baseUrl: provBaseUrl.trim(),
        apiKey: provApiKey.trim(),
        models: provModels,
        selectedModel: provSelectedModel || provModels[0],
      });
      resetProviderForm();
    } finally {
      setSavingProv(false);
    }
  };

  const selectedProviderForAgent = useMemo(
    () => providers.find((p) => p.id === agentProviderId),
    [providers, agentProviderId],
  );

  const handleCreateCustomAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agentName.trim() || !agentDisplayName.trim() || !agentProviderId || !agentModelId.trim()) {
      return;
    }
    setSavingAgent(true);
    try {
      await upsertCustomAgent({
        name: agentName.trim(),
        displayName: agentDisplayName.trim(),
        providerId: agentProviderId,
        modelId: agentModelId.trim(),
        roleTag: agentRoleTag.trim() || undefined,
        systemPrompt: agentPrompt.trim() || undefined,
      });
      setAgentName('');
      setAgentDisplayName('');
      setAgentRoleTag('');
      setAgentPrompt('');
    } finally {
      setSavingAgent(false);
    }
  };

  const inputClass =
    'w-full h-7 px-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[12px] text-ao-primary placeholder:text-ao-muted';

  return (
    <div className="space-y-6">
      {/* 上半区：第三方服务商配置 */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-[13px] font-medium text-ao-primary">第三方模型服务商 (Providers)</h3>
            <p className="text-[11.5px] text-ao-muted mt-0.5">
              支持 OpenAI-Compatible 与 Anthropic 协议，可测试连通并自动拉取模型清单
            </p>
          </div>
          {editingProviderId && (
            <button
              type="button"
              onClick={resetProviderForm}
              className="h-6 px-2 rounded-md border border-ao-hairline text-[11px] text-ao-secondary hover:bg-ao-hover cursor-pointer"
            >
              + 新增服务商
            </button>
          )}
        </div>

        {providers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
            {providers.map((p) => (
              <div
                key={p.id}
                onClick={() => selectProviderForEdit(p.id)}
                className={`p-2.5 rounded-md border cursor-pointer flex items-start justify-between gap-2 transition-colors ${
                  editingProviderId === p.id
                    ? 'bg-ao-elevated border-ao-strong'
                    : 'bg-ao-canvas border-ao-hairline hover:border-ao-strong'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: p.isVerified ? '#10B981' : '#71717A' }}
                    />
                    <span className="text-[12px] font-medium text-ao-primary truncate">{p.name}</span>
                    <span className="text-[10px] px-1 rounded bg-ao-elevated border border-ao-hairline text-ao-muted font-mono-tabular">
                      {p.type === 'anthropic' ? 'Anthropic' : 'OpenAI'}
                    </span>
                  </div>
                  <div className="mt-1 text-[10.5px] text-ao-muted font-mono-tabular truncate">
                    {p.selectedModel || p.models[0] || p.baseUrl}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`删除服务商 ${p.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void deleteProvider(p.id);
                    if (editingProviderId === p.id) resetProviderForm();
                  }}
                  className="p-1 text-ao-muted hover:text-red-500 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={handleSaveProvider}
          className="p-3.5 rounded-lg bg-ao-canvas border border-ao-hairline space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">服务商名称</label>
              <input
                type="text"
                required
                value={provName}
                onChange={(e) => setProvName(e.target.value)}
                placeholder="例如：DeepSeek / OpenRouter"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">协议类型</label>
              <select
                value={provType}
                onChange={(e) => setProvType(e.target.value as ProviderType)}
                className={inputClass}
              >
                <option value="openai-compatible">OpenAI Compatible</option>
                <option value="anthropic">Anthropic Messages</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">Base URL</label>
              <input
                type="url"
                required
                value={provBaseUrl}
                onChange={(e) => setProvBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className={`${inputClass} font-mono-tabular`}
              />
            </div>

            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">
                API Key {editingProviderId ? '（留空保持原密钥）' : ''}
              </label>
              <input
                type="password"
                value={provApiKey}
                onChange={(e) => setProvApiKey(e.target.value)}
                placeholder="sk-..."
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">默认模型 ID</label>
              {provModels.length > 0 ? (
                <select
                  value={provSelectedModel}
                  onChange={(e) => setProvSelectedModel(e.target.value)}
                  className={`${inputClass} font-mono-tabular`}
                >
                  {provModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={provSelectedModel}
                  onChange={(e) => setProvSelectedModel(e.target.value)}
                  placeholder="gpt-4o / claude-3-7-sonnet（可先测试拉取）"
                  className={`${inputClass} font-mono-tabular`}
                />
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={testing || !provBaseUrl.trim()}
                onClick={() => void handleTestProvider()}
                className="h-7 px-2.5 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11.5px] text-ao-primary flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <Wifi className={`w-3.5 h-3.5 ${testing ? 'animate-pulse text-amber-500' : ''}`} />
                <span>{testing ? '测试中…' : '测试连通性并拉取模型'}</span>
              </button>

              <button
                type="submit"
                disabled={savingProv}
                className="h-7 px-3 rounded-md bg-ao-btn hover:bg-ao-btn-hover text-ao-btn-text text-[11.5px] font-medium flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{editingProviderId ? '更新配置' : '保存服务商'}</span>
              </button>
            </div>
          </div>

          {testResult && (
            <div
              className={`px-2.5 py-1.5 rounded-md border text-[11.5px] flex items-center justify-between gap-2 ${
                testResult.ok
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {testResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {testResult.message}
                  {testResult.error ? ` (${testResult.error})` : ''}
                </span>
              </div>
              {testResult.latencyMs !== undefined && (
                <span className="font-mono-tabular text-[10.5px] shrink-0">
                  {testResult.latencyMs}ms · {testResult.models?.length ?? 0} 模型
                </span>
              )}
            </div>
          )}
        </form>
      </div>

      {/* 下半区：自定义 API 虚拟群成员 */}
      <div className="pt-4 border-t border-ao-hairline">
        <div className="mb-3">
          <h3 className="text-[13px] font-medium text-ao-primary flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-ao-muted" />
            <span>自定义 API 虚拟群成员</span>
          </h3>
          <p className="text-[11.5px] text-ao-muted mt-0.5">
            将第三方模型绑定为办公室独立成员，支持选为皇冠主控或在群聊 @点名调度
          </p>
        </div>

        {customAgents.length > 0 && (
          <div className="space-y-1.5 mb-3">
            {customAgents.map((ca) => {
              const prov = providers.find((p) => p.id === ca.providerId);
              return (
                <div
                  key={ca.id}
                  className="px-3 py-2 rounded-md bg-ao-canvas border border-ao-hairline flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="font-medium text-ao-primary">{ca.displayName}</span>
                      <span className="text-ao-muted font-mono-tabular text-[11px]">
                        @{ca.name}
                      </span>
                      {ca.roleTag && (
                        <span className="px-1.5 py-0.2 rounded bg-ao-elevated border border-ao-hairline text-[10px] text-ao-secondary">
                          {ca.roleTag}
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] text-ao-muted font-mono-tabular mt-0.5">
                      {prov?.name ?? ca.providerId} · {ca.modelId}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`删除成员 ${ca.displayName}`}
                    onClick={() => void deleteCustomAgent(ca.id)}
                    className="p-1 text-ao-muted hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <form
          onSubmit={handleCreateCustomAgent}
          className="p-3.5 rounded-lg bg-ao-canvas border border-ao-hairline space-y-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">成员展示名</label>
              <input
                type="text"
                required
                value={agentDisplayName}
                onChange={(e) => setAgentDisplayName(e.target.value)}
                placeholder="例如：架构审查官"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">@内部代号</label>
              <input
                type="text"
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="architect"
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">职责标签（可选）</label>
              <input
                type="text"
                value={agentRoleTag}
                onChange={(e) => setAgentRoleTag(e.target.value)}
                placeholder="系统架构师"
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">绑定服务商</label>
              <select
                value={agentProviderId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setAgentProviderId(pid);
                  const found = providers.find((p) => p.id === pid);
                  if (found) {
                    setAgentModelId(found.selectedModel || found.models[0] || '');
                  }
                }}
                className={inputClass}
              >
                {providers.length === 0 ? (
                  <option value="">请先添加上方服务商</option>
                ) : (
                  providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-ao-secondary mb-1">绑定模型 ID</label>
              {selectedProviderForAgent && selectedProviderForAgent.models.length > 0 ? (
                <select
                  value={agentModelId}
                  onChange={(e) => setAgentModelId(e.target.value)}
                  className={`${inputClass} font-mono-tabular`}
                >
                  {selectedProviderForAgent.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={agentModelId}
                  onChange={(e) => setAgentModelId(e.target.value)}
                  placeholder="输入模型 ID"
                  className={`${inputClass} font-mono-tabular`}
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-ao-secondary mb-1">
              System Prompt（角色规范）
            </label>
            <textarea
              rows={2}
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              placeholder="定义该虚拟成员的专长领域、代码审查标准或输出偏好..."
              className="w-full p-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[12px] text-ao-primary resize-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingAgent || providers.length === 0}
              className="h-7 px-3 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11.5px] text-ao-primary flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>创建虚拟成员</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// Tab 2: 技能库（Skills Studio）
// ============================================================================

const SkillsTab: React.FC = () => {
  const skills = useOfficeStore((s) => s.skills);
  const upsertSkill = useOfficeStore((s) => s.upsertSkill);
  const deleteSkill = useOfficeStore((s) => s.deleteSkill);
  const importSkill = useOfficeStore((s) => s.importSkill);

  const [selectedId, setSelectedId] = useState<string | null>(skills[0]?.id ?? null);
  const [name, setName] = useState('');
  const [filename, setFilename] = useState('');
  const [description, setDescription] = useState('');
  const [triggersText, setTriggersText] = useState('');
  const [content, setContent] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [isPrerequisite, setIsPrerequisite] = useState(false);
  const [prerequisiteScope, setPrerequisiteScope] = useState<PrerequisiteScope>('both');
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSkillIntoEditor = (sk: SkillItem | null) => {
    if (!sk) {
      setSelectedId(null);
      setName('');
      setFilename('');
      setDescription('');
      setTriggersText('');
      setContent('# 技能执行规范 (SKILL.md)\n\n## 1. 目标与边界\n\n## 2. 验收清单\n- ');
      setEnabled(true);
      setIsPrerequisite(false);
      setPrerequisiteScope('both');
      return;
    }
    setSelectedId(sk.id);
    setName(sk.name);
    setFilename(sk.filename);
    setDescription(sk.description);
    setTriggersText(sk.triggers.join(', '));
    setContent(sk.content);
    setEnabled(sk.enabled);
    setIsPrerequisite(Boolean(sk.isPrerequisite));
    setPrerequisiteScope(sk.prerequisiteScope ?? 'both');
  };

  useEffect(() => {
    if (selectedId) {
      const found = skills.find((s) => s.id === selectedId);
      if (found) loadSkillIntoEditor(found);
    } else if (skills.length > 0 && !name && !content) {
      loadSkillIntoEditor(skills[0]);
    }
  }, [skills]);

  const handleToggleEnabled = async (sk: SkillItem) => {
    await upsertSkill({
      id: sk.id,
      filename: sk.filename,
      name: sk.name,
      description: sk.description,
      triggers: sk.triggers,
      content: sk.content,
      enabled: !sk.enabled,
      isPrerequisite: Boolean(sk.isPrerequisite),
      prerequisiteScope: sk.prerequisiteScope ?? 'both',
    });
    if (selectedId === sk.id) {
      setEnabled(!sk.enabled);
    }
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !content.trim()) return;
    setSaving(true);
    try {
      const triggers = triggersText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await upsertSkill({
        id: selectedId ?? undefined,
        filename: filename.trim() || undefined,
        name: name.trim(),
        description: description.trim(),
        triggers,
        content,
        enabled,
        isPrerequisite,
        prerequisiteScope: isPrerequisite ? prerequisiteScope : undefined,
      });
      loadSkillIntoEditor(saved);
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    const imported = await importSkill({
      filename: file.name,
      content: text,
      enabled: true,
    });
    loadSkillIntoEditor(imported);
  };

  const inputClass =
    'w-full h-7 px-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[12px] text-ao-primary';

  return (
    <div className="h-full flex flex-col sm:flex-row gap-3 min-h-[420px]">
      <div className="w-full sm:w-[220px] shrink-0 flex flex-col border border-ao-hairline rounded-lg bg-ao-canvas overflow-hidden">
        <div className="p-2 border-b border-ao-hairline flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => loadSkillIntoEditor(null)}
            className="flex-1 h-7 px-2 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-primary flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            <span>新建技能</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="导入本地 .md 技能文件"
            className="h-7 px-2 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11px] text-ao-secondary flex items-center gap-1 cursor-pointer"
          >
            <FileUp className="w-3 h-3" />
            <span>导入 .md</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {skills.length === 0 ? (
            <div className="text-[11px] text-ao-muted text-center py-6">暂无本地技能</div>
          ) : (
            skills.map((sk) => {
              const active = sk.id === selectedId;
              return (
                <div
                  key={sk.id}
                  onClick={() => loadSkillIntoEditor(sk)}
                  className={`px-2.5 py-1.5 rounded-md border cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                    active
                      ? 'bg-ao-elevated border-ao-strong'
                      : 'border-transparent hover:bg-ao-hover'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[12px] text-ao-primary font-medium truncate">
                        {sk.name}
                      </span>
                      {sk.isPrerequisite && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 leading-none">
                          {sk.prerequisiteScope === 'supervisor'
                            ? '前置·主控'
                            : sk.prerequisiteScope === 'worker'
                              ? '前置·执行'
                              : '前置'}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-ao-muted font-mono-tabular truncate">
                      {sk.filename}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`${sk.enabled ? '禁用' : '启用'}技能 ${sk.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleToggleEnabled(sk);
                    }}
                    title={sk.enabled ? '点击禁用' : '点击启用'}
                    className={`w-7 h-4 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                      sk.enabled ? 'bg-emerald-500/80' : 'bg-zinc-400 dark:bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-3 h-3 rounded-full bg-white transition-transform ${
                        sk.enabled ? 'translate-x-3' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="px-2.5 py-2 border-t border-ao-hairline text-[10.5px] leading-relaxed text-ao-muted bg-ao-surface/50">
          前置技能会优先注入主控与子 Agent；普通技能由皇冠主控按关键词或 /skill:名 自动挂载。
        </div>
      </div>

      <form
        onSubmit={handleSaveSkill}
        className="flex-1 flex flex-col border border-ao-hairline rounded-lg bg-ao-canvas p-3.5 gap-2.5 min-w-0"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-ao-secondary mb-1">技能名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：架构规范 / 单测验收"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[11px] text-ao-secondary mb-1">
              触发关键词（逗号分隔）
            </label>
            <input
              type="text"
              value={triggersText}
              onChange={(e) => setTriggersText(e.target.value)}
              placeholder="react, api, auth, test"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] text-ao-secondary mb-1">技能用途描述</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简述主控加载该 Skill 时的适用场景..."
            className={inputClass}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-ao-hairline bg-ao-surface/60">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isPrerequisite}
              onChange={(e) => setIsPrerequisite(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer"
            />
            <span className="text-[11.5px] text-ao-primary">
              设为前置技能
              <span className="text-ao-muted ml-1.5">
                （工程任务自动优先注入，不挤占领域技能匹配）
              </span>
            </span>
          </label>

          {isPrerequisite && (
            <select
              aria-label="前置技能作用域"
              value={prerequisiteScope}
              onChange={(e) => setPrerequisiteScope(e.target.value as PrerequisiteScope)}
              className="h-6 px-2 rounded bg-ao-elevated border border-ao-hairline focus:border-ao-strong outline-none text-[11px] text-ao-primary cursor-pointer"
            >
              <option value="both">全链路（主控+执行）</option>
              <option value="supervisor">仅皇冠主控</option>
              <option value="worker">仅执行子Agent</option>
            </select>
          )}
        </div>

        <div className="flex-1 flex flex-col min-h-[200px]">
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] text-ao-secondary">SKILL.md 正文（纯正 Markdown）</label>
            <span className="text-[10.5px] text-ao-muted font-mono-tabular">
              {content.length} chars
            </span>
          </div>
          <textarea
            required
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="flex-1 w-full p-2.5 rounded-md bg-ao-surface border border-ao-hairline focus:border-ao-strong outline-none text-[12px] leading-relaxed text-ao-primary font-mono-tabular resize-none"
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <div>
            {selectedId && (
              <button
                type="button"
                onClick={async () => {
                  await deleteSkill(selectedId);
                  loadSkillIntoEditor(null);
                }}
                className="h-7 px-2.5 rounded-md border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-700 dark:text-red-300 text-[11.5px] flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除技能</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="h-7 px-3 rounded-md bg-ao-btn hover:bg-ao-btn-hover text-ao-btn-text text-[11.5px] font-medium flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '保存中…' : '保存技能'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

// ============================================================================
// Tab 3: CLI 招聘商店（CLI Store）
// ============================================================================

const CliStoreTab: React.FC = () => {
  const cliStore = useOfficeStore((s) => s.cliStore);
  const cliInstallLogs = useOfficeStore((s) => s.cliInstallLogs);
  const scanningAgents = useOfficeStore((s) => s.scanningAgents);
  const scanAgents = useOfficeStore((s) => s.scanAgents);
  const installCli = useOfficeStore((s) => s.installCli);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-[13px] font-medium text-ao-primary">CLI 招聘商店 (CLI Store)</h3>
          <p className="text-[11.5px] text-ao-muted mt-0.5">
            自动探测本机路径与版本；未安装的 CLI 支持一键后台安装并即刻入驻 3D 办公室工位
          </p>
        </div>
        <button
          type="button"
          onClick={() => void scanAgents()}
          disabled={scanningAgents}
          className="h-7 px-2.5 rounded-md bg-ao-elevated hover:bg-ao-active border border-ao-hairline text-[11.5px] text-ao-primary flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanningAgents ? 'animate-spin text-emerald-500' : ''}`} />
          <span>重新扫描本机</span>
        </button>
      </div>

      <div className="space-y-2">
        {cliStore.map((item) => {
          const logLine = cliInstallLogs[item.id];
          const progress = item.installProgress ?? 0;

          return (
            <div
              key={item.id}
              className="p-3 rounded-lg bg-ao-canvas border border-ao-hairline space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: item.installed
                          ? '#10B981'
                          : item.installing
                            ? '#F59E0B'
                            : '#71717A',
                      }}
                    />
                    <span className="text-[13px] font-medium text-ao-primary">
                      {item.displayName}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-ao-elevated border border-ao-hairline text-[10.5px] text-ao-secondary font-mono-tabular">
                      {item.packageName}
                    </span>
                    {item.version && (
                      <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400 font-mono-tabular">
                        v{item.version.replace(/^v/, '')}
                      </span>
                    )}
                  </div>
                  <p className="text-[11.5px] text-ao-secondary mt-1">{item.description}</p>

                  <div className="mt-1.5 text-[10.5px] text-ao-muted font-mono-tabular truncate">
                    {item.installed && item.executablePath
                      ? `路径: ${item.executablePath}`
                      : `安装命令: ${item.installCommand}`}
                  </div>
                </div>

                <div className="shrink-0">
                  {item.installed ? (
                    <span className="h-7 px-2.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>已入驻工位</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(item.installing)}
                      onClick={() => void installCli(item.id)}
                      className="h-7 px-2.5 rounded-md bg-ao-btn hover:bg-ao-btn-hover text-ao-btn-text text-[11.5px] font-medium inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{item.installing ? `安装中 ${progress}%` : '一键安装'}</span>
                    </button>
                  )}
                </div>
              </div>

              {(item.installing || logLine) && !item.installed && (
                <div className="pt-1.5 border-t border-ao-hairline space-y-1">
                  <div className="w-full h-1 bg-ao-active rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(4, progress))}%` }}
                    />
                  </div>
                  {logLine && (
                    <div className="text-[10.5px] text-ao-muted font-mono-tabular truncate">
                      {logLine}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// 主设置弹窗外壳（内置三态外观切换）
// ============================================================================

const NAV_ITEMS: { key: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { key: 'providers', label: '模型与服务商', icon: <Cpu className="w-3.5 h-3.5" /> },
  { key: 'relays', label: '本地中转网关', icon: <Network className="w-3.5 h-3.5" /> },
  { key: 'routing', label: '智能路由与兜底', icon: <Route className="w-3.5 h-3.5" /> },
  { key: 'dispatch', label: '派单对话记录', icon: <MessageSquareText className="w-3.5 h-3.5" /> },
  { key: 'skills', label: '技能库 (Skills)', icon: <Layers className="w-3.5 h-3.5" /> },
  { key: 'cli', label: 'CLI 招聘商店', icon: <Download className="w-3.5 h-3.5" /> },
];

const THEME_BUTTONS: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { mode: 'system', label: '系统', icon: <Monitor className="w-3 h-3" /> },
  { mode: 'light', label: '浅色', icon: <Sun className="w-3 h-3" /> },
  { mode: 'dark', label: '深色', icon: <Moon className="w-3 h-3" /> },
];

/**
 * 收纳式设置中心模态框（双主题自适应毛玻璃弹窗）
 */
export const SettingsModal: React.FC = () => {
  const open = useOfficeStore((s) => s.settingsModalOpen);
  const activeTab = useOfficeStore((s) => s.settingsTab);
  const themeMode = useOfficeStore((s) => s.themeMode);
  const closeSettings = useOfficeStore((s) => s.closeSettings);
  const setSettingsTab = useOfficeStore((s) => s.setSettingsTab);
  const setThemeMode = useOfficeStore((s) => s.setThemeMode);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSettings();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, closeSettings]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={closeSettings}
          className="fixed inset-0 z-50 bg-ao-scrim backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
        >
          <motion.div
            initial={{ scale: 0.98, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.98, opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl h-[80vh] max-h-[680px] bg-ao-surface border border-ao-strong rounded-xl shadow-ao-card flex flex-col overflow-hidden"
          >
            {/* 模态框顶栏 */}
            <div className="h-[46px] shrink-0 px-4 border-b border-ao-hairline flex items-center justify-between">
              <span className="text-[13px] font-medium text-ao-primary tracking-wide">
                AgentOffice 系统配置中心
              </span>
              <button
                type="button"
                aria-label="关闭设置中心"
                onClick={closeSettings}
                className="p-1 rounded-md text-ao-muted hover:text-ao-primary hover:bg-ao-hover cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 左导航 + 右配置主体 */}
            <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
              <nav className="w-full sm:w-[196px] shrink-0 border-b sm:border-b-0 sm:border-r border-ao-hairline p-2.5 flex sm:flex-col justify-between gap-2 bg-ao-canvas">
                <div className="flex sm:flex-col gap-1">
                  {NAV_ITEMS.map((item) => {
                    const active = activeTab === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-testid={`settings-tab-${item.key}`}
                        onClick={() => setSettingsTab(item.key)}
                        className={`px-2.5 py-2 rounded-md text-[12px] flex items-center gap-2 transition-colors text-left cursor-pointer ${
                          active
                            ? 'bg-ao-surface text-ao-primary border border-ao-hairline shadow-sm'
                            : 'text-ao-secondary hover:text-ao-primary hover:bg-ao-hover border border-transparent'
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* 界面亮度模式（跟随系统 / 浅色 / 深色） */}
                <div className="hidden sm:block pt-2 border-t border-ao-hairline">
                  <div className="px-1 mb-1.5 text-[10.5px] font-medium text-ao-muted">
                    外观亮度
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-ao-elevated border border-ao-hairline">
                    {THEME_BUTTONS.map((tb) => {
                      const active = themeMode === tb.mode;
                      return (
                        <button
                          key={tb.mode}
                          type="button"
                          onClick={() => setThemeMode(tb.mode)}
                          className={`h-6 rounded-[4px] flex items-center justify-center gap-1 text-[10.5px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-ao-surface text-ao-primary shadow-sm'
                              : 'text-ao-muted hover:text-ao-primary'
                          }`}
                        >
                          {tb.icon}
                          <span>{tb.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </nav>

              <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-5">
                {activeTab === 'providers' && <ProvidersTab />}
                {activeTab === 'relays' && <LocalRelaysTab />}
                {activeTab === 'routing' && <RoutingPolicyTab />}
                {activeTab === 'dispatch' && <DispatchLogsTab />}
                {activeTab === 'skills' && <SkillsTab />}
                {activeTab === 'cli' && <CliStoreTab />}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
