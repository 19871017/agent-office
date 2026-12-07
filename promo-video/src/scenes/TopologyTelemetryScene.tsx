import {Easing, Interactive, interpolate, useCurrentFrame} from 'remotion';
import {CinemaBackdrop, FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type TopologyTelemetryProps = {
  readonly sectionTag: string;
  readonly headline: string;
};

type Point = {readonly x: number; readonly y: number};

const cubicPoint = (p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point => {
  const u = 1 - t;
  return {
    x:
      u * u * u * p0.x +
      3 * u * u * t * p1.x +
      3 * u * t * t * p2.x +
      t * t * t * p3.x,
    y:
      u * u * u * p0.y +
      3 * u * u * t * p1.y +
      3 * u * t * t * p2.y +
      t * t * t * p3.y,
  };
};

const LINKS = [
  {
    name: 'Claude Code',
    role: 'Tier 3 · Architect',
    color: '#f59e0b',
    end: {x: 150, y: 528},
    c1: {x: 410, y: 260},
    c2: {x: 150, y: 340},
  },
  {
    name: 'Codex CLI',
    role: 'Tier 2 · Backend',
    color: '#10b981',
    end: {x: 410, y: 528},
    c1: {x: 410, y: 270},
    c2: {x: 410, y: 380},
  },
  {
    name: 'OpenCode',
    role: 'Tier 1 · Free First',
    color: '#38bdf8',
    end: {x: 670, y: 528},
    c1: {x: 410, y: 260},
    c2: {x: 670, y: 340},
  },
] as const;

const TOP_NODE: Point = {x: 410, y: 128};

const TIERS = [
  {tier: 'TIER 1', name: '免费优先路由', tag: 'LOW · $0 优先', color: '#10b981'},
  {tier: 'TIER 2', name: '经济均衡执行', tag: 'MEDIUM · 性价比主力', color: '#38bdf8'},
  {tier: 'TIER 3', name: '旗舰兜底攻坚', tag: 'HIGH · 强力护航', color: '#f59e0b'},
] as const;

const TopologyTelemetryInner = ({sectionTag, headline}: TopologyTelemetryProps) => {
  const frame = useCurrentFrame();

  const agentBarPct = interpolate(frame, [20, 88], [100, 32], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const totalTokens = Math.round(
    interpolate(frame, [16, 136], [4200, 62840], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.16, 1, 0.3, 1),
    }),
  );

  return (
    <>
      <CinemaBackdrop
        primaryGlow="rgba(16, 185, 129, 0.18)"
        secondaryGlow="rgba(245, 158, 11, 0.16)"
      />

      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          padding: '76px 110px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          fontFamily: FONT_SANS,
          boxSizing: 'border-box',
        }}
      >
        {/* 顶栏标题 */}
        <div style={{display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between'}}>
          <div>
            <Interactive.Div
              name="Telemetry Tag"
              style={{
                fontFamily: FONT_MONO,
                fontSize: 20,
                fontWeight: 700,
                color: '#34d399',
                letterSpacing: 2,
                marginBottom: 10,
              }}
            >
              {sectionTag}
            </Interactive.Div>
            <Interactive.Div
              name="Telemetry Headline"
              style={{
                fontSize: 66,
                fontWeight: 800,
                color: '#f8fafc',
                letterSpacing: -1.4,
              }}
            >
              {headline}
            </Interactive.Div>
          </div>

          <div
            style={{
              padding: '12px 22px',
              borderRadius: 14,
              backgroundColor: 'rgba(16, 185, 129, 0.14)',
              border: '1px solid rgba(16, 185, 129, 0.45)',
              color: '#6ee7b7',
              fontFamily: FONT_MONO,
              fontSize: 18,
              fontWeight: 700,
            }}
          >
            CLI ISOLATION · ZERO UNAUTHORIZED API
          </div>
        </div>

        {/* 主体左右双区 */}
        <div style={{display: 'flex', gap: 38, flex: 1, marginTop: 34, minHeight: 0}}>
          {/* 左：脉冲星图 + 动态沿路径飞行的光点 */}
          <div
            style={{
              flex: 1.05,
              borderRadius: 28,
              backgroundColor: 'rgba(10, 16, 30, 0.88)',
              border: '1.5px solid rgba(148, 163, 184, 0.2)',
              boxShadow: '0 28px 70px rgba(0, 0, 0, 0.5)',
              position: 'relative',
              overflow: 'hidden',
            }}
          >
            <svg width="100%" height="100%" viewBox="0 0 820 660">
              <defs>
                <filter id="glowParticle" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {LINKS.map((lk, idx) => {
                const pathD = `M ${TOP_NODE.x} ${TOP_NODE.y} C ${lk.c1.x} ${lk.c1.y}, ${lk.c2.x} ${lk.c2.y}, ${lk.end.x} ${lk.end.y}`;
                const t1 = ((frame * 0.018 + idx * 0.27) % 1 + 1) % 1;
                const t2 = ((frame * 0.018 + idx * 0.27 + 0.5) % 1 + 1) % 1;
                const pt1 = cubicPoint(TOP_NODE, lk.c1, lk.c2, lk.end, t1);
                const pt2 = cubicPoint(TOP_NODE, lk.c1, lk.c2, lk.end, 1 - t2);
                return (
                  <g key={lk.name}>
                    <path d={pathD} fill="none" stroke={`${lk.color}38`} strokeWidth={3} />
                    <circle
                      cx={pt1.x}
                      cy={pt1.y}
                      r={6.5}
                      fill={lk.color}
                      filter="url(#glowParticle)"
                    />
                    <circle
                      cx={pt2.x}
                      cy={pt2.y}
                      r={5}
                      fill="#ffffff"
                      filter="url(#glowParticle)"
                    />
                  </g>
                );
              })}
            </svg>

            {/* 顶部发光 Supervisor */}
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: 42,
                translate: '-50% 0',
                padding: '18px 34px',
                borderRadius: 20,
                background:
                  'linear-gradient(135deg, rgba(245,158,11,0.24) 0%, rgba(15,23,42,0.95) 75%)',
                border: '1.5px solid rgba(251, 191, 36, 0.65)',
                boxShadow: '0 0 42px rgba(245, 158, 11, 0.26)',
                textAlign: 'center',
              }}
            >
              <div style={{fontSize: 25, fontWeight: 800, color: '#fef3c7'}}>
                👑 主控调度中心
              </div>
              <div style={{fontSize: 14, color: '#fde68a', fontFamily: FONT_MONO, marginTop: 4}}>
                COMPLEXITY CLASSIFIER + ROUTER
              </div>
            </div>

            {/* 底部 3 个 CLI 卫星节点 */}
            <div
              style={{
                position: 'absolute',
                left: 34,
                right: 34,
                bottom: 42,
                display: 'flex',
                gap: 18,
              }}
            >
              {LINKS.map((lk) => (
                <div
                  key={lk.name}
                  style={{
                    flex: 1,
                    padding: '20px 16px',
                    borderRadius: 18,
                    backgroundColor: 'rgba(15, 23, 42, 0.92)',
                    border: `1.5px solid ${lk.color}66`,
                    textAlign: 'center',
                  }}
                >
                  <div style={{fontSize: 21, fontWeight: 700, color: '#f8fafc'}}>
                    {lk.name}
                  </div>
                  <div
                    style={{
                      fontSize: 14,
                      color: lk.color,
                      fontFamily: FONT_MONO,
                      marginTop: 6,
                    }}
                  >
                    {lk.role}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 右：成本对比柱 + 三层路由 + 数字化 Token 里程表 */}
          <div
            style={{
              flex: 0.95,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 20,
            }}
          >
            {/* 成本对比视觉冲击卡 */}
            <div
              style={{
                padding: '26px 30px',
                borderRadius: 24,
                backgroundColor: 'rgba(10, 16, 30, 0.9)',
                border: '1.5px solid rgba(16, 185, 129, 0.35)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 18,
                }}
              >
                <span style={{fontSize: 22, fontWeight: 700, color: '#f8fafc'}}>
                  自适应思考与分级路由开销对比
                </span>
                <span
                  style={{
                    padding: '6px 14px',
                    borderRadius: 999,
                    backgroundColor: 'rgba(16, 185, 129, 0.2)',
                    color: '#34d399',
                    fontFamily: FONT_MONO,
                    fontSize: 18,
                    fontWeight: 800,
                  }}
                >
                  -68% API COST
                </span>
              </div>

              <div style={{display: 'flex', flexDirection: 'column', gap: 14}}>
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 16,
                      color: '#94a3b8',
                      marginBottom: 6,
                    }}
                  >
                    <span>传统全量旗舰直连（无脑高思考）</span>
                    <span style={{fontFamily: FONT_MONO}}>100%</span>
                  </div>
                  <div style={{height: 16, borderRadius: 99, backgroundColor: '#334155'}} />
                </div>

                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 16,
                      color: '#6ee7b7',
                      marginBottom: 6,
                    }}
                  >
                    <span>AgentOffice 三层路由（免费优先 + 分档思考）</span>
                    <span style={{fontFamily: FONT_MONO, fontWeight: 700}}>
                      {Math.round(agentBarPct)}%
                    </span>
                  </div>
                  <div
                    style={{
                      height: 16,
                      borderRadius: 99,
                      backgroundColor: 'rgba(51, 65, 85, 0.35)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${agentBarPct}%`,
                        height: '100%',
                        borderRadius: 99,
                        background: 'linear-gradient(90deg, #10b981, #38bdf8)',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 三层策略速览 */}
            <div style={{display: 'flex', flexDirection: 'column', gap: 12}}>
              {TIERS.map((t) => (
                <div
                  key={t.tier}
                  style={{
                    padding: '16px 24px',
                    borderRadius: 16,
                    backgroundColor: 'rgba(15, 23, 42, 0.85)',
                    border: `1px solid ${t.color}40`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{display: 'flex', alignItems: 'center', gap: 16}}>
                    <span
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 15,
                        fontWeight: 800,
                        color: t.color,
                      }}
                    >
                      {t.tier}
                    </span>
                    <span style={{fontSize: 21, fontWeight: 700, color: '#f8fafc'}}>
                      {t.name}
                    </span>
                  </div>
                  <span style={{fontSize: 15, color: '#cbd5e1', fontFamily: FONT_MONO}}>
                    {t.tag}
                  </span>
                </div>
              ))}
            </div>

            {/* 实时无限额 Token 计量数字卡 */}
            <div
              style={{
                padding: '22px 28px',
                borderRadius: 20,
                backgroundColor: 'rgba(10, 16, 30, 0.92)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                fontFamily: FONT_MONO,
              }}
            >
              <div>
                <div style={{fontSize: 13, color: '#64748b'}}>INPUT TOKENS</div>
                <div style={{fontSize: 28, fontWeight: 700, color: '#38bdf8'}}>
                  {Math.round(totalTokens * 0.72).toLocaleString()}
                </div>
              </div>
              <div>
                <div style={{fontSize: 13, color: '#64748b'}}>OUTPUT TOKENS</div>
                <div style={{fontSize: 28, fontWeight: 700, color: '#34d399'}}>
                  {Math.round(totalTokens * 0.28).toLocaleString()}
                </div>
              </div>
              <div>
                <div style={{fontSize: 13, color: '#64748b'}}>TOTAL METERED</div>
                <div style={{fontSize: 34, fontWeight: 800, color: '#fde68a'}}>
                  {totalTokens.toLocaleString()}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export const TopologyTelemetryScene = Interactive.create({
  Component: TopologyTelemetryInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    sectionTag: {
      type: 'string',
      default: '02 / TELEMETRY & ADAPTIVE ROUTING',
      description: '章节标签',
    },
    headline: {
      type: 'string',
      default: '脉冲协同星图 · 算力精准直降 68%',
      description: '章节主标题',
    },
  },
});
