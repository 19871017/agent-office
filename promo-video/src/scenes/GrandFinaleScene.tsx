import {Easing, Interactive, interpolate, useCurrentFrame} from 'remotion';
import {CinemaBackdrop, FONT_MONO, FONT_SANS} from '../components/CinemaBackdrop';

export type GrandFinaleProps = {
  readonly brandTitle: string;
  readonly tagline: string;
  readonly commandText: string;
};

const GrandFinaleInner = ({brandTitle, tagline, commandText}: GrandFinaleProps) => {
  const frame = useCurrentFrame();

  const sheenPos = interpolate(frame, [16, 95], [-80, 200], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.25, 1, 0.5, 1),
  });
  const cursorVisible = Math.floor(frame / 14) % 2 === 0 ? 1 : 0.15;

  return (
    <>
      <CinemaBackdrop
        primaryGlow="rgba(56, 189, 248, 0.25)"
        secondaryGlow="rgba(245, 158, 11, 0.22)"
      />

      {/* 居中体积光绽放 */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '48%',
          width: 1180,
          height: 620,
          translate: '-50% -50%',
          borderRadius: 9999,
          background:
            'radial-gradient(ellipse at center, rgba(56,189,248,0.20) 0%, rgba(251,191,36,0.12) 44%, rgba(0,0,0,0) 74%)',
          scale: interpolate(frame, [0, 75], [0.82, 1.08], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.bezier(0.16, 1, 0.3, 1),
            output: 'perceptual-scale',
          }),
        }}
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
          padding: '88px 120px',
          fontFamily: FONT_SANS,
          boxSizing: 'border-box',
        }}
      >
        <Interactive.Div
          name="Finale Brand"
          style={{
            fontSize: 132,
            fontWeight: 800,
            letterSpacing: -3.4,
            backgroundImage: `linear-gradient(110deg, #94a3b8 0%, #e2e8f0 32%, #ffffff ${Math.round(
              sheenPos,
            )}%, #bae6fd ${Math.round(sheenPos + 14)}%, #fde68a 100%)`,
            WebkitBackgroundClip: 'text',
            color: 'transparent',
            marginBottom: 24,
            opacity: interpolate(frame, [4, 24], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
            scale: interpolate(frame, [4, 30], [0.88, 1], {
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
          name="Finale Tagline"
          style={{
            fontSize: 46,
            fontWeight: 600,
            color: '#f1f5f9',
            letterSpacing: 1.5,
            textAlign: 'center',
            marginBottom: 56,
            opacity: interpolate(frame, [16, 38], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
            translate: interpolate(frame, [16, 40], ['0px 22px', '0px 0px'], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.spring({damping: 200}),
            }),
          }}
        >
          {tagline}
        </Interactive.Div>

        <Interactive.Div
          name="Finale Command Bar"
          style={{
            padding: '22px 44px',
            borderRadius: 20,
            backgroundColor: 'rgba(10, 16, 30, 0.92)',
            border: '1.5px solid rgba(56, 189, 248, 0.48)',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55), 0 0 36px rgba(56, 189, 248, 0.16)',
            fontFamily: FONT_MONO,
            fontSize: 28,
            fontWeight: 600,
            color: '#7dd3fc',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            opacity: interpolate(frame, [30, 52], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        >
          <span>{commandText}</span>
          <span style={{color: '#fde68a', opacity: cursorVisible}}>▌</span>
        </Interactive.Div>
      </div>
    </>
  );
};

export const GrandFinaleScene = Interactive.create({
  Component: GrandFinaleInner,
  layout: 'absolute-fill',
  schema: {
    ...Interactive.backgroundSchema,
    brandTitle: {type: 'string', default: 'AgentOffice', description: '终幕品牌名'},
    tagline: {
      type: 'string',
      default: '一个人，指挥一整支 AI 研发团队',
      description: '终幕标语',
    },
    commandText: {
      type: 'string',
      default: '$ pnpm dev   →   http://localhost:5173',
      description: '启动指令',
    },
  },
});
