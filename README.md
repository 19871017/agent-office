# AgentOffice (`v0.4.0`)

多 CLI 智能体本地研发指挥室（Multi-Agent Local Engineering Cockpit）——将本机安装的 **Claude Code**、**Codex CLI**、**OpenCode**、**Antigravity CLI (`agy`)**、**Grok CLI (`grok`)**、**Aider** 等 AI 编程工具收编到统一作战平台中，在主控的完整架构拆解下并行协作、隔离验收并实时追踪模型用量与交付落地状态。

> 最新版本变更与升级详情请查看 [CHANGELOG.md](./CHANGELOG.md)。

---

## 解决的核心痛点

1. **多 CLI 工具割裂、终端满屏刷屏**
   - 自动扫描本机已安装的 AI CLI 工具并用官方品牌标识可视化纳管。
   - **主聊天窗与执行视图彻底解耦**：主聊天区仅保留「指令输入 → 方案确认 → 主控任务汇报」，高噪 PTY 终端日志、工作区代码树与 Diff 变更统一收纳于右侧监视栏。
2. **多 Agent 并行改代码与通用交付落地核验**
   - 每个子任务均在独立的 **Git Worktree** 隔离目录中并行执行，完成后自动抓取 Diff 并运行通用交付核验引擎（校验文本回答、有效链接、图片、完整 HTML/SVG 与文件落盘），未落地自动触发最多 3 轮精准返工质检，通过后干净合并落地。
   - **全链路流式与富媒体内嵌预览**：主聊天气泡与右侧终端同步流式输出，支持 HTML/SVG 沙盒直出预览、工作区图片与链接安全渲染。
3. **简单问答也高强度深度思考、模型费用不可控**
   - **自适应思考调度**：按需求复杂度自动评估分档（`low` 快速响应 / `medium` 均衡思考 / `high` 深度思考），轻量问答不浪费推理开销。
   - **分层成本路由与 CLI 专属隔离**：常规/复杂项目先由主控旗舰模型完整拆解设计，再将子任务优先分配给免费模型 → 自动切换便宜经济模型 → 触发用户手工配置的 Tier 3 兜底模型；默认开启「子 Agent 仅调度本机 CLI」，不会未经授权偷偷调用第三方 API 中转。
   - **无限额实时 Token 计量**：放弃虚假百分比余量展示，在底栏、办公全量花名册、2D 节点及监视栏实时呈现所用模型名称、累计 Token 消耗与输入/输出拆分。
4. **本地中转程序切换与模型透视繁琐**
   - 支持只读兼容扫描本机 **Magpie**、**CC Switch** 及通用 `127.0.0.1` / `localhost` 本地代理：直观查看各 CLI 挂接的网关与在线模型池，支持显式为 CLI 指定覆盖模型或恢复跟随原生配置（严格脱敏，绝不回传明文 API Key）。
5. **可按需弹出的多维协同空间**
   - **可伸展左侧导航**：支持在 `56px` 极窄导轨与 `228px` 完整工具栏之间一键平滑切换。
   - **按需浮窗工作台**：点击弹出可拖拽、可缩放浮窗，随时切换 **2D 动态编排拓扑**（仅高亮当前活跃子 Agent）、**3D 沙盘办公室**（配备高精 PBR 家具、工位独立昼夜吊灯、动态 Mac/Win 曲面电脑屏、全景昼夜窗景、DIY 装扮抽屉与自由行为模拟小人）、**完整办公花名册** 与 **分屏协同视图**。
6. **长对话失忆与上下文膨胀**
   - **四层长记忆与上下文压缩引擎**：基于 SQLite FTS5 全文倒排索引支持同工作区跨会话混合召回；按当前模型真实 `context_window` 动态扩容近期原文记忆预算；采用 5 段结构化 Checkpoint 压缩历史并清洗模板/CLI 噪音；同时提供 MCP 主动查档工具（`search_conversation_history` / `read_history_message`）、`/compact` 斜杠命令与历史抽屉一键「压缩检查点」。
7. **多 Agent 重复摸仓与代码开发 Token 消耗过大**
   - **高效代码库理解与省 Token 引擎**：增量 AST 代码骨架索引（`Repo Map`）与 `get_repo_map` / `find_symbol` / `read_symbol_body` / `find_references` MCP 精准切片工具避免整文件暴力读入；0-Token 项目架构蓝图 + 含 1-Hop 接口契约及并行禁改边界的精准 `Context Pack` 让子 Agent 零探索直接编码；构建/测试错误日志压缩器自动附带源码行上下文大幅压缩返工体积；叠加 Prompt 静态前缀缓存对齐、Worktree 软链共享依赖（支持 `.agentoffice.json`）与全链路 Token 效率归因看板。

---

## 目录结构（Monorepo）

```text
packages/
├── shared/   # 共享协议 DTO、复杂度评估、分层路由规则与脱敏本地中转类型
├── kernel/   # Hono + WebSocket 调度内核、SQLite 持久化、PTY/Worktree 管理、CLI 与本地中转扫描器
├── ui/       # React + Tailwind + ReactFlow + Three.js 指挥舱前端界面
└── desktop/  # 桌面端打包占位与扩展入口
```

---

## 快速开始

### 环境要求
- Node.js >= 22（内置 `node:sqlite`）
- pnpm >= 9
- 本机已安装至少一个受支持的 AI CLI（如 `claude`、`codex`、`opencode`、`agy`、`grok`、`aider`）

### 安装与启动

```bash
# 1. 安装依赖
pnpm install

# 2. 启动全栈开发环境（Kernel :3001 + UI :5173）
pnpm dev

# 3. 静态类型检查与生产构建
pnpm typecheck
pnpm build
```

启动后访问 `http://localhost:5173` 即可进入 AgentOffice 主指挥舱。

---

## 数据与隐私安全说明

- 所有会话历史、项目记忆、路由策略与服务商配置均保存在用户本机 `~/.agenthub/history.db`，**代码仓库不包含任何密钥或数据库文件**。
- 本地中转扫描对外部配置与 `CC Switch` 数据库采用只读与接口全脱敏策略，不向前端或日志输出明文 API Key。
