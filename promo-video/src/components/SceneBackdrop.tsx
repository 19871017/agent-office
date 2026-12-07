import type React from 'react';

type SceneBackdropProps = {
  readonly primaryGlow?: string;
  readonly secondaryGlow?: string;
  readonly gridOpacity?: number;
};

const FONT_SANS =
  '"SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif';
const FONT_MONO = '"SF Mono", Menlo, Monaco, Consolas, monospace';

export {FONT_SANS, FONT_MONO};

/**
 * 统一的暗黑工程指挥舱背景层（曜石渐变 + 细网格 + 双色柔和体积光晕）
 */
export const SceneBackdrop: React.FC<SceneBackdropProps> = ({
  primaryGlow = 'rgba(56, 189, 248, 0.16)',
  secondaryGlow = 'rgba(129, 140, 248, 0.13)',
  gridOpacity = 0.06,
}) => {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background:
          'radial-gradient(120% 100% at 50% 0%, #0d162c 0%, #060a15 58%, #04060d 100%)',
        pointerEvents: 'none',
      }}
    >
      {/* 精细工程坐标网格 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: `linear-gradient(to right, rgba(148, 163, 184, ${gridOpacity}) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, ${gridOpacity}) 1px, transparent 1px)`,
          backgroundSize: '64px 64px',
        }}
      />
      {/* 左上主光源 */}
      <div
        style={{
          position: 'absolute',
          left: -180,
          top: -220,
          width: 960,
          height: 960,
          borderRadius: 9999,
          background: `radial-gradient(circle, ${primaryGlow} 0%, rgba(0, 0, 0, 0) 68%)`,
        }}
      />
      {/* 右下辅光源 */}
      <div
        style={{
          position: 'absolute',
          right: -160,
          bottom: -240,
          width: 980,
          height: 980,
          borderRadius: 9999,
          background: `radial-gradient(circle, ${secondaryGlow} 0%, rgba(0, 0, 0, 0) 68%)`,
        }}
      />
    </div>
  );
};
