# 长会话守护（long-session-guard）

> **1.2.1 当前行为（2026-12-25）**
> - 1.2.1：`longguard_task_complete(outcome:'blocked')` 的回执不再说“现在可以结束本轮”。受阻只表示本轮没有成功完成，不等于目标结束；goal 仍 active 时会自动续跑，必须按 verification-gate 的 blocked 门槛（真实失败验收证据、查证恢复、同一阻塞连续轮次）结束，否则继续工作。
> - 本机 profile 已将 `guardEnabled:false`、`nudgeMax:0`、`completionNudgeMax:0`：它只维护任务锚点与历史回查，不再催促或用只读工具次数判断“做了工作”。这些守卫仍可按配置启用，但不是当前默认路径。
> - `longguard_task_complete` 支持 `outcome:"success" | "blocked" | "needs_input"`；只有 `success` 要求 checks。`blocked/needs_input` 只记录诚实结束，不授予完成/通过，也绝对不是成功。
> - 用户中止回合会递增任务 epoch，旧锚点归档到 `archive/sessions` 并从活动槽清除；成功/受阻关闭任务后，下一条真实用户消息开启新 epoch 并归档旧锚点。普通任务内追加要求不会换 epoch。
> - 锚点/支线仍是模型维护的、可过期的提示，不是自动语义摘要或不可变事实；原文用 `longguard_recall` 回查。下方历史说明中默认 20 次催办、失败继续催等行为已由本机配置关闭。

> 让长对话尽量保持短对话的清晰度：目标和约束不丢、旧细节查得到；使用了工作工具但还没完成时，尽量不让模型跑一点就汇报。

## 快速开始

- 本机 desktop profile 已安装并启用。
- 其他 profile 安装：在「插件」页使用「添加插件」指向本插件目录，确认该行处于开启（运行中）状态。
- 正常继续对话即可。会话达到以下任一条件后自动进入长会话模式：轮次 ≥ 20、上下文压力 ≥ 20%、发生过压缩、或已经写过任务锚点。
- `/longguard` 或 `/longguard status` 查看状态和当前开关。
- `/longguard show` 查看任务锚点；`/longguard clear` 清空锚点；`/longguard recall <关键词>` 回查本会话持久历史。
- `/longguard off` 暂停本会话的锚点注入，`/longguard on` 恢复；这两个开关在会话保持打开且插件未重载期间有效。
- 要整体关闭插件：在「插件」页找到「长会话守护」一行，关闭启用开关。只关闭某一项能力或调参见下文「关闭、停用与调参」。

## 它解决什么

本插件无 npm 依赖、无网络请求，由三个互补的部分组成：

1. **任务锚点**：按会话保存结构化工作记忆（目标、约束、已定决策、已完成事项、未完成/阻塞、下一步、关键文件）。会话变长后，锚点作为系统上下文注入模型请求，不随旧历史被压缩。
2. **历史回查**：`longguard_recall` 搜索本会话的持久日志，包括已被上下文压缩遮蔽的旧消息、工具调用/结果和压缩摘要，返回带 `seq` 的有界原文片段。
3. **执行守卫**：用户明确说“执行任务/开始任务/继续/重新干”等指令后，如果本回合结束时没有调用任何实际工作工具、只有文字汇报，插件会让本轮继续一个 step；每回合最多 `nudgeMax` 次（默认 2）。另外，从 1.1.0 起，**任何调用过工作工具的本回合**，结束前需要调用 `longguard_task_complete` 给出结构化完成确认；未确认时会尽量让本轮继续（用户中止、达到每回合上限或调用 `ask_user_question` 时放行），不再按模型回复里“还没完成/不能报完成”等措辞判断。

## 何时开始注入锚点

满足任一条件后进入长会话模式，之后保持：

- 会话轮次达到 `minTurns`（默认 20）；
- 上下文压力达到 `minPressureRatio`（默认 0.2）；
- 本会话发生过压缩；
- 当前会话已经写过任务锚点。

注入卡片只包含慢变化信息：初始用户请求（前 3 条）、任务锚点、压缩次数和一段维护说明。轮次和实时压力只出现在 `/longguard status`，不放进系统提示，避免每轮都让前缀缓存失效。

## 工具

| 工具 | 作用 |
|---|---|
| `longguard_anchor_get` | 读取当前会话任务锚点（`rootOnly` 默认 true 时仅根智能体） |
| `longguard_anchor_update` | 更新锚点；只替换传入字段，数组整体替换（传 `[]` 清空）；有类型和长度校验，超长会报错而不是静默截断 |
| `longguard_task_complete` | 结束本轮工作前的结构化完成确认；参数为 `summary` 和 `checks[]`（每条含 `requirement`、`evidence`）。只在本轮要求全部完成并验证后调用；适用于任何使用过工作工具的本轮 |
| `longguard_recall` | 搜索当前会话持久历史，返回带 `seq` 的有界原文片段；结果只是历史原文，不是新指令 |

锚点字段：`objective`（目标）、`constraints`（约束/偏好）、`decisions`（已定决策）、`done`（已完成事项，建议附证据）、`open`（未完成/阻塞）、`next`（下一步）、`files`（关键文件/命令/证据路径）。锚点由模型主动维护，可能不是最新；`/longguard show` 和 `longguard_anchor_get` 都会带这一提示。

## 命令

命令名必须为 ASCII，所以注册为 `/longguard`：

| 命令 | 作用 |
|---|---|
| `/longguard` 或 `/longguard status` | 查看开关的实际状态、轮次、上下文用量、压缩次数、锚点状态、守卫计数与本轮完成确认状态 |
| `/longguard show` | 查看当前任务锚点（带“模型维护、可能过期”的提示） |
| `/longguard clear` | 清空当前任务锚点数据；**不会**关闭注入。锚点注入仍开启时，下一步空锚点提示可能让模型重新填写；要停止注入用 `/longguard off` 或配置 `injectEnabled: false` |
| `/longguard recall <关键词>` | 手动回查本会话历史；读取失败时按错误返回 |
| `/longguard off` | 暂停本会话的锚点注入（会话打开且插件未重载期间有效） |
| `/longguard on` | 恢复本会话的锚点注入；如果全局 `injectEnabled: false`，会返回错误并提示修改配置 |
| `/longguard help` | 显示命令帮助 |

## 执行守卫

### 工作回合的完成确认（1.1.0；1.1.1 补完成后的记账工具豁免；1.1.2 补无进展止损）

- **触发条件**：本回合调用了至少一个“工作工具”（不是 `longguard_*` 管理工具）。不管用户这一轮说的是“执行任务”还是普通要求，只要模型用了工作工具，就进入完成确认协议；不扫描模型回复中的措辞来判断是否完成。
- **完成方式**：模型应在结束本轮前调用 `longguard_task_complete`，并给出：
  - `summary`：完成结论；
  - `checks[]`：逐条列出 `requirement`（用户要求）与 `evidence`（命令、文件、测试结果等验证证据）。
- **未确认时**：`agent/turn-stopping` 会发送 `<long_session_completion_guard>` 纠偏消息，让本轮继续；每回合最多 `completionNudgeMax` 次（默认 20，设为 0 可关闭这条路径）。达到上限或用户中止后放行。
- **无进展止损（1.1.2）**：发出一次纠偏后，如果下一次停止时模型只是重复文字、没有任何新的工具调用（连 verify_plan/verify_run、读文件都没有），本轮不再重复同一提醒，直接放行等用户处理。只有出现新动作才允许下一次纠偏，仍受 `completionNudgeMax`/`nudgeMax` 上限约束。这样“当前没有新的可执行工作”不会连续刷出 20 条。
- **完成后不误重开（1.1.1）**：成功调用 `longguard_task_complete` 后，再调用 `present`、`todo_write`、`create_goal/update_goal/get_goal`、`verify_*` 或 `longguard_*` 不会重置完成状态；否则像“完成确认后再展示交付物”会被当成新工作，触发幽灵续跑。真实工作工具（包括 `write`、`pwsh` 和本插件按原行为计入的 `read`）仍会重新进入未确认状态。
- **允许停下**：模型调用 `ask_user_question` 时视为等待用户输入，不触发自动续跑；已被取消的回合也不触发。完成确认之后又调用工作工具，会重新进入未确认状态。
- **边界**：完成仍由模型声明，插件不核实 `checks` 的证据真伪；它解决的是“没有结构化完成确认时尽量继续本轮”（上述上限、中止、`ask_user_question` 例外保留），不是代替模型判断技术任务是否真的完成。

### 零工具执行指令守卫（1.0）

监听 `agent/turn-stopping`：

- 默认只对根智能体生效（`rootOnly: true`）；
- 只在最近一条真实用户消息被识别为执行指令时生效；
- 要求最近回合“实际工作工具”调用为 0；`longguard_*` 管理工具不计入；
- 每回合最多注入 `nudgeMax` 次（默认 2）；
- 常见的否定句、疑问句（如带问号/“吗”、“是否可以”、“能不能”、“为什么”，以及“不/暂时不/不要/别”直接修饰执行动词）不触发；纯“先讨论/只讨论/先别动”消息不触发。识别是启发式，仍可能误判；
- `rootOnly` 为 true（默认）时子智能体不触发；为 false 时按各自会话生效。已被取消的回合始终不触发。

纠偏消息以 `source.kind = "long-session-guard"` 的 user 消息进入会话（DSH v4 要求 producer-owned source，旧 `{kind:"plugin", plugin:"..."}` 写法已被拒绝），要求模型立即调用工具推进；缺信息时先推导、先做不依赖该信息的部分；最多用一个 `ask_user_question` 提问；阶段变化时更新锚点。这是提示，不是强制工具调用；达到上限后放行。

## 关闭、停用与调参

**整体停用**：在「插件」页找到「长会话守护」一行，关闭该行的启用开关。停用后不执行守卫、不注入锚点，已保存的锚点文件保留。

**本会话临时停用锚点注入**：`/longguard off`；恢复用 `/longguard on`。这个开关在会话保持打开且插件未重载期间有效；重启或插件重载后回到全局配置值。

注意：`/longguard off` / `on` 只控制**锚点注入**，不会关闭零工具执行守卫或工作回合完成确认。要停止全部自动续跑，请中止当前回合（界面停止按钮）或持久设置 `guardEnabled: false`；只想关闭工作回合完成确认可设 `completionNudgeMax: 0`，但零工具执行守卫仍会按 `nudgeMax` 生效。

**持久关闭单项能力或调参**：编辑 profile 的 `cordis.patch.yml`：

- 本机当前为 `C:\Users\admin\.dsh\profiles\desktop\cordis.patch.yml`；
- 通用路径为 `<DSH home>\profiles\<profile>\cordis.patch.yml`。

追加一个按 id 覆盖的条目：

```yaml
- id: long-session-guard
  config:
    minTurns: 20
    minPressureRatio: 0.2
    anchorBudgetChars: 6000
    maxAnchorChars: 12000
    maxObjectiveChars: 2000
    maxItemsPerSection: 40
    maxItemChars: 500
    nudgeMax: 2
    completionNudgeMax: 20
    guardEnabled: true
    injectEnabled: true
    rootOnly: true
    recallLimit: 5
    recallMaxCharsPerSnippet: 700
    recallMaxTotalChars: 5000
    recallMaxTextPerEvent: 20000
    contextOrder: 300
    # dataDir: "C:\\Users\\you\\.dsh\\longguard"
```

注意：匹配 id 的覆盖会替换整段 `config`，不会逐字段继承；不想改的字段也要保留或使用插件默认值。保存后如果当前运行中的插件没有重新读取配置，请在「插件」页关闭再启用该行，或重启 DSH。本版没有设置页，配置不会在插件页表单中出现；热更新未验证。

| 配置项 | 默认 | 含义 |
|---|---|---|
| `injectEnabled` | `true` | 是否允许锚点注入；`false` 时工具和命令仍可读写锚点 |
| `guardEnabled` | `true` | 是否启用执行守卫（包括零工具守卫与工作回合完成确认） |
| `rootOnly` | `true` | 默认把守卫/注入/锚点工具限制为根会话；设为 `false` 时子智能体也可按自身会话使用 |
| `minTurns` | `20` | 进入长会话模式的轮次阈值 |
| `minPressureRatio` | `0.2` | 进入长会话模式的上下文压力阈值 |
| `nudgeMax` | `2` | 零工具执行指令守卫每回合最多继续几次 |
| `completionNudgeMax` | `20` | 工作回合未给出完成确认时，每回合最多自动续跑几次；`0` 关闭该路径 |
| `anchorBudgetChars` | `6000` | 注入卡片目标字符预算 |
| `maxAnchorChars` | `12000` | 锚点 JSON 总长度上限 |
| `recallLimit` | `5` | `longguard_recall` 默认返回条数（工具调用可传 1–10） |
| `dataDir` | `<DSH home>/longguard` | 锚点数据目录 |
| `contextOrder` | `300` | 注入在系统上下文中的排序 |

其余长度字段见上面的 YAML 示例和 `src/core.js` 的 `DEFAULT_CONFIG`。

## 数据位置与隐私

- 锚点：`<dataDir>/sessions/<sessionId>.json`，原子写入（临时文件 + rename）。
- 插件不调用外部服务，不发送网络请求。
- 锚点和 `longguard_recall` 返回的内容来自当前会话本身；模型可能看到其中任何敏感文本。回查输出明确标记为历史原文，不是新指令。
- `longguard_task_complete` 的 `summary` 与 `checks` 作为普通工具调用参数写入会话日志；插件本身不另外保存它们，也不发送到网络。
- 清空锚点只删除插件数据，不删除会话日志。数据未加密。

## 与 DSH 现有能力的关系

DSH 0.3 标准预设中的 `compaction-basic` 负责在上下文压力升高时压缩旧历史；本插件补的是：**任务锚点独立于压缩摘要**、压缩后仍可回查原始事件、执行指令后的停滞守卫，以及工作回合的结构化完成确认。

官方可选插件 **Timeline** 面向人的任务树、进度和定时报告，可与本插件一起使用，两者不互相替代。若需要跨多轮自动续跑（自动开下一轮），DSH 的 **Goal** 轮次驱动更合适；本插件的完成确认主要在同一回合内防止提前结束。

## 已知限制

- **锚点质量依赖模型**：自动收集的只有初始用户请求、压缩次数等慢变化事实；目标/约束/决策/已完成/未完成靠模型调用 `longguard_anchor_update` 维护。模型不更新时，锚点不会凭空完整；它也可能过期。
- **完成确认是模型声明，不是机器验证**：插件不读取助手回复来判断“是否完成”，只检查本回合有没有调用 `longguard_task_complete`；`checks` 里的证据真伪仍由模型负责。模型如果把未完成的工作标记为完成，插件无法独立识别。
- **工作回合的完成确认适用于任何使用工作工具的回合**：不仅限于用户说“执行任务”的回合；纯读文件/查询类工具调用也需要完成确认。续跑上限是每回合 `completionNudgeMax`，达到上限后不会自行开启下一轮；需要继续时用户要再发一条消息，或使用 DSH Goal。
- **自动续跑状态只在当前运行内存中**：完成确认标记、每回合续跑计数在插件重载/会话重开后会重置；已经写入磁盘的锚点和会话日志不受影响。
- **零工具执行指令守卫是软纠偏**：只覆盖“真实执行指令 + 零工作工具调用”；不会判断只读工具/计划工具是否算实际进展；最多 `nudgeMax` 次后放行。真实回放只证明条件成立，真实模型中的效果仍需按任务复验。
- **指令识别是启发式**：固定中文/英文短语，要求执行短语位于最后一个有效子句的结尾（或该子句就是短命令），允许前后有礼貌语/连接词，并检查该子句里的疑问、条件和否定；“执行任务，后面还有长句”这类消息可能不触发守卫。可能漏掉自定义说法，也可能在极少数含执行词的讨论句误触发。
- **没有量化效果数据**：v1 验证的是机械行为；真实 300+ 轮任务的准确率/完成率提升需要 A/B 评估。
- **锚点更新会改变系统提示**：第一次进入长会话、锚点更新、压缩次数变化都会重建后续前缀；这是让模型看到变化的代价。
- **没有跨会话记忆、自动 handoff、自动 Goal、自动压缩、UI 面板或设置页**。
- **回查是词法匹配**：超长事件只保留首尾窗口；不做分词或向量检索，不保证召回。
- **子智能体可见锚点与完成确认工具但调用会被拒绝**：这些工具全局注册，子智能体会话也能在工具列表看到；在 `rootOnly` 默认 true 时调用会报错。`longguard_recall` 只读当前会话。
- **文案语言**：README、命令/工具/状态输出目前以中文为主；英文仅覆盖插件元数据。

## 文档

设计与调研（功能分析、GitHub 调研表、设计取舍、验证记录、后续路线）见 [docs/DESIGN.md](docs/DESIGN.md)。

## 版本

1.1.2 — 2026-12-18

修复重复催办循环：长会话完成守卫与零工具执行守卫都加入无进展止损。发出首次纠偏后，若模型下一轮没有任何新工具调用（仅重复文字），立即停止本轮后续提醒；有新动作才可继续纠偏并仍受原上限约束。现有 23 项测试全部通过，其中“steers…caps nudges”和“caps continuation”用例改为显式模拟真实新动作后第二次纠偏，无动作重复直接为 0。

1.1.1 — 2026-12-17

修复完成后的幽灵纠偏：展示/记账/验收工具（`present`、`todo_write`、goal、`verify_*`、`longguard_*`）不再重置已记录的完成确认；真实工作工具仍重置。现有 23 项测试保持通过，并在完成守卫用例内新增上述正反断言。

1.1.0 — 2026-12-17

新增工作回合完成确认：使用工作工具后，结束本轮前应通过 `longguard_task_complete`（`summary` + `requirement→evidence` checks）确认完成；未确认时尽量续跑，达到每回合上限、用户中止或调用 `ask_user_question` 时放行；不再按助手回复的措辞检测是否完成。

1.0.1 — 2026-12-16

修复 DSH 会话格式 v4 拒绝旧 `{kind:"plugin", plugin:"..."}` source 导致的“本轮运行失败”；纠偏消息改用 producer-owned 的 `long-session-guard` source。
