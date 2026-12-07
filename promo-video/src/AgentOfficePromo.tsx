import {linearTiming, TransitionSeries} from '@remotion/transitions';
import {fade} from '@remotion/transitions/fade';
import {LightLeakOverlay} from './components/LightLeakOverlay';
import {ArchitectureVaultScene} from './scenes/ArchitectureVaultScene';
import {CockpitLiveDemoScene} from './scenes/CockpitLiveDemoScene';
import {GrandFinaleScene} from './scenes/GrandFinaleScene';
import {HeroCinematicScene} from './scenes/HeroCinematicScene';
import {TopologyTelemetryScene} from './scenes/TopologyTelemetryScene';
import {True3DStudioShowcase} from './scenes/True3DStudioShowcase';

export const AgentOfficePromo = () => {
  return (
    <TransitionSeries>
      <TransitionSeries.Sequence name="01 Hero Cinematic" durationInFrames={135}>
        <HeroCinematicScene
          name="Hero Cinematic Scene"
          hookLine1="割裂的终端。"
          hookLine2="失控的算力。"
          brandTitle="AgentOffice"
          subtitle="多 CLI 智能体本地研发指挥室"
        />
      </TransitionSeries.Sequence>

      <TransitionSeries.Overlay durationInFrames={24}>
        <LightLeakOverlay name="Light Leak 1" />
      </TransitionSeries.Overlay>

      <TransitionSeries.Sequence name="02 Cockpit Live Demo" durationInFrames={175}>
        <CockpitLiveDemoScene
          name="Cockpit Live Demo Scene"
          captionTag="01 / UNIFIED COCKPIT"
          captionText="主控流式派单与高噪终端彻底解耦 · Git Worktree 并行隔离自动合入"
          promptText="重构 3D 工作室光照，并升级三层 SQLite 记忆架构"
        />
      </TransitionSeries.Sequence>

      <TransitionSeries.Transition
        presentation={fade()}
        timing={linearTiming({durationInFrames: 18})}
      />

      <TransitionSeries.Sequence name="03 Topology & Telemetry" durationInFrames={155}>
        <TopologyTelemetryScene
          name="Topology Telemetry Scene"
          sectionTag="02 / TELEMETRY & ADAPTIVE ROUTING"
          headline="脉冲协同星图 · 算力精准直降 68%"
        />
      </TransitionSeries.Sequence>

      <TransitionSeries.Overlay durationInFrames={24}>
        <LightLeakOverlay name="Light Leak 2" />
      </TransitionSeries.Overlay>

      <TransitionSeries.Sequence name="04 True 3D Studio" durationInFrames={195}>
        <True3DStudioShowcase
          name="True 3D Studio Showcase"
          captionTag="03 / WEBGL 3D STUDIO"
          captionText="风格 A 高精 PBR 模型 · 昼夜自动环境光 · 闲暇乒乓球实时对打"
        />
      </TransitionSeries.Sequence>

      <TransitionSeries.Transition
        presentation={fade()}
        timing={linearTiming({durationInFrames: 18})}
      />

      <TransitionSeries.Sequence name="05 Architecture Vault" durationInFrames={145}>
        <ArchitectureVaultScene
          name="Architecture Vault Scene"
          sectionTag="04 / LOCAL-FIRST ARCHITECTURE"
          headline="三层本机持久化 · 零明文密钥泄露"
        />
      </TransitionSeries.Sequence>

      <TransitionSeries.Transition
        presentation={fade()}
        timing={linearTiming({durationInFrames: 18})}
      />

      <TransitionSeries.Sequence name="06 Grand Finale" durationInFrames={125}>
        <GrandFinaleScene
          name="Grand Finale Scene"
          brandTitle="AgentOffice"
          tagline="一个人，指挥一整支 AI 研发团队"
          commandText="$ pnpm dev   →   http://localhost:5173"
        />
      </TransitionSeries.Sequence>
    </TransitionSeries>
  );
};
