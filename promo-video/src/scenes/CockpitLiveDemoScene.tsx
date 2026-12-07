import {Easing, Interactive, interpolate, useCurrentFrame} from 'remotion';
import {CinemaBackdrop, FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type CockpitLiveDemoProps = {
  readonly captionTag: string;
  readonly captionText: string;
  readonly promptText: string;
};

const DIFF_LINES = [
  {sign: ' ', text: 'export function upgradeStudioLighting() {', color: '#94a3b8', bg: 'transparent'},
  {sign: '-', text: '  scene.environment = null;', color: '#fca5a5', bg: 'rgba(239,68,68,0.12)'},
  {sign: '+', text: '  this._pmrem = new THREE.PMREMGenerator(renderer);', color: '#86efac', bg: 'rgba(16,185,129,0.12)'},
  {sign: '+', text: '  this.scene.environment = envRT.texture;', color: '#86efac', bg: 'rgba(16,185,129,0.12)'},
  {sign: '+', text: '  scene.environmentIntensity = 0.52;', color: '#86efac', bg: 'rgba(16,185,129,0.12)'},
  {sign: ' ', text: '}', color: '#94a3b8', bg: 'transparent'},
] as const;

const WORKTREES = [
  {name: 'Contract-Agent', cli: 'Claude', branch: 'wt/schema-v2', color: '#38bdf8', end: 112},
  {name: 'Backend-Agent', cli: 'Codex', branch: 'wt/sqlite-3layer', color: '#10b981', end: 126},
  {name: 'Frontend-Agent', cli: 'OpenCode', branch: 'wt/office-3d', color: '#a78bfa', end: 138},
] as const;

const CockpitLiveDemoInner = ({
  captionTag,
  captionText,
  promptText,
}: CockpitLiveDemoProps) => {
  const frame = useCurrentFrame();

  const rotX = interpolate(frame, [0, 120], [11, 2.5], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const rotY = interpolate(frame, [0, 120], [-9, -1.8], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const winScale = interpolate(frame, [0, 120], [0.89, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });

  const typedChars = Math.floor(
    interpolate(frame, [12, 54], [0, promptText.length], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
  );
  const shownPrompt = promptText.slice(0, typedChars);

  return (
    <>
      <CinemaBackdrop
        primaryGlow="rgba(56, 189, 248, 0.20)"
        secondaryGlow="rgba(167, 139, 250, 0.16)"
      />

      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '60px 96px 76px',
          fontFamily: FONT_SANS,
          boxSizing: 'border-box',
        }}
      >
        {/* 3D 透视实机主窗口 */}
        <div
          style={{
            width: 1580,
            height: 820,
            borderRadius: 24,
            backgroundColor: 'rgba(10, 16, 30, 0.94)',
            border: '1.5px solid rgba(148, 163, 184, 0.26)',
            boxShadow:
              '0 45px 120px rgba(0, 0, 0, 0.72), 0 0 80px rgba(56, 189, 248, 0.14), inset 0 1px 0 rgba(255,255,255,0.22)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            transform: `perspective(1800px) rotateX(${rotX}deg) rotateY(${rotY}deg) scale(${winScale})`,
            opacity: interpolate(frame, [0, 18], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        >
          {/* macOS 顶栏 */}
          <div
            style={{
              height: 52,
              padding: '0 24px',
              backgroundColor: 'rgba(15, 23, 42, 0.95)',
              borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{display: 'flex', alignItems: 'center', gap: 10}}>
              <span style={{width: 13, height: 13, borderRadius: 99, backgroundColor: '#ef4444'}} />
              <span style={{width: 13, height: 13, borderRadius: 99, backgroundColor: '#f59e0b'}} />
              <span style={{width: 13, height: 13, borderRadius: 99, backgroundColor: '#22c55e'}} />
              <span
                style={{
                  marginLeft: 18,
                  fontSize: 17,
                  fontWeight: 700,
                  color: '#f8fafc',
                }}
              >
                AgentOffice Cockpit
              </span>
            </div>

            <div style={{display: 'flex', alignItems: 'center', gap: 18, fontFamily: FONT_MONO}}>
              <span
                style={{
                  padding: '5px 14px',
                  borderRadius: 999,
                  backgroundColor: 'rgba(16, 185, 129, 0.16)',
                  color: '#34d399',
                  fontSize: 14,
                  fontWeight: 700,
                }}
              >
                ● KERNEL :3001 · 3 WORKTREES ACTIVE
              </span>
              <span style={{fontSize: 14, color: '#94a3b8'}}>TOKEN TRACKING · LIVE</span>
            </div>
          </div>

          {/* 窗口主体 3 栏：56px 极窄导轨 + 主控派单聊天 + 右侧 Diff 与 Worktree 监视栏 */}
          <div style={{flex: 1, display: 'flex', minHeight: 0}}>
            {/* 极窄 56px 导轨 */}
            <div
              style={{
                width: 64,
                backgroundColor: 'rgba(7, 11, 22, 0.92)',
                borderRight: '1px solid rgba(148, 163, 184, 0.12)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                paddingTop: 22,
                gap: 20,
                fontSize: 22,
              }}
            >
              {['⌘', '❖', '◫', '⚙'].map((icon, idx) => (
                <div
                  key={icon}
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: idx === 1 ? 'rgba(56, 189, 248, 0.2)' : 'transparent',
                    border: idx === 1 ? '1px solid rgba(56, 189, 248, 0.5)' : '1px solid transparent',
                    color: idx === 1 ? '#7dd3fc' : '#64748b',
                  }}
                >
                  {icon}
                </div>
              ))}
            </div>

            {/* 中栏：主控流式派单与方案确认 */}
            <div
              style={{
                flex: 1.05,
                padding: '28px 30px',
                borderRight: '1px solid rgba(148, 163, 184, 0.12)',
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
              }}
            >
              <div style={{fontSize: 14, color: '#64748b', fontFamily: FONT_MONO}}>
                SUPERVISOR ORCHESTRATION STREAM
              </div>

              {/* 用户指令气泡 */}
              <div
                style={{
                  alignSelf: 'flex-end',
                  maxWidth: '90%',
                  padding: '16px 22px',
                  borderRadius: 18,
                  backgroundColor: 'rgba(30, 58, 138, 0.45)',
                  border: '1px solid rgba(96, 165, 250, 0.4)',
                  color: '#eff6ff',
                  fontSize: 22,
                  fontWeight: 500,
                }}
              >
                {shownPrompt}
                {frame < 56 && <span style={{color: '#38bdf8'}}>▌</span>}
              </div>

              {/* 主控拆解卡片 */}
              <div
                style={{
                  padding: '22px 24px',
                  borderRadius: 20,
                  backgroundColor: 'rgba(15, 23, 42, 0.85)',
                  border: '1px solid rgba(251, 191, 36, 0.35)',
                  opacity: interpolate(frame, [56, 74], [0, 1], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                  }),
                  translate: interpolate(frame, [56, 76], ['0px 18px', '0px 0px'], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                    easing: Easing.spring({damping: 200}),
                  }),
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 14,
                  }}
                >
                  <span style={{fontSize: 21, fontWeight: 700, color: '#fef3c7'}}>
                    👑 皇冠主控 · 架构拆解与并行派单
                  </span>
                  <span
                    style={{
                      padding: '4px 12px',
                      borderRadius: 999,
                      backgroundColor: 'rgba(16, 185, 129, 0.18)',
                      color: '#34d399',
                      fontFamily: FONT_MONO,
                      fontSize: 13,
                      fontWeight: 700,
                    }}
                  >
                    DISPATCHED · 3 AGENTS
                  </span>
                </div>

                <div style={{fontSize: 18, color: '#cbd5e1', lineHeight: 1.55, marginBottom: 18}}>
                  已按复杂度自动分级路由，并为 3 名研发 Agent 分配独立 Git Worktree 沙盒目录并行修改：
                </div>

                <div style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                  {WORKTREES.map((wt, idx) => {
                    const rowS = 72 + idx * 9;
                    return (
                      <div
                        key={wt.name}
                        style={{
                          padding: '12px 16px',
                          borderRadius: 12,
                          backgroundColor: 'rgba(30, 41, 59, 0.65)',
                          border: `1px solid ${wt.color}40`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          opacity: interpolate(frame, [rowS, rowS + 14], [0, 1], {
                            extrapolateLeft: 'clamp',
                            extrapolateRight: 'clamp',
                          }),
                        }}
                      >
                        <div style={{display: 'flex', alignItems: 'center', gap: 12}}>
                          <span
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: 99,
                              backgroundColor: wt.color,
                            }}
                          />
                          <span style={{fontSize: 18, fontWeight: 700, color: '#f8fafc'}}>
                            {wt.name}
                          </span>
                          <span style={{fontSize: 14, color: '#94a3b8', fontFamily: FONT_MONO}}>
                            ({wt.cli})
                          </span>
                        </div>
                        <span style={{fontSize: 14, color: wt.color, fontFamily: FONT_MONO}}>
                          {wt.branch}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 右栏：实时 Diff 与 Worktree 验收进度 */}
            <div
              style={{
                flex: 1,
                padding: '28px 30px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 20,
              }}
            >
              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: 14,
                    fontFamily: FONT_MONO,
                    fontSize: 14,
                  }}
                >
                  <span style={{color: '#7dd3fc'}}>INSPECTOR · LIVE GIT DIFF</span>
                  <span style={{color: '#34d399'}}>packages/ui/src/vendor/magpie-scene3d.js</span>
                </div>

                <div
                  style={{
                    borderRadius: 16,
                    backgroundColor: 'rgba(2, 6, 23, 0.85)',
                    border: '1px solid rgba(148, 163, 184, 0.16)',
                    padding: '16px 18px',
                    fontFamily: FONT_MONO,
                    fontSize: 16,
                    lineHeight: 1.75,
                  }}
                >
                  {DIFF_LINES.map((line, i) => {
                    const ls = 68 + i * 7;
                    return (
                      <div
                        key={i}
                        style={{
                          padding: '2px 10px',
                          borderRadius: 6,
                          backgroundColor: line.bg,
                          color: line.color,
                          opacity: interpolate(frame, [ls, ls + 10], [0, 1], {
                            extrapolateLeft: 'clamp',
                            extrapolateRight: 'clamp',
                          }),
                        }}
                      >
                        <span style={{marginRight: 10, opacity: 0.75}}>{line.sign}</span>
                        {line.text}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 3 路 Worktree 实时合并条 */}
              <div
                style={{
                  borderRadius: 18,
                  backgroundColor: 'rgba(15, 23, 42, 0.82)',
                  border: '1px solid rgba(148, 163, 184, 0.16)',
                  padding: '20px 22px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontFamily: FONT_MONO,
                    fontSize: 14,
                    color: '#94a3b8',
                  }}
                >
                  <span>WORKTREE ISOLATION PIPELINE</span>
                  <span
                    style={{
                      color: '#34d399',
                      opacity: interpolate(frame, [136, 148], [0, 1], {
                        extrapolateLeft: 'clamp',
                        extrapolateRight: 'clamp',
                      }),
                    }}
                  >
                    ✓ 3/3 MERGED CLEANLY
                  </span>
                </div>

                {WORKTREES.map((wt, idx) => {
                  const pct = interpolate(frame, [74 + idx * 8, wt.end], [10, 100], {
                    extrapolateLeft: 'clamp',
                    extrapolateRight: 'clamp',
                    easing: Easing.bezier(0.25, 1, 0.5, 1),
                  });
                  return (
                    <div key={wt.name}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 15,
                          fontFamily: FONT_MONO,
                          color: '#e2e8f0',
                          marginBottom: 6,
                        }}
                      >
                        <span>{wt.branch}</span>
                        <span style={{color: wt.color}}>{Math.round(pct)}%</span>
                      </div>
                      <div
                        style={{
                          height: 8,
                          borderRadius: 99,
                          backgroundColor: 'rgba(51, 65, 85, 0.65)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${pct}%`,
                            height: '100%',
                            backgroundColor: wt.color,
                            borderRadius: 99,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* 底部极简电影字幕条 */}
        <div
          style={{
            marginTop: 28,
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            opacity: interpolate(frame, [14, 34], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        >
          <span
            style={{
              padding: '6px 14px',
              borderRadius: 999,
              backgroundColor: 'rgba(56, 189, 248, 0.16)',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              color: '#7dd3fc',
              fontFamily: FONT_MONO,
              fontSize: 16,
              fontWeight: 700,
            }}
          >
            {captionTag}
          </span>
          <Interactive.Div
            name="Cockpit Caption"
            style={{fontSize: 28, fontWeight: 600, color: '#f8fafc', letterSpacing: 0.5}}
          >
            {captionText}
          </Interactive.Div>
        </div>
      </div>
    </>
  );
};

export const CockpitLiveDemoScene = Interactive.create({
  Component: CockpitLiveDemoInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    captionTag: {type: 'string', default: '01 / UNIFIED COCKPIT', description: '底部章节标'},
    captionText: {
      type: 'string',
      default: '主控流式派单与高噪终端彻底解耦 · Git Worktree 并行隔离自动合入',
      description: '底部解说字幕',
    },
    promptText: {
      type: 'string',
      default: '重构 3D 工作室光照，并升级三层 SQLite 记忆架构',
      description: '演示输入指令',
    },
  },
});
