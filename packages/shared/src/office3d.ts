/**
 * 3D 工作室灯光模式：
 * - auto: 根据本机实时时间自动开关灯（17:30~18:30 渐亮开灯，06:30~07:30 渐暗关灯）
 * - on: 始终保持室内照明开启
 * - off: 始终关闭室内吊灯与台灯
 */
export type Office3DLightingMode = 'auto' | 'on' | 'off';

/**
 * 3D 工作室自定义 DIY 建模图形类型（6 种基础几何体 + 5 种升级复合办公装饰 + 外部 GLB）
 */
export type Office3DDiyShape =
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'cone'
  | 'torus'
  | 'pyramid'
  | 'server_rack'
  | 'big_screen'
  | 'cat_bed'
  | 'trophy'
  | 'floor_lamp'
  | 'glb';

/**
 * 3D 材质风格
 */
export type Office3DDiyMaterial = 'matte' | 'metal' | 'glass' | 'neon';

/**
 * 3D 模型动画效果
 */
export type Office3DDiyAnimation = 'none' | 'spin' | 'float';

/**
 * 单个自定义 3D 模型实例配置
 */
export interface Office3DDiyItem {
  id: string;
  name: string;
  shape: Office3DDiyShape;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotationY: number;
  color: string;
  material: Office3DDiyMaterial;
  animation: Office3DDiyAnimation;
  glbUrl?: string;
  visible?: boolean;
}

/**
 * 3D 工作室持久化 DIY 与灯光配置
 */
export interface Office3DDiyConfig {
  lightingMode: Office3DLightingMode;
  items: Office3DDiyItem[];
  /** 可选自定义全局 3D 人物 .glb 模型地址（留空则使用内置 3D 精致人物） */
  avatarGlbUrl?: string;
  updatedAt?: number;
}

export const DEFAULT_OFFICE3D_DIY_CONFIG: Office3DDiyConfig = {
  lightingMode: 'auto',
  items: [],
};
