import type { ModelTier } from './model-routing.js';

/**
 * 本机可扫描识别的中转网关/路由管理工具类型
 */
export type LocalRelayKind = 'magpie' | 'cc-switch' | 'generic-local';

/**
 * 本地网关在线探测到的可用模型条目（带成本分层标签）
 */
export interface LocalRelayModelInfo {
  modelId: string;
  tier: ModelTier;
  label: string;
  /** 模型分组来源前缀（例如 Magpie 中的 auto / 23 / codex / workbuddy） */
  sourceGroup?: string;
}

/**
 * 脱敏后的本地中转渠道记录（例如 CC Switch 管理的单条渠道）
 * 严禁包含任何明文 API Key 或 Auth Token
 */
export interface LocalRelayChannelInfo {
  id: string;
  appType: string;
  name: string;
  baseUrl?: string;
  modelId?: string;
  isCurrent: boolean;
  hasCredential: boolean;
  protocol: 'openai-compatible' | 'anthropic';
}

/**
 * 本机 CLI 工具当前指向的中转网关与模型绑定状态
 */
export interface LocalRelayCliBinding {
  agentId: string;
  agentName: string;
  baseUrl?: string;
  currentModel?: string;
  viaRelayId?: string;
  /** 在 AgentOffice 中显式覆盖指派的模型（未设置时跟随外部 CLI 原生配置） */
  overrideModel?: string;
}

/**
 * 单个本地中转程序（如 Magpie / CC Switch / 本地代理）的扫描结果
 */
export interface LocalRelayInfo {
  id: string;
  kind: LocalRelayKind;
  name: string;
  installed: boolean;
  online: boolean;
  baseUrl?: string;
  configPath?: string;
  models: LocalRelayModelInfo[];
  channels: LocalRelayChannelInfo[];
  boundClis: string[];
  importedProviderId?: string;
  summary: string;
  scannedAt: number;
}

/**
 * 本地全部中转程序、CLI 绑定关系与显式模型覆盖的聚合快照
 */
export interface LocalRelaySnapshot {
  relays: LocalRelayInfo[];
  cliBindings: LocalRelayCliBinding[];
  cliModelOverrides: Record<string, string>;
  scannedAt: number;
}

/**
 * 将本地中转（或其中的单条渠道）显式导入 AgentOffice 服务商池请求参数
 */
export interface ImportLocalRelayRequest {
  relayId: string;
  channelId?: string;
  providerName?: string;
  selectedModel?: string;
  setAsManualFallback?: boolean;
}

/**
 * 为指定 CLI 智能体配置/清除 AgentOffice 显式模型覆盖请求参数
 */
export interface SetCliModelOverrideRequest {
  agentId: string;
  modelId: string | null;
}
