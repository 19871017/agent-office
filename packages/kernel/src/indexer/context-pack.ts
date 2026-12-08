import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  ContextPackRecord,
  KernelRepository,
  RepoSymbolRecord,
} from '../db/repository.js';
import { estimateTokenCount } from '../scanner/model-quota-tracker.js';
import type { RepoIndexer } from './repo-indexer.js';

const DEFAULT_CONTEXT_PACK_MAX_CHARS = 3800;

function normalizeRelList(paths: string[], knownFilesSet?: Set<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const norm = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm || seen.has(norm)) continue;
    if (knownFilesSet && knownFilesSet.size > 0 && !knownFilesSet.has(norm)) {
      // 允许后缀匹配（例如用户只写了文件 basename 或子路径）
      const suffixMatches = Array.from(knownFilesSet).filter(
        (k) => k === norm || k.endsWith(`/${norm}`)
      );
      if (suffixMatches.length === 1) {
        if (!seen.has(suffixMatches[0])) {
          seen.add(suffixMatches[0]);
          out.push(suffixMatches[0]);
        }
        continue;
      }
      if (!knownFilesSet.has(norm)) {
        seen.add(norm);
        out.push(norm);
        continue;
      }
    }
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function extractFilePathsFromText(text: string, knownFilesSet: Set<string>): string[] {
  if (!text || knownFilesSet.size === 0) return [];
  const candidates =
    text.match(/(?:\.\/)?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java)/g) ??
    [];
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const norm = cand.replace(/^\.\//, '');
    if (knownFilesSet.has(norm) && !seen.has(norm)) {
      seen.add(norm);
      matched.push(norm);
    } else if (!norm.includes('/')) {
      const byBasename = Array.from(knownFilesSet).filter((f) => f.endsWith(`/${norm}`));
      if (byBasename.length === 1 && !seen.has(byBasename[0])) {
        seen.add(byBasename[0]);
        matched.push(byBasename[0]);
      }
    }
  }
  return matched;
}

/**
 * 精准任务上下文包构建器：为子 Agent 提供目标符号骨架、1-Hop 接口契约、下游影响面与并行禁改边界
 */
export class ContextPackBuilder {
  constructor(
    private readonly repo: KernelRepository,
    private readonly repoIndexer: RepoIndexer
  ) {}

  async buildAndPersistContextPack(input: {
    sessionId: string;
    threadId?: string;
    workspacePath: string;
    taskTitle: string;
    executionSpec: string;
    targetFiles: string[];
    siblingTargetFiles?: string[];
    maxChars?: number;
  }): Promise<{ record: ContextPackRecord; text: string }> {
    const normalizedRoot = path.resolve(input.workspacePath);
    await this.repoIndexer.ensureFreshIndex(normalizedRoot);

    const maxChars = Math.max(800, Math.min(12_000, Math.floor(input.maxChars ?? DEFAULT_CONTEXT_PACK_MAX_CHARS)));
    const allRepoFiles = this.repo.listRepoFiles(normalizedRoot);
    const knownFilesSet = new Set(allRepoFiles.map((f) => f.relPath));

    // 1. 收敛目标文件集合
    let resolvedTargets = normalizeRelList(input.targetFiles ?? [], knownFilesSet);
    if (resolvedTargets.length === 0) {
      resolvedTargets = extractFilePathsFromText(
        `${input.taskTitle}\n${input.executionSpec}`,
        knownFilesSet
      );
    }
    if (resolvedTargets.length === 0 && input.taskTitle.trim()) {
      const tokens = Array.from(
        new Set(
          `${input.taskTitle} ${input.executionSpec.slice(0, 200)}`
            .match(/[A-Za-z_][A-Za-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g) ?? []
        )
      ).slice(0, 4);
      const fileHits = new Set<string>();
      for (const tok of tokens) {
        const syms = await this.repoIndexer.findSymbol(normalizedRoot, { query: tok, limit: 5 });
        for (const s of syms) {
          fileHits.add(s.relPath);
          if (fileHits.size >= 3) break;
        }
        if (fileHits.size >= 3) break;
      }
      resolvedTargets = Array.from(fileHits).slice(0, 3);
    }

    const targetSet = new Set(resolvedTargets);
    const forbiddenFiles = normalizeRelList(input.siblingTargetFiles ?? [], knownFilesSet).filter(
      (f) => !targetSet.has(f)
    );

    const indexedTargets = resolvedTargets.filter((f) => knownFilesSet.has(f));
    const targetSymbols = this.repo.listRepoSymbolsByFiles(normalizedRoot, indexedTargets);
    const symbolsByTarget = new Map<string, RepoSymbolRecord[]>();
    for (const sym of targetSymbols) {
      const arr = symbolsByTarget.get(sym.relPath) ?? [];
      arr.push(sym);
      symbolsByTarget.set(sym.relPath, arr);
    }

    // 2. 1-Hop 上游依赖接口契约（最多 6 个上游依赖文件，仅导出签名）
    const outgoingEdges = this.repo.listRepoEdgesFromFiles(normalizedRoot, indexedTargets);
    const depImportsMap = new Map<string, Set<string>>();
    for (const edge of outgoingEdges) {
      if (!edge.resolvedRelPath || targetSet.has(edge.resolvedRelPath)) continue;
      const names = depImportsMap.get(edge.resolvedRelPath) ?? new Set<string>();
      for (const n of edge.importedNames) names.add(n);
      depImportsMap.set(edge.resolvedRelPath, names);
    }
    const dependencyFiles = Array.from(depImportsMap.keys()).slice(0, 6);
    const depSymbols = this.repo.listRepoSymbolsByFiles(normalizedRoot, dependencyFiles);
    const depSymbolsByFile = new Map<string, RepoSymbolRecord[]>();
    for (const sym of depSymbols) {
      if (!sym.exported) continue;
      const arr = depSymbolsByFile.get(sym.relPath) ?? [];
      arr.push(sym);
      depSymbolsByFile.set(sym.relPath, arr);
    }

    // 3. 1-Hop 下游调用方影响面（最多 8 个直接引用目标文件的下游文件）
    const incomingEdges = this.repo.listRepoEdgesToFiles(normalizedRoot, indexedTargets);
    const callerMap = new Map<string, Set<string>>();
    for (const edge of incomingEdges) {
      if (targetSet.has(edge.sourceRelPath)) continue;
      const imported = callerMap.get(edge.sourceRelPath) ?? new Set<string>();
      for (const n of edge.importedNames) imported.add(n);
      callerMap.set(edge.sourceRelPath, imported);
    }
    const downstreamCallers = Array.from(callerMap.entries()).slice(0, 8);

    // 4. 分段拼装并均衡分配预算，确保目标骨架、1-Hop 上游契约、1-Hop 下游影响面与并行禁改边界四块共存
    let targetSection = '';
    if (resolvedTargets.length > 0) {
      const targetLines: string[] = [
        `[任务精准上下文包 (Context Pack · ${resolvedTargets.length} 目标文件)]`,
      ];
      for (const tf of resolvedTargets.slice(0, 6)) {
        const syms = symbolsByTarget.get(tf) ?? [];
        const fileMeta = allRepoFiles.find((f) => f.relPath === tf);
        targetLines.push(
          `### ${tf}${fileMeta ? ` (${fileMeta.lineCount}L)` : ''}`
        );
        if (syms.length > 0) {
          for (const s of syms.slice(0, 10)) {
            const sig = s.signature.length > 110 ? `${s.signature.slice(0, 107)}...` : s.signature;
            targetLines.push(`  - L${s.startLine}-${s.endLine} ${sig}`);
          }
          if (syms.length > 10) {
            targetLines.push(`  - ... (+${syms.length - 10} 个符号，可用 read_symbol_body 按需查看)`);
          }
        } else {
          targetLines.push('  - （新文件或非 AST 索引文件）');
        }
      }
      targetSection = targetLines.join('\n');
    }

    let depSection = '';
    if (dependencyFiles.length > 0) {
      const depLines: string[] = ['### 1-Hop 上游依赖接口契约（仅导出签名，勿重复全量读入）'];
      for (const df of dependencyFiles.slice(0, 5)) {
        const usedNames = depImportsMap.get(df);
        const exported = depSymbolsByFile.get(df) ?? [];
        // 优先展示目标文件实际 import 的导出符号
        const prioritized =
          usedNames && usedNames.size > 0 && !usedNames.has('*')
            ? [
                ...exported.filter(
                  (s) => usedNames.has(s.name) || usedNames.has(s.qualifiedName.split('.')[0])
                ),
                ...exported.filter(
                  (s) => !usedNames.has(s.name) && !usedNames.has(s.qualifiedName.split('.')[0])
                ),
              ]
            : exported;
        const picked = prioritized.slice(0, 3);
        depLines.push(`- ${df}:`);
        if (picked.length > 0) {
          for (const s of picked) {
            const sig = s.signature.length > 100 ? `${s.signature.slice(0, 97)}...` : s.signature;
            depLines.push(`  · L${s.startLine} ${sig}`);
          }
          if (exported.length > picked.length) {
            depLines.push(`  · ... (+${exported.length - picked.length} 个导出符号)`);
          }
        } else {
          depLines.push(`  · (imported: ${Array.from(usedNames ?? []).join(', ') || 'side-effect'})`);
        }
      }
      depSection = depLines.join('\n');
    }

    let callerSection = '';
    if (downstreamCallers.length > 0) {
      const callerLines: string[] = ['### 1-Hop 下游调用方影响面（修改导出签名时需同步兼容）'];
      for (const [callerPath, names] of downstreamCallers.slice(0, 6)) {
        const list = Array.from(names).filter(Boolean).slice(0, 5);
        callerLines.push(`- ${callerPath}${list.length > 0 ? ` ← (${list.join(', ')})` : ''}`);
      }
      callerSection = callerLines.join('\n');
    }

    let forbiddenBlock = '';
    if (forbiddenFiles.length > 0) {
      const forbidLines: string[] = [
        '[并行防冲突禁改边界]',
        '以下文件正由同批次其他并行子 Agent 负责修改，请勿改动这些文件：',
        ...forbiddenFiles.slice(0, 12).map((f) => `- ${f}`),
      ];
      forbiddenBlock = forbidLines.join('\n');
    }

    // 预留下游调用方与禁改边界预算，确保四部分同时存在
    const reservedForTail =
      (callerSection ? Math.min(700, callerSection.length + 2) : 0) +
      (forbiddenBlock ? Math.min(700, forbiddenBlock.length + 2) : 0);
    const frontBudget = Math.max(400, maxChars - reservedForTail);

    const parts: string[] = [];
    let used = 0;
    const appendBounded = (sec: string, limit: number) => {
      if (!sec.trim()) return;
      const sep = parts.length > 0 ? 2 : 0;
      const avail = limit - used - sep;
      if (avail <= 80) return;
      if (sec.length <= avail) {
        parts.push(sec);
        used += sep + sec.length;
      } else {
        parts.push(`${sec.slice(0, avail - 3).trimEnd()}...`);
        used += sep + avail;
      }
    };

    if (targetSection) {
      const targetMax = depSection
        ? Math.min(targetSection.length, Math.floor(frontBudget * 0.52))
        : frontBudget;
      appendBounded(targetSection, used + targetMax + (parts.length > 0 ? 2 : 0));
    }
    if (depSection) {
      appendBounded(depSection, frontBudget);
    }
    if (callerSection) {
      appendBounded(
        callerSection,
        forbiddenBlock ? maxChars - Math.min(700, forbiddenBlock.length + 2) : maxChars
      );
    }
    if (forbiddenBlock) {
      appendBounded(forbiddenBlock, maxChars);
    }

    let text = parts.join('\n\n');
    if (text.length > maxChars) {
      text = `${text.slice(0, maxChars - 3).trimEnd()}...`;
    }

    const record: ContextPackRecord = {
      id: `pack_${randomUUID().slice(0, 12)}`,
      sessionId: input.sessionId,
      threadId: input.threadId ?? null,
      workspacePath: normalizedRoot,
      taskTitle: input.taskTitle,
      targetFiles: resolvedTargets,
      forbiddenFiles,
      dependencyFiles,
      packText: text,
      estimatedTokens: text ? estimateTokenCount(text) : 0,
      createdAt: Date.now(),
    };

    if (text) {
      this.repo.saveContextPack(record);
    }

    return { record, text };
  }
}
