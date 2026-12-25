# 长会话守护：功能分析、调研与验证记录

本文件记录设计理由和验证证据；插件详情页使用 [README.md](../README.md)。

## 1. 问题与功能分析

长对话的损耗通常不是“窗口装不下”，而是几件事叠加：

- 早期目标和约束被埋在长历史中间，模型对中段内容的利用率下降（Lost in the Middle）；
- 自动压缩只留下滚动摘要，精确路径、数字、约束和已经做过的验证容易丢失；
- 模型在长会话里反复权衡旧结论，开始用“汇报状态/要数据”代替真正推进；
- 每次继续都从长长的历史重新理解任务，而不是从一个短的、职责明确的状态卡继续。

因此插件不追求更大的上下文，而是做三件互补的事：

1. **把最需要一直可见的一小块状态提出来**：任务锚点放在系统提示中，不随旧历史被压缩。
2. **给模型按需检索原始记录的能力**：摘要不够时，通过 `longguard_recall` 回到带 seq 的历史片段。
3. **处理“用户说执行、模型只回文字”和“跑一点就汇报”的失败**：零工具路径在明确的执行指令后让本轮继续；从 v1.1 起，任何使用了工作工具的回合都会要求用 `longguard_task_complete` 做结构化完成确认，未确认时尽量继续（每回合上限、用户中止、`ask_user_question` 例外）。

### v1 / v1.1 功能优先级

| 功能 | 解决什么 | 代价 |
|---|---|---|
| 任务锚点 | 目标/约束/决策/进度在长会话中保持可见 | 锚点需要模型主动更新；更新会改变一段系统提示 |
| 锚点注入阈值 | 短会话不增加系统提示负担 | 需要读取轮次或上下文压力 |
| 历史回查 | 找回被压缩/被埋没的精确细节 | 词法检索，不保证召回；按需调用 |
| 执行守卫（零工具） | 明确执行指令后没有实际动作 | 只是软纠偏，最多 `nudgeMax` 次/回合 |
| 工作回合完成确认（v1.1） | 模型做了部分工具工作就结束汇报 | 每个工作回合都要调用完成确认工具；仍由模型声明完成，插件不核实证据真伪 |

### 为什么不是每轮自动重写摘要

v1 采用“稳定锚点 + 按需回查”：锚点只在模型判断阶段变化时更新，避免每轮额外一次模型请求，也避免每一轮都改变系统提示前缀。自动 LLM 蒸馏列为 v2 候选。

### 为什么没有自动 Goal / handoff

- 自动 Goal 会产生多轮自主调用，风险较高，应由用户显式开启；
- 自动新建/归档会话影响更大，已有 `dsh-session-handoff` 等专门插件；
- 锚点文件可以作为未来交接的干净状态来源。

## 2. 与 DSH 现有能力的关系

DSH 0.3 的标准预设内置 `compaction-basic`：上下文压力升高时，保留最近历史，把更早的平衡区间交给一次模型摘要请求，替换成压缩检查点。它解决“窗口装不下”和“旧历史太大”。

本插件补的是另一层：**任务状态锚点不依赖压缩摘要的措辞**，压缩后仍能按关键词回到原始事件，执行指令也不会只换来状态汇报；工作回合还会要求结构化完成确认，未确认时尽量续跑，不能靠“跑一点就汇报”绕过。

官方可选插件 **Timeline**（`@deepseek-ai/dsh-timeline`）面向人的任务树、进度条和定时报告；它和本插件互补：Timeline 负责面向人的任务视图，本插件负责面向模型的任务锚点、历史回查和执行守卫。

## 3. 开源调研与取舍

调研日期：2026-12-16。以下为公开项目/文档当时的 README 或文档，设计上的采用与不采用都基于这些材料。

| 来源 | 关键做法 | 本插件采用 | v1 不采用 |
|---|---|---|---|
| [context-mode](https://github.com/mksglu/context-mode) | 大工具输出留在本地索引，模型只取所需；压缩时保留一个约 2 KiB 的状态块；`ctx_resume` / `ctx_search` 回查 | 有界任务状态块；检索式回查；大输出不直接抄进锚点 | 工具输出沙箱化/本地 SQLite 索引（需要额外运行时和改写工具链） |
| [claude-mem](https://github.com/thedotmack/claude-mem) | 自动捕获会话观察；生成紧凑索引；用 search → timeline → get 渐进式取详情；新会话从简洁记忆开始 | “常驻小块 + 按需取详情”的层次；回查工具返回有界片段 | 常驻后台观察进程、SQLite/向量库、跨会话同步 |
| [dsh-claude-mem](https://github.com/Bleed00/dsh-claude-mem) | 在 DSH 上用 `agent.inject()` 注入记忆，暴露 `mem_*` 工具，`turn-stopping` 可做会话摘要 | 以 DSH 事件/工具/系统上下文为扩展点；自有注入以非用户 source 标记 | 依赖 claude-mem worker、持久化跨会话记忆 |
| [Cline Memory Bank](https://docs.cline.bot/best-practices/memory-bank) | `activeContext.md`、`progress.md` 等结构化 Markdown；由模型在里程碑更新 | 锚点字段（目标/约束/决策/已完成/未完成/下一步/文件）；模型主动更新 | 多文件文档体系、每轮读全部文件、人工维护流程 |
| [Letta / MemGPT](https://www.letta.com/blog/agent-memory) | core memory 块常驻上下文，可由模型编辑；另有检索式归档记忆 | 常驻、可编辑、长度受限的任务锚点 | 完整记忆 OS、人格/用户/项目多块、自动归档与工具调用调度 |
| [Memex](https://github.com/QiuXu-Tech/memex) | L1/L2/L3 分层档案、混合检索、证据验证、冷热分层 | “摘要不够就回查原始证据”；结果带来源 seq | 10M/100M 级存储、SQLite FTS/向量/冷分层与证据验证 |
| [dsh-session-handoff](https://github.com/iuuuuuuuu/dsh-session-handoff) | 在上下文超限前把会话交接给新会话；按 facts/checkpoints/tail/summary 分层；防压缩失败死锁 | 分层连续性的思路；把压缩摘要视为可回查证据；未来 v2 交接入口 | v1 不自动创建新会话、不自动归档源会话 |
| [dsh-plugin-memory](https://github.com/justhalfbit/dsh-plugin-memory) | 纯 Markdown 记忆、模型主动写入、可选自动蒸馏；注入去重（以可见 surface 为准）、压缩后补注入、预算控制、KV cache 友好 | 注入去重/预算/稳定性意识；锚点不按每轮变化；工具语义清晰 | 跨会话项目记忆、设置页、自动 LLM 蒸馏 |
| [PlugMem](https://github.com/TIMAN-group/PlugMem) | semantic / procedural / episodic 三类记忆，图结构，压缩与演化 | 未来记忆分类（事实、做法、经历）的参考 | 图谱、嵌入、LLM 记忆抽取管线 |
| [Lost in the Middle](https://arxiv.org/abs/2307.03172) | 长上下文中部信息利用下降的经典研究 | 用稳定的短锚点对抗“中段被忽略”；给回查工具 | 不把某个上下文长度阈值等同于全部问题 |
| [LongMemEval](https://github.com/xiaowu0162/LongMemEval) | 评估长期记忆：信息抽取、多会话推理、时间推理、知识更新、拒答 | 锚点支持“已完成/未完成/已更新”状态；回查保留证据 | 本插件不声称在 LongMemEval 上通过基准测试 |

### 设计取舍

- **不是再做全局长期记忆库**：跨会话记忆已有 `dsh-plugin-memory`、`claude-mem`、Memex 等方案；本插件只处理同一会话长起来后的工作状态连续性。
- **不自动创建 Goal**：`/longguard` 不启动自主循环；需要多轮自主推进时使用 DSH 原有 Goal 机制。
- **不做自动 handoff**：本插件的锚点文件可以为将来的交接提供干净状态，但 v1 不改会话生命周期。
- **不是“固定唯一路径”式上下文**：锚点是可编辑、可清空、可暂停的工作状态，不是不可更新的硬编码摘要。

## 4. 实现要点

- 锚点 JSON 按会话保存为 `<dataDir>/sessions/<sessionId>.json`，原子写入。
- 通过 `systemPrompt.context` 注入任务锚点，只有进入长会话模式或已有锚点时才输出；`required: true`，避免被其他插件的 runtime-context 抑制开关隐藏。
- 注入卡片只包含慢变化内容：初始用户请求（前 3 条）、锚点、压缩次数、维护说明。轮次和实时压力只出现在 `/longguard status`。
- 历史回查扫描 `session.snapshotEvents()`，覆盖 user/assistant 文本、非 `longguard_*` 工具调用/结果、压缩摘要；用户消息和压缩摘要权重更高；`longguard_*` 自身工具调用/结果被排除；结果带 seq，有界裁剪。
- 执行守卫监听 `agent/turn-stopping`，通过 `agent.steer()` 注入 `source.kind = "long-session-guard"` 的纠偏消息（DSH v4 要求 producer-owned source；`MessageSourceMap` 条目声明在 `index.d.ts`）。
- 零工具路径：本回合工作工具调用为 0、最后真实用户消息识别为执行指令时纠偏，每回合最多 `nudgeMax` 次。
- 工作回合完成确认路径（v1.1）：本回合有非 `longguard_*` 工作工具调用时，若没有调用 `longguard_task_complete` 且没有调用 `ask_user_question`、未中止，就自动续跑；每回合最多 `completionNudgeMax` 次。完成判断完全不读取助手回复文本，只依赖工具行为与结构化完成调用；`longguard_task_complete` 要求 `summary` 与 `requirement → evidence` 的 `checks` 清单。完成确认之后再次调用工作工具会清除本回合确认状态。`ask_user_question` 视为等待用户输入的允许停止。
- 锚点/回查工具参数在插件内部校验；不新增会话事件类型；无 npm 依赖、无网络请求。

## 5. 本机验证记录（2026-12-16 ~ 2026-12-17）

### 自动化

`test/run.mjs` 使用安装的 Electron Node 运行，当前结果：**23 passed, 0 failed**。

覆盖：指令识别、配置钳制、锚点合并与校验、锚点卡片边界与转义、会话事件折叠、历史回查、短/长会话注入开关、锚点工具读写、零工具执行守卫的触发/上限/不触发分支、工作回合完成确认（工具回合未确认续跑、结构化确认后放行、确认后又工作重新续跑、`ask_user_question` 允许停止、不按助手措辞判断、每回合续跑上限）、锚点/完成工具参数校验、子代理忽略、命令与状态输出、真实轮次回放、`/longguard off`/`on` 与全局 `injectEnabled: false` 边界。

`test/c67-guard-fixture.json` 是从真实长会话 `session-c67a16dd-c4d4-489b-a0d6-4e1f8dc4e3b6` 的失败轮次抽取的最小事件回放：

- 第 324、325 轮：用户明确说“执行任务”，0 个工作工具调用，满足守卫触发条件；
- 第 326 轮：有 2 个 `pwsh` 调用，不满足零工具条件，不触发。

### 实机

- `plugin_manager install_bundle` 返回 `application: "applied"`、`warnings: []`；profile 的 `package.json` 已加入 `@local/long-session-guard` link。
- `plugin_manager` 列表中 `include:long-session-guard` 为 `enabled: true`、`fiberPhase: active`。
- 本会话安装后实际收到了插件注入的 `<long_session_anchor>`；`longguard_anchor_update` / `longguard_anchor_get` / `longguard_recall` 已真实调用成功。
- 另一个已存在的长会话在安装后自动调用了 `longguard_anchor_get` 与 `longguard_anchor_update`，并写入了自己的任务锚点。
- UX 复核：初次评审给出 4 项 P1；修复后复验未完成清单 0。随后又修正了全局 `injectEnabled: false` 时 `/longguard on` 误报、off 生命周期文案、rootOnly 说明和空锚点提示中的旧字段名。
- 源清单独立复核先后发现执行指令识别的假阳性（“不执行任务”“执行任务吗”“是否可以执行任务”“是否应该执行任务”“能不能现在开始任务”等被识别为授权）和少量漏报（“好的，继续”“执行任务，谢谢”“那开始吧”等）；已改为按子句检查最后一小句的疑问/条件/否定标记，并处理礼貌语和连接词，加入对应的核心与集成测试。
- 运行时修复（v1.0.1）：DSH 0.3 的会话格式 v4 拒绝 legacy `{kind:"plugin"}` source。目标长会话 c67 在 19:58 的“执行任务”回合因此停在 `step/start` 并报“本轮运行失败”；日志中没有 `kind="plugin"` 的持久消息。已将纠偏消息 source 改为 `long-session-guard`，并在 `index.d.ts` 声明 `MessageSourceMap` 条目；用当前安装的 DSH v4 `assertV4RowAdmission` 验证：legacy source 被拒绝，新 source 被接受。
- 真实触发证据：目标长会话在 12-16 20:20 的第 330 轮实际记录了 2 次 `long-session-guard` 纠偏（inbox 与 user/message 各一条，共 4 条日志），新 source 正常写入，v4 “本轮运行失败”错误不再出现。
- 但这轮之后模型仍只多做了 1 个工具调用就结束；12-17 01:54 的第 360 轮在 18 个工作工具调用后又汇报“还没达到要求”。日志显示旧 Goal 已在 12-16 03:08 完成，之后没有活跃 Goal；v1 守卫又只在零工具回合触发，所以这些“跑一点就汇报”的回合没有被接住。用户 12-17 的反馈促成了 v1.1 的结构化完成确认设计。
- **v1.1 完成确认路径尚未在真实模型回合中验证**：23 项自动化测试覆盖了其机械行为，但真实模型首次使用 `longguard_task_complete`、以及 `ask_user_question` 例外和续跑上限的实际效果仍需在目标会话复验。
- **没有做真实模型 A/B**：v1 验证的是机械行为；真实 300+ 轮任务中的准确率/完成率提升需要在具体任务上对比。
- **没有浏览器视觉验证**：插件页行、详情页、图标在真实浅/深主题与 30px/36px 下的渲染未目视验证。

## 6. 后续路线

1. 可选自动锚点蒸馏（模型在后台从新回合提炼增量，写入前需合并/审计）。
2. 跨会话交接：以锚点为 seed，结合 `dsh-session-handoff` 思路开新会话。
3. 仅根会话可见的工具限制（目前工具全局注册，子智能体能看到锚点工具但调用会被拒绝）。
4. 设置页/UI 面板：查看/编辑锚点与注入开关。
5. 真实长任务上的 A/B 评估与阈值调优。
6. 独立验收验证：用机器检查或独立复核子智能体替代“模型自宣完成”，进一步降低误报完成的风险。
