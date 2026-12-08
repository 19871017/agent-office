import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  KernelRepository,
  ProjectBlueprintModuleInfo,
  ProjectBlueprintRecord,
} from '../db/repository.js';
import type { RepoIndexer } from './repo-indexer.js';

const MAX_BLUEPRINT_CHARS = 2200;
const MAX_WORKER_BLUEPRINT_CHARS = 700;
const PRIORITY_SCRIPT_KEYS = ['typecheck', 'build', 'test', 'lint', 'dev', 'start', 'check'];

const TECH_DEP_SIGNATURES: Array<{ pkg: string; label: string }> = [
  { pkg: 'typescript', label: 'TypeScript' },
  { pkg: 'react', label: 'React' },
  { pkg: 'next', label: 'Next.js' },
  { pkg: 'vue', label: 'Vue' },
  { pkg: 'vite', label: 'Vite' },
  { pkg: 'hono', label: 'Hono' },
  { pkg: 'express', label: 'Express' },
  { pkg: 'three', label: 'Three.js' },
  { pkg: 'tailwindcss', label: 'TailwindCSS' },
  { pkg: 'zustand', label: 'Zustand' },
  { pkg: 'vitest', label: 'Vitest' },
  { pkg: 'jest', label: 'Jest' },
  { pkg: '@modelcontextprotocol/sdk', label: 'MCP SDK' },
];

interface PackageJsonLite {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function safeReadJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function safeMtimeKey(filePath: string): string {
  try {
    const stat = fs.statSync(filePath);
    return `${path.basename(filePath)}:${Math.floor(stat.mtimeMs)}:${stat.size}`;
  } catch {
    return '';
  }
}

function detectPackageManager(root: string): string {
  if (fs.existsSync(path.join(root, 'pnpm-lock.yaml')) || fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) {
    return 'pnpm';
  }
  if (fs.existsSync(path.join(root, 'bun.lockb')) || fs.existsSync(path.join(root, 'bun.lock'))) {
    return 'bun';
  }
  if (fs.existsSync(path.join(root, 'yarn.lock'))) {
    return 'yarn';
  }
  if (fs.existsSync(path.join(root, 'package-lock.json')) || fs.existsSync(path.join(root, 'package.json'))) {
    return 'npm';
  }
  if (fs.existsSync(path.join(root, 'pyproject.toml'))) return 'uv/pip';
  if (fs.existsSync(path.join(root, 'go.mod'))) return 'go';
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo';
  return 'unknown';
}

function listWorkspaceSubPackages(root: string): Array<{ relDir: string; pkg: PackageJsonLite; mtimeKey: string }> {
  const results: Array<{ relDir: string; pkg: PackageJsonLite; mtimeKey: string }> = [];
  for (const parentName of ['packages', 'apps']) {
    const parentDir = path.join(root, parentName);
    if (!fs.existsSync(parentDir)) continue;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(parentDir, { withFileTypes: true });
    } catch {
      continue;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const d of dirents) {
      if (!d.isDirectory()) continue;
      const pkgPath = path.join(parentDir, d.name, 'package.json');
      const pkg = safeReadJson<PackageJsonLite>(pkgPath);
      if (!pkg) continue;
      results.push({
        relDir: `${parentName}/${d.name}`,
        pkg,
        mtimeKey: safeMtimeKey(pkgPath),
      });
    }
  }
  return results;
}

/**
 * 项目架构蓝图生成器：零 LLM 调用提取工作区技术栈、标准校验命令、模块入口与持久架构红线
 */
export class ProjectBlueprintService {
  constructor(
    private readonly repo: KernelRepository,
    private readonly repoIndexer: RepoIndexer
  ) {}

  async getOrBuildBlueprint(
    workspacePath: string,
    opts?: { force?: boolean }
  ): Promise<ProjectBlueprintRecord> {
    const normalizedRoot = path.resolve(workspacePath);
    await this.repoIndexer.ensureFreshIndex(normalizedRoot);

    const stats = this.repo.getRepoIndexStats(normalizedRoot);
    const memories = this.repo.listMemoriesByWorkspace(normalizedRoot);
    const conventionItems = memories
      .filter((m) => m.pinned || m.category === 'architecture' || m.category === 'pitfall')
      .slice(0, 6);

    const manifestFiles = [
      'package.json',
      'pnpm-workspace.yaml',
      'tsconfig.json',
      'pyproject.toml',
      'go.mod',
      'Cargo.toml',
      'Makefile',
    ].map((name) => safeMtimeKey(path.join(normalizedRoot, name)));

    const subPkgs = listWorkspaceSubPackages(normalizedRoot);
    const fpSource = JSON.stringify({
      manifests: manifestFiles,
      subPkgs: subPkgs.map((s) => `${s.relDir}:${s.mtimeKey}`),
      files: stats.fileCount,
      lastIndexed: stats.lastIndexedAt,
      conventions: conventionItems.map((m) => `${m.id}:${m.updatedAt}`),
    });
    const sourceFingerprint = createHash('sha256').update(fpSource).digest('hex').slice(0, 24);

    if (!opts?.force) {
      const cached = this.repo.getProjectBlueprint(normalizedRoot);
      if (cached && cached.sourceFingerprint === sourceFingerprint && cached.blueprintMarkdown) {
        return cached;
      }
    }

    const packageManager = detectPackageManager(normalizedRoot);
    const rootPkg = safeReadJson<PackageJsonLite>(path.join(normalizedRoot, 'package.json'));
    const allDeps = new Set<string>();
    const collectDeps = (pkg?: PackageJsonLite | null) => {
      if (!pkg) return;
      for (const k of Object.keys(pkg.dependencies ?? {})) allDeps.add(k);
      for (const k of Object.keys(pkg.devDependencies ?? {})) allDeps.add(k);
    };
    collectDeps(rootPkg);
    for (const sp of subPkgs) collectDeps(sp.pkg);

    const techStack: string[] = [];
    for (const sig of TECH_DEP_SIGNATURES) {
      if (allDeps.has(sig.pkg)) techStack.push(sig.label);
    }
    if (fs.existsSync(path.join(normalizedRoot, 'pyproject.toml'))) techStack.push('Python');
    if (fs.existsSync(path.join(normalizedRoot, 'go.mod'))) techStack.push('Go');
    if (fs.existsSync(path.join(normalizedRoot, 'Cargo.toml'))) techStack.push('Rust');
    if (techStack.length === 0 && fs.existsSync(path.join(normalizedRoot, 'tsconfig.json'))) {
      techStack.push('TypeScript');
    }

    const scripts: Record<string, string> = {};
    if (rootPkg?.scripts) {
      for (const key of PRIORITY_SCRIPT_KEYS) {
        if (typeof rootPkg.scripts[key] === 'string' && rootPkg.scripts[key].trim()) {
          scripts[key] = rootPkg.scripts[key].trim();
        }
      }
      for (const [key, val] of Object.entries(rootPkg.scripts)) {
        if (Object.keys(scripts).length >= 8) break;
        if (!scripts[key] && typeof val === 'string' && val.trim()) {
          scripts[key] = val.trim();
        }
      }
    }
    for (const sp of subPkgs) {
      for (const key of ['build', 'typecheck', 'test', 'lint']) {
        const subScript = sp.pkg.scripts?.[key];
        if (subScript && !scripts[key]) {
          const pkgLabel = sp.pkg.name || sp.relDir;
          scripts[`${pkgLabel}:${key}`] = subScript;
        }
      }
    }

    const repoFiles = this.repo.listRepoFiles(normalizedRoot);
    const inDegrees = this.repo.getRepoFileInDegrees(normalizedRoot);
    const filesByModule = new Map<string, Array<{ relPath: string; score: number }>>();
    for (const f of repoFiles) {
      const parts = f.relPath.split('/');
      const moduleKey =
        parts.length >= 2 && (parts[0] === 'packages' || parts[0] === 'apps')
          ? `${parts[0]}/${parts[1]}`
          : parts.length >= 2
            ? parts[0]
            : '(root)';
      const score =
        (inDegrees.get(f.relPath) ?? 0) * 5 +
        f.exportsCount * 2 +
        (/(index|main|server|database|orchestrator)\.[tj]sx?$/i.test(f.relPath) ? 10 : 0);
      const list = filesByModule.get(moduleKey) ?? [];
      list.push({ relPath: f.relPath, score });
      filesByModule.set(moduleKey, list);
    }

    const moduleMap: ProjectBlueprintModuleInfo[] = Array.from(filesByModule.entries())
      .map(([name, items]) => {
        items.sort((a, b) => b.score - a.score || a.relPath.localeCompare(b.relPath));
        return {
          name,
          fileCount: items.length,
          entries: items.slice(0, 2).map((i) => i.relPath),
        };
      })
      .sort((a, b) => b.fileCount - a.fileCount || a.name.localeCompare(b.name))
      .slice(0, 10);

    const conventions = conventionItems.map((m) => m.ruleSummary.trim()).filter(Boolean);

    const lines: string[] = [];
    lines.push(`- **工作区**: ${path.basename(normalizedRoot)} (${stats.fileCount} 代码文件 / ${stats.symbolCount} 符号)`);
    lines.push(`- **包管理 & 技术栈**: ${packageManager}${techStack.length > 0 ? ` | ${techStack.join(' · ')}` : ''}`);

    const cmdEntries = Object.entries(scripts).slice(0, 6);
    if (cmdEntries.length > 0) {
      const runPrefix = packageManager === 'pnpm' ? 'pnpm' : packageManager === 'yarn' ? 'yarn' : 'npm run';
      const formattedCmds = cmdEntries
        .map(([k, v]) => `\`${k.includes(':') ? k : `${runPrefix} ${k}`}\` (${v.slice(0, 48)})`)
        .join('；');
      lines.push(`- **标准脚本**: ${formattedCmds}`);
    }

    if (moduleMap.length > 0) {
      lines.push('- **模块分布**:');
      for (const mod of moduleMap) {
        lines.push(`  - \`${mod.name}\` (${mod.fileCount} files): 入口 ${mod.entries.join(', ')}`);
      }
    }

    if (conventions.length > 0) {
      lines.push('- **工程约束与避坑**:');
      for (const c of conventions) {
        lines.push(`  - ${c.slice(0, 160)}`);
      }
    }

    let blueprintMarkdown = lines.join('\n');
    if (blueprintMarkdown.length > MAX_BLUEPRINT_CHARS) {
      blueprintMarkdown = `${blueprintMarkdown.slice(0, MAX_BLUEPRINT_CHARS - 3).trimEnd()}...`;
    }

    const record: ProjectBlueprintRecord = {
      workspacePath: normalizedRoot,
      techStack,
      packageManager,
      scripts,
      moduleMap,
      conventions,
      blueprintMarkdown,
      sourceFingerprint,
      updatedAt: Date.now(),
    };

    return this.repo.upsertProjectBlueprint(record);
  }
}

/**
 * 格式化项目蓝图为 Prompt 注入段落（Worker 侧使用紧凑模式控制在 ~700 字符内）
 */
export function formatBlueprintPromptBlock(
  bp: ProjectBlueprintRecord,
  compactForWorker = false
): string {
  if (!compactForWorker) {
    return `[项目架构蓝图 (Project Blueprint)]\n${bp.blueprintMarkdown}`;
  }

  const lines: string[] = [];
  lines.push(
    `技术栈: ${bp.packageManager}${bp.techStack.length > 0 ? ` (${bp.techStack.slice(0, 8).join(', ')})` : ''}`
  );
  const verifyKeys = ['typecheck', 'build', 'test', 'lint'];
  const cmds = verifyKeys
    .filter((k) => Boolean(bp.scripts[k]))
    .map((k) => `${bp.packageManager === 'pnpm' ? 'pnpm' : 'npm run'} ${k}`);
  if (cmds.length > 0) {
    lines.push(`校验命令: ${cmds.join(' | ')}`);
  }
  if (bp.conventions.length > 0) {
    lines.push(`工程红线: ${bp.conventions.slice(0, 3).map((c) => c.slice(0, 100)).join('；')}`);
  }
  const text = lines.join('\n').slice(0, MAX_WORKER_BLUEPRINT_CHARS);
  return `[项目架构蓝图 (精简)]\n${text}`;
}
