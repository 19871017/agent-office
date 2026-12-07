import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type {
  ExecutionReceipt,
  ModelRouteDecision,
  PlanPayload,
  ProposedTask,
  SkillItem,
  ThinkingLevel,
  ThinkingMode,
  ThreadNode,
} from '@agent-office/shared';
import { getAgentHubRootDir } from '../db/database.js';

export interface MatchSkillToolInput {
  taskDescription: string;
  explicitSkillName?: string;
  workspacePath?: string;
}

export interface ProposePlanToolInput {
  sessionId: string;
  planMarkdown: string;
  proposedTasks: ProposedTask[];
  skillName?: string;
  prerequisiteSkills?: string[];
  thinkingLevel?: ThinkingLevel;
  thinkingMode?: ThinkingMode;
  complexityScore?: number;
  thinkingReason?: string;
  routingDecision?: ModelRouteDecision;
  workerRoutePreview?: ModelRouteDecision;
}

export interface DispatchWorkerToolInput {
  sessionId: string;
  agentId: string;
  taskTitle: string;
  executionSpec: string;
  targetFiles: string[];
}

export interface InspectVerifyToolInput {
  threadId: string;
}

export interface SearchHistoryToolInput {
  sessionId?: string;
  query: string;
  dateHint?: string;
  includeCrossSession?: boolean;
  limit?: number;
}

export interface ReadHistoryMessageToolInput {
  messageId: string;
  neighborRadius?: number;
}

/**
 * 统一工具调度器契约：同时供本地 MCP Server 与内核 Orchestrator 复用
 */
export interface SupervisorToolHandlers {
  matchAndLoadSkill: (input: MatchSkillToolInput) => Promise<SkillItem | null>;
  listPrerequisiteSkills?: (role?: 'supervisor' | 'worker', workspacePath?: string) => SkillItem[];
  proposeExecutionPlan: (input: ProposePlanToolInput) => Promise<PlanPayload>;
  dispatchWorker: (input: DispatchWorkerToolInput) => Promise<ThreadNode>;
  inspectAndVerify: (input: InspectVerifyToolInput) => Promise<ExecutionReceipt>;
  searchConversationHistory?: (input: SearchHistoryToolInput) => Promise<{
    total: number;
    results: Array<{
      messageId: string;
      sessionId: string;
      sessionTitle?: string;
      type: string;
      senderName?: string;
      timestamp: number;
      timeText: string;
      excerpt: string;
      fullLength: number;
    }>;
  }>;
  readHistoryMessage?: (input: ReadHistoryMessageToolInput) => Promise<{
    found: boolean;
    sessionTitle?: string;
    targetMessageId?: string;
    messages: Array<{
      messageId: string;
      type: string;
      senderName?: string;
      timestamp: number;
      timeText: string;
      content: string;
      isTarget: boolean;
    }>;
  }>;
}

const ProposedTaskSchema = z.object({
  id: z.string().optional(),
  agentId: z.string().describe('目标执行智能体 ID，如 claude / codex / opencode / aider / antigravity / grok / api_xxx'),
  agentName: z.string().optional().describe('智能体展示名称'),
  title: z.string().describe('子任务标题'),
  executionSpec: z.string().describe('详细执行规范与验收要求'),
  targetFiles: z.array(z.string()).default([]).describe('预期改动的文件路径列表'),
  estimatedOrder: z.number().optional(),
});

/**
 * AgentOffice 本地 MCP Server（仅向当前皇冠主控暴露指挥棒工具）
 */
export class AgentOfficeMcpServer {
  readonly mcp: McpServer;

  constructor(private readonly handlers: SupervisorToolHandlers) {
    this.mcp = new McpServer({
      name: 'agent-office-supervisor',
      version: '0.3.0',
    });
    this.registerCoreTools();
  }

  private registerCoreTools(): void {
    this.mcp.registerTool(
      'match_and_load_skill',
      {
        description:
          '检索 ~/.agenthub/skills/*.md 及当前工作区 .agenthub/skills/*.md 技能库，返回最匹配的 SOP 思考框架与生效中的前置技能。',
        inputSchema: {
          task_description: z.string().describe('用户原始任务描述或文档摘要'),
          explicit_skill_name: z.string().optional().describe('用户通过 /skill: 指定加载的技能名称'),
        },
      },
      async (args) => {
        const skill = await this.handlers.matchAndLoadSkill({
          taskDescription: args.task_description,
          explicitSkillName: args.explicit_skill_name,
        });
        const prerequisites = (this.handlers.listPrerequisiteSkills?.('supervisor') ?? []).map(
          (p) => ({
            id: p.id,
            name: p.name,
            scope: p.prerequisiteScope ?? 'both',
            content: p.content,
          })
        );
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                skill
                  ? {
                      matched: true,
                      id: skill.id,
                      name: skill.name,
                      description: skill.description,
                      content: skill.content,
                      prerequisites,
                    }
                  : {
                      matched: false,
                      prerequisites,
                    },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    this.mcp.registerTool(
      'propose_execution_plan',
      {
        description:
          '在方案确认模式下向指挥舱提交完善后的《技术执行方案书》与子任务拆解清单，等待用户确认拍板。',
        inputSchema: {
          session_id: z.string().describe('当前会话 ID'),
          plan_markdown: z.string().describe('完整 Markdown 技术执行方案书'),
          proposed_tasks: z.array(ProposedTaskSchema).describe('拆解后的拟派发子任务列表'),
          skill_name: z.string().optional().describe('挂载的 Skill 名称'),
        },
      },
      async (args) => {
        const normalizedTasks: ProposedTask[] = args.proposed_tasks.map((t, idx) => ({
          id: t.id || `task_${idx + 1}`,
          agentId: t.agentId,
          agentName: t.agentName,
          title: t.title,
          executionSpec: t.executionSpec,
          targetFiles: t.targetFiles,
          estimatedOrder: t.estimatedOrder ?? idx + 1,
        }));
        const plan = await this.handlers.proposeExecutionPlan({
          sessionId: args.session_id,
          planMarkdown: args.plan_markdown,
          proposedTasks: normalizedTasks,
          skillName: args.skill_name,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, planId: plan.planId, status: plan.status }),
            },
          ],
        };
      }
    );

    this.mcp.registerTool(
      'dispatch_worker',
      {
        description:
          '为子 Agent 分配独立工作区与 Git Worktree，以纯净无 MCP 模式启动并执行子任务。',
        inputSchema: {
          session_id: z.string().describe('当前会话 ID'),
          agent_id: z.string().describe('目标执行智能体 ID'),
          task_title: z.string().describe('子任务标题'),
          execution_spec: z.string().describe('详细执行规范'),
          target_files: z.array(z.string()).default([]).describe('目标改动文件路径清单'),
        },
      },
      async (args) => {
        const thread = await this.handlers.dispatchWorker({
          sessionId: args.session_id,
          agentId: args.agent_id,
          taskTitle: args.task_title,
          executionSpec: args.execution_spec,
          targetFiles: args.target_files,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: true,
                threadId: thread.id,
                status: thread.status,
                worktreePath: thread.worktreePath,
              }),
            },
          ],
        };
      }
    );

    this.mcp.registerTool(
      'inspect_and_verify',
      {
        description:
          '子 Agent 执行完成后抓取工作区 git diff 与校验输出；若未达标可触发最多 3 次自动返工，达标则生成验收回执。',
        inputSchema: {
          thread_id: z.string().describe('子任务线程 ID'),
        },
      },
      async (args) => {
        const receipt = await this.handlers.inspectAndVerify({
          threadId: args.thread_id,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(receipt, null, 2),
            },
          ],
        };
      }
    );

    this.mcp.registerTool(
      'search_conversation_history',
      {
        description:
          '从 ~/.agenthub/history.db 全量历史归档中检索早期对话原文（支持 FTS5 全文检索、时间提示如“昨天”“12月6日”及同工作区跨会话检索），用于精确找回被压缩摘要省略的历史记录。',
        inputSchema: {
          query: z.string().describe('检索关键词或核心问题短语，如“a股走势预测”'),
          session_id: z.string().optional().describe('限定或优先加权的会话 ID'),
          date_hint: z.string().optional().describe('可选日期线索，如“昨天”“昨晚”“前天”“12月6日”'),
          include_cross_session: z
            .boolean()
            .optional()
            .default(true)
            .describe('是否同时检索同一工作区的其他历史会话，默认 true'),
          limit: z.number().int().min(1).max(20).optional().default(8).describe('最多返回条数'),
        },
      },
      async (args) => {
        if (!this.handlers.searchConversationHistory) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: '历史检索处理器未挂载' }) }],
          };
        }
        const res = await this.handlers.searchConversationHistory({
          query: args.query,
          sessionId: args.session_id,
          dateHint: args.date_hint,
          includeCrossSession: args.include_cross_session,
          limit: args.limit,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }
    );

    this.mcp.registerTool(
      'read_history_message',
      {
        description:
          '根据 search_conversation_history 返回的 messageId 读取历史对话的完整未截断原文及其前后邻近问答上下文。',
        inputSchema: {
          message_id: z.string().describe('目标历史消息 ID'),
          neighbor_radius: z
            .number()
            .int()
            .min(0)
            .max(5)
            .optional()
            .default(1)
            .describe('前后附带的邻近对话条数，默认 1'),
        },
      },
      async (args) => {
        if (!this.handlers.readHistoryMessage) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: '历史原文读取器未挂载' }) }],
          };
        }
        const res = await this.handlers.readHistoryMessage({
          messageId: args.message_id,
          neighborRadius: args.neighbor_radius,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }
    );
  }

  /**
   * 供外部主控进程通过 stdio 挂载 MCP Server
   */
  async connectStdio(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.mcp.connect(transport);
  }

  /**
   * 统一 Dispatcher：供内核 Orchestrator 直接复用 4 个核心工具
   */
  getDispatcher(): SupervisorToolHandlers {
    return this.handlers;
  }

  /**
   * 仅为当前皇冠主控生成 MCP 挂载描述文件（子 Agent 严禁挂载）
   */
  ensureSupervisorMcpConfigFile(kernelEntryPath: string): string {
    const mcpDir = path.join(getAgentHubRootDir(), 'mcp');
    if (!fs.existsSync(mcpDir)) {
      fs.mkdirSync(mcpDir, { recursive: true });
    }
    const configPath = path.join(mcpDir, 'supervisor-mcp.json');
    const config = {
      mcpServers: {
        'agent-office-supervisor': {
          command: process.execPath,
          args: [kernelEntryPath, '--mcp-stdio'],
          env: {
            AGENT_OFFICE_ROLE: 'supervisor',
          },
        },
      },
    };
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return configPath;
  }
}
