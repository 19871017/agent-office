import {Easing, Interactive, interpolate, useCurrentFrame} from 'remotion';
import {CinemaBackdrop, FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type HeroCinematicProps = {
  readonly hookLine1: string;
  readonly hookLine2: string;
  readonly brandTitle: string;
  readonly subtitle: string;
};

const CLI_NODES = [
  {name: 'Claude Code', role: 'Architect / Deep Code', color: '#f59e0b', offset: -360},
  {name: 'Codex CLI', role: 'Parallel Worker', color: '#10b981', offset: -120},
  {name: 'OpenCode', role: 'Multi-Model Router', color: '#38bdf8', offset: 120},
  {name: 'Aider', role: 'Git Worktree Native', color: '#a78bfa', offset: 360},
] as const;

const HeroCinematicInner = ({
  hookLine1,
  hookLine2,
  brandTitle,
  subtitle,
}: HeroCinematicProps) => {
  const frame = useCurrentFrame();

  const hook1Opacity = interpolate(frame, [0, 5, 16, 20], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const hook2Opacity = interpolate(frame, [19, 24, 35, 41], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const beamWidth = interpolate(frame, [36, 46, 56], [0, 1520, 420], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const beamOpacity = interpolate(frame, [36, 44, 58], [0, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const brandOpacity = interpolate(frame, [44, 62], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const sheenPos = interpolate(frame, [52, 108], [-120, 220], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.25, 1, 0.5, 1),
  });

  return (
    <>
      <CinemaBackdrop
        primaryGlow="rgba(56, 189, 248, 0.22)"
        secondaryGlow="rgba(245, 158, 11, 0.16)"
      />

      {/* 第一阶段快切：割裂的终端 / 失控的算力 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: FONT_SANS,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            position: 'absolute',
            fontSize: 96,
            fontWeight: 800,
            color: '#f8fafc',
            letterSpacing: -2,
            opacity: hook1Opacity,
            scale: interpolate(frame, [0, 18], [0.92, 1.06], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              output: 'perceptual-scale',
            }),
          }}
        >
          {hookLine1}
        </div>
        <div
          style={{
            position: 'absolute',
            fontSize: 96,
            fontWeight: 800,
            color: '#fbbf24',
            letterSpacing: -2,
            textShadow: '0 0 48px rgba(245, 158, 11, 0.38)',
            opacity: hook2Opacity,
            scale: interpolate(frame, [19, 36], [0.92, 1.06], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              output: 'perceptual-scale',
            }),
          }}
        >
          {hookLine2}
        </div>

        {/* 破局横向激光束 */}
        <div
          style={{
            position: 'absolute',
            width: beamWidth,
            height: 4,
            borderRadius: 99,
            background:
              'linear-gradient(90deg, transparent 0%, #38bdf8 25%, #ffffff 50%, #fbbf24 75%, transparent 100%)',
            boxShadow: '0 0 42px 8px rgba(56, 189, 248, 0.65)',
            opacity: beamOpacity,
          }}
        />
      </div>

      {/* 第二阶段：HUD 同心环 + 金属扫光品牌大字 + CLI 汇聚底座 */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '88px 120px',
          fontFamily: FONT_SANS,
          boxSizing: 'border-box',
          opacity: brandOpacity,
        }}
      >
        {/* 精密光学刻度同心圆 */}
        <svg
          width="740"
          height="740"
          viewBox="0 0 740 740"
          style={{
            position: 'absolute',
            left: '50%',
            top: '46%',
            translate: '-50% -50%',
            opacity: 0.22,
            pointerEvents: 'none',
          }}
        >
          <circle
            cx={370}
            cy={370}
            r={320}
            fill="none"
            stroke="#38bdf8"
            strokeWidth={1}
            strokeDasharray="6 14"
            style={{
              transformOrigin: '370px 370px',
              rotate: `${interpolate(frame, [44, 135], [0, 28])}deg`,
            }}
          />
          <circle
            cx={370}
            cy={370}
            r={255}
            fill="none"
            stroke="#fde68a"
            strokeWidth={1.2}
            strokeDasharray="48 18 12 18"
            style={{
              transformOrigin: '370px 370px',
              rotate: `${interpolate(frame, [44, 135], [0, -40])}deg`,
            }}
          />
        </svg>

        <div
          style={{
            padding: '10px 26px',
            borderRadius: 999,
            border: '1px solid rgba(56, 189, 248, 0.42)',
            backgroundColor: 'rgba(15, 23, 42, 0.78)',
            color: '#7dd3fc',
            fontFamily: FONT_MONO,
            fontSize: 19,
            fontWeight: 600,
            letterSpacing: 3.4,
            marginBottom: 32,
          }}
        >
          MULTI-AGENT LOCAL ENGINEERING COCKPIT
        </div>

        {/* 带金属高光扫光的超大品牌字 */}
        <Interactive.Div
          name="Cinema Brand Title"
          style={{
            fontSize: 134,
            fontWeight: 800,
            letterSpacing: -3.5,
            lineHeight: 1.05,
            backgroundImage: `linear-gradient(110deg, #94a3b8 0%, #e2e8f0 32%, #ffffff ${Math.round(
              sheenPos,
            )}%, #bae6fd ${Math.round(sheenPos + 14)}%, #fde68a 100%)`,
            WebkitBackgroundClip: 'text',
            color: 'transparent',
            textAlign: 'center',
            marginBottom: 22,
            scale: interpolate(frame, [44, 70], [0.88, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.spring({damping: 200}),
              output: 'perceptual-scale',
            }),
          }}
        >
          {brandTitle}
        </Interactive.Div>

        <Interactive.Div
          name="Cinema Subtitle"
          style={{
            fontSize: 44,
            fontWeight: 600,
            color: '#f1f5f9',
            letterSpacing: 1.8,
            marginBottom: 70,
            opacity: interpolate(frame, [54, 74], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
            translate: interpolate(frame, [54, 76], ['0px 22px', '0px 0px'], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.spring({damping: 200}),
            }),
          }}
        >
          {subtitle}
        </Interactive.Div>

        {/* 汇聚入列的多 CLI 底座 */}
        <div style={{display: 'flex', gap: 22, alignItems: 'center'}}>
          {CLI_NODES.map((cli, idx) => {
            const s = 62 + idx * 6;
            const slideX = interpolate(frame, [s, s + 22], [cli.offset * 0.16, 0], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.spring({damping: 200}),
            });
            return (
              <div
                key={cli.name}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  padding: '16px 24px',
                  borderRadius: 18,
                  backgroundColor: 'rgba(13, 21, 38, 0.86)',
                  border: `1.5px solid ${cli.color}44`,
                  boxShadow: `0 18px 42px rgba(0, 0, 0, 0.48), 0 0 24px ${cli.color}16`,
                  opacity: interpolate(frame, [s, s + 16], [0, 1], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                  translate: `${slideX}px ${interpolate(frame, [s, s + 22], [24, 0], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  })}px`,
                }}
              >
                <span
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: 999,
                    backgroundColor: cli.color,
                    boxShadow: `0 0 14px ${cli.color}`,
                  }}
                />
                <div>
                  <div style={{fontSize: 22, fontWeight: 700, color: '#f8fafc'}}>
                    {cli.name}
                  </div>
                  <div style={{fontSize: 14, color: '#94a3b8', fontFamily: FONT_MONO}}>
                    {cli.role}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
};

export const HeroCinematicScene = Interactive.create({
  Component: HeroCinematicInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    hookLine1: {type: 'string', default: '割裂的终端。', description: '开场冲击词 1'},
    hookLine2: {type: 'string', default: '失控的算力。', description: '开场冲击词 2'},
    brandTitle: {type: 'string', default: 'AgentOffice', description: '主品牌标题'},
    subtitle: {
      type: 'string',
      default: '多 CLI 智能体本地研发指挥室',
      description: '副标题',
    },
  },
});
