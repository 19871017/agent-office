import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ImportSkillRequest, SkillItem, UpsertSkillRequest } from '@agent-office/shared';
import { getAgentHubRootDir } from '../db/database.js';

interface ParsedFrontmatter {
  name?: string;
  description?: string;
  triggers?: string[];
  enabled?: boolean;
  body: string;
}

const DEFAULT_SKILLS: Array<{
  filename: string;
  name: string;
  description: string;
  triggers: string[];
  body: string;
}> = [
  {
    filename: 'architecture-spec.md',
    name: '架构规范',
    description: '用于需求分析、系统边界划分、接口契约对齐与多文件并发开发规划',
    triggers: ['架构', '设计', '规划', '方案', 'spec', 'api', '重构', '后端', '内核', '模块'],
    body: `# 架构规范 (Architecture Spec)

## 思考框架
1. **契约优先**：先锁定共享类型与接口 DTO，再拆分前后端子任务，严禁在子任务之间出现字段歧义。
2. **职责边界**：按照领域模块拆分任务（如数据持久层、路由网关、调度引擎、界面组件），避免多个子 Agent 同时修改同一个核心文件。
3. **安全与幂等**：所有状态变更需考虑异常回滚、路径边界校验与进程资源清理。

## 验收清单
- [ ] 类型检查（TypeScript strict）零报错
- [ ] 模块边界清晰，无循环依赖
- [ ] 核心路径具备错误处理与持久化恢复能力`,
  },
  {
    filename: 'ui-precision.md',
    name: '精密UI规范',
    description: '对标 Linear 与 Teenage Engineering 的极简碳黑工业美学与交互细节规范',
    triggers: ['ui', '前端', '界面', '页面', '样式', '组件', '3d', '2d', '布局', 'css', 'react'],
    body: `# 精密工业 UI 规范 (UI Precision)

## 视觉铁律
1. **色彩阶梯**：主背景 \`#09090B\`，表面 \`#111113\`，悬浮层 \`#18181B\`；严禁使用紫蓝渐变、发光阴影与 AI 味装饰。
2. **物理分割线**：统一使用 \`1px solid rgba(255, 255, 255, 0.08)\` 发丝线构建精密网格感。
3. **字体排版**：数字、百分比、耗时、代码变更统计强制使用等宽字体与 \`tabular-nums\`，防止动态刷新时布局抖动。

## 验收清单
- [ ] 无多余圆角厚重阴影与渐变色彩
- [ ] 交互状态信号灯严格克制（绿/琥珀/红/灰）
- [ ] 响应式与滚动容器不溢出`,
  },
  {
    filename: 'qa-verification.md',
    name: '质量验收规范',
    description: '用于单测编写、代码审查、Diff 核验与回归测试的质量保障框架',
    triggers: ['测试', '单测', '验收', 'qa', 'bug', '修复', 'review', '检查', 'lint', 'verify'],
    body: `# 质量审查与验收规范 (QA Verification)

## 审查流程
1. **变更范围核对**：检查 \`git diff\` 是否严格覆盖目标文件且未引入无关改动。
2. **边界与异常**：排查空值处理、异步竞态、超时保护、进程退出清理与权限校验。
3. **可验证输出**：优先运行项目 \`typecheck\` / \`test\` 脚本，并保留客观测试输出作为回执依据。

## 验收清单
- [ ] 所有目标文件改动符合执行规范
- [ ] 无遗留调试日志或类型逃逸 (\`any\`)
- [ ] 验证命令执行通过或给出明确诊断`,
  },
];

function computeSkillId(filename: string): string {
  return `skill_${createHash('sha1').update(filename).digest('hex').slice(0, 10)}`;
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(raw.trim()).replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '-');
  const withExt = base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
  return withExt === '.md' ? `skill-${Date.now()}.md` : withExt;
}

/**
 * 本地 Skill 技能库管理器 (~/.agenthub/skills/*.md)
 */
export class SkillManager {
  private readonly skillsDir: string;

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir ?? path.join(getAgentHubRootDir(), 'skills');
    this.ensureDefaultSkills();
  }

  getSkillsDir(): string {
    return this.skillsDir;
  }

  private ensureDefaultSkills(): void {
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }
    const existing = fs.readdirSync(this.skillsDir).filter((f) => f.endsWith('.md'));
    if (existing.length > 0) return;

    for (const item of DEFAULT_SKILLS) {
      const markdown = this.serializeSkillMarkdown({
        name: item.name,
        description: item.description,
        triggers: item.triggers,
        enabled: true,
        body: item.body,
      });
      fs.writeFileSync(path.join(this.skillsDir, item.filename), markdown, 'utf8');
    }
  }

  private parseFrontmatter(rawContent: string, fallbackName: string): ParsedFrontmatter {
    const normalized = rawContent.replace(/\r\n/g, '\n');
    const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

    if (!fmMatch) {
      const headingMatch = normalized.match(/^#\s+(.+)$/m);
      const name = headingMatch ? headingMatch[1].trim() : fallbackName;
      return {
        name,
        description: '',
        triggers: [],
        enabled: true,
        body: normalized,
      };
    }

    const yamlBlock = fmMatch[1];
    const body = fmMatch[2].trimStart();
    let name: string | undefined;
    let description = '';
    const triggers: string[] = [];
    let enabled = true;
    let readingTriggersList = false;

    for (const line of yamlBlock.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      if (readingTriggersList && trimmed.startsWith('- ')) {
        const val = trimmed.slice(2).trim().replace(/^['"]|['"]$/g, '');
        if (val) triggers.push(val);
        continue;
      }
      readingTriggersList = false;

      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const rawVal = trimmed.slice(colonIdx + 1).trim();

      if (key === 'name') {
        name = rawVal.replace(/^['"]|['"]$/g, '');
      } else if (key === 'description') {
        description = rawVal.replace(/^['"]|['"]$/g, '');
      } else if (key === 'enabled') {
        enabled = rawVal.toLowerCase() !== 'false';
      } else if (key === 'triggers') {
        if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
          const inner = rawVal.slice(1, -1);
          for (const item of inner.split(',')) {
            const clean = item.trim().replace(/^['"]|['"]$/g, '');
            if (clean) triggers.push(clean);
          }
        } else if (!rawVal) {
          readingTriggersList = true;
        } else {
          for (const item of rawVal.split(',')) {
            const clean = item.trim().replace(/^['"]|['"]$/g, '');
            if (clean) triggers.push(clean);
          }
        }
      }
    }

    if (!name) {
      const headingMatch = body.match(/^#\s+(.+)$/m);
      name = headingMatch ? headingMatch[1].trim() : fallbackName;
    }

    return { name, description, triggers, enabled, body };
  }

  private serializeSkillMarkdown(params: {
    name: string;
    description: string;
    triggers: string[];
    enabled: boolean;
    body: string;
  }): string {
    const cleanBody = params.body.replace(/^---\n[\s\S]*?\n---\n?/, '').trimStart();
    const triggerList = params.triggers.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ');
    return [
      '---',
      `name: "${params.name.replace(/"/g, '\\"')}"`,
      `description: "${params.description.replace(/"/g, '\\"')}"`,
      `triggers: [${triggerList}]`,
      `enabled: ${params.enabled ? 'true' : 'false'}`,
      '---',
      '',
      cleanBody,
      '',
    ].join('\n');
  }

  listSkills(): SkillItem[] {
    if (!fs.existsSync(this.skillsDir)) {
      return [];
    }
    const files = fs
      .readdirSync(this.skillsDir)
      .filter((f) => f.toLowerCase().endsWith('.md'))
      .sort();

    const items: SkillItem[] = [];
    for (const filename of files) {
      const fullPath = path.join(this.skillsDir, filename);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const raw = fs.readFileSync(fullPath, 'utf8');
        const fallbackName = path.basename(filename, '.md');
        const parsed = this.parseFrontmatter(raw, fallbackName);
        items.push({
          id: computeSkillId(filename),
          filename,
          name: parsed.name ?? fallbackName,
          description: parsed.description ?? '',
          triggers: parsed.triggers ?? [],
          content: raw,
          enabled: parsed.enabled ?? true,
          updatedAt: stat.mtimeMs,
        });
      } catch {
        // 忽略损坏的单文件
      }
    }
    return items;
  }

  getSkillById(skillId: string): SkillItem | null {
    return this.listSkills().find((s) => s.id === skillId) ?? null;
  }

  upsertSkill(req: UpsertSkillRequest): SkillItem {
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }

    const existing = req.id ? this.getSkillById(req.id) : null;
    const filename = existing
      ? existing.filename
      : sanitizeFilename(req.filename || req.name || `skill-${Date.now()}`);

    const parsedIncoming = this.parseFrontmatter(req.content, req.name);
    const mergedName = req.name.trim() || parsedIncoming.name || path.basename(filename, '.md');
    const mergedDesc = req.description !== undefined ? req.description : parsedIncoming.description ?? '';
    const mergedTriggers =
      req.triggers !== undefined
        ? req.triggers
        : parsedIncoming.triggers && parsedIncoming.triggers.length > 0
          ? parsedIncoming.triggers
          : existing?.triggers ?? [];
    const mergedEnabled = req.enabled !== undefined ? req.enabled : existing?.enabled ?? true;

    const fullMarkdown = this.serializeSkillMarkdown({
      name: mergedName,
      description: mergedDesc,
      triggers: mergedTriggers,
      enabled: mergedEnabled,
      body: parsedIncoming.body || req.content,
    });

    const targetPath = path.join(this.skillsDir, filename);
    fs.writeFileSync(targetPath, fullMarkdown, 'utf8');

    const saved = this.getSkillById(computeSkillId(filename));
    if (!saved) {
      throw new Error('Failed to load saved skill');
    }
    return saved;
  }

  importSkill(req: ImportSkillRequest): SkillItem {
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }
    const filename = sanitizeFilename(req.filename);
    const fallbackName = path.basename(filename, '.md');
    const parsed = this.parseFrontmatter(req.content, fallbackName);

    const fullMarkdown = this.serializeSkillMarkdown({
      name: parsed.name || fallbackName,
      description: parsed.description || `导入技能 (${filename})`,
      triggers: parsed.triggers ?? [],
      enabled: req.enabled ?? parsed.enabled ?? true,
      body: parsed.body || req.content,
    });

    fs.writeFileSync(path.join(this.skillsDir, filename), fullMarkdown, 'utf8');
    const saved = this.getSkillById(computeSkillId(filename));
    if (!saved) {
      throw new Error('Failed to load imported skill');
    }
    return saved;
  }

  deleteSkill(skillId: string): boolean {
    const target = this.getSkillById(skillId);
    if (!target) return false;
    const filePath = path.join(this.skillsDir, target.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }

  /**
   * 根据用户指令或显式 /skill:技能名 自动检索并加载最匹配的 SOP Skill
   */
  matchAndLoadSkill(taskDescription: string, explicitSkillName?: string): SkillItem | null {
    const skills = this.listSkills();
    if (skills.length === 0) return null;

    if (explicitSkillName) {
      const targetLower = explicitSkillName.trim().toLowerCase();
      const explicitMatch = skills.find(
        (s) =>
          s.name.toLowerCase() === targetLower ||
          s.filename.toLowerCase() === targetLower ||
          s.filename.replace(/\.md$/i, '').toLowerCase() === targetLower ||
          s.id.toLowerCase() === targetLower
      );
      if (explicitMatch) return explicitMatch;
    }

    const enabledSkills = skills.filter((s) => s.enabled);
    if (enabledSkills.length === 0) return null;

    const queryLower = taskDescription.toLowerCase();
    let bestSkill: SkillItem | null = null;
    let bestScore = 0;

    for (const skill of enabledSkills) {
      let score = 0;
      if (queryLower.includes(skill.name.toLowerCase())) {
        score += 5;
      }
      for (const trigger of skill.triggers) {
        if (trigger && queryLower.includes(trigger.toLowerCase())) {
          score += 3;
        }
      }
      if (skill.description) {
        for (const token of skill.description.toLowerCase().split(/[\s,，。、]+/)) {
          if (token.length >= 2 && queryLower.includes(token)) {
            score += 1;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestSkill = skill;
      }
    }

    // 无实际关键词命中且未显式指定 Skill 时返回 null，避免简单问答被强行挂载架构规范并抬高复杂度评分
    if (!bestSkill || bestScore < 2) {
      return null;
    }

    return bestSkill;
  }
}
