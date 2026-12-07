import type React from 'react';
import {interpolate, useCurrentFrame} from 'remotion';

type CinemaBackdropProps = {
  readonly primaryGlow?: string;
  readonly secondaryGlow?: string;
  readonly showGrid?: boolean;
  readonly showParticles?: boolean;
};

export const FONT_SANS =
  '"SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", Arial, sans-serif';
export const FONT_MONO = '"SF Mono", Menlo, Monaco, Consolas, monospace';

const PARTICLES = Array.from({length: 26}, (_, i) => {
  const s1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
  const s2 = Math.sin((i + 1) * 78.233) * 19341.123;
  const s3 = Math.sin((i + 1) * 45.164) * 28411.771;
  const rx = s1 - Math.floor(s1);
  const ry = s2 - Math.floor(s2);
  const rz = s3 - Math.floor(s3);
  return {
    id: i,
    x: 60 + rx * 1800,
    baseY: 60 + ry * 960,
    size: 2.2 + rz * 4.5,
    speed: 0.35 + rz * 0.75,
    blur: rz > 0.65 ? 2 : 0,
    color: i % 3 === 0 ? '#7dd3fc' : i % 3 === 1 ? '#fde68a' : '#c4b5fd',
    baseOpacity: 0.16 + rz * 0.34,
  };
});

/**
 * 电影级宇宙暗黑背景：径向大气光晕 + 景深微尘粒子 + 极细光学刻度准星 + 电影暗角
 */
export const CinemaBackdrop: React.FC<CinemaBackdropProps> = ({
  primaryGlow = 'rgba(56, 189, 248, 0.18)',
  secondaryGlow = 'rgba(245, 158, 11, 0.13)',
  showGrid = true,
  showParticles = true,
}) => {
  const frame = useCurrentFrame();

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background:
          'radial-gradient(125% 105% at 50% 10%, #0b1428 0%, #050811 54%, #020308 100%)',
        pointerEvents: 'none',
      }}
    >
      {showGrid && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage:
              'linear-gradient(to right, rgba(148, 163, 184, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.045) 1px, transparent 1px)',
            backgroundSize: '80px 80px',
            maskImage:
              'radial-gradient(ellipse 82% 76% at 50% 50%, #000 40%, transparent 100%)',
          }}
        />
      )}

      {/* 主体光晕 */}
      <div
        style={{
          position: 'absolute',
          left: -140,
          top: -220,
          width: 1080,
          height: 1080,
          borderRadius: 9999,
          background: `radial-gradient(circle, ${primaryGlow} 0%, rgba(0,0,0,0) 68%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          right: -180,
          bottom: -240,
          width: 1060,
          height: 1060,
          borderRadius: 9999,
          background: `radial-gradient(circle, ${secondaryGlow} 0%, rgba(0,0,0,0) 68%)`,
        }}
      />

      {/* 确定性景深微尘粒子 */}
      {showParticles &&
        PARTICLES.map((p) => {
          const y = ((p.baseY - frame * p.speed + 1120) % 1080) - 20;
          const alpha =
            p.baseOpacity *
            interpolate(Math.sin(frame * 0.05 + p.id), [-1, 1], [0.55, 1]);
          return (
            <div
              key={p.id}
              style={{
                position: 'absolute',
                left: p.x,
                top: y,
                width: p.size,
                height: p.size,
                borderRadius: 999,
                backgroundColor: p.color,
                opacity: alpha,
                filter: p.blur > 0 ? `blur(${p.blur}px)` : undefined,
                boxShadow: `0 0 ${p.size * 3}px ${p.color}`,
              }}
            />
          );
        })}

      {/* 光学角落基准标记 */}
      {[
        {left: 48, top: 44},
        {right: 48, top: 44},
        {left: 48, bottom: 44},
        {right: 48, bottom: 44},
      ].map((pos, idx) => (
        <div
          key={idx}
          style={{
            position: 'absolute',
            ...pos,
            width: 14,
            height: 14,
            opacity: 0.28,
            borderLeft: idx % 2 === 0 ? '1.5px solid #94a3b8' : undefined,
            borderRight: idx % 2 === 1 ? '1.5px solid #94a3b8' : undefined,
            borderTop: idx < 2 ? '1.5px solid #94a3b8' : undefined,
            borderBottom: idx >= 2 ? '1.5px solid #94a3b8' : undefined,
          }}
        />
      ))}

      {/* 边缘电影级暗角 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(100% 100% at 50% 50%, rgba(0,0,0,0) 58%, rgba(0,0,0,0.62) 100%)',
        }}
      />
    </div>
  );
};
