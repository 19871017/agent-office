/**
 * Electron / 桌面外壳桥接检测与窗口安全区工具（第一阶段预留标准契约，兼容纯 Web 浏览器预览）
 */
export type DesktopPlatform = 'macos' | 'windows' | 'linux' | 'web';

export type DesktopMenuAction =
  | 'new-session'
  | 'open-workspace'
  | 'open-settings'
  | 'toggle-sidebar'
  | 'toggle-inspector'
  | 'command-palette';

export interface AgentOfficeDesktopBridge {
  platform: 'macos' | 'windows' | 'linux';
  appVersion?: string;
  selectWorkspaceDirectory?: () => Promise<string | null>;
  openExternal?: (url: string) => Promise<void>;
  onMenuAction?: (cb: (action: DesktopMenuAction) => void) => () => void;
}

declare global {
  interface Window {
    agentOfficeDesktop?: AgentOfficeDesktopBridge;
  }
}

/** 获取当前桌面外壳平台；浏览器下支持通过 `?desktop=macos` 预览 macOS 交通灯留白布局 */
export function getDesktopPlatform(): DesktopPlatform {
  if (typeof window === 'undefined') return 'web';
  const bridged = window.agentOfficeDesktop?.platform;
  if (bridged === 'macos' || bridged === 'windows' || bridged === 'linux') {
    return bridged;
  }
  try {
    const param = new URLSearchParams(window.location.search).get('desktop');
    if (param === 'macos' || param === 'windows' || param === 'linux') {
      return param;
    }
  } catch {
    // 忽略异常查询参数
  }
  return 'web';
}

export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.agentOfficeDesktop);
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return getDesktopPlatform() === 'macos' || /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}

/** 调用 Electron 原生文件夹选择框；Web 端返回 null */
export async function pickWorkspaceDirectory(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const picker = window.agentOfficeDesktop?.selectWorkspaceDirectory;
  if (!picker) return null;
  return picker();
}

/** 初始化根节点 `data-desktop` 属性，使交通灯安全区与桌面窗口样式立即生效 */
export function initDesktopEnvironment(): DesktopPlatform {
  const platform = getDesktopPlatform();
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.desktop = platform;
  }
  return platform;
}
