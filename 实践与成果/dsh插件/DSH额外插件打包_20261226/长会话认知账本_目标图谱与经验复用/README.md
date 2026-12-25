# session-cognition（长会话认知账本）

版本 0.7.0。为 DeepSeek Harness 增加独立的结构化会话账本，解决长轮次对话里“摘要一层套一层、目标混在一起、旧状态污染新任务、检索只能翻聊天”的问题。

## 已实现

- **目标图谱**：`longguard_cognition_goal` 创建/更新 `gN` 目标节点，支持 `parentId`、状态、优先级、标签、约束、验收标准；拒绝不存在的父目标和环。子目标创建时继承父目标约束/验收，父目标后续修改不静默改写已有子目标。
- **焦点**：`longguard_cognition_focus` 切换当前目标；上下文投影优先注入焦点目标、其祖先约束/验收、其他 open/active/blocked 目标。
- **分层账本**：`longguard_cognition_record` 追加 `fact / evidence / decision / failure / hypothesis / attempt / question / artifact`。`fact/evidence` 必须有 source；`attempt` 保存假设、实验、结果；`question/hypothesis` 有 open/resolved/invalidated 生命周期。
- **状态关闭**：`longguard_cognition_resolve` 关闭/否定假设与问题并保存理由。
- **原始人类轮次**：每个真实 human `user/message` 自动写成带 `source=message:<seq>` 的 fact 笔记（最多保留 1000 条），不依赖模型摘要和上下文压缩是否保留。
- **按需检索**：`longguard_cognition_search` 对本会话账本做关键词/标签检索，支持按 goal 子树和 kind 过滤；不调用额外模型。
- **受限上下文装配**：每轮通过 systemPrompt context 注入 `<session_cognition>`，仅包含焦点/活跃目标摘要、约束/验收、未解决问题/假设及有限失败/决策/证据；受 `contextBudgetChars` 硬上限截断，避免无限膨胀。旧 fact 和已关闭问题不会默认注入，但可按需检索。
- **纯函数、无外部依赖**：所有核心逻辑在 `src/core.js`，可单测；无网络、无模型调用。

## 工具名

- `longguard_cognition_goal`
- `longguard_cognition_focus`
- `longguard_cognition_record`
- `longguard_cognition_resolve`
- `longguard_cognition_search`
- `longguard_cognition_status`

## 安装

在桌面 profile `package.json` 的 `dsh.profile.bundles` 加入 `@local/session-cognition`，`dependencies` 加入 `link`；在 profile `node_modules/@local/session-cognition` 建立指向本目录的 Junction；在 `cordis.patch.yml` 插入 `- id: session-cognition` 配置。测试文件位于 `test/core.test.mjs`。

## 调研借鉴（外部资料，仅作设计参考）

- Letta（原 MemGPT）核心记忆/归档记忆/回忆记忆分层与可编辑 memory blocks：<https://raw.githubusercontent.com/larsderidder/framework-analysis/main/tier-1/letta.md>
- Zep / Graphiti 的时间知识图谱：事实有有效期、每个派生事实可追溯到产生它的 episode：<https://raw.githubusercontent.com/chappyasel/meta-kb/1ba56f2f8867ae650c8f31863a7ecf8792b45c80/wiki/agent-memory.md>
- 对主流记忆框架的综述（分层、混合检索、事实提取与冲突处理）：<https://github.com/autonomous-ai/openharness/blob/a857b8e8a635823edbeb19ca88e2d034e9a5644c/docs/research/2026-10-09-memory-architecture/research_notes/Harness%20memory%20architecture/memory_systems_landscape.md>
- Reflexion / Voyager 一类不训练权重的改进：可复用的反思记忆、结构化失败反思、可执行技能库：<https://zenodo.org/records/23276672/files/human-gated-project-records-for-ai-agents-that-work-across-sessions-design-threat-model-and-initial-evaluation-en.pdf?download=1>
- “目标导向的未压缩信息搜索优于目标无关的 lossy memory compression”：本插件因此保留原文账本/工具检索，上下文只注入相关子集：<https://sinoxiv.napstic.cn/article/25388880>

## 0.2.0：跨会话成功/失败案例库
- `longguard_cognition_case_add` 保存经过证据支持的 `title/symptom/rootCause/solution/evidence/outcome/tags`，不保存原始私密对话；
- `longguard_cognition_case_search` 用词项覆盖+标签加权做确定性检索，成功与失败经验都返回来源；
- 每轮上下文投影会以焦点目标标题/标签/未解决的问题检索最多3条相关案例，放在独立“可复用经验”块中，明确只是待验证假设；总预算仍受 `contextBudgetChars` 限制；
- 案例库持久化于 `%DSH_HOME%/session-cognition/cases.json`，跨会话共享；单测5项通过（含案例必填evidence、相关命中、无关不命中）。

## 0.3.0：停滞检测与策略切换提示
- `longguard_cognition_reflect` 做确定性无进展分析：统计当前目标的结构化 attempt/failure，规范化数字/时间/空白后识别重复的假设-实验-结果签名；
- `attempt` 现在强制同时包含 hypothesis/experiment/result，空泛“又试了一次”无法作为有效实验记录；
- 重复/停滞时在上下文中注入 `<progress_alert>`，明确要求停止原样重试、提出新假设/新实验、查证、升级到新会话/更强模型接管或如实报告阻塞；
- 单测6项通过。仍不是自动执行策略切换，只是插件给出证据化提醒；自动调用更强执行者与评测尚待后续。

## 0.4.0：目标—worker 绑定（基础层）
- `longguard_cognition_worker_bind`：把一个子目标绑定 worker，拒绝重复运行绑/跨目标绑；生成自包含 brief（仅该目标子树的相关笔记、继承的父约束/验收、相关案例、明确回报格式），供主调用 subagent_fork。**不会自行创建子代理**。
- `longguard_cognition_worker_report`：记录 completed/failed/blocked、summary、artifacts；自动写 `worker-report` evidence；检测跨 worker 的产物路径规范化后重叠并标 `mergeState=conflict`，不覆盖；worker completed 不会自动令目标通过验收。
- 单测7项通过（含独立上下文不混入兄弟目标笔记、重复绑定拒绝、Windows/Unix 路径冲突）。尚未与 existing auto-router 自动连接，也未自动裁决或合并产物内容。

## 0.5.0：可写入的新上下文接管（基础实现）
- `longguard_cognition_takeover` 仅在当前目标 `analyzeProgress.stagnated` 或 blocked 时可用；由 subagent 服务以 provider=spawn 真正启动全新上下文执行者，拥有写工具，不是只读顾问；
- prompt包含继承约束/验收、相关未解决记录/失败实验、明确禁止改弱验收标准或只改措辞；可配置 takeoverProvider/takeoverModel 使用更强模型；
- 同一目标完成接管后默认拒绝第二次，需 allowSameGoalOnce 显式放开；超时/失败记录 evidence 但不解除停滞、不自动通过；
- verification-gate 在调用接管工具时释放父会话文件租约，让新子代理成为单写者；主会话必须重新独立 verify_run；
- 单测/集成7项通过（含仅在停滞时触发、真实 subagent.startActivation 调用、prompt权限边界、重复接管拒绝）。注意：尚未用真实新模型完成接管端到端，也未自动触发；仍由主会话在检测到停滞时调用。

## 当前边界/未完成

- 本版本是**不依赖 LLM 的确定性账本与上下文工程 MVP**。不会自动理解并抽取事实/根因，需通过 `longguard_cognition_record` 和 `longguard_cognition_goal` 显式写入；
- 检索是关键词/标签匹配，不是向量语义检索；跨会话/项目知识库、失败案例库、自动反思、自动失败归因尚未实现；
- 目标继承在数据层实现（约束/验收继承、焦点与上下文投影），尚未把目标 id 自动绑定到现有并行 worker 并自动合并产物；
- 暂无自动评测真实多轮成功率的 benchmark。已做单测 4 项（DAG/证据规则/上下文预算/DSH 注册与持久化集成）和可运行安装验证后，仍不得声称模型能力必然提高。

## 0.6.0 benchmark
- `benchmark/run-benchmark.mjs` deterministic long-session fixture: 17 goals (15 cancelled), 156 notes / 58,517 baseline chars; projection 3,590 chars (93.87% reduction) retained critical constraint/open question/evidence, omitted invalidated hypothesis and cancelled branch, detected repeated attempts. Model calls=0, real model success rate NOT_MEASURED.
- Fixed two bugs exposed by benchmark: note importance ranking and excluding terminal cancelled/done/superseded goals from default goal window unless in focus chain.

## 0.7.0 auto-router goal-worker 自动绑定
- session-cognition 通过可选 Cordis 服务 `sessionCognition` 暴露 `bindRouterRun/reportRouterWorker/routerMergeSummary`，不暴露私有状态。
- verification-gate 的自动路由在 planner 产出 workers 后自动为目标创建子目标、绑定每个 worker；每个 worker 结算后按 completed/failed 自动回报，抽取结果中声明的 Windows 绝对产物路径并做跨 worker 冲突检测；steer 回传中附带目标的 mergeState，主会话裁决后验收。目标不会因 worker completed 自动关闭。
- 服务不可用时 auto-router 保持原有行为。现有 auto-router tests 3/3，session-cognition tests 7/7（含桥接绑定、冲突检测）。需重启后做真实桥接E2E。
