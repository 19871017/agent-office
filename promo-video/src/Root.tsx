import {Composition, Folder} from 'remotion';
import {AgentOfficePromo} from './AgentOfficePromo';
import {ArchitectureVaultScene} from './scenes/ArchitectureVaultScene';
import {CockpitLiveDemoScene} from './scenes/CockpitLiveDemoScene';
import {GrandFinaleScene} from './scenes/GrandFinaleScene';
import {HeroCinematicScene} from './scenes/HeroCinematicScene';
import {TopologyTelemetryScene} from './scenes/TopologyTelemetryScene';
import {True3DStudioShowcase} from './scenes/True3DStudioShowcase';

export const RemotionRoot = () => {
  return (
    <>
      <Composition
        id="AgentOfficePromo"
        component={AgentOfficePromo}
        durationInFrames={876}
        fps={30}
        width={1920}
        height={1080}
      />

      <Folder name="Scenes">
        <Composition
          id="Scene1-HeroCinematic"
          component={HeroCinematicScene}
          durationInFrames={135}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            hookLine1: '割裂的终端。',
            hookLine2: '失控的算力。',
            brandTitle: 'AgentOffice',
            subtitle: '多 CLI 智能体本地研发指挥室',
          }}
        />
        <Composition
          id="Scene2-CockpitLiveDemo"
          component={CockpitLiveDemoScene}
          durationInFrames={175}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            captionTag: '01 / UNIFIED COCKPIT',
            captionText: '主控流式派单与高噪终端彻底解耦 · Git Worktree 并行隔离自动合入',
            promptText: '重构 3D 工作室光照，并升级三层 SQLite 记忆架构',
          }}
        />
        <Composition
          id="Scene3-TopologyTelemetry"
          component={TopologyTelemetryScene}
          durationInFrames={155}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            sectionTag: '02 / TELEMETRY & ADAPTIVE ROUTING',
            headline: '脉冲协同星图 · 算力精准直降 68%',
          }}
        />
        <Composition
          id="Scene4-True3DStudio"
          component={True3DStudioShowcase}
          durationInFrames={195}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            captionTag: '03 / WEBGL 3D STUDIO',
            captionText: '风格 A 高精 PBR 模型 · 昼夜自动环境光 · 闲暇乒乓球实时对打',
          }}
        />
        <Composition
          id="Scene5-ArchitectureVault"
          component={ArchitectureVaultScene}
          durationInFrames={145}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            sectionTag: '04 / LOCAL-FIRST ARCHITECTURE',
            headline: '三层本机持久化 · 零明文密钥泄露',
          }}
        />
        <Composition
          id="Scene6-GrandFinale"
          component={GrandFinaleScene}
          durationInFrames={125}
          fps={30}
          width={1920}
          height={1080}
          defaultProps={{
            brandTitle: 'AgentOffice',
            tagline: '一个人，指挥一整支 AI 研发团队',
            commandText: '$ pnpm dev   →   http://localhost:5173',
          }}
        />
      </Folder>
    </>
  );
};
