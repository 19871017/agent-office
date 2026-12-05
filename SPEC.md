# AgentOffice — 本地多智能体编排与 3D 办公室指挥舱完整开发规范 (SPEC.md)

## 1. 产品定位与核心原则
- **产品名称**：AgentOffice
- **运行环境**：macOS（主开发与优先适配）+ Windows（跨平台兼容），全栈 TypeScript/Node.js 架构，前后端完全解耦以便后期无缝封装为 Electron 桌面端（`.dmg` / `.exe`）。
- **核心设计哲学**：
  1. **极简克制与精密工程美学（彻底去除 AI 味）**：主屏不做花哨仪表盘，对标 Linear 与 Teenage Engineering 工业设计，一眼看清“左侧时间轴任务协作流 + 右上 2D/3D 动态工作流与全局完成度 + 右下详细调用内容与回执”。所有低频配置（第三方模型 API、Skill 技能库、CLI 一键安装）全部收纳进右上角 `⚙️ 设置` 弹窗。
  2. **对称可插拔架构（MCP 通用指挥棒）**：支持用户在顶部随时一键切换“皇冠主控大脑”（如 `Claude Code`、`Codex CLI` 或自定义第三方 API 模型），通过本地标准 MCP Server 赋予主控调度权，实现任意 Agent 互为主从。
  3. **Skill 驱动思考与“方案拍板”两阶段门禁**：主控收到用户文档/指令后，自动匹配用户配置的 Skill（`SKILL.md`）整理出严谨的《技术执行与任务拆解方案书》，推送至群聊等待用户点击确认（支持提出修改意见）；用户拍板后，主控再正式派发给子 Agent 落地并按规范验收。
  4. **多模态附件直通与永久持久化**：群聊支持拖拽/粘贴上传开发文档与 UI 截图并直接透传本地路径给 CLI；基于本地 SQLite 永久保存每次会话历史、附件引用、调用链路与项目长期经验记忆，关闭重启自动恢复现场。

---

## 2. 技术栈与 Monorepo 目录规范
使用 `pnpm` 管理以下 4 个子包（严禁在 `kernel` 中引入任何浏览器或 Electron 依赖）：

```text
agent-office/
├── SPEC.md                          # 本开发规范文档
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── packages/
    ├── shared/                      # [模块 A] 前后端共用 TypeScript 协议与类型定义
    │   └── src/
    │       ├── protocol.ts          # WebSocket 事件流、Agent、ThreadNode、PlanApproval、Receipt 类型
    │       └── store-types.ts     # Skill、Provider、Attachment、CLI 安装清单、历史 Session 类型
    ├── kernel/                      # [模块 B] 纯 Node.js/TS 后端调度内核
    │   └── src/
    │       ├── db/                  # SQLite 初始化与持久层 (~/.agenthub/history.db)
    │       ├── uploads/             # 本地多模态附件存储与路径/Base64 适配器 (~/.agenthub/uploads/)
    │       ├── scanner/             # Mac/Win 跨平台本地 CLI 扫描器 + 一键安装调度器
    │       ├── pty/                 # 基于 node-pty 的伪终端管理池 + Git Worktree 并发隔离
    │       ├── mcp/                 # 本地 MCP Server（向当前主控暴露指挥棒工具）
    │       ├── supervisor/          # Skill 自动匹配器 + 两阶段方案审批门禁 + git diff 自动验收返工状态机
    │       ├── providers/           # 第三方模型兼容路由 (Vercel AI SDK: OpenAI/Anthropic/Vision 兼容格式)
    │       └── server.ts            # Hono HTTP API (含文件上传端点) + ws WebSocket 实时推流网关
    ├── ui/                          # [模块 C] 极简前端与 2D/3D 双视图指挥舱
    │   └── src/
    │       ├── store/               # Zustand 全局状态管理（消费 WS 事件流，持久化同步）
    │       ├── components/
    │       │   ├── TopBar.tsx       # 顶部遥测指挥条：历史抽屉、皇冠主控切换、方案确认开关、完成度微轨、2D/3D 切换、设置
    │       │   ├── HistoryDrawer.tsx # 左侧滑出历史会话与项目长期记忆抽屉
    │       │   ├── GroupChat.tsx    # 左栏(40%)：时间轴式协作流、多模态上传、@点名、Skill 折叠条与《方案确认单》
    │       │   ├── Flow2DView.tsx   # 右上(45%)视图1：@xyflow/react 建筑点阵网格 + 直角流光连线
    │       │   ├── Office3DView.tsx # 右上(45%)视图2：@react-three/fiber 建筑沙盘级等距 3D 办公室
    │       │   ├── InspectorPane.tsx # 右下(55%)：单屏聚焦调用指令(Input)、实时终端(xterm)、Diff 回执
    │       │   └── SettingsModal.tsx # 设置弹窗：Tab1 第三方模型与自定义API角色 / Tab2 Skill技能库 / Tab3 CLI一键安装商店
    │       └── App.tsx
    └── desktop/                     # [预留] Electron 桌面封装外壳（后期配置）
```

---

## 3. 核心模块详细技术规格

### 3.1 数据库持久化与多模态存储（`packages/kernel/src/db` & `uploads`）
使用 Node.js 原生 `node:sqlite`（或 `better-sqlite3`），数据文件固定存放在 `~/.agenthub/history.db`，启动自动建表：
1. `sessions`：`id`, `title`, `workspace_path`, `supervisor_agent_id`, `require_plan_approval` (boolean), `plan_status` (`IDLE` | `PLANNING` | `AWAITING_PLAN_APPROVAL` | `EXECUTING` | `COMPLETED`), `progress` (0-100), `created_at`, `updated_at`
2. `messages`：`id`, `session_id`, `sender_id`, `type` (`USER_TEXT` | `SUPERVISOR_PLAN` | `PLAN_APPROVAL_CARD` | `THREAD_CARD` | `SYSTEM_EVENT`), `content`, `attachments_json`, `skill_used`, `plan_payload_json`, `linked_thread_id`, `timestamp`
3. `thread_nodes`：`id`, `session_id`, `agent_id`, `title`, `status` (`PENDING` | `DISPATCHING` | `RUNNING` | `REVIEWING` | `REWORKING` | `DONE` | `FAILED`), `progress`, `payload_json`, `log_snapshot`, `receipt_json`, `attempt`, `updated_at`
4. `project_memories`：`id`, `workspace_path`, `rule_summary`, `updated_at`（每次任务验收通过后自动提炼项目规范，下次新会话自动注入主控上下文）
5. **本地附件存储引擎**：前端上传的文档（`.md`, `.txt`, `.pdf`, 代码文件）与图片（`.png`, `.jpg`, `.webp`）统一保存至 `~/.agenthub/uploads/<session_id>/`。
   - 当主控为本地 CLI（如 `Claude Code`、`Codex CLI`）时，直接向其注入文件的**本机绝对路径**（利用 CLI 原生 Read 与 Vision 能力无损读取）；
   - 当主控切换为第三方 API 模型时，内核自动提取文本内容并把图片转为 Base64 Image Payload 注入请求。

### 3.2 对称主控、MCP 通用指挥棒与“方案拍板”门禁（`packages/kernel/src/mcp` & `supervisor`）
- **单向权限防死循环铁律**：只有顶部选中的“皇冠主控进程”启动时挂载本地 MCP Server；所有被派发干活的子 Agent 一律以纯净模式启动（无 MCP 指挥权），且单个子任务自动返工上限为 **3 次**。
- **两阶段规划-确认闭环（Plan-then-Execute Gate）**：
  1. 当顶部栏开启 `方案确认: 开启`（默认状态）时，主控 CLI 收到用户指令或开发文档后，先调用 `match_and_load_skill` 完善需求与拆解子任务，随后调用 `propose_execution_plan(plan_markdown, proposed_tasks)` 提交《技术执行方案书》并**挂起等待**，后端向前端推送 `PLAN_APPROVAL_CARD`。
  2. 用户在群聊点击 **`[ ✓ 确认方案，立即派发 ]`** 后，后端解除挂起，正式批量触发 `dispatch_worker`；若用户点击 **`[ ✎ 提出修改意见 ]`** 并发送反馈，主控立即修订方案并再次请求确认。
  3. 若顶部栏切换为 `方案确认: 关闭`（全自动模式），主控整理完方案后直接派发执行，无需人工停顿。
- **MCP 暴露给主控的 4 个核心工具**：
  1. `match_and_load_skill(task_description)`：检索 `~/.agenthub/skills/*.md` 技能库，返回匹配的 SOP 思考框架与验收清单。
  2. `propose_execution_plan(plan_markdown, proposed_tasks)`：在方案确认模式下提交完善后的需求与任务拆解清单，等待用户确认拍板。
  3. `dispatch_worker(agent_id, task_title, execution_spec, target_files)`：为子 Agent 创建独立 `git worktree` 目录，通过 `node-pty` 自动拉起对应 CLI（自动附加非交互放行参数如 `--dangerously-skip-permissions` / `--approval-mode full-auto`）或调用第三方 API 角色执行任务。
  4. `inspect_and_verify(thread_id)`：子 Agent 结束后，自动抓取该 Worktree 的 `git diff` 统计与测试命令输出；若验收不通过，生成纠偏反馈触发 `REWORKING`（画布呈现琥珀色回环虚线）；验收通过则自动合并代码并清理临时分支。
- **`@` 点名直通车**：用户在群聊输入 `@某Agent 指令` 时，跳过主控规划，直接拉起目标 Agent 执行。

### 3.3 扫描器与可视化一键安装中心（`packages/kernel/src/scanner`）
- **双端探测**：macOS 探测 `PATH`、`/opt/homebrew/bin`、`~/.local/bin`、`~/.npm-global/bin`；Windows 使用 `where` 探测 `.exe`/`.cmd`/`.ps1`。
- **CLI 商店清单与一键安装**：内置主流 CLI 安装配置（如 `@anthropic-ai/claude-code`、`@openai/codex`、`opencode-ai`、`aider-chat`），支持在前端点击“一键安装”，后台起 `node-pty` 执行安装并实时推送进度百分比，安装成功后自动触发扫描并通知 3D 办公室新增工位入职。

### 3.4 高级精密 UI/UX 交互与视觉规范（去除 AI 味，对标 Linear / Teenage Engineering）

#### 1. 视觉基调与去“AI味”设计铁律（Design Tokens）
- **色彩体系（严禁紫蓝渐变与廉价霓虹光晕）**：
  - **画布底色**：纯粹碳黑阶梯色——主背景 `#09090B`（Zinc-950），面板表面 `#111113`，悬浮层 `#18181B`。
  - **物理分割线**：全界面采用 `1px solid rgba(255, 255, 255, 0.08)` 极细发丝线分割区域，**严禁使用厚重阴影或大块彩色卡片背景**。
  - **状态信号灯（仅限 6px 圆点与极细状态标签）**：闲置 `#52525B`（冷灰）、执行中 `#10B981`（精密仪表绿）、主控思考/待确认 `#F59E0B`（琥珀黄）、打回返工 `#EF4444`（信号红）。
- **字体与排版**：
  - 界面正文使用 `Inter` / 系统无衬线字体；所有线程 ID、耗时、百分比完成度、代码行数（`+32 -8`）强制使用等宽字体（`JetBrains Mono` / `SF Mono`）并开启 `font-variant-numeric: tabular-nums`（防止数字跳动导致布局抖动）。
- **微交互物理阻尼（Framer Motion）**：
  - 统一采用高阻尼弹簧曲线 `transition={{ type: 'spring', stiffness: 420, damping: 32 }}`，模拟精密机械按键与滑轨的段落感。

#### 2. 顶部遥测指挥条（Top Telemetry Bar · 高度 44px）
- **左侧**：极简抽屉触发图标（展开历史工作记录） + 面包屑式工作区路径（如 `~/projects/agent-office`） + 一键刷新扫描微图标。
- **中央（核心控制枢轴）**：
  - **皇冠主控切换器**：紧凑型胶囊按钮 `👑 主控: Claude Code ▾`，点击展开带键盘上下键导航的 Command Palette 风格菜单。
  - **方案确认模式微开关**：紧凑切换按钮 `[ 方案确认: 开启 | 关闭 ]`。
  - **全局完成度微轨**：一根高度仅 `3px` 的精密进度线 + 右侧等宽数字 `75% (3/4)` + 紧邻的极简红色图标按钮 `⏹`（Hover 时展开为 `终止全部`）。
- **右侧**：分段式滑块控制器（Segmented Control，带 `layoutId` 物理滑动底块）切换 **`[ 2D 拓扑流 | 3D 办公室 ]`** + 极简 `⚙️` 设置按钮。

#### 3. 左栏：时间轴式任务协作流与多模态输入（40% 宽度，去气泡化设计）
- **顶部成员状态条**：横向排列极简圆形头像（24px），主控头像右上角叠印微型金色皇冠；正在运行的 Agent 头像外圈有一道极细的 `1.5px` 顺时针旋转进度环。
- **时间轴消息流**：
  - **用户指令与附件引用**：左侧竖线高亮，文字清爽利落，内嵌附件徽章（如 `📄 SPEC.md`、`🖼️ ui-mock.png`，点击可预览），支持 `@Agent` 与 `/skill:技能名`。
  - **主控《执行方案确认单》卡片**：当主控完善需求后，在时间轴渲染精密的方案卡片——顶部显示 `🧩 已挂载 [架构规范] · 方案待确认`，中间展示完善后的 Markdown 需求文档与拟派发的子 CLI 任务列表，底部固定三个克制的精密微按钮：**`[ ✓ 确认方案，立即派发 ]`**、**`[ ✎ 提出修改意见 ]`**、**`[ ✕ 取消 ]`**。
  - **子 Agent 进度与微回执条**：以单行紧凑条目嵌入时间轴（如 `● Codex CLI · 编写鉴权单测 · 12.4s · [已落地 ✓]`），点击任意条目，右侧视图与下方监视器同步聚焦该线程。
- **底部多模态指令输入舱**：
  - 支持**拖拽文件/图片到整个左栏释放上传**、**`Cmd + V` 直接粘贴剪贴板截图**、以及点击左下角 **`📎` 附件图标**选择本地文件。
  - 输入框上方平滑浮现待发送附件胶囊条（图片显示微缩略图，文档显示文件名与大小，支持点击大图预览与 `×` 移除）。
  - 输入 `@` 或 `/` 时弹出 Command 快捷补全列表，`Cmd + Enter` 发送。

#### 4. 右上：2D 精密拓扑流 与 3D 建筑模型级办公室（45% 高度）
- **视图 A：2D 拓扑流（`Flow2DView.tsx`）**：
  - 背景采用极淡的建筑图纸点阵网格（Dot Grid, `rgba(255,255,255,0.04)`）。
  - **自定义精密节点**：扁平化深色矩形模块，顶部 `2px` 状态色条，内部仅展示 **Agent 徽章 + 任务标题 + 单行最新终端状态 + 右上角完成度百分比**，选中时边框高亮为 `#E4E4E7`。
  - **动态线形连线**：采用直角折线（SmoothStep）连接，派发中时线上有一颗克制的白色光点匀速流向目标节点；返工打回时，以琥珀色虚线弧线回指原节点并标注 `返工 #2`。
- **视图 B：3D 建筑沙盘办公室（`Office3DView.tsx`）**：
  - **视觉风格（拒绝廉价塑料卡通感）**：采用**建筑设计模型（Architectural Maquette）+ Dieter Rams 极简工业风**。哑光深灰地板配合极细建筑网格线，纯白/浅灰几何模块拼接工位，搭配柔和的定向环境光与真实投影（Contact Shadows），零外部模型文件依赖。
  - **空间与状态联动**：
    - 中央六边形指挥台为**皇冠主控席**，周围环形分布各已安装 Agent 的工位；切换主控时，指挥台与对应工位的指示灯平滑切换。
    - 主控整理方案等待确认时，指挥台上方悬浮琥珀色 `待确认方案` 徽标；用户点击确认派发后，一道细腻的光束抛物线连接指挥台与目标工位；干活时该工位显示器亮起琥珀/翠绿微光，几何小人呈现克制的敲击节奏；头顶悬浮极简毛玻璃状态铭牌（`<Html>`），仅显示 `Agent 名` 与 `完成度 %`。
    - 鼠标悬停工位时光标变为指针并微抬工位轮廓，点击直接选中该线程并联动下方窗口。

#### 5. 右下：单屏聚焦式调用与回执监视器（55% 高度）
- 默认自动锁定当前最活跃的子 Agent（手动点击节点后锁定所选线程），顶部为简洁的线程标题、状态徽章与操作微按钮（`⏸ 暂停` / `💬 纠偏插话`），下方采用**三段式无干扰结构**：
  1. **调用指令（Input Spec）**：默认展示主控派发给该子 Agent 的核心任务目标、附件引用与注入方案（超长自动折叠，一键展开全文）。
  2. **实时终端流（Live Thread）**：嵌入极简深色主题 `@xterm/xterm` 窗口，实时滚动底层 CLI 输出，支持直接敲键盘交互干预。
  3. **落地回执（Execution Receipt）**：任务完成后高亮呈现——顶部一行核心指标（`状态: 通过 | 耗时: 18.2s | 改动: 3 个文件 (+64 / -12)`），下方列出改动文件清单，点击文件名即可在当前区域平滑展开语法高亮的代码 Diff 对比。

#### 6. 收纳式设置中心（`SettingsModal.tsx`）
- 居中毛玻璃精密模态框（`backdrop-blur-md`），左侧极简导航，右侧配置区，完整包含：
  1. **模型与服务商（Providers）**：配置第三方 `Base URL`、`API Key`、一键拉取模型列表与连通性测试，支持创建自定义 API 虚拟群成员。
  2. **技能库（Skills Studio）**：左侧技能列表与开关，右侧纯正 Markdown 编辑器，支持一键导入本地 `.md` 技能文件。
  3. **CLI 招聘商店（CLI Store）**：展示本机已扫描到的工具路径，未安装的工具提供 **`[ 一键安装 ]`** 按钮与实时安装进度条，装完自动入驻 3D 办公室。

---

## 4. 验收标准（Definition of Done）
1. 执行 `pnpm install && pnpm dev` 可同时启动 `kernel` 后端与 `ui` 前端，无 TypeScript 类型报错。
2. 刷新或重启服务后，SQLite 中的历史会话、上传附件引用、群聊记录、工作流节点状态及回执完整恢复。
3. 支持在主聊天窗口拖拽/粘贴上传 `.md` 开发文档与图片，主控 CLI 自动唤醒并结合 Skill 输出完善后的《执行方案确认单》；点击“确认并派发”后才拉起子 CLI 干活，点击“提出修改意见”可循环修订方案。
4. 主界面可在 **2D 线形流** 与 **3D 办公室** 之间秒级切换，点击 3D 工位或 2D 节点均可联动右下角详情窗口，视觉严格遵循碳黑底色与 1px 发丝线规范（无 AI 味渐变）。
5. 右上角 `⚙️ 设置` 弹窗完整包含“第三方模型配置与测试”、“Skill 技能库增删改与 `.md` 导入”、“CLI 工具一键安装商店”三个功能页。
