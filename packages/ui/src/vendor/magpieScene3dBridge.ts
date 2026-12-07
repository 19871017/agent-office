import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Office3DDiyItem, Office3DLightingMode } from '@agent-office/shared';
import scene3dScriptUrl from './magpie-scene3d.js?url';

/**
 * Magpie 3D 办公室支持的 11 种程序化场景 ID
 */
export type MagpieSceneId =
  | 'office'
  | 'station'
  | 'cafe'
  | 'castle'
  | 'pirate'
  | 'graveyard'
  | 'library'
  | 'cyberlab'
  | 'greenhouse'
  | 'arctic'
  | 'rainynight';

/**
 * 渲染画质等级
 */
export type MagpieQuality = 'high' | 'medium' | 'low';

/**
 * Magpie 场景元数据
 */
export interface MagpieSceneMeta {
  id: MagpieSceneId;
  label: string;
  note: string;
  accent: string;
}

export const MAGPIE_SCENES: readonly MagpieSceneMeta[] = [
  { id: 'office', label: '现代办公室', note: '木质地板与工位区', accent: '#3b82f6' },
  { id: 'station', label: '轨道空间站', note: '科幻指挥甲板', accent: '#22d3ee' },
  { id: 'cafe', label: '暖光咖啡角', note: '木色吧台与卡座', accent: '#d97706' },
  { id: 'castle', label: '石砌城堡', note: '王座与火盆大厅', accent: '#b08d57' },
  { id: 'pirate', label: '海盗甲板', note: '船桅与宝藏木桶', accent: '#d4a017' },
  { id: 'graveyard', label: '幽灵月夜', note: '月光与烛火林地', accent: '#8b5cf6' },
  { id: 'library', label: '暮色图书馆', note: '典藏书架与长桌', accent: '#4f8a5b' },
  { id: 'cyberlab', label: '赛博实验室', note: '霓虹冷光实验舱', accent: '#39ced6' },
  { id: 'greenhouse', label: '日光温室', note: '植物玻璃暖房', accent: '#73a66a' },
  { id: 'arctic', label: '极地科考站', note: '冰原金属观测站', accent: '#e2b04a' },
  { id: 'rainynight', label: '雨夜工作室', note: '深夜落地窗雨景', accent: '#e3a85c' },
] as const;

export const MAGPIE_SCENE_IDS: ReadonlySet<string> = new Set(MAGPIE_SCENES.map((s) => s.id));

/**
 * 传入 Magpie 3D 引擎的小人状态对象
 */
export interface MagpieSceneAgent {
  key: string;
  agent: string;
  brand: {
    name: string;
    color: string;
  };
  status: 'thinking' | 'executing' | 'replying' | 'waiting' | 'done' | 'error' | 'idle';
  isSupervisor?: boolean;
  sub?: string;
  title?: string;
  project?: string;
  step?: string;
  idle?: boolean;
}

/**
 * 每一帧回调返回的屏幕投影锚点（用于 60fps 更新名牌 DOM）
 */
export interface MagpieAnchor {
  key: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface MagpieLightingState {
  hour: number;
  timeText: string;
  phase: string;
  lampsOn: boolean;
  lampFactor: number;
  mode: Office3DLightingMode;
}

export interface MagpieSceneOptions {
  scene?: MagpieSceneId;
  quality?: MagpieQuality;
  dprCap?: number;
  zoom?: number;
  azimuth?: number;
  polar?: number;
  now?: Date;
  lightingMode?: Office3DLightingMode;
  diyItems?: Office3DDiyItem[];
  avatarGlbUrl?: string;
  agents?: MagpieSceneAgent[];
  onFrame?: (anchors: MagpieAnchor[]) => void;
}

export interface MagpieScene3DInstance {
  id: string;
  available: boolean;
  disposed: boolean;
  error: Error | null;
  dragged: boolean;
  width: number;
  height: number;
  setAgents: (list: MagpieSceneAgent[]) => MagpieScene3DInstance;
  setSelected: (key: string | null) => MagpieScene3DInstance;
  setScene: (id: MagpieSceneId) => MagpieScene3DInstance;
  setQuality: (quality: MagpieQuality) => MagpieScene3DInstance;
  setTime: (date?: Date | null) => MagpieScene3DInstance;
  setLightingMode: (mode: Office3DLightingMode) => MagpieScene3DInstance;
  setPreviewHour: (hour: number | null) => MagpieScene3DInstance;
  getLightingState: () => MagpieLightingState;
  setCustomProps: (items: Office3DDiyItem[]) => MagpieScene3DInstance;
  setAvatarGlbUrl: (url: string | null) => MagpieScene3DInstance;
  pickFloorPoint: (px: number, py: number) => { x: number; z: number } | null;
  setZoom: (zoom: number) => MagpieScene3DInstance;
  resize: () => MagpieScene3DInstance;
  hit: (px: number, py: number) => string;
  anchors: () => MagpieAnchor[];
  start: () => MagpieScene3DInstance;
  stop: () => MagpieScene3DInstance;
  dispose: () => MagpieScene3DInstance;
}

export interface MagpieScene3DConstructor {
  new (canvas: HTMLCanvasElement, opts?: MagpieSceneOptions): MagpieScene3DInstance;
  isSupported: () => boolean;
}

interface GlobalWithMagpie {
  THREE?: typeof THREE;
  THREE_GLTFLoader?: typeof GLTFLoader;
  THREE_RoomEnvironment?: typeof RoomEnvironment;
  AgentOfficeScene3D?: MagpieScene3DConstructor;
}

let loadPromise: Promise<MagpieScene3DConstructor> | null = null;

/**
 * 单例加载 Magpie AgentOfficeScene3D：
 * 提前将本地 three@^0.169.0、GLTFLoader 与 RoomEnvironment 挂载到 globalThis，再导入 MIT 许可的 IIFE 引擎。
 */
export async function loadMagpieScene3D(): Promise<MagpieScene3DConstructor> {
  const g = globalThis as unknown as GlobalWithMagpie;
  if (!g.THREE) {
    g.THREE = THREE;
  }
  if (!g.THREE_GLTFLoader) {
    g.THREE_GLTFLoader = GLTFLoader;
  }
  if (!g.THREE_RoomEnvironment) {
    g.THREE_RoomEnvironment = RoomEnvironment;
  }
  if (g.AgentOfficeScene3D) {
    return g.AgentOfficeScene3D;
  }
  if (!loadPromise) {
    loadPromise = new Promise<MagpieScene3DConstructor>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        'script[data-magpie-scene3d="true"]',
      );
      if (existing && g.AgentOfficeScene3D) {
        resolve(g.AgentOfficeScene3D);
        return;
      }

      const script = document.createElement('script');
      script.src = scene3dScriptUrl;
      script.async = true;
      script.dataset.magpieScene3d = 'true';
      script.onload = () => {
        if (g.AgentOfficeScene3D) {
          resolve(g.AgentOfficeScene3D);
        } else {
          loadPromise = null;
          reject(new Error('未能初始化 AgentOfficeScene3D 引擎'));
        }
      };
      script.onerror = () => {
        loadPromise = null;
        reject(new Error('加载 Magpie 3D 办公室脚本失败'));
      };
      document.head.appendChild(script);
    });
  }
  return loadPromise;
}
