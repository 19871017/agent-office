import {Easing, Interactive, interpolate, useCurrentFrame} from 'remotion';
import {CinemaBackdrop, FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type ArchitectureVaultProps = {
  readonly sectionTag: string;
  readonly headline: string;
};

const LAYERS = [
  {
    id: 'LAYER 03 · INTERFACE',
    title: '按需多维浮窗指挥台',
    desc: '2D 动态拓扑 · 3D 沙盘工作室 · 花名册 · 分屏工作台自由穿梭',
    color: '#38bdf8',
    baseY: -125,
    delay: 14,
  },
  {
    id: 'LAYER 02 · GOVERNANCE',
    title: '本地网关雷达 & 派单审计',
    desc: '只读透视 Magpie / CC Switch 在线模型池 · 密钥严格脱敏 · 全链路派单可溯',
    color: '#a78bfa',
    baseY: 5,
    delay: 28,
  },
  {
    id: 'LAYER 01 · PERSISTENCE',
    title: '三层 SQLite 本地记忆内核',
    desc: '会话流水 · 阶段摘要 · 项目规则全部沉淀于本机 ~/.agenthub/history.db',
    color: '#10b981',
    baseY: 135,
    delay: 42,
  },
] as const;

const ArchitectureVaultInner = ({sectionTag, headline}: ArchitectureVaultProps) => {
  const frame = useCurrentFrame();

  return (
    <>
      <CinemaBackdrop
        primaryGlow="rgba(167, 139, 250, 0.18)"
        secondaryGlow="rgba(16, 185, 129, 0.16)"
      />

      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          padding: '80px 116px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          fontFamily: FONT_SANS,
          boxSizing: 'border-box',
        }}
      >
        <div>
          <Interactive.Div
            name="Vault Tag"
            style={{
              fontFamily: FONT_MONO,
              fontSize: 20,
              fontWeight: 700,
              color: '#c4b5fd',
              letterSpacing: 2,
              marginBottom: 12,
            }}
          >
            {sectionTag}
          </Interactive.Div>
          <Interactive.Div
            name="Vault Headline"
            style={{
              fontSize: 68,
              fontWeight: 800,
              color: '#f8fafc',
              letterSpacing: -1.4,
            }}
          >
            {headline}
          </Interactive.Div>
        </div>

        {/* 主体：左 3D 轴测玻璃堆叠 + 右精密引线说明 */}
        <div style={{flex: 1, display: 'flex', alignItems: 'center', gap: 70, minHeight: 0}}>
          {/* 左：3 层 3D 轴测悬浮玻璃面板 */}
          <div
            style={{
              flex: 0.95,
              height: 540,
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* 贯穿三层的中心光柱 */}
            <div
              style={{
                position: 'absolute',
                width: 4,
                height: 360,
                background:
                  'linear-gradient(180deg, rgba(56,189,248,0.85), rgba(167,139,250,0.85), rgba(16,185,129,0.85))',
                boxShadow: '0 0 28px rgba(56, 189, 248, 0.5)',
                opacity: interpolate(frame, [20, 48], [0, 0.85], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                }),
              }}
            />

            {[...LAYERS].reverse().map((layer) => {
              const lift = interpolate(frame, [layer.delay, layer.delay + 26], [layer.baseY + 70, layer.baseY], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: Easing.spring({damping: 200}),
              });
              const op = interpolate(frame, [layer.delay, layer.delay + 18], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              return (
                <div
                  key={layer.id}
                  style={{
                    position: 'absolute',
                    width: 420,
                    height: 250,
                    borderRadius: 24,
                    background: `linear-gradient(135deg, ${layer.color}28 0%, rgba(15, 23, 42, 0.88) 70%)`,
                    border: `2px solid ${layer.color}aa`,
                    boxShadow: `0 22px 60px rgba(0, 0, 0, 0.55), inset 0 0 36px ${layer.color}22`,
                    transform: `translateY(${lift}px) perspective(1100px) rotateX(56deg) rotateZ(-26deg)`,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    padding: '24px 30px',
                    boxSizing: 'border-box',
                    opacity: op,
                  }}
                >
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 15,
                      fontWeight: 800,
                      color: layer.color,
                      letterSpacing: 1.5,
                    }}
                  >
                    {layer.id}
                  </div>
                  <div style={{fontSize: 28, fontWeight: 800, color: '#f8fafc', marginTop: 8}}>
                    {layer.title}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 右：对应三层详细说明卡片 */}
          <div style={{flex: 1.05, display: 'flex', flexDirection: 'column', gap: 22}}>
            {LAYERS.map((layer) => {
              const op = interpolate(frame, [layer.delay + 6, layer.delay + 24], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              });
              return (
                <div
                  key={layer.id}
                  style={{
                    padding: '24px 30px',
                    borderRadius: 20,
                    backgroundColor: 'rgba(13, 21, 38, 0.88)',
                    borderLeft: `4px solid ${layer.color}`,
                    borderTop: '1px solid rgba(148, 163, 184, 0.16)',
                    borderRight: '1px solid rgba(148, 163, 184, 0.16)',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                    opacity: op,
                    translate: interpolate(
                      frame,
                      [layer.delay + 6, layer.delay + 24],
                      ['28px 0px', '0px 0px'],
                      {
                        extrapolateLeft: 'clamp',
                        extrapolateRight: 'clamp',
                        easing: Easing.spring({damping: 200}),
                      },
                    ),
                  }}
                >
                  <div
                    style={{
                      fontFamily: FONT_MONO,
                      fontSize: 15,
                      fontWeight: 700,
                      color: layer.color,
                      marginBottom: 8,
                    }}
                  >
                    {layer.id}
                  </div>
                  <div style={{fontSize: 28, fontWeight: 700, color: '#f8fafc', marginBottom: 8}}>
                    {layer.title}
                  </div>
                  <div style={{fontSize: 20, color: '#cbd5e1', lineHeight: 1.5}}>
                    {layer.desc}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 底部脱敏安全状态条 */}
        <div
          style={{
            padding: '18px 30px',
            borderRadius: 16,
            backgroundColor: 'rgba(10, 16, 30, 0.9)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontFamily: FONT_MONO,
            fontSize: 17,
          }}
        >
          <span style={{color: '#34d399', fontWeight: 700}}>
            ● 127.0.0.1:8317 LOCAL GATEWAY · READ-ONLY & API KEY REDACTED
          </span>
          <span style={{color: '#94a3b8'}}>ZERO CLOUD LOCK-IN · ~/.agenthub/history.db</span>
        </div>
      </div>
    </>
  );
};

export const ArchitectureVaultScene = Interactive.create({
  Component: ArchitectureVaultInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    sectionTag: {
      type: 'string',
      default: '04 / LOCAL-FIRST ARCHITECTURE',
      description: '章节标签',
    },
    headline: {
      type: 'string',
      default: '三层本机持久化 · 零明文密钥泄露',
      description: '章节主标题',
    },
  },
});
