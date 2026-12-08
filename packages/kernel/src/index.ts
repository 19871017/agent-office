import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_KERNEL_PORT } from '@agent-office/shared';
import { initDatabase } from './db/database.js';
import { KernelRepository } from './db/repository.js';
import { AgentOfficeMcpServer } from './mcp/mcp-server.js';
import { ProviderRouter } from './providers/provider-router.js';
import { PtyManager } from './pty/pty-manager.js';
import { WorktreeManager } from './pty/worktree-manager.js';
import { CliScanner } from './scanner/cli-scanner.js';
import { startKernelServer } from './server.js';
import { Orchestrator } from './supervisor/orchestrator.js';
import { SkillManager } from './supervisor/skill-manager.js';
import { UploadManager } from './uploads/upload-manager.js';

const __filename = fileURLToPath(import.meta.url);

async function runStdioMcpMode(): Promise<void> {
  const db = initDatabase();
  const repo = new KernelRepository(db);
  const uploadManager = new UploadManager(repo);
  const scanner = new CliScanner();
  await scanner.scanCliTools();
  const ptyManager = new PtyManager();
  const worktreeManager = new WorktreeManager();
  const providerRouter = new ProviderRouter(uploadManager);
  const skillManager = new SkillManager();

  const orchestrator = new Orchestrator({
    repo,
    uploadManager,
    scanner,
    ptyManager,
    worktreeManager,
    providerRouter,
    skillManager,
    broadcast: () => {
      // stdio 子进程模式下不向 stdout 输出非 MCP 帧
    },
    getSupervisorMcpConfigPath: () => undefined,
  });

  const mcpServer = new AgentOfficeMcpServer(orchestrator);
  await mcpServer.connectStdio();
}

async function main(): Promise<void> {
  if (process.argv.includes('--mcp-stdio')) {
    await runStdioMcpMode();
    return;
  }

  const port = Number(process.env.PORT || DEFAULT_KERNEL_PORT);
  const hostname = process.env.HOST || process.env.AGENT_OFFICE_HOST || '127.0.0.1';
  const uiDistDir = process.env.AGENT_OFFICE_UI_DIST || undefined;
  const kernel = await startKernelServer({
    port,
    hostname,
    workspacePath:
      process.env.AGENT_OFFICE_WORKSPACE || process.env.INIT_CWD || process.cwd(),
    mcpEntryPath: path.resolve(__filename),
    uiDistDir,
  });

  console.log(`[AgentOffice Kernel] HTTP & WS 网关已启动: http://${hostname}:${kernel.port}`);
  console.log(`[AgentOffice Kernel] WebSocket 端点: ws://${hostname}:${kernel.port}/ws`);
  if (uiDistDir) {
    console.log(`[AgentOffice Kernel] 静态前端 UI 已托管: ${uiDistDir}`);
  }

  const shutdown = async () => {
    await kernel.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

void main().catch((err) => {
  console.error('[AgentOffice Kernel] 启动失败:', err);
  process.exit(1);
});
