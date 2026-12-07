import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FileDiffEntry } from '@agent-office/shared';
import { getAgentHubRootDir } from '../db/database.js';

const execFileAsync = promisify(execFile);

export interface WorktreeContext {
  /** 是否使用了真实的 Git Worktree 隔离 */
  isGitWorktree: boolean;
  /** 原始工作区路径 */
  workspacePath: string;
  /** 子任务实际执行目录 */
  executionPath: string;
  /** 隔离分支名（仅 Git Worktree 模式） */
  branchName?: string;
}

interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

async function runGit(cwd: string, args: string[]): Promise<ExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout: 15000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (err) {
    const error = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? error.message ?? '',
    };
  }
}

/**
 * Git Worktree 隔离与 Diff 收集管理器
 */
export class WorktreeManager {
  private getWorktreesBaseDir(): string {
    return path.join(getAgentHubRootDir(), 'worktrees');
  }

  /**
   * 检测目录是否为包含有效 HEAD 的 Git 仓库
   */
  async isGitRepoWithHead(workspacePath: string): Promise<boolean> {
    if (!fs.existsSync(workspacePath)) return false;
    const inside = await runGit(workspacePath, ['rev-parse', '--is-inside-work-tree']);
    if (!inside.ok || inside.stdout.trim() !== 'true') {
      return false;
    }
    const head = await runGit(workspacePath, ['rev-parse', '--verify', 'HEAD']);
    return head.ok;
  }

  /**
   * 为子任务线程创建隔离工作区（Git 仓库使用 git worktree，非 Git 目录使用安全沙箱或工作区）
   */
  async prepareWorktree(
    workspacePath: string,
    sessionId: string,
    threadId: string
  ): Promise<WorktreeContext> {
    const isGit = await this.isGitRepoWithHead(workspacePath);
    if (!isGit) {
      // 非 Git 目录：确保目标目录存在，若不存在则创建安全临时工作目录
      if (fs.existsSync(workspacePath)) {
        return {
          isGitWorktree: false,
          workspacePath,
          executionPath: workspacePath,
        };
      }
      const sandboxDir = path.join(this.getWorktreesBaseDir(), sessionId, threadId);
      fs.mkdirSync(sandboxDir, { recursive: true });
      return {
        isGitWorktree: false,
        workspacePath,
        executionPath: sandboxDir,
      };
    }

    const worktreeDir = path.join(this.getWorktreesBaseDir(), sessionId, threadId);
    const branchName = `agentoffice/${threadId}`;

    // 若之前存在残留 worktree，先安全清理
    if (fs.existsSync(worktreeDir)) {
      await runGit(workspacePath, ['worktree', 'remove', '--force', worktreeDir]);
      if (fs.existsSync(worktreeDir)) {
        await fs.promises.rm(worktreeDir, { recursive: true, force: true });
      }
    }
    await runGit(workspacePath, ['branch', '-D', branchName]);

    fs.mkdirSync(path.dirname(worktreeDir), { recursive: true });
    const added = await runGit(workspacePath, [
      'worktree',
      'add',
      '-b',
      branchName,
      worktreeDir,
      'HEAD',
    ]);

    if (added.ok && fs.existsSync(worktreeDir)) {
      return {
        isGitWorktree: true,
        workspacePath,
        executionPath: worktreeDir,
        branchName,
      };
    }

    // 若创建 worktree 失败，回退至原工作区执行
    return {
      isGitWorktree: false,
      workspacePath,
      executionPath: workspacePath,
    };
  }

  /**
   * 收集任务执行目录的变更统计与逐文件 Unified Diff
   */
  async collectDiff(ctx: WorktreeContext): Promise<FileDiffEntry[]> {
    const targetDir = ctx.executionPath;
    if (!fs.existsSync(targetDir)) return [];

    const isGit = await this.isGitRepoWithHead(targetDir);
    if (!isGit) {
      return [];
    }

    // 标记新产生的未跟踪文件，使其进入 git diff 统计范围
    const untrackedRes = await runGit(targetDir, [
      'ls-files',
      '--others',
      '--exclude-standard',
    ]);
    const untrackedFiles = untrackedRes.ok
      ? untrackedRes.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    for (const file of untrackedFiles) {
      await runGit(targetDir, ['add', '-N', '--', file]);
    }

    const numstatRes = await runGit(targetDir, ['diff', '--numstat', 'HEAD']);
    if (!numstatRes.ok || !numstatRes.stdout.trim()) {
      return [];
    }

    const statusRes = await runGit(targetDir, ['diff', '--name-status', 'HEAD']);
    const statusMap = new Map<string, 'added' | 'modified' | 'deleted'>();
    if (statusRes.ok) {
      for (const line of statusRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [code, ...fileParts] = trimmed.split('\t');
        const filePath = fileParts[fileParts.length - 1];
        if (!filePath) continue;
        if (code.startsWith('A')) statusMap.set(filePath, 'added');
        else if (code.startsWith('D')) statusMap.set(filePath, 'deleted');
        else statusMap.set(filePath, 'modified');
      }
    }

    const entries: FileDiffEntry[] = [];
    for (const line of numstatRes.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split('\t');
      if (parts.length < 3) continue;
      const addCount = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0;
      const delCount = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0;
      const filePath = parts.slice(2).join('\t');

      const fileDiffRes = await runGit(targetDir, [
        'diff',
        '--unified=3',
        'HEAD',
        '--',
        filePath,
      ]);

      entries.push({
        path: filePath,
        additions: addCount,
        deletions: delCount,
        status: statusMap.get(filePath) ?? 'modified',
        diff: fileDiffRes.ok ? fileDiffRes.stdout.slice(0, 20000) : '',
      });
    }

    return entries;
  }

  /**
   * 验收通过后：将 worktree 改动安全合入主工作区并清理临时 worktree/分支
   */
  async finalizeAndCleanup(ctx: WorktreeContext): Promise<{ merged: boolean; note?: string }> {
    if (!ctx.isGitWorktree || !ctx.branchName) {
      return { merged: false };
    }

    let merged = false;
    let note: string | undefined;

    try {
      // 检查 worktree 内是否有未提交变更或新增 commit
      const statusRes = await runGit(ctx.executionPath, ['status', '--porcelain']);
      const hasWorkingChanges = statusRes.ok && statusRes.stdout.trim().length > 0;

      if (hasWorkingChanges) {
        await runGit(ctx.executionPath, ['add', '-A']);
        const commitRes = await runGit(ctx.executionPath, [
          'commit',
          '-m',
          `chore(agentoffice): apply ${ctx.branchName}`,
        ]);
        if (!commitRes.ok) {
          note = '临时分支提交跳过（可能未配置 git user）';
        }
      }

      const aheadRes = await runGit(ctx.workspacePath, [
        'rev-list',
        '--count',
        `HEAD..${ctx.branchName}`,
      ]);
      const aheadCount = Number.parseInt(aheadRes.stdout.trim(), 10) || 0;

      if (aheadCount > 0) {
        // 检查主工作区是否干净，避免覆盖用户未提交内容
        const mainStatus = await runGit(ctx.workspacePath, ['status', '--porcelain']);
        if (mainStatus.ok && mainStatus.stdout.trim().length === 0) {
          const mergeRes = await runGit(ctx.workspacePath, [
            'merge',
            '--no-edit',
            ctx.branchName,
          ]);
          merged = mergeRes.ok;
          if (!mergeRes.ok) {
            await runGit(ctx.workspacePath, ['merge', '--abort']);
            note = `自动合并存在冲突，已保留分支 ${ctx.branchName}`;
            return { merged: false, note };
          }
        } else {
          note = `主工作区存在未提交改动，已保留变更分支 ${ctx.branchName}`;
          return { merged: false, note };
        }
      }

      // 安全清理临时 worktree 与分支
      await this.cleanupWorktree(ctx);
      return { merged, note };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { merged: false, note: message };
    }
  }

  /**
   * 仅清理临时 worktree 与分支（任务失败或终止时调用）
   */
  async cleanupWorktree(ctx: WorktreeContext): Promise<void> {
    if (!ctx.isGitWorktree) return;
    await runGit(ctx.workspacePath, ['worktree', 'remove', '--force', ctx.executionPath]);
    if (fs.existsSync(ctx.executionPath)) {
      await fs.promises.rm(ctx.executionPath, { recursive: true, force: true }).catch(() => {});
    }
    if (ctx.branchName) {
      await runGit(ctx.workspacePath, ['branch', '-D', ctx.branchName]);
    }
  }

  /**
   * 清理指定会话在 ~/.agenthub/worktrees/<sessionId> 下的所有残留工作树目录
   */
  async cleanupSessionWorktrees(sessionId: string): Promise<void> {
    if (!sessionId || sessionId.includes('/') || sessionId.includes('\\') || sessionId.includes('..')) {
      return;
    }
    const baseDir = path.resolve(this.getWorktreesBaseDir());
    const sessionDir = path.resolve(baseDir, sessionId);
    if (!sessionDir.startsWith(`${baseDir}${path.sep}`)) return;
    if (!fs.existsSync(sessionDir)) return;

    try {
      const entries = await fs.promises.readdir(sessionDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const threadDir = path.join(sessionDir, entry.name);
        if (fs.existsSync(path.join(threadDir, '.git'))) {
          await runGit(threadDir, ['worktree', 'remove', '--force', threadDir]).catch(() => {});
        }
      }
      await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
    } catch {
      // 忽略单次清理异常
    }
  }

  /**
   * 清理 ~/.agenthub/worktrees/ 中的孤儿或空残留目录
   */
  async pruneStaleWorktrees(activeSessionIds?: Set<string>): Promise<number> {
    const baseDir = path.resolve(this.getWorktreesBaseDir());
    if (!fs.existsSync(baseDir)) return 0;

    let removedCount = 0;
    const now = Date.now();
    const staleThresholdMs = 24 * 60 * 60 * 1000;

    try {
      const sessionEntries = await fs.promises.readdir(baseDir, { withFileTypes: true });
      for (const entry of sessionEntries) {
        const target = path.resolve(baseDir, entry.name);
        if (!target.startsWith(`${baseDir}${path.sep}`)) continue;

        if (!entry.isDirectory()) {
          await fs.promises.rm(target, { force: true }).catch(() => {});
          removedCount++;
          continue;
        }

        const isActive = activeSessionIds ? activeSessionIds.has(entry.name) : false;
        const subEntries = await fs.promises.readdir(target).catch(() => []);
        if (subEntries.length === 0) {
          await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
          removedCount++;
          continue;
        }

        if (!isActive) {
          const stat = await fs.promises.stat(target).catch(() => null);
          const isOldOrMissingActiveSet =
            Boolean(activeSessionIds) || (stat !== null && now - stat.mtimeMs > staleThresholdMs);
          if (isOldOrMissingActiveSet) {
            await this.cleanupSessionWorktrees(entry.name);
            removedCount++;
          }
        }
      }
    } catch {
      return removedCount;
    }

    return removedCount;
  }
}
