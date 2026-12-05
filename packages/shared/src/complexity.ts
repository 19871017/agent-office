/**
 * Agent 思考强度档位：low（快速响应）/ medium（均衡思考）/ high（深度思考）
 */
export type ThinkingLevel = 'low' | 'medium' | 'high';

/**
 * 用户可选思考调度模式：auto（自适应评估）或手动锁定档位
 */
export type ThinkingMode = 'auto' | ThinkingLevel;

/**
 * 需求复杂度评估与思考档位决策结果
 */
export interface ComplexityAssessment {
  mode: ThinkingMode;
  level: ThinkingLevel;
  score: number;
  label: string;
  shortLabel: string;
  reasons: string[];
}

/**
 * 思考档位视觉元信息与展示文案
 */
export interface ThinkingLevelMeta {
  level: ThinkingLevel;
  label: string;
  shortLabel: string;
  color: string;
  bgColor: string;
  borderColor: string;
  description: string;
}

const THINKING_LEVEL_META_MAP: Record<ThinkingLevel, ThinkingLevelMeta> = {
  low: {
    level: 'low',
    label: '快速响应',
    shortLabel: '快速',
    color: '#10B981',
    bgColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.28)',
    description: '轻量问答或单步小改，采用低推理开销快速输出',
  },
  medium: {
    level: 'medium',
    label: '均衡思考',
    shortLabel: '均衡',
    color: '#38BDF8',
    bgColor: 'rgba(56, 189, 248, 0.12)',
    borderColor: 'rgba(56, 189, 248, 0.28)',
    description: '常规工程开发与缺陷修复，兼顾响应速度与代码严谨度',
  },
  high: {
    level: 'high',
    label: '深度思考',
    shortLabel: '深度',
    color: '#A855F7',
    bgColor: 'rgba(168, 85, 247, 0.14)',
    borderColor: 'rgba(168, 85, 247, 0.34)',
    description: '高复杂度架构设计、跨模块重构、并发排查或大附件方案推演',
  },
};

const HIGH_COMPLEXITY_PATTERNS: RegExp[] = [
  /架构/g,
  /重构/g,
  /系统设计/g,
  /并发/g,
  /死锁/g,
  /竞态/g,
  /性能优化/g,
  /性能调优/g,
  /内存泄漏/g,
  /安全审计/g,
  /算法/g,
  /全栈/g,
  /数据库迁移/g,
  /状态机/g,
  /分布式/g,
  /多文件/g,
  /跨模块/g,
  /根因/g,
  /深度排查/g,
  /技术方案/g,
  /端到端/g,
  /深度思考/g,
  /高强度思考/g,
  /\be2e\b/gi,
  /\bspec\b/gi,
  /\bprd\b/gi,
  /\brfc\b/gi,
  /\barchitecture\b/gi,
  /\brefactor\b/gi,
  /\bconcurrency\b/gi,
  /\bdeadlock\b/gi,
  /\bmemory\s+leak\b/gi,
  /\bsecurity\s+audit\b/gi,
  /\balgorithm\b/gi,
  /\bmigration\b/gi,
  /\broot\s+cause\b/gi,
  /\boptimize\b/gi,
  /\bdistributed\b/gi,
  /\bstate\s+machine\b/gi,
];

const MEDIUM_COMPLEXITY_PATTERNS: RegExp[] = [
  /实现/g,
  /开发/g,
  /新增/g,
  /修复/g,
  /调试/g,
  /组件/g,
  /接口/g,
  /样式/g,
  /布局/g,
  /测试/g,
  /单元测试/g,
  /对接/g,
  /列表/g,
  /浮窗/g,
  /路由/g,
  /状态/g,
  /缓存/g,
  /脚本/g,
  /报错/g,
  /异常/g,
  /\bapi\b/gi,
  /\bbug\b/gi,
  /\bfix\b/gi,
  /\bimplement\b/gi,
  /\bfeature\b/gi,
  /\bcomponent\b/gi,
  /\btest\b/gi,
  /\bdebug\b/gi,
  /\bbuild\b/gi,
];

const MANUAL_SCORES: Record<ThinkingLevel, number> = {
  low: 15,
  medium: 45,
  high: 85,
};

/**
 * 获取思考强度档位对应的配色与展示元信息
 */
export function getThinkingLevelMeta(level: ThinkingLevel): ThinkingLevelMeta {
  return THINKING_LEVEL_META_MAP[level] ?? THINKING_LEVEL_META_MAP.medium;
}

function countMatchedPatterns(text: string, patterns: RegExp[]): number {
  let hits = 0;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * 提取文本中的潜在代码文件路径（用于前端实时预览与后端评估保持一致）
 */
export function countMentionedFilePaths(text: string): number {
  if (!text) return 0;
  const matches = text.match(
    /(?:packages|src|apps)\/[a-zA-Z0-9_.\-/]+\.[a-zA-Z0-9]+|[a-zA-Z0-9_.-]+\.(?:ts|tsx|js|jsx|py|go|rs|sql|json|md|yaml|yml)\b/gi
  );
  if (!matches) return 0;
  return new Set(matches.map((m) => m.toLowerCase())).size;
}

/**
 * 基于用户输入内容、附件、目标文件与 Skill 评估需求复杂度并确定思考强度档位
 */
export function assessTaskComplexity(input: {
  text: string;
  attachmentCount?: number;
  attachmentTotalBytes?: number;
  targetFilesCount?: number;
  skillName?: string;
  mode?: ThinkingMode;
}): ComplexityAssessment {
  const mode: ThinkingMode = input.mode ?? 'auto';
  if (mode === 'low' || mode === 'medium' || mode === 'high') {
    const meta = getThinkingLevelMeta(mode);
    return {
      mode,
      level: mode,
      score: MANUAL_SCORES[mode],
      label: meta.label,
      shortLabel: meta.shortLabel,
      reasons: [`已手动锁定为${meta.label}`],
    };
  }

  const rawText = (input.text || '').trim();
  const attachmentCount = Math.max(0, input.attachmentCount ?? 0);
  const attachmentTotalBytes = Math.max(0, input.attachmentTotalBytes ?? 0);
  const skillName = input.skillName?.trim();

  // 剥离 @Agent 与 /skill:xxx 指令前缀得到纯需求文本
  const cleaned = rawText
    .replace(/\/skill:[a-zA-Z0-9._\-\u4e00-\u9fa5]+/gi, ' ')
    .replace(/@[a-zA-Z0-9._\-\u4e00-\u9fa5]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const fileRefCount = Math.max(input.targetFilesCount ?? 0, countMentionedFilePaths(rawText));
  const highHits = countMatchedPatterns(cleaned || rawText, HIGH_COMPLEXITY_PATTERNS);
  const mediumHits = countMatchedPatterns(cleaned || rawText, MEDIUM_COMPLEXITY_PATTERNS);

  // 超简短问候或轻量查询直接走快速响应，避免杀鸡用牛刀
  if (
    cleaned.length <= 14 &&
    attachmentCount === 0 &&
    fileRefCount === 0 &&
    !skillName &&
    highHits === 0 &&
    mediumHits === 0
  ) {
    const lowMeta = getThinkingLevelMeta('low');
    return {
      mode: 'auto',
      level: 'low',
      score: 10,
      label: lowMeta.label,
      shortLabel: lowMeta.shortLabel,
      reasons: ['简短对话或轻量查询'],
    };
  }

  // 轻量问答或状态查询快速通道（如「为什么技能栏里看不到这个技能」「superpowers 为什么没出现」）
  const hasCodeFenceOrList =
    /```/.test(rawText) || /(?:^|\n)\s*(?:\d+[.、)]|[-*•])\s+/m.test(rawText);
  const isLightweightQuestion =
    /(?:为什么|为何|怎么回事|什么意思|看不到|没出现|没显示|在哪里|在哪|是什么|有没有|能不能|可以吗|[？?])$/.test(
      cleaned
    ) || /^(?:为什么|为何|请问|查一下|看看|帮我看下|解释一下|说明一下)/.test(cleaned);
  const hasExplicitBuildAction =
    /(?:实现|开发|新增|重构|修改|编写|创建|安装|改造|修复|解决|优化|搭建|接入|部署|迁移|设计)/.test(
      cleaned
    );
  if (
    cleaned.length <= 60 &&
    attachmentCount === 0 &&
    fileRefCount === 0 &&
    !skillName &&
    highHits === 0 &&
    !hasCodeFenceOrList &&
    isLightweightQuestion &&
    !hasExplicitBuildAction
  ) {
    const lowMeta = getThinkingLevelMeta('low');
    return {
      mode: 'auto',
      level: 'low',
      score: 14,
      label: lowMeta.label,
      shortLabel: lowMeta.shortLabel,
      reasons: ['轻量问答或状态查询，优先快速响应'],
    };
  }

  let score = 0;
  const reasons: string[] = [];

  // 1. 文本长度分
  if (cleaned.length >= 260) {
    score += 26;
    reasons.push('长篇复杂需求描述');
  } else if (cleaned.length >= 120) {
    score += 18;
    reasons.push('中等篇幅需求说明');
  } else if (cleaned.length >= 45) {
    score += 10;
  } else if (cleaned.length >= 18) {
    score += 4;
  }

  // 2. 高复杂度关键词分
  if (highHits >= 3) {
    score += 52;
    reasons.push(`命中 ${highHits} 类架构/深度排障关键词`);
  } else if (highHits === 2) {
    score += 42;
    reasons.push('涉及架构设计、重构或深层问题排查');
  } else if (highHits === 1) {
    score += 28;
    reasons.push('包含高阶系统设计或复杂排障诉求');
  }

  // 3. 中等复杂度工程关键词分
  if (mediumHits >= 2) {
    score += 24;
    reasons.push('多维度工程实现或联调诉求');
  } else if (mediumHits === 1) {
    score += 16;
    reasons.push('常规功能开发或缺陷修复');
  }

  // 4. 多步骤 / 结构化要求分
  const lineCount = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  const hasListMarkers = /(?:^|\n)\s*(?:\d+[.、)]|[-*•])\s+/m.test(rawText);
  const hasMultiStepConnectors = /(并且|同时|以及|另外|第一步|第二步|要求如下)/i.test(rawText);
  if (hasListMarkers || lineCount >= 3 || hasMultiStepConnectors) {
    score += 14;
    reasons.push('包含多步骤或分点约束条件');
  }

  // 5. 源码文件引用 / 代码块与异常堆栈特征
  if (fileRefCount >= 3) {
    score += 22;
    reasons.push(`涉及 ${fileRefCount} 个文件协同修改`);
  } else if (fileRefCount >= 1) {
    score += 12;
    reasons.push('明确指定源码或配置文件路径');
  }

  const hasCodeFenceOrStack =
    /```[\s\S]*```/.test(rawText) ||
    /(?:Error:|Exception:|Traceback|at\s+[^\s]+\s*\(.*:\d+:\d+\))/i.test(rawText);
  if (hasCodeFenceOrStack) {
    score += 18;
    reasons.push('附带代码片段或错误堆栈定位');
  }

  // 6. 多模态附件上下文分
  if (attachmentCount >= 2) {
    score += 26;
    reasons.push(`携带 ${attachmentCount} 份文档或截图上下文`);
  } else if (attachmentCount === 1) {
    score += 16;
    reasons.push('携带文档或视觉设计附件');
  }
  if (attachmentTotalBytes >= 50_000) {
    score += 8;
    reasons.push('包含较大体积参考文档');
  }

  // 7. 挂载 Skill SOP 约束
  if (skillName) {
    score += 12;
    reasons.push(`挂载技能 SOP (${skillName})`);
  }

  const clampedScore = Math.max(0, Math.min(100, score));
  const level: ThinkingLevel =
    clampedScore >= 64 ? 'high' : clampedScore >= 30 ? 'medium' : 'low';
  const meta = getThinkingLevelMeta(level);
  const uniqueReasons = Array.from(new Set(reasons)).slice(0, 3);

  return {
    mode: 'auto',
    level,
    score: clampedScore,
    label: meta.label,
    shortLabel: meta.shortLabel,
    reasons:
      uniqueReasons.length > 0
        ? uniqueReasons
        : [level === 'low' ? '轻量任务，优先快速响应' : `${meta.label}自动匹配`],
  };
}
