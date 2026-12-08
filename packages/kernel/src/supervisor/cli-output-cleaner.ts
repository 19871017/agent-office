/**
 * 统一多 CLI / 多模型输出协议解析与净化引擎
 * 覆盖：OpenCode (--format json + 文本兜底)、Codex CLI (-o + 段落提取)、Claude Code、Aider、以及 API 思考模型
 */

export interface OpenCodeTokenDelta {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface OpenCodeFeedResult {
  /** 写入右侧实时终端的可读文本（若无可展示增量则为空串） */
  terminalText: string;
  /** 可实时流式推送到群聊回答区的新增纯文本增量 */
  assistantDelta?: string;
  /** 工具调用后进入新一轮正文回复时为 true，通知上层清空前一轮中间旁白 */
  resetAssistant?: boolean;
  /** 本步骤结算时汇报的真实 Token 用量（若有） */
  tokens?: OpenCodeTokenDelta;
}

/** 剥离 ANSI OSC / CSI 控制符并统一换行为 LF */
export function stripAnsiAndControl(raw: string): string {
  return (raw || '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

/** 剥离思考模型输出中的 <think> / <thinking> / <thought> 标签块（含未闭合尾部截断） */
export function stripModelThinkingTags(text: string): string {
  if (!text) return '';
  let cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '');

  // 若流式输出在思考标签未闭合前被截断，剥离末尾残留的未闭合思考段落
  cleaned = cleaned.replace(/<(?:think|thinking|thought)>[\s\S]*$/gi, '');
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

const ENGLISH_REASONING_LEAD_RE =
  /^(?:The user\s+(?:is asking|wants|asked|referred|mentioned|has)|Looking at\s+|Let me\s+|I\s+(?:need to|should|will|'ll|am going to|can\b|just need|don't need)|We\s+need to\s+|First,\s+let me|Okay,\s+|Now\s+let me)/i;

/**
 * 保守剥离模型在中文正式回答前泄露的英文自言自语思考前导段（例如 `The user is asking... Let me give...这条消息是...`）。
 * 仅当文本以明显英文推理起手且后续包含足够长（>= 15 汉字）的中文正式回答时才剥离，绝不误伤纯英文回答或正常混排。
 */
export function stripLeadingReasoningPreamble(text: string): string {
  const cleaned = stripModelThinkingTags(text);
  if (!cleaned) return '';

  const totalCjk = (cleaned.match(/[\u4e00-\u9fa5]/g) || []).length;
  if (totalCjk < 15) return cleaned;

  const leadingTrimmed = cleaned.trimStart();
  if (!ENGLISH_REASONING_LEAD_RE.test(leadingTrimmed)) {
    return cleaned;
  }

  // 1. 优先按换行寻找第一行非思考、且以中文或中文 Markdown 起头的正式回答起点
  const lines = leadingTrimmed.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const lineTrim = lines[i].trim();
    if (!lineTrim) continue;
    const startsWithChineseBody =
      /^(?:[\u4e00-\u9fa5]|#{1,6}\s+[\u4e00-\u9fa5*]|\*\*[\u4e00-\u9fa5]|[-*]\s+(?:\*\*)?[\u4e00-\u9fa5]|\d+[.)]\s+(?:\*\*)?[\u4e00-\u9fa5])/.test(
        lineTrim
      );
    if (startsWithChineseBody) {
      const rest = lines.slice(i).join('\n').trim();
      const restCjk = (rest.match(/[\u4e00-\u9fa5]/g) || []).length;
      if (restCjk >= 15) {
        return rest;
      }
    }
  }

  // 2. 兼容同段粘连场景：如 `I don't need to do any file operations here - this is just an explanation question.这条消息是...`
  const inlineTransitionRe =
    /(?:[.!?])\s*(?=(?:[\u4e00-\u9fa5]|#{1,6}\s*[\u4e00-\u9fa5*]|\*\*[\u4e00-\u9fa5]))/g;
  let match: RegExpExecArray | null;
  while ((match = inlineTransitionRe.exec(leadingTrimmed)) !== null) {
    const candidateStart = match.index + match[0].length;
    const prefix = leadingTrimmed.slice(0, candidateStart);
    const doubleQuotes = (prefix.match(/"/g) || []).length;
    if (doubleQuotes % 2 === 1) continue;
    if (/「[^」]*$/.test(prefix) || /（[^）]*$/.test(prefix)) continue;

    const rest = leadingTrimmed.slice(candidateStart).trim();
    const restCjk = (rest.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (restCjk >= 15) {
      return rest;
    }
  }

  return cleaned;
}

const THINK_OPEN_TAGS = ['<think>', '<thinking>', '<thought>'];
const THINK_OPEN_RE = /<(?:think|thinking|thought)>/i;
const THINK_CLOSE_RE = /<\/(?:think|thinking|thought)>/i;

/**
 * 流式思考标签实时剥离器：
 * - 支持跨 chunk 截断的 <think> / <thinking> / <thought> 标签
 * - 思考块内的字符全部吞掉不泄露到群聊流式回复，正文增量实时吐出
 */
export class StreamingThinkingFilter {
  private buffer = '';
  private inThinking = false;

  feed(chunk: string): string {
    if (!chunk) return '';
    this.buffer += chunk;
    const out: string[] = [];

    while (this.buffer.length > 0) {
      if (this.inThinking) {
        const closeMatch = THINK_CLOSE_RE.exec(this.buffer);
        if (closeMatch) {
          this.buffer = this.buffer.slice(closeMatch.index + closeMatch[0].length);
          this.inThinking = false;
          continue;
        }
        // 保留尾部可能半截闭合标签（</thinking> 最长 11 字符）
        if (this.buffer.length > 12) {
          this.buffer = this.buffer.slice(-12);
        }
        break;
      }

      const openMatch = THINK_OPEN_RE.exec(this.buffer);
      if (openMatch) {
        if (openMatch.index > 0) {
          out.push(this.buffer.slice(0, openMatch.index));
        }
        this.buffer = this.buffer.slice(openMatch.index + openMatch[0].length);
        this.inThinking = true;
        continue;
      }

      const lastLt = this.buffer.lastIndexOf('<');
      if (lastLt >= 0 && this.buffer.length - lastLt < 11) {
        const tail = this.buffer.slice(lastLt).toLowerCase();
        if (THINK_OPEN_TAGS.some((tag) => tag.startsWith(tail))) {
          if (lastLt > 0) {
            out.push(this.buffer.slice(0, lastLt));
            this.buffer = this.buffer.slice(lastLt);
          }
          break;
        }
      }

      out.push(this.buffer);
      this.buffer = '';
    }

    return out.join('');
  }

  flush(): string {
    const rest = this.inThinking ? '' : this.buffer;
    this.buffer = '';
    this.inThinking = false;
    return rest;
  }
}

/** 过滤内核固定头行、诊断前缀及提示词回显块 */
function filterCommonNoiseLines(cleanText: string): string {
  const lines = cleanText.split('\n');
  const filtered: string[] = [];
  let skippingEchoedPrompt = false;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (skippingEchoedPrompt) {
      if (/^>\s+[\w.-]+\s+·\s+/.test(trimmed) || /^-{8,}$/.test(trimmed)) {
        skippingEchoedPrompt = false;
      }
      continue;
    }

    if (
      trimmed.startsWith('$ ') &&
      /(?:opencode\s+run|codex\b|claude\b|aider\b|agy\b|antigravity\b|grok\b)/.test(trimmed) &&
      trimmed.includes('[推理模式:')
    ) {
      skippingEchoedPrompt = true;
      continue;
    }

    if (
      trimmed.startsWith('[AgentOffice]') ||
      trimmed.startsWith('[AgentFlagship]') ||
      trimmed.startsWith('[成本路由]') ||
      trimmed.startsWith('[思考调度]') ||
      trimmed.startsWith('[API 推理]') ||
      trimmed.startsWith('[模型自适应切换]') ||
      trimmed.startsWith('[路由自动降级]') ||
      trimmed.startsWith('[claude-code:') ||
      trimmed.startsWith('[进程退出 code=') ||
      trimmed.startsWith('[超时保护]') ||
      trimmed.startsWith('[工具]') ||
      trimmed.startsWith('工作目录:') ||
      trimmed.startsWith('尝试轮次:') ||
      trimmed.startsWith('$ ') ||
      /^>\s+[\w.-]+\s+·\s+[\w./:-]+$/.test(trimmed) ||
      /^(?:workdir|model|provider|approval|sandbox|reasoning effort|reasoning summaries|session id|tokens used):?/i.test(
        trimmed
      ) ||
      /^OpenAI Codex v\d/i.test(trimmed) ||
      /^-{8,}$/.test(trimmed)
    ) {
      continue;
    }

    filtered.push(line);
  }

  while (
    filtered.length > 0 &&
    /^\d{1,3}(?:,\d{3})+$/.test(filtered[filtered.length - 1].trim())
  ) {
    filtered.pop();
  }

  return filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function clampResponseLength(text: string, maxChars: number, keepTail = false): string {
  const normalized = text.replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) return '';
  if (normalized.length <= maxChars) return normalized;
  if (keepTail) {
    return `…\n${normalized.slice(-maxChars).trimStart()}`;
  }
  let sliced = normalized.slice(0, maxChars).trimEnd();
  const fenceCount = (sliced.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) {
    sliced += '\n```';
  }
  return `${sliced}\n\n…（内容过长，完整输出请查看右侧实时终端）`;
}

/**
 * OpenCode CLI (--format json) NDJSON 流式增量解析器：
 * - 将工具调用与思考事件留在终端进度，仅把最终 text 回答沉淀为 assistantOutput
 */
export class OpenCodeJsonStreamParser {
  private lineBuffer = '';
  private currentStepTexts: string[] = [];
  private lastStepRawText = '';
  private latestNonEmptyText = '';
  private finalStepText = '';
  private sawJsonEvent = false;
  private aggInputTokens = 0;
  private aggOutputTokens = 0;
  private aggTotalTokens = 0;
  private hasTokenStats = false;
  private readonly thinkingFilter = new StreamingThinkingFilter();

  feed(rawChunk: string): OpenCodeFeedResult {
    const cleanChunk = stripAnsiAndControl(rawChunk);
    this.lineBuffer += cleanChunk;
    const lines = this.lineBuffer.split('\n');
    this.lineBuffer = lines.pop() ?? '';

    const terminalParts: string[] = [];
    const deltaParts: string[] = [];
    let latestTokens: OpenCodeTokenDelta | undefined;

    for (const rawLine of lines) {
      const res = this.processLine(rawLine);
      if (res.terminalText) terminalParts.push(res.terminalText);
      if (res.assistantDelta) deltaParts.push(res.assistantDelta);
      if (res.tokens) latestTokens = res.tokens;
    }

    const assistantDelta = deltaParts.join('');
    return {
      terminalText: terminalParts.join(''),
      ...(assistantDelta ? { assistantDelta } : {}),
      ...(latestTokens ? { tokens: latestTokens } : {}),
    };
  }

  flush(): OpenCodeFeedResult {
    const tail = this.lineBuffer;
    this.lineBuffer = '';
    const res = tail.trim() ? this.processLine(tail) : { terminalText: '' };
    const flushedDelta = this.thinkingFilter.flush();
    const combinedDelta = `${res.assistantDelta ?? ''}${flushedDelta}`;
    return {
      terminalText: res.terminalText,
      ...(combinedDelta ? { assistantDelta: combinedDelta } : {}),
      ...(res.tokens ? { tokens: res.tokens } : {}),
    };
  }

  hasStructuredEvents(): boolean {
    return this.sawJsonEvent;
  }

  getFinalAssistantText(): string {
    const raw = (this.finalStepText || this.latestNonEmptyText || '').trim();
    return stripModelThinkingTags(raw);
  }

  getAggregatedTokens(): OpenCodeTokenDelta | undefined {
    if (!this.hasTokenStats) return undefined;
    return {
      inputTokens: this.aggInputTokens,
      outputTokens: this.aggOutputTokens,
      totalTokens:
        this.aggTotalTokens > 0
          ? this.aggTotalTokens
          : this.aggInputTokens + this.aggOutputTokens,
    };
  }

  private processLine(rawLine: string): OpenCodeFeedResult {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return { terminalText: '' };
    }

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const evt = JSON.parse(trimmed) as {
          type?: unknown;
          text?: unknown;
          delta?: unknown;
          content?: unknown;
          part?: {
            type?: unknown;
            text?: unknown;
            delta?: unknown;
            content?: unknown;
            tool?: unknown;
            name?: unknown;
            state?: { title?: unknown; input?: unknown };
            tokens?: { input?: unknown; output?: unknown; total?: unknown };
          };
        };

        if (typeof evt.type === 'string') {
          this.sawJsonEvent = true;
          const evtType = evt.type.toLowerCase();

          if (evtType === 'step_start' || evtType === 'step-start') {
            this.currentStepTexts = [];
            this.lastStepRawText = '';
            return { terminalText: '' };
          }

          if (evtType === 'text') {
            const explicitDelta =
              typeof evt.part?.delta === 'string'
                ? evt.part.delta
                : typeof evt.delta === 'string'
                  ? evt.delta
                  : undefined;
            const fullText =
              typeof evt.part?.text === 'string'
                ? evt.part.text
                : typeof evt.text === 'string'
                  ? evt.text
                  : typeof evt.part?.content === 'string'
                    ? evt.part.content
                    : typeof evt.content === 'string'
                      ? evt.content
                      : '';

            let rawDelta = '';
            if (explicitDelta !== undefined) {
              rawDelta = explicitDelta;
              this.lastStepRawText += explicitDelta;
              const clean = stripModelThinkingTags(this.lastStepRawText);
              if (clean) {
                this.currentStepTexts = [clean];
                this.latestNonEmptyText = clean;
              }
            } else if (fullText) {
              if (this.lastStepRawText && fullText.startsWith(this.lastStepRawText)) {
                rawDelta = fullText.slice(this.lastStepRawText.length);
              } else {
                rawDelta = this.currentStepTexts.length > 0 ? `\n\n${fullText}` : fullText;
              }
              this.lastStepRawText = fullText;
              const cleanFull = stripModelThinkingTags(fullText);
              if (cleanFull) {
                this.currentStepTexts.push(cleanFull);
                this.latestNonEmptyText = this.currentStepTexts.join('\n\n').trim();
              }
            }

            if (rawDelta) {
              const filteredDelta = this.thinkingFilter.feed(rawDelta);
              const termChunk =
                explicitDelta !== undefined
                  ? rawDelta.replace(/\n/g, '\r\n')
                  : `${rawDelta.replace(/\n/g, '\r\n')}\r\n`;
              return {
                terminalText: termChunk,
                ...(filteredDelta ? { assistantDelta: filteredDelta } : {}),
              };
            }
            return { terminalText: '' };
          }

          if (evtType === 'tool_use' || evtType === 'tool' || evtType === 'tool-use') {
            const toolName =
              typeof evt.part?.tool === 'string'
                ? evt.part.tool
                : typeof evt.part?.name === 'string'
                  ? evt.part.name
                  : 'tool';
            const title =
              typeof evt.part?.state?.title === 'string' && evt.part.state.title.trim()
                ? ` · ${evt.part.state.title.trim()}`
                : '';
            return {
              terminalText: `\x1b[90m[工具] ${toolName}${title}\x1b[0m\r\n`,
            };
          }

          if (evtType === 'reasoning' || evtType === 'thinking') {
            const thought =
              typeof evt.part?.delta === 'string'
                ? evt.part.delta
                : typeof evt.delta === 'string'
                  ? evt.delta
                  : typeof evt.part?.text === 'string'
                    ? evt.part.text
                    : typeof evt.text === 'string'
                      ? evt.text
                      : '';
            if (thought.trim()) {
              return {
                terminalText: `\x1b[90m${thought.replace(/\n/g, '\r\n')}\x1b[0m\r\n`,
              };
            }
            return { terminalText: '' };
          }

          if (evtType === 'step_finish' || evtType === 'step-finish') {
            if (this.currentStepTexts.length > 0) {
              this.finalStepText = this.currentStepTexts.join('\n\n').trim();
              this.latestNonEmptyText = this.finalStepText;
            }
            const t = evt.part?.tokens;
            const tokens: OpenCodeTokenDelta | undefined =
              t &&
              (typeof t.input === 'number' ||
                typeof t.output === 'number' ||
                typeof t.total === 'number')
                ? {
                    ...(typeof t.input === 'number' ? { inputTokens: t.input } : {}),
                    ...(typeof t.output === 'number' ? { outputTokens: t.output } : {}),
                    ...(typeof t.total === 'number' ? { totalTokens: t.total } : {}),
                  }
                : undefined;
            if (tokens) {
              this.hasTokenStats = true;
              this.aggInputTokens += tokens.inputTokens ?? 0;
              this.aggOutputTokens += tokens.outputTokens ?? 0;
              this.aggTotalTokens +=
                tokens.totalTokens ?? (tokens.inputTokens ?? 0) + (tokens.outputTokens ?? 0);
            }
            return { terminalText: '', ...(tokens ? { tokens } : {}) };
          }

          if (evtType === 'error') {
            const errText =
              typeof evt.part?.text === 'string'
                ? evt.part.text
                : typeof evt.text === 'string'
                  ? evt.text
                  : trimmed;
            return { terminalText: `\x1b[31m${errText}\x1b[0m\r\n` };
          }

          return { terminalText: '' };
        }
      } catch {
        // 非合法 JSON 行按普通文本透传
      }
    }

    return { terminalText: `${rawLine}\r\n` };
  }
}

/** 一次性解析 OpenCode `--format json` 完整输出并附带累计 Token 统计 */
export function parseOpenCodeJsonWithTokens(raw: string): {
  text: string | null;
  tokens?: OpenCodeTokenDelta;
} {
  const parser = new OpenCodeJsonStreamParser();
  parser.feed(raw);
  parser.flush();
  if (!parser.hasStructuredEvents()) return { text: null };
  const text = parser.getFinalAssistantText();
  return {
    text: text || null,
    tokens: parser.getAggregatedTokens(),
  };
}

/** 一次性解析 OpenCode `--format json` 完整输出 */
export function parseOpenCodeJsonOutput(raw: string): string | null {
  return parseOpenCodeJsonWithTokens(raw).text;
}

/**
 * Claude Code CLI (`--output-format stream-json --verbose --include-partial-messages`) 真流式解析器
 */
export class ClaudeStreamJsonParser {
  private lineBuffer = '';
  private sawJsonEvent = false;
  private sawDeltaInTurn = false;
  private sawThinkingInTurn = false;
  private inToolUseBlock = false;
  private assistantAccum = '';
  private currentTurnText = '';
  private pendingTurnReset = false;
  private resultText = '';
  private aggInputTokens = 0;
  private aggOutputTokens = 0;
  private hasTokenStats = false;
  private readonly thinkingFilter = new StreamingThinkingFilter();

  feed(rawChunk: string): OpenCodeFeedResult {
    const cleanChunk = stripAnsiAndControl(rawChunk);
    this.lineBuffer += cleanChunk;
    const lines = this.lineBuffer.split('\n');
    this.lineBuffer = lines.pop() ?? '';

    const terminalParts: string[] = [];
    const deltaParts: string[] = [];
    let resetAssistant = false;
    let latestTokens: OpenCodeTokenDelta | undefined;

    for (const rawLine of lines) {
      const res = this.processLine(rawLine);
      if (res.terminalText) terminalParts.push(res.terminalText);
      if (res.resetAssistant) {
        deltaParts.length = 0;
        resetAssistant = true;
      }
      if (res.assistantDelta) deltaParts.push(res.assistantDelta);
      if (res.tokens) latestTokens = res.tokens;
    }

    const assistantDelta = deltaParts.join('');
    return {
      terminalText: terminalParts.join(''),
      ...(resetAssistant ? { resetAssistant: true } : {}),
      ...(assistantDelta ? { assistantDelta } : {}),
      ...(latestTokens ? { tokens: latestTokens } : {}),
    };
  }

  flush(): OpenCodeFeedResult {
    const tail = this.lineBuffer;
    this.lineBuffer = '';
    const res = tail.trim() ? this.processLine(tail) : { terminalText: '' };
    const flushedDelta = this.thinkingFilter.flush();
    let resetAssistant = Boolean(res.resetAssistant);
    if (flushedDelta) {
      if (this.pendingTurnReset && flushedDelta.trim()) {
        this.currentTurnText = '';
        this.pendingTurnReset = false;
        resetAssistant = true;
      }
      this.currentTurnText += flushedDelta;
      this.assistantAccum += flushedDelta;
    }
    const combinedDelta = `${res.assistantDelta ?? ''}${flushedDelta}`;
    return {
      terminalText: res.terminalText,
      ...(resetAssistant ? { resetAssistant: true } : {}),
      ...(combinedDelta ? { assistantDelta: combinedDelta } : {}),
      ...(res.tokens ? { tokens: res.tokens } : {}),
    };
  }

  hasStructuredEvents(): boolean {
    return this.sawJsonEvent;
  }

  getFinalAssistantText(): string {
    return stripLeadingReasoningPreamble(
      (this.resultText || this.currentTurnText || this.assistantAccum || '').trim()
    );
  }

  getAggregatedTokens(): OpenCodeTokenDelta | undefined {
    if (!this.hasTokenStats) return undefined;
    return {
      inputTokens: this.aggInputTokens,
      outputTokens: this.aggOutputTokens,
      totalTokens: this.aggInputTokens + this.aggOutputTokens,
    };
  }

  private recordUsage(rawUsage: unknown): OpenCodeTokenDelta | undefined {
    if (!rawUsage || typeof rawUsage !== 'object') return undefined;
    const u = rawUsage as {
      input_tokens?: unknown;
      output_tokens?: unknown;
      cache_read_input_tokens?: unknown;
      cache_creation_input_tokens?: unknown;
    };
    const inTok =
      (typeof u.input_tokens === 'number' ? u.input_tokens : 0) +
      (typeof u.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : 0) +
      (typeof u.cache_creation_input_tokens === 'number' ? u.cache_creation_input_tokens : 0);
    const outTok = typeof u.output_tokens === 'number' ? u.output_tokens : 0;
    if (inTok <= 0 && outTok <= 0) return undefined;

    this.hasTokenStats = true;
    this.aggInputTokens = Math.max(this.aggInputTokens, inTok);
    this.aggOutputTokens = Math.max(this.aggOutputTokens, outTok);
    return {
      inputTokens: this.aggInputTokens,
      outputTokens: this.aggOutputTokens,
      totalTokens: this.aggInputTokens + this.aggOutputTokens,
    };
  }

  private processLine(rawLine: string): OpenCodeFeedResult {
    const trimmed = rawLine.trim();
    if (!trimmed) return { terminalText: '' };

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const evt = JSON.parse(trimmed) as {
          type?: unknown;
          event?: {
            type?: unknown;
            content_block?: { type?: unknown; name?: unknown };
            delta?: { type?: unknown; text?: unknown; thinking?: unknown };
            message?: { usage?: unknown };
            usage?: unknown;
          };
          message?: {
            content?: Array<{ type?: unknown; text?: unknown; thinking?: unknown; name?: unknown }>;
            usage?: unknown;
          };
          result?: unknown;
          is_error?: unknown;
          usage?: unknown;
        };

        if (typeof evt.type === 'string') {
          this.sawJsonEvent = true;
          const evtType = evt.type.toLowerCase();

          if (evtType === 'stream_event' && evt.event && typeof evt.event.type === 'string') {
            const se = evt.event;
            const seType = evt.event.type.toLowerCase();

            if (seType === 'message_start') {
              const tokens = this.recordUsage(se.message?.usage);
              return { terminalText: '', ...(tokens ? { tokens } : {}) };
            }

            if (seType === 'content_block_start') {
              if (se.content_block?.type === 'tool_use') {
                this.inToolUseBlock = true;
                if (this.currentTurnText.trim() || this.assistantAccum.trim()) {
                  this.pendingTurnReset = true;
                }
                const toolName =
                  typeof se.content_block.name === 'string' ? se.content_block.name : 'tool';
                return { terminalText: `\r\n\x1b[90m[工具] ${toolName}\x1b[0m\r\n` };
              }
              return { terminalText: '' };
            }

            if (seType === 'content_block_delta' && se.delta) {
              if (se.delta.type === 'text_delta' && typeof se.delta.text === 'string') {
                const rawDelta = se.delta.text;
                this.sawDeltaInTurn = true;
                const filtered = this.thinkingFilter.feed(rawDelta);
                let resetAssistant = false;
                if (filtered) {
                  if (this.pendingTurnReset && filtered.trim()) {
                    this.currentTurnText = '';
                    this.pendingTurnReset = false;
                    resetAssistant = true;
                  }
                  this.currentTurnText += filtered;
                  this.assistantAccum += filtered;
                }
                return {
                  terminalText: rawDelta.replace(/\n/g, '\r\n'),
                  ...(resetAssistant ? { resetAssistant: true } : {}),
                  ...(filtered ? { assistantDelta: filtered } : {}),
                };
              }
              if (se.delta.type === 'thinking_delta' && typeof se.delta.thinking === 'string') {
                this.sawThinkingInTurn = true;
                return {
                  terminalText: `\x1b[90m${se.delta.thinking.replace(/\n/g, '\r\n')}\x1b[0m`,
                };
              }
              return { terminalText: '' };
            }

            if (seType === 'content_block_stop') {
              if (this.inToolUseBlock) {
                this.inToolUseBlock = false;
                return { terminalText: '' };
              }
              return { terminalText: '' };
            }

            if (seType === 'message_delta') {
              const tokens = this.recordUsage(se.usage);
              return { terminalText: '', ...(tokens ? { tokens } : {}) };
            }

            return { terminalText: '' };
          }

          if (evtType === 'assistant') {
            const tokens = this.recordUsage(evt.message?.usage);
            const blocks = Array.isArray(evt.message?.content) ? evt.message.content : [];
            const termParts: string[] = [];
            const deltaParts: string[] = [];
            let resetAssistant = false;

            if (!this.sawDeltaInTurn) {
              for (const b of blocks) {
                if (b?.type === 'thinking' && !this.sawThinkingInTurn && typeof b.thinking === 'string' && b.thinking.trim()) {
                  termParts.push(`\x1b[90m${b.thinking.replace(/\n/g, '\r\n')}\x1b[0m\r\n`);
                } else if (b?.type === 'tool_use') {
                  if (this.currentTurnText.trim() || this.assistantAccum.trim()) {
                    this.pendingTurnReset = true;
                  }
                  const name = typeof b.name === 'string' ? b.name : 'tool';
                  termParts.push(`\x1b[90m[工具] ${name}\x1b[0m\r\n`);
                } else if (b?.type === 'text' && typeof b.text === 'string' && b.text) {
                  const needsReset = this.pendingTurnReset && Boolean(b.text.trim());
                  if (needsReset) {
                    this.currentTurnText = '';
                    this.pendingTurnReset = false;
                    deltaParts.length = 0;
                    resetAssistant = true;
                  }
                  const prefix = this.currentTurnText.length > 0 ? '\n\n' : '';
                  const chunk = `${prefix}${b.text}`;
                  const filtered = this.thinkingFilter.feed(chunk);
                  if (filtered) {
                    this.currentTurnText += filtered;
                    this.assistantAccum += filtered;
                    deltaParts.push(filtered);
                  }
                  termParts.push(`${b.text.replace(/\n/g, '\r\n')}\r\n`);
                }
              }
            } else {
              // 已通过 stream_event 吐出本段流式正文，补一个换行收尾并重置本轮标志
              termParts.push('\r\n');
            }

            this.sawDeltaInTurn = false;
            this.sawThinkingInTurn = false;
            const deltaJoined = deltaParts.join('');
            return {
              terminalText: termParts.join(''),
              ...(resetAssistant ? { resetAssistant: true } : {}),
              ...(deltaJoined ? { assistantDelta: deltaJoined } : {}),
              ...(tokens ? { tokens } : {}),
            };
          }

          if (evtType === 'result') {
            const tokens = this.recordUsage(evt.usage);
            const finalStr = typeof evt.result === 'string' ? evt.result.trim() : '';
            if (finalStr) {
              this.resultText = finalStr;
            }
            let assistantDelta: string | undefined;
            let terminalText = '';
            if (!this.assistantAccum.trim() && finalStr) {
              const filtered = stripModelThinkingTags(finalStr);
              if (filtered) {
                this.assistantAccum = filtered;
                assistantDelta = filtered;
                terminalText = `${filtered.replace(/\n/g, '\r\n')}\r\n`;
              }
            }
            if (evt.is_error && finalStr && !terminalText) {
              terminalText = `\x1b[31m${finalStr}\x1b[0m\r\n`;
            }
            return {
              terminalText,
              ...(assistantDelta ? { assistantDelta } : {}),
              ...(tokens ? { tokens } : {}),
            };
          }

          return { terminalText: '' };
        }
      } catch {
        // 非合法 JSON 行透传
      }
    }

    return { terminalText: `${rawLine}\r\n` };
  }
}

/**
 * 通用 NDJSON / 纯文本兼容流式解析器（适配 Antigravity CLI `agy` 与 Grok CLI `grok`）
 */
export class GenericStreamJsonParser {
  private lineBuffer = '';
  private sawJsonEvent = false;
  private sawDeltaInTurn = false;
  private assistantAccum = '';
  private currentTurnText = '';
  private pendingTurnReset = false;
  private resultText = '';
  private aggInputTokens = 0;
  private aggOutputTokens = 0;
  private aggTotalTokens = 0;
  private hasTokenStats = false;
  private readonly thinkingFilter = new StreamingThinkingFilter();

  feed(rawChunk: string): OpenCodeFeedResult {
    const cleanChunk = stripAnsiAndControl(rawChunk);
    this.lineBuffer += cleanChunk;
    const lines = this.lineBuffer.split('\n');
    this.lineBuffer = lines.pop() ?? '';

    const terminalParts: string[] = [];
    const deltaParts: string[] = [];
    let resetAssistant = false;
    let latestTokens: OpenCodeTokenDelta | undefined;

    for (const rawLine of lines) {
      const res = this.processLine(rawLine);
      if (res.terminalText) terminalParts.push(res.terminalText);
      if (res.resetAssistant) {
        deltaParts.length = 0;
        resetAssistant = true;
      }
      if (res.assistantDelta) deltaParts.push(res.assistantDelta);
      if (res.tokens) latestTokens = res.tokens;
    }

    const assistantDelta = deltaParts.join('');
    return {
      terminalText: terminalParts.join(''),
      ...(resetAssistant ? { resetAssistant: true } : {}),
      ...(assistantDelta ? { assistantDelta } : {}),
      ...(latestTokens ? { tokens: latestTokens } : {}),
    };
  }

  flush(): OpenCodeFeedResult {
    const tail = this.lineBuffer;
    this.lineBuffer = '';
    const res = tail.trim() ? this.processLine(tail) : { terminalText: '' };
    const flushedDelta = this.thinkingFilter.flush();
    let resetAssistant = Boolean(res.resetAssistant);
    if (flushedDelta) {
      if (this.pendingTurnReset && flushedDelta.trim()) {
        this.currentTurnText = '';
        this.pendingTurnReset = false;
        resetAssistant = true;
      }
      this.currentTurnText += flushedDelta;
      this.assistantAccum += flushedDelta;
    }
    const combinedDelta = `${res.assistantDelta ?? ''}${flushedDelta}`;
    return {
      terminalText: res.terminalText,
      ...(resetAssistant ? { resetAssistant: true } : {}),
      ...(combinedDelta ? { assistantDelta: combinedDelta } : {}),
      ...(res.tokens ? { tokens: res.tokens } : {}),
    };
  }

  hasStructuredEvents(): boolean {
    return this.sawJsonEvent;
  }

  getFinalAssistantText(): string {
    return stripLeadingReasoningPreamble(
      (this.resultText || this.currentTurnText || this.assistantAccum || '').trim()
    );
  }

  getAggregatedTokens(): OpenCodeTokenDelta | undefined {
    if (!this.hasTokenStats) return undefined;
    return {
      inputTokens: this.aggInputTokens,
      outputTokens: this.aggOutputTokens,
      totalTokens:
        this.aggTotalTokens > 0
          ? this.aggTotalTokens
          : this.aggInputTokens + this.aggOutputTokens,
    };
  }

  private recordUsage(rawUsage: unknown): OpenCodeTokenDelta | undefined {
    if (!rawUsage || typeof rawUsage !== 'object') return undefined;
    const u = rawUsage as {
      input_tokens?: unknown;
      output_tokens?: unknown;
      prompt_tokens?: unknown;
      completion_tokens?: unknown;
      total_tokens?: unknown;
      cache_read_input_tokens?: unknown;
      cache_read_tokens?: unknown;
      cache_creation_input_tokens?: unknown;
    };
    const inBase =
      typeof u.input_tokens === 'number'
        ? u.input_tokens
        : typeof u.prompt_tokens === 'number'
          ? u.prompt_tokens
          : 0;
    const inCache =
      (typeof u.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : 0) +
      (typeof u.cache_read_tokens === 'number' ? u.cache_read_tokens : 0) +
      (typeof u.cache_creation_input_tokens === 'number' ? u.cache_creation_input_tokens : 0);
    const inTok = inBase + inCache;
    const outTok =
      typeof u.output_tokens === 'number'
        ? u.output_tokens
        : typeof u.completion_tokens === 'number'
          ? u.completion_tokens
          : 0;
    const totalTok = typeof u.total_tokens === 'number' ? u.total_tokens : inTok + outTok;
    if (inTok <= 0 && outTok <= 0 && totalTok <= 0) return undefined;

    this.hasTokenStats = true;
    this.aggInputTokens = Math.max(this.aggInputTokens, inTok);
    this.aggOutputTokens = Math.max(this.aggOutputTokens, outTok);
    this.aggTotalTokens = Math.max(this.aggTotalTokens, totalTok);
    return {
      inputTokens: this.aggInputTokens,
      outputTokens: this.aggOutputTokens,
      totalTokens: this.aggTotalTokens,
    };
  }

  private appendAssistantChunk(rawDelta: string): {
    terminalText: string;
    assistantDelta?: string;
    resetAssistant?: boolean;
  } {
    const filtered = this.thinkingFilter.feed(rawDelta);
    let resetAssistant = false;
    if (filtered) {
      if (this.pendingTurnReset && filtered.trim()) {
        this.currentTurnText = '';
        this.pendingTurnReset = false;
        resetAssistant = true;
      }
      this.currentTurnText += filtered;
      this.assistantAccum += filtered;
    }
    return {
      terminalText: rawDelta.replace(/\n/g, '\r\n'),
      ...(resetAssistant ? { resetAssistant: true } : {}),
      ...(filtered ? { assistantDelta: filtered } : {}),
    };
  }

  private extractTextFromContent(rawContent: unknown): string {
    if (typeof rawContent === 'string') return rawContent;
    if (!Array.isArray(rawContent)) return '';
    const out: string[] = [];
    for (const block of rawContent) {
      if (typeof block === 'string') {
        out.push(block);
      } else if (block && typeof block === 'object') {
        const b = block as { type?: unknown; text?: unknown; content?: unknown };
        if (b.type === 'text' && typeof b.text === 'string') {
          out.push(b.text);
        } else if (typeof b.content === 'string') {
          out.push(b.content);
        }
      }
    }
    return out.join('');
  }

  private processLine(rawLine: string): OpenCodeFeedResult {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return this.sawJsonEvent ? { terminalText: '' } : { terminalText: '\r\n' };
    }

    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const evt = JSON.parse(trimmed) as {
          type?: unknown;
          name?: unknown;
          tool?: unknown;
          data?: unknown;
          text?: unknown;
          content?: unknown;
          result?: unknown;
          delta?: unknown;
          is_error?: unknown;
          usage?: unknown;
          step_update?: {
            state?: unknown;
            step_type?: unknown;
            text_delta?: unknown;
            thinking_delta?: unknown;
            tool_name?: unknown;
            usage?: unknown;
          };
          event?:
            | string
            | {
                type?: unknown;
                delta?: { type?: unknown; text?: unknown; thinking?: unknown };
                message?: { usage?: unknown };
                usage?: unknown;
              };
          message?: {
            role?: unknown;
            content?: unknown;
            usage?: unknown;
          };
        };

        this.sawJsonEvent = true;
        const evtType = typeof evt.type === 'string' ? evt.type.toLowerCase() : '';
        const topEventName = typeof evt.event === 'string' ? evt.event.toLowerCase() : '';
        const nestedEvent =
          evt.event && typeof evt.event === 'object' ? evt.event : undefined;
        const resultObj =
          evt.result && typeof evt.result === 'object'
            ? (evt.result as { response?: unknown; status?: unknown; error?: unknown; usage?: unknown })
            : undefined;
        const topTokens = this.recordUsage(
          evt.usage ??
            evt.step_update?.usage ??
            resultObj?.usage ??
            evt.message?.usage ??
            nestedEvent?.usage ??
            nestedEvent?.message?.usage
        );

        // 0. Antigravity CLI (`agy --output-format stream-json`) 原生事件格式
        if (topEventName === 'init') {
          return { terminalText: '' };
        }
        if (topEventName === 'step_update' && evt.step_update) {
          const su = evt.step_update;
          const stepType = typeof su.step_type === 'string' ? su.step_type.toLowerCase() : '';
          if (typeof su.thinking_delta === 'string' && su.thinking_delta) {
            return {
              terminalText: `\x1b[90m${su.thinking_delta.replace(/\n/g, '\r\n')}\x1b[0m`,
              ...(topTokens ? { tokens: topTokens } : {}),
            };
          }
          if (typeof su.text_delta === 'string' && su.text_delta) {
            this.sawDeltaInTurn = true;
            const appended = this.appendAssistantChunk(su.text_delta);
            return { ...appended, ...(topTokens ? { tokens: topTokens } : {}) };
          }
          if (
            (stepType.includes('tool') || stepType.includes('command')) &&
            su.state === 'ACTIVE' &&
            typeof su.tool_name === 'string' &&
            su.tool_name
          ) {
            if (this.currentTurnText.trim() || this.assistantAccum.trim()) {
              this.pendingTurnReset = true;
            }
            return {
              terminalText: `\r\n\x1b[90m[工具] ${su.tool_name}\x1b[0m\r\n`,
              ...(topTokens ? { tokens: topTokens } : {}),
            };
          }
          return { terminalText: '', ...(topTokens ? { tokens: topTokens } : {}) };
        }
        if (topEventName === 'result' && resultObj) {
          this.sawDeltaInTurn = false;
          const respStr = typeof resultObj.response === 'string' ? resultObj.response.trim() : '';
          if (respStr) {
            this.resultText = respStr;
          }
          if (!this.assistantAccum.trim() && respStr) {
            const filtered = stripModelThinkingTags(respStr);
            if (filtered) {
              this.assistantAccum = filtered;
              return {
                terminalText: `${filtered.replace(/\n/g, '\r\n')}\r\n`,
                assistantDelta: filtered,
                ...(topTokens ? { tokens: topTokens } : {}),
              };
            }
          }
          return {
            terminalText: this.assistantAccum.trim() ? '\r\n' : '',
            ...(topTokens ? { tokens: topTokens } : {}),
          };
        }

        // 1. Anthropic stream_event
        if (evtType === 'stream_event' && nestedEvent) {
          const se = nestedEvent;
          const seType = typeof se.type === 'string' ? se.type.toLowerCase() : '';
          if (seType === 'content_block_delta' && se.delta) {
            if (se.delta.type === 'text_delta' && typeof se.delta.text === 'string') {
              this.sawDeltaInTurn = true;
              const appended = this.appendAssistantChunk(se.delta.text);
              return { ...appended, ...(topTokens ? { tokens: topTokens } : {}) };
            }
            if (se.delta.type === 'thinking_delta' && typeof se.delta.thinking === 'string') {
              return {
                terminalText: `\x1b[90m${se.delta.thinking.replace(/\n/g, '\r\n')}\x1b[0m`,
                ...(topTokens ? { tokens: topTokens } : {}),
              };
            }
          }
          return { terminalText: '', ...(topTokens ? { tokens: topTokens } : {}) };
        }

        // 1b. Grok CLI (`grok --output-format streaming-json`) 元数据、思考与用量事件
        if (evtType === 'available_commands') {
          return { terminalText: '' };
        }
        if (evtType === 'thought' && typeof evt.data === 'string') {
          return {
            terminalText: evt.data ? `\x1b[90m${evt.data.replace(/\n/g, '\r\n')}\x1b[0m` : '',
            ...(topTokens ? { tokens: topTokens } : {}),
          };
        }
        if (evtType === 'usage' || evtType === 'end') {
          return {
            terminalText: evtType === 'end' && this.sawDeltaInTurn ? '\r\n' : '',
            ...(topTokens ? { tokens: topTokens } : {}),
          };
        }

        // 2. 顶层 delta（常见于 streaming-json 增量事件）
        if (evt.delta !== undefined) {
          const deltaStr =
            typeof evt.delta === 'string'
              ? evt.delta
              : evt.delta && typeof evt.delta === 'object'
                ? typeof (evt.delta as { text?: unknown }).text === 'string'
                  ? String((evt.delta as { text?: unknown }).text)
                  : typeof (evt.delta as { content?: unknown }).content === 'string'
                    ? String((evt.delta as { content?: unknown }).content)
                    : ''
                : '';
          if (deltaStr) {
            this.sawDeltaInTurn = true;
            const appended = this.appendAssistantChunk(deltaStr);
            return { ...appended, ...(topTokens ? { tokens: topTokens } : {}) };
          }
        }

        // 3. 工具调用提示
        if (evtType === 'tool_use' || evtType === 'tool_call') {
          if (this.currentTurnText.trim() || this.assistantAccum.trim()) {
            this.pendingTurnReset = true;
          }
          const toolName =
            typeof evt.name === 'string'
              ? evt.name
              : typeof evt.tool === 'string'
                ? evt.tool
                : 'tool';
          return {
            terminalText: `\r\n\x1b[90m[工具] ${toolName}\x1b[0m\r\n`,
            ...(topTokens ? { tokens: topTokens } : {}),
          };
        }

        // 4. 完整/增量消息片段 (text / message / assistant / content)
        if (
          evtType === 'text' ||
          evtType === 'message' ||
          evtType === 'assistant' ||
          evtType === 'content'
        ) {
          if (evtType === 'message' && evt.message?.role === 'user') {
            return { terminalText: '' };
          }
          // Grok `{"type":"text","data":"..."}` 为逐词/逐片增量文本流
          if (evtType === 'text' && typeof evt.data === 'string' && evt.data) {
            this.sawDeltaInTurn = true;
            const appended = this.appendAssistantChunk(evt.data);
            return { ...appended, ...(topTokens ? { tokens: topTokens } : {}) };
          }
          const body =
            (typeof evt.text === 'string' ? evt.text : '') ||
            this.extractTextFromContent(evt.content ?? evt.message?.content);
          if (this.sawDeltaInTurn) {
            this.sawDeltaInTurn = false;
            return { terminalText: '\r\n', ...(topTokens ? { tokens: topTokens } : {}) };
          }
          if (body) {
            const prefix =
              this.currentTurnText.length > 0 && !this.pendingTurnReset ? '\n\n' : '';
            const appended = this.appendAssistantChunk(`${prefix}${body}`);
            return {
              terminalText: `${appended.terminalText}\r\n`,
              ...(appended.resetAssistant ? { resetAssistant: true } : {}),
              ...(appended.assistantDelta ? { assistantDelta: appended.assistantDelta } : {}),
              ...(topTokens ? { tokens: topTokens } : {}),
            };
          }
          return { terminalText: '', ...(topTokens ? { tokens: topTokens } : {}) };
        }

        // 5. 最终结果汇总事件
        if (evtType === 'result' || evtType === 'done' || evtType === 'final') {
          this.sawDeltaInTurn = false;
          const finalStr = (
            (typeof evt.result === 'string' ? evt.result : '') ||
            (typeof evt.text === 'string' ? evt.text : '') ||
            this.extractTextFromContent(evt.content)
          ).trim();
          if (finalStr) {
            this.resultText = finalStr;
          }
          if (!this.assistantAccum.trim() && finalStr) {
            const filtered = stripModelThinkingTags(finalStr);
            if (filtered) {
              this.assistantAccum = filtered;
              return {
                terminalText: `${filtered.replace(/\n/g, '\r\n')}\r\n`,
                assistantDelta: filtered,
                ...(topTokens ? { tokens: topTokens } : {}),
              };
            }
          }
          if (evt.is_error && finalStr) {
            return {
              terminalText: `\x1b[31m${finalStr}\x1b[0m\r\n`,
              ...(topTokens ? { tokens: topTokens } : {}),
            };
          }
          return { terminalText: '', ...(topTokens ? { tokens: topTokens } : {}) };
        }

        return { terminalText: '', ...(topTokens ? { tokens: topTokens } : {}) };
      } catch {
        // 非合法 JSON 行按纯文本流透传
      }
    }

    if (
      this.sawJsonEvent ||
      trimmed.startsWith('[AgentOffice]') ||
      trimmed.startsWith('[AgentFlagship]') ||
      trimmed.startsWith('[思考调度]') ||
      trimmed.startsWith('[成本路由]') ||
      trimmed.startsWith('$ ') ||
      /^(?:warning|warn|info|error):\s+/i.test(trimmed) ||
      /^Fetching available models/i.test(trimmed)
    ) {
      return { terminalText: `${rawLine}\r\n` };
    }
    const appended = this.appendAssistantChunk(`${rawLine}\n`);
    return {
      terminalText: `${rawLine}\r\n`,
      ...(appended.resetAssistant ? { resetAssistant: true } : {}),
      ...(appended.assistantDelta ? { assistantDelta: appended.assistantDelta } : {}),
    };
  }
}

/**
 * Codex CLI 实时流式分段解析器：
 * - terminalText 原样透传全部终端输出到侧面终端
 * - 实时追踪段落状态，进入最终 `codex` 回答段后将正文增量实时推送到群聊
 */
export class CodexLiveStreamParser {
  private lineBuffer = '';
  private section: 'init' | 'user' | 'thinking' | 'exec' | 'codex' | 'tokens' = 'init';
  private startedAnswer = false;
  private assistantAccum = '';
  private readonly thinkingFilter = new StreamingThinkingFilter();

  feed(rawChunk: string): OpenCodeFeedResult {
    const cleanChunk = stripAnsiAndControl(rawChunk);
    this.lineBuffer += cleanChunk;
    const lines = this.lineBuffer.split('\n');
    this.lineBuffer = lines.pop() ?? '';

    const deltaParts: string[] = [];
    for (const rawLine of lines) {
      const delta = this.processLine(rawLine);
      if (delta) deltaParts.push(delta);
    }

    const assistantDelta = deltaParts.join('');
    return {
      terminalText: rawChunk,
      ...(assistantDelta ? { assistantDelta } : {}),
    };
  }

  flush(): OpenCodeFeedResult {
    const tail = this.lineBuffer;
    this.lineBuffer = '';
    const lineDelta = tail ? this.processLine(tail) : '';
    const flushed = this.thinkingFilter.flush();
    if (flushed) this.assistantAccum += flushed;
    const assistantDelta = `${lineDelta}${flushed}`;
    return {
      terminalText: '',
      ...(assistantDelta ? { assistantDelta } : {}),
    };
  }

  getFinalAssistantText(): string {
    return stripModelThinkingTags(this.assistantAccum.trim());
  }

  private processLine(rawLine: string): string {
    const trimmed = rawLine.trim();
    const lower = trimmed.toLowerCase();

    if (lower === 'user' || lower.startsWith('user [推理模式:')) {
      this.section = 'user';
      return '';
    }
    if (lower === 'thinking') {
      this.section = 'thinking';
      return '';
    }
    if (lower === 'exec') {
      this.section = 'exec';
      return '';
    }
    if (lower === 'codex') {
      this.section = 'codex';
      this.assistantAccum = '';
      this.startedAnswer = false;
      return '';
    }
    if (
      lower === 'tokens used' ||
      trimmed.startsWith('[进程退出 code=') ||
      trimmed.startsWith('[超时保护]') ||
      trimmed.startsWith('[AgentOffice 执行完成]')
    ) {
      this.section = 'tokens';
      return '';
    }

    if (this.section !== 'codex') {
      return '';
    }

    const lineText = rawLine.trimEnd();
    if (!this.startedAnswer && !lineText.trim()) {
      return '';
    }
    const piece = `${this.startedAnswer ? '\n' : ''}${lineText}`;
    this.startedAnswer = true;
    const filtered = this.thinkingFilter.feed(piece);
    if (filtered) {
      this.assistantAccum += filtered;
    }
    return filtered;
  }
}

/**
 * 从 Claude stream-json 日志中离线抽取最终纯回答
 */
export function extractClaudeStreamJsonOutput(raw: string): string | null {
  const parser = new ClaudeStreamJsonParser();
  parser.feed(raw);
  parser.flush();
  if (!parser.hasStructuredEvents()) return null;
  const text = parser.getFinalAssistantText();
  return text || null;
}

/**
 * 从 Codex CLI 原始终端输出中精准抽取最终回答段落
 */
export function extractCodexFinalSection(cleanText: string): string | null {
  const lines = cleanText.split('\n');
  const hasCodexMarkers =
    lines.some((l) => /^OpenAI Codex v\d/i.test(l.trim())) ||
    (lines.some((l) => l.trim().toLowerCase() === 'user') &&
      lines.some((l) => l.trim().toLowerCase() === 'codex'));
  if (!hasCodexMarkers) return null;

  let lastCodexIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().toLowerCase() === 'codex') {
      lastCodexIdx = i;
    }
  }
  if (lastCodexIdx === -1) return null;

  const answerLines: string[] = [];
  for (let i = lastCodexIdx + 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      trimmed.toLowerCase() === 'tokens used' ||
      trimmed.startsWith('[进程退出 code=') ||
      trimmed.startsWith('[超时保护]') ||
      trimmed.startsWith('[AgentOffice 执行完成]')
    ) {
      break;
    }
    answerLines.push(lines[i].trimEnd());
  }

  const result = stripModelThinkingTags(
    answerLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  );
  return result || null;
}

/**
 * 清洗历史/非 JSON 模式下的 OpenCode 终端输出：
 * 剥离 `## Objective / ## Work State` 上下文压缩转储与前置 shell 命令原始 stdout，只保留面向用户的总结正文
 */
export function extractOpenCodeTextFallback(cleanText: string): string | null {
  const rawLines = cleanText.split('\n');
  const isOpenCodeTextLog =
    rawLines.some((l) => /^>\s+[\w.-]+\s+·\s+[\w./:-]+/.test(l.trim())) ||
    rawLines.some((l) => l.trim().startsWith('[AgentOffice] 启动执行成员: OpenCode')) ||
    rawLines.some((l) => l.trim().startsWith('[AgentFlagship] 启动执行成员: OpenCode'));
  if (!isOpenCodeTextLog) return null;

  // 1. 先剔除内核头、提示词回显、OpenCode 模型标头及内部上下文压缩块 (## Objective .. ## Work State)
  const strippedLines: string[] = [];
  let skippingEchoedPrompt = false;
  let skippingCompactionBlock = false;
  let lastShellLineIdx = -1;

  for (const rawLine of rawLines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (skippingEchoedPrompt) {
      if (/^>\s+[\w.-]+\s+·\s+/.test(trimmed)) {
        skippingEchoedPrompt = false;
      }
      continue;
    }

    if (
      trimmed.startsWith('$ ') &&
      trimmed.includes('opencode') &&
      trimmed.includes('[推理模式:')
    ) {
      skippingEchoedPrompt = true;
      continue;
    }

    if (
      trimmed.startsWith('[AgentOffice]') ||
      trimmed.startsWith('[AgentFlagship]') ||
      trimmed.startsWith('[成本路由]') ||
      trimmed.startsWith('[思考调度]') ||
      trimmed.startsWith('[进程退出 code=') ||
      trimmed.startsWith('[超时保护]') ||
      trimmed.startsWith('工作目录:') ||
      trimmed.startsWith('尝试轮次:') ||
      /^>\s+[\w.-]+\s+·\s+[\w./:-]+$/.test(trimmed)
    ) {
      continue;
    }

    if (trimmed === '## Objective') {
      skippingCompactionBlock = true;
      continue;
    }

    if (skippingCompactionBlock) {
      // 压缩块一般由 ## Objective / ## Important Details / ## Work State / ### Completed / ### Active / ### Blocked 组成
      // 遇到新的 shell 命令 ($ )、或明确的非压缩中文/英文总起段时结束跳过
      if (trimmed.startsWith('$ ')) {
        skippingCompactionBlock = false;
      } else if (
        trimmed.length >= 20 &&
        !trimmed.startsWith('#') &&
        !trimmed.startsWith('-') &&
        !trimmed.startsWith('*') &&
        !/^(?:Ran |Investigating |Cannot |Repo |Working tree|No source)/i.test(trimmed)
      ) {
        skippingCompactionBlock = false;
      } else {
        continue;
      }
    }

    if (trimmed.startsWith('$ ')) {
      lastShellLineIdx = strippedLines.length;
    }
    strippedLines.push(line);
  }

  // 2. 若中间出现过 shell 命令 ($ ...)，仅关注最后一条 shell 命令之后的内容，剥离紧随其后的命令原始输出
  let candidateLines =
    lastShellLineIdx >= 0 ? strippedLines.slice(lastShellLineIdx + 1) : strippedLines;

  if (lastShellLineIdx >= 0) {
    // 跳过最后一条命令紧接着打印的原始终端回显（文件路径、ls 输出、git status、源码行等），定位模型真正开始回答的段落
    const isLikelyCommandOutputLine = (t: string): boolean => {
      if (!t) return true;
      if (
        /^(?:total\s+\d+|drwx|[-l]rwx|[0-9a-f]{7}\s+|commit\s+[0-9a-f]+|diff --git|index\s+[0-9a-f]+|@@\s|===|---|\+\+\+)/.test(
          t
        )
      ) {
        return true;
      }
      if (/^(?:\/[\w.\-\u4e00-\u9fa5]+){2,}/.test(t)) return true;
      if (/^(?:def |class |import |from |return |if |for |while |try:|except |const |let |function |export |\{|\}|\)|[A-Z_]{3,}\s*=)/.test(t)) {
        return true;
      }
      if (/^\s{4,}/.test(t)) return true;
      return false;
    };

    let answerStartIdx = -1;
    for (let i = 0; i < candidateLines.length; i++) {
      const t = candidateLines[i].trim();
      if (!t) continue;
      if (isLikelyCommandOutputLine(t)) continue;
      // 找到看起来像自然语言句子或 Markdown 标题/要点的起始行（且后续不全是源码）
      if (
        /^[\u4e00-\u9fa5]/.test(t) ||
        /^\*\*[\u4e00-\u9fa5A-Za-z]/.test(t) ||
        /^(?:I |The |All |No |Yes,|Done|Summary|Here|This |There |Found )/i.test(t)
      ) {
        answerStartIdx = i;
        break;
      }
    }

    if (answerStartIdx >= 0) {
      candidateLines = candidateLines.slice(answerStartIdx);
    } else {
      // 说明可能在源码 cat / 输出中途被截断或没有自然语言总结，过滤掉明显代码与列表噪音
      candidateLines = candidateLines.filter((l) => !isLikelyCommandOutputLine(l.trim()));
    }
  }

  const normalized = stripModelThinkingTags(
    candidateLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  );
  return normalized || null;
}

/**
 * 清洗 Aider CLI 输出（提前适配未安装 CLI）：
 * 剥离 `Aider v.../Main model:/Git repo:/Tokens: ... Cost:` 元数据与 `<<<<<<< SEARCH ... >>>>>>> REPLACE` 补丁块
 */
export function extractAiderResponse(cleanText: string): string | null {
  const lines = cleanText.split('\n');
  const hasAiderMarkers = lines.some((l) =>
    /^(?:Aider v\d|Main model:|Weak model:|Git repo:|Repo-map:|Tokens:\s*[\d,.]+.*Cost:)/i.test(
      l.trim()
    )
  );
  if (!hasAiderMarkers && !cleanText.includes('<<<<<<< SEARCH')) return null;

  const withoutDiffBlocks = cleanText.replace(
    /<<<<<<< SEARCH[\s\S]*?>>>>>>> REPLACE/g,
    ''
  );
  const kept: string[] = [];
  for (const rawLine of withoutDiffBlocks.split('\n')) {
    const trimmed = rawLine.trim();
    if (
      /^(?:Aider v\d|Main model:|Weak model:|Git repo:|Repo-map:|Added\s+.+\s+to the chat|Applied edit to|Commit\s+[0-9a-f]{7}|Tokens:\s*[\d,.]+.*Cost:|Use \/help|https:\/\/aider\.chat)/i.test(
        trimmed
      )
    ) {
      continue;
    }
    kept.push(rawLine.trimEnd());
  }

  const cleaned = filterCommonNoiseLines(kept.join('\n'));
  const normalized = stripModelThinkingTags(cleaned);
  return normalized || null;
}

/**
 * 统一从各类 Agent（API / Claude / Codex / OpenCode / Aider / 未来 CLI）提取纯净可读的模型回答
 */
export function extractUnifiedAgentResponse(params: {
  agentId?: string;
  rawLogs: string;
  assistantOutput?: string;
  maxChars?: number;
}): string {
  const maxChars = params.maxChars ?? 4000;

  // 1. 优先使用纯模型通道（API 流式文本、Codex -o 官方最终回答、OpenCode --format json 最终 text）
  const direct = stripLeadingReasoningPreamble(
    stripAnsiAndControl(params.assistantOutput ?? '')
  );
  if (direct) {
    return clampResponseLength(direct, maxChars, false);
  }

  const cleanLogs = stripAnsiAndControl(params.rawLogs);
  if (!cleanLogs.trim()) return '';

  // 2. 若日志本身包含 OpenCode NDJSON 事件流，优先按协议抽取最终回答
  const openCodeJson = parseOpenCodeJsonOutput(cleanLogs);
  if (openCodeJson) {
    return clampResponseLength(stripLeadingReasoningPreamble(openCodeJson), maxChars, false);
  }

  // 2b. 若日志包含 Claude stream-json 事件流，按协议抽取最终回答
  if (
    cleanLogs.includes('"type":"stream_event"') ||
    cleanLogs.includes('"type": "stream_event"') ||
    (cleanLogs.includes('"type":"assistant"') && cleanLogs.includes('"type":"result"'))
  ) {
    const claudeJson = extractClaudeStreamJsonOutput(cleanLogs);
    if (claudeJson) {
      return clampResponseLength(stripLeadingReasoningPreamble(claudeJson), maxChars, false);
    }
  }

  const agentLower = (params.agentId || '').toLowerCase();

  // 3. Codex CLI 段落精准抽取
  if (agentLower === 'codex' || cleanLogs.includes('OpenAI Codex v')) {
    const codexFinal = extractCodexFinalSection(cleanLogs);
    if (codexFinal) {
      return clampResponseLength(stripLeadingReasoningPreamble(codexFinal), maxChars, false);
    }
  }

  // 4. Aider CLI 专用抽取
  if (agentLower === 'aider' || cleanLogs.includes('<<<<<<< SEARCH')) {
    const aiderFinal = extractAiderResponse(cleanLogs);
    if (aiderFinal) {
      return clampResponseLength(stripLeadingReasoningPreamble(aiderFinal), maxChars, false);
    }
  }

  // 5. OpenCode 历史/文本日志专用抽取
  if (agentLower === 'opencode' || cleanLogs.includes('启动执行成员: OpenCode')) {
    const openCodeFallback = extractOpenCodeTextFallback(cleanLogs);
    if (openCodeFallback) {
      return clampResponseLength(
        stripLeadingReasoningPreamble(openCodeFallback),
        maxChars,
        false
      );
    }
  }

  // 6. 通用兜底清洗（适配 Claude Code、Gemini/Qwen CLI 及其他未知模型）
  const generic = stripLeadingReasoningPreamble(filterCommonNoiseLines(cleanLogs));
  return clampResponseLength(generic, maxChars, true);
}
