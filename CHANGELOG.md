# 更新日志（CHANGELOG）

本项目版本遵循语义化版本规范（[SemVer](https://semver.org/lang/zh-CN/)）。

---

## [0.3.0] - 2026-12-07

### 反重力级四层长记忆与上下文压缩引擎
- **SQLite FTS5 全文倒排索引与跨会话混合检索（`database.ts` / `repository.ts`）**：新增 `messages_fts`（`trigram` 分词）虚拟表及增删改自动同步触发器（`trg_messages_fts_ai` / `trg_messages_fts_au` / `trg_messages_fts_ad`），启动时幂等回填存量消息；新增 `searchHistoryMessages`（支持 FTS5 `trigram` + 2 字中文/中英混合关键词 `LIKE` 兜底 + 时间窗过滤 + 同工作区跨会话检索与当前会话加权）及 `getMessageWithContext`（读取未截断原文及相邻问答上下文）。
- **模型上下文窗口自适应记忆预算（`session-memory.ts` / `orchestrator.ts`）**：新增 `computeMemoryBudget`、`estimateMessagesTokens` 与 `shouldTriggerStructuredCompaction`，根据当前模型真实 `context_window`（`≥180K`、`100K~180K`、`<100K`）动态扩容原文记忆与召回预算（200K+ 主控最高保留 36 条 / 24,000 字符近期原文 + 7,000 字符关联召回 + 4,500 字符结构化检查点），并按 Token 阈值与溢出条数门控触发压缩。
- **5 段结构化 Checkpoint 压缩与噪音清洗（`session-memory.ts` / `orchestrator.ts`）**：升级 `buildDeterministicRollingSummary` 与 `STRUCTURED_CHECKPOINT_SYSTEM_PROMPT`，固化 5 段式检查点结构（`1. 用户目标与关键请求` / `2. 已完成进展与关键数据结论` / `3. 关键发现、决策与避坑` / `4. 涉及文件与任务状态` / `5. 待跟进事项`）；自动过滤冗长 `SUPERVISOR_PLAN` 模板与 CLI 警告噪音，并为每条记忆附带 `[MM-DD HH:mm]` 时间戳。
- **时间与关键词感知成对历史召回与防误触发（`session-memory.ts` / `delivery-verifier.ts`）**：新增 `extractDateRangeFromHint`（解析「昨天 / 昨晚 / 前天 / M月D日 / MM-DD」）与 `buildRelevantHistoricalRecall`（成对召回历史提问与完整回答原文），并在交付核验器跳过记忆召回分段以避免误判交付物要求。

### MCP 主动查档工具、`/compact` 命令与前端一键检查点
- **新增 2 个 MCP 查档工具（`mcp-server.ts` / `orchestrator.ts`）**：注册 `search_conversation_history` 与 `read_history_message`，支持 Agent 在主控上下文不足时主动翻查全量历史归档与读取单条原文上下文。
- **新增 3 个 HTTP 接口与聊天斜杠命令（`server.ts` / `orchestrator.ts`）**：开放 `POST /api/sessions/:id/compact`、`GET /api/sessions/:id/history/search` 与 `GET /api/messages/:id/detail`；支持在聊天框输入 `/compact` 或 `/压缩记忆` 立即执行结构化检查点压缩。
- **历史抽屉一键「压缩检查点」（`client.ts` / `HistoryDrawer.tsx`）**：新增 `apiClient.compactSession`，历史侧边栏会话摘要卡片支持一键触发检查点压缩并展开查看 5 段式结构化压缩记忆。

---

## [0.2.0] - 2026-12-07

### 3D 办公室全面升级
- **全套 Style A 高精 PBR 家具换血**：通过腾讯混元 3D 渲染并替换全屋核心家具模型（`deskSet.glb`、`chairDesk.glb`、`loungeSofaLong.glb`、`loungeDesignSofa.glb`、`tableCoffeeGlass.glb`、`bookcaseOpen.glb`、`kitchenCoffeeMachine.glb`、`pingPongTable.glb`、`pottedPlant.glb`）。
- **家具缩放与全屋布局精修**：修复 `_placeGlbFurniture` 先旋转后缩放导致的宽高轴错位问题；将双联长沙发、咖啡吧台、东侧书架与电视柜全面贴墙齐边，移除穿模摆件，并将东南角蓝色街机与自动售货机调正朝向室内。
- **屋顶工位独立吊灯系统**：由 3 盏扩容至 **11 盏吊灯**（全部 8 个工位正上方各配 1 盏专属吊灯 + 3 盏公共休闲区吊灯），并均衡扩展 5 区域点光源，全部联动本机时间自动/手动开关灯系统。
- **曲面显示器动态双系统桌面**：为全部 8 台曲面显示器贴合弧形动态显示层，随机分配 **macOS / Windows 11** 双系统桌面，支持 `ide` / `chart` / `doc` 办公画面与 `snake` / `breakout` / `tetris` 小游戏画面，并自动联动工位 Agent 工作状态。
- **昼夜同源全景城市窗景**：北墙三扇窗户共享 `768×256` 城市天际线全景贴图，白天呈现晴空白云与自然楼群，黄昏渲染晚霞，夜晚同一批建筑点亮万家灯火、霓虹灯带与弯月繁星。
- **自由行为模拟与 DIY 空间**：空闲 Agent 不再固定站立，可自由随机走动、打电脑、打乒乓球、接咖啡、去售货机取零食或坐沙发看书；新增 `Office3DDiyDrawer` 自由装饰抽屉与时间/照明预览。

### 多 CLI 扩展与品牌识别升级
- **新增 Antigravity CLI（`agy`）与 Grok CLI（`grok`）支持**：完成本地 CLI 扫描安装、事件流解析（`step_update`/`result` 与 `thought`/`text`）、本地配置模型及上下文上限自动探测（读取 `~/.gemini/antigravity-cli/magpie-settings.json` 与 `~/.grok/config.toml`）与实时 Magpie 网关同步。
- **官方品牌图标与统一 Logo**：在智能体列表、聊天卡片、顶栏与标签页换装 Antigravity、Grok 等高辨识度官方品牌 SVG 图标与 AgentOffice 精密徽标。

### 全链路流式输出与富媒体预览
- **聊天与终端双路同步流式**：统一优化主控直复、子任务与第三方 API 的流式增量输出，屏蔽 CLI 非 JSON 警告行与底层思考噪音污染，长代码块在流式期间自动折叠并支持完成时自动闭合。
- **内嵌 HTML / SVG 与工作区资产实时预览**：支持 HTML / SVG 成品内嵌沙盒预览（源码切换、放大、新窗口打开、下载）；新增 `GET /api/workspace/asset` 安全只读接口与 Markdown 安全外链、内嵌图片卡片渲染。

### 通用任务交付落地核验（Delivery Gate）
- **新增通用交付核验引擎（`delivery-verifier.ts`）**：所有任务收尾前自动识别并核验期望交付物（文本回答、有效 `http(s)://` 链接、图片、完整闭合 HTML/SVG、工作区文件落盘与真实存在性）。
- **自动精准返工与前端核验条**：缺失必要交付物时自动触发携带具体缺失清单的 `NEEDS_REWORK` 返工；在主聊天汇报卡片与右侧代码工作树面板实时展示交付核验徽章与产物直达入口。

### 会话记忆、派单台账与内存/显存优化
- **对话记忆与派单透视**：新增超长会话滚动摘要（`session-memory.ts`）、历史检索抽屉升级，以及 `DispatchLogsTab` 派单台账可视化面板。
- **资源瘦身与零垃圾文档约束**：取消多余总结文档落盘；限制 SQLite WAL 与 `log_snapshot` 体积上限、自动清理孤儿 Worktree；实施前端缓冲区限幅与 LRU 淘汰、Three.js 几何/材质/纹理 `dispose()` 闭环及 `dprCap: 1.5` 显存保护。

### 宣传视频工程
- 新增 `promo-video/` 基于 Remotion 的 AgentOffice 宣传片工程源码与素材资源（构建输出目录 `promo-video/out` 已忽略）。

---

## [0.1.0] - 2026-12-05

- 初始化 AgentOffice 多智能体本地研发指挥舱：支持 `Claude Code`、`Codex CLI`、`OpenCode`、`Aider`、第三方 API 模型管理、Magpie / CC Switch 本地中转扫描、Git Worktree 隔离验收、自适应思考调度、分层成本路由及 2D/3D 协同工作台。
