import type { FileDiffEntry } from '@agent-office/shared';

export interface WorktreeFileNode {
  name: string;
  path: string;
  type: 'dir' | 'file';
  children?: WorktreeFileNode[];
  diffEntry?: FileDiffEntry;
  isTarget?: boolean;
}

function sortTreeNodes(nodes: WorktreeFileNode[]): WorktreeFileNode[] {
  return [...nodes]
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .map((node) =>
      node.type === 'dir' && node.children
        ? { ...node, children: sortTreeNodes(node.children) }
        : node,
    );
}

/**
 * 将任务回执的变更文件列表与目标文件列表构造为可折叠层级代码树
 */
export function buildChangedFilesTree(
  files: FileDiffEntry[],
  targetFiles: string[] = [],
): WorktreeFileNode[] {
  const rootNodes: WorktreeFileNode[] = [];
  const diffByPath = new Map<string, FileDiffEntry>();
  const targetSet = new Set(targetFiles.map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '')));

  for (const f of files) {
    diffByPath.set(f.path.replace(/\\/g, '/').replace(/^\/+/, ''), f);
  }

  const allPaths = Array.from(new Set([...diffByPath.keys(), ...targetSet]));
  if (allPaths.length === 0) return [];

  const dirCache = new Map<string, WorktreeFileNode>();

  for (const fullPath of allPaths) {
    const segments = fullPath.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    let currentChildren = rootNodes;
    let prefix = '';

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const isLast = i === segments.length - 1;
      prefix = prefix ? `${prefix}/${seg}` : seg;

      if (isLast) {
        if (!currentChildren.some((n) => n.path === prefix && n.type === 'file')) {
          currentChildren.push({
            name: seg,
            path: prefix,
            type: 'file',
            diffEntry: diffByPath.get(fullPath),
            isTarget: targetSet.has(fullPath),
          });
        }
      } else {
        let dirNode = dirCache.get(prefix);
        if (!dirNode) {
          dirNode = {
            name: seg,
            path: prefix,
            type: 'dir',
            children: [],
          };
          dirCache.set(prefix, dirNode);
          currentChildren.push(dirNode);
        }
        if (!dirNode.children) dirNode.children = [];
        currentChildren = dirNode.children;
      }
    }
  }

  return sortTreeNodes(rootNodes);
}

/**
 * 将执行回执的 Diff 状态叠加到完整工作区目录树中
 */
export function mergeDiffIntoTree(
  nodes: WorktreeFileNode[],
  files: FileDiffEntry[],
  targetFiles: string[] = [],
): WorktreeFileNode[] {
  const diffByPath = new Map<string, FileDiffEntry>();
  const targetSet = new Set(targetFiles.map((p) => p.replace(/\\/g, '/').replace(/^\/+/, '')));
  for (const f of files) {
    diffByPath.set(f.path.replace(/\\/g, '/').replace(/^\/+/, ''), f);
  }

  const walk = (list: WorktreeFileNode[]): WorktreeFileNode[] =>
    list.map((node) => {
      if (node.type === 'dir') {
        return {
          ...node,
          children: node.children ? walk(node.children) : [],
        };
      }
      const norm = node.path.replace(/\\/g, '/').replace(/^\/+/, '');
      return {
        ...node,
        diffEntry: diffByPath.get(norm),
        isTarget: targetSet.has(norm),
      };
    });

  return walk(nodes);
}

/**
 * 检查某个目录节点下是否包含被修改的文件（用于高亮标记文件夹）
 */
export function directoryHasChanges(node: WorktreeFileNode): boolean {
  if (node.type === 'file') return Boolean(node.diffEntry || node.isTarget);
  return Boolean(node.children?.some((child) => directoryHasChanges(child)));
}
