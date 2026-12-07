import os from 'node:os';
import type { CliInstallProgress, CliStoreItem } from '@agent-office/shared';
import type { PtyManager } from '../pty/pty-manager.js';
import { BUILTIN_CLI_LIST, type CliScanner } from './cli-scanner.js';

export interface CliInstallerCallbacks {
  onProgress: (progress: CliInstallProgress) => void;
  onCompleted: (cliStore: CliStoreItem[]) => void;
}

/**
 * CLI 工具一键安装调度器：通过 PtyManager 执行安装并实时推送进度
 */
export class CliInstaller {
  private readonly activeInstalls = new Set<string>();

  constructor(
    private readonly scanner: CliScanner,
    private readonly ptyManager: PtyManager
  ) {}

  isInstalling(cliId: string): boolean {
    return this.activeInstalls.has(cliId);
  }

  /**
   * 启动异步一键安装任务
   */
  async installCli(cliId: string, callbacks: CliInstallerCallbacks): Promise<void> {
    const def = BUILTIN_CLI_LIST.find((item) => item.id === cliId);
    if (!def) {
      callbacks.onProgress({
        cliId,
        status: 'FAILED',
        progress: 0,
        logLine: `未知的 CLI 工具 ID: ${cliId}`,
        error: `Unknown CLI id: ${cliId}`,
      });
      return;
    }

    if (this.activeInstalls.has(cliId)) {
      return;
    }
    this.activeInstalls.add(cliId);
    this.scanner.setInstallingProgress(cliId, true, 5);

    callbacks.onProgress({
      cliId,
      status: 'STARTING',
      progress: 5,
      logLine: `正在准备安装 ${def.displayName} (${def.installCommand})...`,
    });

    const isWin = process.platform === 'win32';
    const hasShellSyntax = /[|&;<>()"']/.test(def.installCommand);
    let cmd: string;
    let args: string[];
    if (isWin) {
      cmd = 'cmd.exe';
      args = ['/c', def.installCommand];
    } else if (hasShellSyntax) {
      cmd = '/bin/bash';
      args = ['-lc', def.installCommand];
    } else {
      const parts = def.installCommand.split(/\s+/);
      cmd = parts[0];
      args = parts.slice(1);
    }

    let progress = 12;
    let lastErrorLine = '';

    await new Promise<void>((resolve) => {
      void this.ptyManager
        .spawnProcess({
          id: `install_${cliId}_${Date.now()}`,
          command: cmd,
          args,
          cwd: os.homedir(),
          onData: (chunk) => {
            const cleanLines = chunk
              .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '')
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean);

            for (const line of cleanLines) {
              if (line.toLowerCase().includes('error') || line.toLowerCase().includes('err!')) {
                lastErrorLine = line;
              }
              progress = this.estimateProgress(line, progress);
              this.scanner.setInstallingProgress(cliId, true, progress);
              callbacks.onProgress({
                cliId,
                status: 'INSTALLING',
                progress,
                logLine: line.slice(0, 200),
              });
            }
          },
          onExit: async (code) => {
            this.activeInstalls.delete(cliId);
            if (code === 0) {
              this.scanner.setInstallingProgress(cliId, false, 100);
              const updatedStore = await this.scanner.scanCliTools();
              const matched = updatedStore.find((item) => item.id === cliId);

              callbacks.onProgress({
                cliId,
                status: 'COMPLETED',
                progress: 100,
                logLine: `${def.displayName} 安装完成！`,
                executablePath: matched?.executablePath,
              });
              callbacks.onCompleted(updatedStore);
            } else {
              this.scanner.setInstallingProgress(cliId, false, 0);
              const updatedStore = await this.scanner.scanCliTools();
              callbacks.onProgress({
                cliId,
                status: 'FAILED',
                progress: 0,
                logLine: lastErrorLine || `安装进程退出，错误码 ${code}`,
                error: lastErrorLine || `Install exited with code ${code}`,
              });
              callbacks.onCompleted(updatedStore);
            }
            resolve();
          },
        })
        .catch((err) => {
          this.activeInstalls.delete(cliId);
          this.scanner.setInstallingProgress(cliId, false, 0);
          const msg = err instanceof Error ? err.message : String(err);
          callbacks.onProgress({
            cliId,
            status: 'FAILED',
            progress: 0,
            logLine: `无法启动安装进程: ${msg}`,
            error: msg,
          });
          resolve();
        });
    });
  }

  private estimateProgress(line: string, current: number): number {
    const lower = line.toLowerCase();
    if (lower.includes('idealTree') || lower.includes('collecting') || lower.includes('resolving')) {
      return Math.max(current, 28);
    }
    if (lower.includes('reify') || lower.includes('downloading') || lower.includes('http fetch')) {
      return Math.max(current, Math.min(72, current + 6));
    }
    if (lower.includes('building') || lower.includes('installing collected') || lower.includes('added')) {
      return Math.max(current, 88);
    }
    return Math.min(92, current + 2);
  }
}
