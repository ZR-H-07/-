# 独立验收门禁（verification-gate）

> **1.4.0 当前行为（2026-12-25，优先于下方历史版本说明）**
> - 只有 `verify_run({stage:"final"})` 能改变完成门禁；`stage:"local"` 只是诊断，不覆盖最终记录，也不会触发催办。
> - 最终结果绑定任务 ID、源清单哈希、检查定义和工作序号；完全相同的候选快照复用上次结果，不重复执行。
> - 同一失败签名连续达到 `maxSameFailureAttempts`（默认 2）后停止自动最终验收；需要用户新消息或 `/verify retry`。中间修改只使旧 PASS 过期，不要求每次修改都验收。
> - 1.8.0 按 GitHub 公开实现改进停滞判断：失败指纹规范化时间戳、耗时、UUID 等噪声；同签名连续失败不因换解释/改空格重置。`verify_research` 每次只解锁**一次**目标实验；若相同失败再出现，下一次停滞必须先用 `verify_escalate` 独立诊断（仅一次），随后查证轮次用完即受阻。新增总失败预算 `maxFailedFinalChecks`（默认 6），即使错误形态不断变化，累计失败最终验收达上限也必须用户 `/verify retry`；不将失败/上限截断冒充成功。
> - 1.9.0 吸收 OpenHands 的 action-error 模式：在当前真实用户任务内，相同工具调用连续 3 次报错（`maxRepeatedToolErrors`，设 0 可关）忽略模型换解释文字和错误时间戳，下一次工作工具调用前进入查证恢复并拒绝写入；一次成功结果或新用户消息会清零。只识别明确 isError/error 的失败工具结果，不把普通文件读取/轮询本身当偷懒，也不假装覆盖所有语义循环。
> - 停滞先进入**查证优先恢复**：工具层暂停写入/最终验收，只允许只读、搜索、提问或受阻。`verify_research` 要求实际来源、新发现、可检验假设和下一步实验；核验本地文件存在/web URL 形式，记录后恢复一次写入。默认最多 2 轮，仍无解只能受阻。它不是自动搜索，也不能验证模型是否真正理解资料。
> - 恢复阶段可按结果调用一次 `verify_escalate`：启动全新上下文、工具层只读的诊断子代理，携带原始任务、最近失败与查证记录。配置 `recoveryProvider` + `recoveryModel` 可将独立诊断路由到更强模型；不配置则继承当前模型。每轮最多一次，超时/非 completed/空输出不授予通过也不解除写入暂停。它是概率性第二意见，不是能力保证。
> - 恢复阶段可用 `verify_search` 让插件实际调用 Host 网页搜索服务（每轮最多 3 次），返回标题/链接/摘要供打开核实；外部内容按不可信资料处理。搜索本身不解除写入暂停，仍须 `verify_research` 记录经过核实的来源与假设。没有搜索服务或搜索无结果时只能换本地查证或受阻，不能冒充找到答案。
> - 1.10.0 配套修改版 DSH 核心：监听 `agent/final-message`。纯文字完整候选先由核心缓冲，未验收/过期时返回 `{kind:'reject'}`，候选文字不进入界面或会话日志，只把纠错送回模型。**不存在拒绝达上限就放行未验证文字的降级**；`maxFinalRejections` 只决定何时提示模型停止试改并改用 `blocked/needs_input`。纯问答直接放行；明确 blocked/needs_input 可以有说明地结束，但不是成功。依赖本机核心 v2，原版 DSH 无该事件。
> - **1.11.0（2026-12-25）堵住“反复停止”的出口**：① 本轮有工作工具时 `longguard_task_complete(outcome:'blocked')` 不再无条件接受，必须有当前回合、当前快照的真实失败 `verify_run(stage:'final')` 记录，且同一失败达到 `maxSameFailureAttempts`、查证恢复走完（或失败总预算用尽）。② goal active 时 `update_goal action:'blocked'` 也受同一证据门槛，并要求同一 `blocked_reason` 规范化指纹在连续 `goalBlockedAfterConsecutiveRounds`（默认 3）个 goal 轮重复；换理由、verify PASS 或新人工消息会清零。③ goal 自动续跑轮中，未调任何工具且未完成/受阻/提问的纯文字最终回复由 `agent/final-message` 直接拒绝。④ `update_goal action:'complete'` 也走与 `longguard_task_complete(success)` 相同的验收门禁。⑤ `goal-round-driver` 以 `round-limit` 阻塞 goal 时，自动把 `maxGoalRounds` 加 `goalRoundLimitExtensionStep`（默认 20）并 `resume`，直到 `goalRoundLimitExtensionCeiling`（默认 80），可设 `goalRoundLimitAutoExtend:false` 关闭。已知限制：语义等价与“是否诚实”仍由模型判断；插件只能机械约束“有没有真实失败证据、同一理由是否重复、有没有实际工具调用”。
> - **1.12.0（2026-12-25）单写者文件租约**：`singleWriterLock` 默认开，独立于验收档位（`gateMode:off` 也不绕过）。`write/edit/apply_patch` 在工具执行前按规范绝对路径（Windows 忽略大小写）取得会话租约；其他会话或并行子代理持有同一路径时直接拒绝并指出占用者。同一会话可重入，租约在此会话 `turn/end`、agent dispose 或 `writeLeaseTtlMs`（默认5分钟）后释放。`apply_patch` 解析允许前导空白/制表符的 Add/Update/Delete File 与 Move to 头；移动视为同时申请源/目标。存在的路径经 `realpathSync.native` 消解符号链接/junction/Windows 8.3 短名，尚不存在的新文件则规范化其最近存在的父目录。默认串行模式下，白名单外的 shell（无法证明只读，包括测试/构建和写型命令）可以运行，但必须先取得该会话独占的全局写屏障；屏障期间其他会话不能取得任何文件租约或自己的写屏障，直到 turn/end/释放/TTL。并行许可开启时更严格：shell 只允许白名单只读命令（Get-ChildItem/Get-Content/Get-Item/Get-FileHash/Get-Location/Get-Process/Get-Date/Test-Path/Select-String/Select-Object/rg，以及 git status/diff/log/show/rev-parse/ls-files 的无写选项形式），可串联仅由这些命令组成的只读管道；禁止重定向/脚本块/括号/分号/变量或子表达式展开/双引号/反引号，也禁用 `git --output`/`--ext-diff` 与 `rg --pre` 等写/执行选项。无法解析目标的通用工作工具（如任意代码执行器）在单写者模式下一律拒绝，不只是并行模式；verify_run 的自定义检查命令可能写文件，必须取得同一把全局独占写屏障；并行许可开启时仅在 router phase 为 done/main（planner 或 workers 已结算完成）后放行，规划/执行期间拒绝；fork 子代理继承 root 会话许可。已知边界：只保护插件观察到的 Host 工具调用；不保护进程外程序改写；跨 Host 进程不共享租约；禁用这些通用工具会限制能在代码里任意写文件的正常任务，只能由用户显式设置 `singleWriterLock:false` 关闭。
> - **1.13.0（2026-12-25）相近盲审反馈去重**：盲审失败也计入失败连续次数。对规范化文本（去除 VERDICT 行、标点、空白，数字归一）计算字符二元组 Dice 相似度；若上一次也是盲审失败且相似度达到 `reviewFeedbackSimilarityThreshold`（默认0.72），连续次数累加。达到 `maxSameFailureAttempts` 后进入查证优先恢复，后续写一版就再次 final 会被拒绝，不会为实质相同的反馈重复付费。完全不同反馈重新计1次；PASS、新用户消息或本地检查失败会清空上一反馈。该机制只能识别反馈文本的表面近似，不能证明两次修改语义等价，也不是语义审核去重；模型换一种措辞表达同一缺陷时可漏判。
> - **1.14.0（2026-12-25）开启并行许可即自动规划/分发**：`experimentalAutoParallelRouter` 默认改为 true。会话面板/策略把 `parallelSubagents:true` 且未显式设 routingPolicy/taskRouting 时，有效路由默认 parallel，插件在首个工作工具前返回等待提示并异步启动只读规划器；只有规划确认 >=2 个独立且无共享写冲突切片，才创建 fork workers，完成后把每个 worker 的 completed/failed 状态与结果 steer 回主会话合并与验收。单线/不确定/格式错误退回主会话。显式 routingPolicy:main 可只保留许可、不自动派发。已更新面板文案。真实宿主E2E（2026-12-25，经用户授权临时注入明确双独立文件任务）：真实planner返回parallelizable=true两切片，2个真实fork workers并行写独立文件并completed回传，主会话read校验通过；测试后恢复配置并清理。证据见 D:\deepseek data\remediation_20261225\e2e-auto-router-result.md。该验证证明机制可运行，不代表任意任务会被正确拆分成并行。另修复：并行许可下只有 router phase 为 done/main 且 worker 全部结算后 verify_run 才放行并取得独占写屏障，避免完成后无法验收。
> - `verify_plan` 不能靠更换源清单路径重置任务；只有用户 `/verify new-task` 或 `/verify reset-plan` 能开启新任务。模型新登记计划不能覆盖已锁定检查。
> - `longguard_task_complete` 支持 `outcome:"success"|"blocked"|"needs_input"`；`needs_input` 表示等待用户决策；`blocked` 自 1.11.0 起必须满足上条的证据门槛才允许记录（两者都绝不计入验证通过或成功完成）。
> - `requireExplicitExecution` 现在表示**用户显式设置的只读模式**，不再根据用户文本启发式猜测授权。并行委派默认不允许；自动规划/worker 在开启会话并行许可且路由非 main 时启用（`experimentalAutoParallelRouter` 默认 true，可显式设 false 关闭）。计划中的自证、语义完整性和最终回复前否决不由本插件保证，见下方“已知限制”。
> - 以下旧版本段落是历史记录，其中“默认强制盲审”“不同清单即新任务”“自动路由默认启用”等已被本节取代。

> 完成前先做三件事：**把用户原话和文件哈希锁成不可变事实**，**让真实命令跑一遍**，再让一个**看不到执行者历史的独立子智能体**对照原始用户消息和实际文件做盲审。没通过，`longguard_task_complete` 会被直接拒绝。

## 为什么需要它

长会话里，模型可能：

- 把“改图/改文件”的意图当成结果，自己批改自己；
- 只看渲染图上手工叠加的标注，不看真实的 PGM/文件；
- 用一条 `mission_finished` 之类的信号冒充“全部要求完成”；
- 从被压缩摘要写错的中间结论继续推导，越修越错；
- 在上下文压缩后忘记用户已经纠正过的数字、方向和禁止项。

本插件补的是**完成前的独立事实校验**和**硬门禁**，不是再写一段提示词求模型自觉。

## 与现有插件不重复

本机 `desktop` profile 已有：

- **long-session-guard / 长会话守护**：任务锚点、历史回查、`longguard_task_complete`、零工具/完成确认纠偏。本插件不注册这些工具，不保存锚点，不做历史检索。
- **global-commands / 全局命令**：写工作区文件前要求 `_source-checklist*.md`、停手后自动复核、`/checklist` `/acceptance` `/violation` `/gate`。本插件不创建源清单、不写它、不注册停手后自动复核，只**读取**已有源清单并校验条目覆盖。
- **running-tasks**：运行中任务显示。本插件不做 UI。

本插件新增的是：

1. `verify_pin`：把真实的用户消息 seq 和文件哈希锁成不可变原始事实；
2. `verify_plan`：把源清单条目 Sxx 映射为真实可执行的检查命令；计划登记后**已有检查不可修改/删除，只能追加**；推荐在第一次工作工具调用前登记，如已开始工作，enforce 模式会要求先补登记计划再完成；
3. `verify_run`：执行真实检查（退出码/输出/耗时）。**桌面 profile 自1.3.8起 `requireBlindReview:false`：只做本地确定性验收，检查通过即可完成，不启动子智能体，不要求用户回复“继续”。** 可选盲审开启时：默认 `stage:'local'` 只本地检查；显式 `stage:'final'` 才启动完成前盲审；重试次数默认不限；
4. `tools.guard`：对**每个使用过工作工具的根会话**生效；即使模型从未登记计划，也拒绝 `longguard_task_complete` 并提示先 `verify_plan`，不会静默放行。未运行/未通过/验收后又有工作工具调用同样拒绝；
5. 验收过期后，在回合无法悄悄结束。装有 long-session-guard 时默认由它负责回合停止前的纠偏，本插件不再重复发提醒，避免两个插件在同一回合叠加成 5+20 条催促（默认 `nudgeWhenLongguardPresent: false`）；本插件仍在 `longguard_task_complete` 被调用时硬性拒绝并给出具体缺少什么的提示。没有 long-session-guard 时本插件自己纠偏。

关于“不可变事实”：本插件与长会话守护的锚点不同。锚点由模型维护、可以被模型改写；`verify_pin` 只能选择真实 `source.kind=user` 的用户消息 seq 和实际文件路径，原文与 sha256 由插件自己读取/计算并追加保存，模型不能传入、改写或删除。锁定内容会独立于压缩摘要，每次重新注入为原始事实卡。该卡片不是锚点的替代，模型仍需以最新用户消息和工具结果为准。

> global-commands 的自动复核是**停手后**的、对写文件工具触发的 changed-file 复核；本插件是**完成前**、由 `verify_run({stage:'final'})` 触发、包含可执行检查和原始用户消息/图片的验收。两者阶段和作用不同，不互相替代。

## 快速开始

1. 在「插件」页安装本目录（或让 `plugin_manager` 以本目录为 `target` 安装），确认「独立验收门禁」开启。
2. 新建一个会话后，模型会看到 `verify_plan`、`verify_pin`、`verify_run`、`verify_status` 四个工具，以及 `/verify` 命令。
3. 正常开始任务。注意本插件不会替你创建源清单；请使用现有流程的 `_source-checklist*.md`（或任务专用文件）。
4. 推荐在开始一个新任务前先调用 `verify_plan` 登记该任务的计划；漏登记也不会绕过门禁：做过工作后调用 `longguard_task_complete` 会被拒绝并提示先 `verify_plan`。`verify_plan` 会自动锁定最近 N 条真实用户消息和源清单文件哈希；需要锁定额外用户消息或输入文件时，再调用 `verify_pin`。然后在调用 `longguard_task_complete` 前：

```text
verify_pin({ messages: [真实用户消息seq], files: ["真实输入文件"] })
verify_plan({ checklist: "_source-checklist.md", checks: [
  { id: "C01", requirementIds: ["S01"], command: "Get-Content 实际文件 | Select-String 期望内容" },
  { id: "C02", requirementIds: ["S02"], command: "python 检查真实产物是否满足约束" }
] })
// 中间迭代：只跑本地检查，不启动子智能体，不能完成
verify_run({ stage: "local" })
// 全部修改完成、交付快照稳定后：启动一次最终盲审
verify_run({ stage: "final" })
```

5. 在桌面 profile 的降摩擦配置（盲审关闭）下：本轮确有工作，`verify_run` 本地检查全部通过、源清单全覆盖即可调用 `longguard_task_complete`，没有子智能体。若显式开启盲审，则 `stage:'final'` 盲审 PASS 才放行；`maxBlindReviewsPerTurn:0` 默认不限同回合重试，由主模型修复后自主复验，不要求用户点“继续”。任何后续工作都会使旧验收过期，重新做本地/可选盲验收即可。完成确认被接受后旧计划失效；问答或只读分析不再被旧计划强制验收。

## 工具

| 工具 | 作用 |
|---|---|
| `verify_plan` | 登记或追加当前任务的验收计划。`checklist` 可指向任务专用源清单（默认 `_source-checklist.md`）；每个 `Sxx` 至少被一个检查覆盖；`check.command` 用当前 shell 方言（Windows 为 PowerShell，POSIX 为 bash）。推荐先登记；默认允许首次补登记以恢复被门禁拦住的工作。**同一个源清单文件内**再次调用时已有检查 id 不可改/不可删，只能追加新 id；传入与当前计划**不同的源清单文件路径**表示开始新任务，会重建计划并丢弃旧任务检查（旧任务检查不再合并）。源清单内容可按用户要求更新，但盲审始终对照 `verify_pin` 锁定的原始用户消息和文件哈希。另会自动锁定最近用户消息和源清单哈希。完成确认被接受后旧计划失效，新任务需要重新登记。 |
| `verify_pin` | 追加不可变原始事实：`messages` 只接受真实 `source.kind=user` 的 user/message seq，插件负责读取原文并保存 text sha256；`files` 只接受真实文件路径，插件计算 sha256/bytes。只追加、不修改；用户用 `/verify reset-facts` 才能清空。 |
| `verify_run` | 执行真实检查并记录退出码/输出/耗时。`requireBlindReview:false`（当前桌面 profile）：只本地检查，通过即可用于完成，不启子智能体。若开启盲审：`stage:'local'`（默认）不启子智能体、不能完成；`stage:'final'` 才在本地检查通过后启动一个只读盲审；`maxBlindReviewsPerTurn:0` 为默认不限，正数才限制本轮次数。盲审只拿到原始用户消息、锁定事实、源清单、真实结果与工作区，无执行者对话；通过且期间无新工作才 PASS。 |
| `verify_status` | 查看门禁开关、当前回合工作工具、计划/覆盖、锁定的原始事实数量、最近一次验收和完成门禁判定。 |

盲审要求逐条列出 Sxx 的 PASS/FAIL/无法验证 与证据（file:line、图片观察或命令原始输出），最后一行必须是 `VERDICT: PASS` 或 `VERDICT: FAIL`。没有明确 VERDICT、任何条目 FAIL 或无法验证，整体都算未通过。

从 1.3.4 起，除盲审的独立**内容真实性**要求外，主模型每次组装上下文还会收到简短的“事实写作硬规则”（`injectGroundingRules: true` 默认）：先读最新权威原始材料、旧稿/摘要/交付物不自证；数字和结论必须保留来源、处理链、工况、验证类型；禁止把计划写成已实现、目标写成已达成、受控仿真写成外场实测、离线结果写成实时结果、有条件结论写成普适结论；改一处后回查全文同类表述（含表格、文本框、图注、嵌入图）。盲审同样执行这些阻断规则并检查全文而非只 diff/被点名段。它们用于在写前和交付前两道环节降低“文生文”漂移，但仍依赖盲审模型独立读取权威原始材料；不能取代人工确认事实底稿，也不能保证模型永不出错。

## 命令

| 命令 | 作用 |
|---|---|
| `/verify status` | 查看状态（同 `verify_status`） |
| `/verify gate off` | 本会话关闭门禁；会话打开且插件未重载期间有效 |
| `/verify gate on` | 本会话重新打开门禁 |
| `/verify allow-late-plan` | 允许本会话在工作已开始后补登记一次计划（迁移/故障恢复用；不会关闭门禁） |
| `/verify reset-plan` | 清空本会话的验收计划与上次验收结果，允许重新登记（用户主动操作；保留原始事实） |
| `/verify reset-facts` | 清空本会话锁定的原始事实与上次验收结果（用户主动操作；保留计划） |
| `/verify help` | 帮助 |

门禁关闭后仍可使用工具查看/执行验收，只是不再拦截完成确认和纠偏。

## 门禁逻辑

- `enforce: true` 时，**没有生效计划本身就是未满足门禁**：默认 `gateWithoutPlan: true`。某个根会话本回合调用过工作工具却没有计划时，`longguard_task_complete` 会被拒绝，提示先 `verify_plan`；这不会影响没有工作工具的纯问答/只读分析（`state.workSeq < 0` 时仍直接放行）。如需 1.2.0 的“只在有生效计划时门禁”旧行为，可显式设 `gateWithoutPlan: false`。
- `tools.guard` 对两类调用生效：① 完成时拦 `longguard_task_complete`，且仅当**当前回合用过工作工具**（会改文件/执行工作/调用子代理等；`read`、`grep`、`web_search`、`cordis_inspect` 等只读工具不算；`plugin_manager` 只有 `list_*` 查询不算工作，`set_plugin`/`install_bundle` 等修改动作仍算）；② 对根模型直接调用全新上下文 `subagent` 时检查 prompt 的【只读取证】交接标记（见 1.3.5 `enforceFreshSubagentReadOnly`）；**`subagent_fork` 及 `verify_run` 内部的最终盲审不经此入口**。
- 计划生效但本回合没有 `verify_run stage:'final'` 的最终记录（`stage:'local'` 自检不算）：拒绝，提示先做 final 验收。
- 已有计划但检查被改写/删除：同一个源清单路径下 `verify_plan` 直接拒绝；只能追加新检查。若传入不同的源清单路径（新的任务专用清单），则视为新任务重建计划，不保留旧任务检查；若同一文件路径被复用为另一项不相关任务，请显式 `/verify reset-plan`。
- 新计划默认允许在开始工作后补登记（`requirePlanBeforeWork: false`），否则会与上一行形成死锁：门禁要求计划，而登记计划又被拒绝。如果你显式开启 `requirePlanBeforeWork: true`，则需用户执行 `/verify allow-late-plan`（仅补登记一次）或 `/verify reset-plan`。
- 计划存在但本回合没有最终 `verify_run({stage:'final'})` 记录：拒绝，提示先做最终验收。
- 最近验收 `FAIL`：拒绝。
- 验收后又在当前回合调用了工作工具：拒绝；用 `verify_run({stage:'local'})` 自检修复，下一轮稳定后再 `stage:'final'`。
- `verify_run` 运行期间出现新的工作工具调用/回合变化/源清单变化：本次验收作废。
- 当前桌面 profile：`requireBlindReview:false`，`verify_run` 仅本地确定性检查，无子智能体；失败就主模型本地修复后重跑，不请用户按“继续”。`requireWorkBeforeFinalReview:true` 仍拦无工作的澄清回合。可选开启盲审时 `maxBlindReviewsPerTurn:0` 默认不限重试，正数才是配置方显式限制；名额不足时不得要求用户回复“继续”解锁。
- 如果本插件校验成功后又调用了工作工具，已经接受的 `longguard_task_complete` 不会被本插件撤销；装有 long-session-guard 时，它自己的完成确认守卫会把该回合重新进入未确认状态并纠偏。默认 `nudgeWhenLongguardPresent: false`：两者都在场时回合停止提醒交给 longguard，本插件只保留完成工具守卫和具体拒绝原因，不重复催促；只有关闭了 longguard 的完成守卫或希望本插件单独兜底时才显式设 `true`。
- 本插件自己的回合停止纠偏也做了无进展止损：发过一次纠偏后，如果模型只重复文字、没有产生任何新的工具调用（包括 verify_plan/verify_run），下一次停止不再重复同一提醒。
- 任务生命周期：成功接受一次 `longguard_task_complete` 后，该计划按时间标记为失效；后续新的用户消息、问答、只读分析不会再触发它。开始新任务时用该任务的源清单重新 `verify_plan`：如果上个任务失败/被放弃、旧计划仍生效，而新任务的源清单路径不同，插件会自动重建新任务计划，不再把旧任务的失败检查合并进来。同一源清单路径被复用时仍按原任务的追加式计划处理，需 `/verify reset-plan` 显式清旧。

## 配置

在插件页关闭，或在 profile 的 `cordis.patch.yml` 中按 id 覆盖（匹配 id 的覆盖会替换整段 `config`，未写字段使用插件默认值）：

```yaml
- id: verification-gate
  config:
    enforce: true
    rootOnly: true
    requireBlindReview: false
    requireChecklistCoverage: true
    gateShell: auto
    checkTimeoutMs: 120000
    reviewTimeoutMs: 600000
    maxChecks: 30
    maxCheckOutputChars: 4000
    sourceMessageLimit: 8
    sourceMessageChars: 1500
    sourceTotalChars: 12000
    reviewOutputChars: 6000
    nudgeMax: 5
    nudgeWhenLongguardPresent: false
    requirePlanBeforeWork: false
    gateWithoutPlan: true
    autoPinMessages: true
    injectPinnedFacts: true
    injectGroundingRules: true
    enforceFreshSubagentReadOnly: true
    requireFinalStageForBlindReview: false
    maxBlindReviewsPerTurn: 0
    requireWorkBeforeFinalReview: true
    pinnedFactsMaxChars: 8000
    # reviewProvider: deepseek-account
    # reviewModel: deepseek-flash
    # dataDir: "C:\\Users\\you\\.dsh\\verification-gate"
```

| 字段 | 默认 | 含义 |
|---|---|---|
| `enforce` | `true` | 是否启用门禁与纠偏；`false` 时工具和命令仍可用 |
| `rootOnly` | `true` | 工具/门禁/纠偏只对根智能体生效 |
| `requireBlindReview` | `true`（代码默认；桌面 profile 已设 `false`） | 是否要求完成前盲审；`false` 时只要求本地可执行检查通过、不启子智能体、完成最快。当前桌面 profile 采用 `false` 以消除每任务数分钟盲审等待和子代理洪流。 |
| `requireChecklistCoverage` | `true` | 是否要求源清单所有 Sxx 都有检查覆盖 |
| `gateShell` | `'auto'` | `'auto'` 只把明显会改文件/执行工作/未知的 shell 命令算作工作；`true` 任何 `pwsh`/`bash` 都算；`false` 不把 shell 计入 |
| `checkTimeoutMs` | `120000` | 单项检查默认超时；单项可用 `timeoutMs` 覆盖 |
| `reviewTimeoutMs` | `600000` | 盲审子智能体超时（大型任务可能需要较长时间） |
| `maxChecks` | `30` | 每个计划的最大检查数 |
| `maxCheckOutputChars` | `4000` | 每个检查结果保存/回传的输出上限 |
| `sourceMessageLimit` | `8` | 盲审最多读取最近多少条真实用户消息 |
| `sourceMessageChars` | `1500` | 每条用户消息的文本上限 |
| `sourceTotalChars` | `12000` | 用户消息的文本预算 |
| `reviewOutputChars` | `6000` | 盲审结论回传给执行者的上限 |
| `nudgeMax` | `5` | 每回合因验收失效而纠偏的最多次数 |
| `nudgeWhenLongguardPresent` | `false` | 有长会话守护时是否也由本插件纠偏；默认 `false`，避免与 longguard 叠加重复催促。设为 `true` 可让本插件也补充具体验收原因 |
| `requirePlanBeforeWork` | `false` | 第一次登记计划时，若当前回合已调用工作工具是否拒绝。默认 `false` 允许补登记以免死锁；显式设为 `true` 可要求计划先于工作，此时迁移可由 `/verify allow-late-plan` 放行一次 |
| `gateWithoutPlan` | `true` | 没有生效计划时是否也拦截工作回合的完成确认；默认 `true`，enforce 下每个做过工作的根任务都必须有计划并验收，纯问答仍不受影响。设为 `false` 恢复旧行为 |
| `autoPinMessages` | `true` | 登记计划以及每次 `verify_run` 前自动补锁最近 `sourceMessageLimit` 条真实用户消息 |
| `injectPinnedFacts` | `true` | 每次组装系统上下文时把已锁定原始事实卡注入根会话（独立于压缩摘要） |
| `injectGroundingRules` | `true` | 每次组装根会话上下文时注入“事实写作硬规则”（先读权威原文、数字/状态须带口径、计划不得写成已实现、改后回查全文）；与盲审的对应阻断规则配套。设 `false` 可关闭写前提醒 |
| `enforceFreshSubagentReadOnly` | `true` | 主会话调用全新上下文 `subagent` 时要求 prompt 含 `【只读取证】` 标记，作为“只读取证/独立审查”的交接声明；缺标记在工具执行前被拒绝并提示用 `subagent_fork`/留在主会话。`subagent_fork`（继承上下文）不受该检查限制；设 `false` 可关闭。 |
| `requireFinalStageForBlindReview` | `true` | `verify_run` 默认（未写 stage 或 `stage:'local'`）只跑本地检查，不启动任何子智能体也不能用于完成确认；显式 `stage:'final'` 才允许最终盲审。设 `false` 恢复未显式 stage 也走盲审的旧语义。 |
| `maxBlindReviewsPerTurn` | `0` | 每回合最多启动几次最终盲审；**0（默认）=不限**，正数1–50才是显式上限。即使显式限额用尽也不得要求用户回复“继续”来解锁；提示主模型做本地检查并按实情报告。 |
| `goalBlockedAfterConsecutiveRounds` | `3` | goal active 时 `update_goal(blocked)` 要求的同一 blocker 指纹连续 goal 轮数；换理由/verify PASS/新人工消息清零。仍需真实失败验收证据与查证恢复 |
| `goalRoundLimitAutoExtend` | `true` | 内置 driver 以 `round-limit` blocked 时自动延长 `maxGoalRounds` 并 resume；只是本轮运行内存/listener 触发，旧已 blocked goal 不会在加载时被自动复活 |
| `goalRoundLimitExtensionStep` | `20` | 每次 `round-limit` 自动增加的轮数 |
| `goalRoundLimitExtensionCeiling` | `80` | 自动延长的硬上限；达到后不再自动续跑，需用户决定 |
| `requireWorkBeforeFinalReview` | `true` | final 盲审只在本回合确实调用过工作工具（`state.workSeq>=0`）时允许；用户补充/澄清或上一轮结束后的纯问答新回合即使模型误调 `stage:'final'`，也不启子智能体，直接返回“当前回合尚无工作工具记录”。避免把中间对话误当交付结尾。设 `false` 可关闭。 |
| `pinnedFactsMaxChars` | `8000` | 原始事实卡的注入上限 |
| `reviewProvider` / `reviewModel` | 继承 | 盲审子智能体的模型路由；必须同时填写 |
| `dataDir` | `<DSH home>/verification-gate` | 验收计划缓存目录 |

## 数据、权限与成本

- 计划缓存：`<dataDir>/sessions/<sessionId>.json`，原子写入；只保存计划与源清单快照（含条目）。锁定事实：`<dataDir>/facts/<sessionId>.json`，保存用户消息原文、附件路径与文件 sha256。验证结果在运行内存中，插件重载/会话重开后清空；计划的真实来源是会话日志里 `verify_plan`/`verify_run` 的工具调用与结果。
- 插件本身不发网络请求；检查命令在本机 shell 中执行，使用当前会话的 shell 方言与沙箱策略。**当前桌面 profile盲审关闭：任何verify_run都不启动子智能体。** 只有配置显式 `requireBlindReview:true` 时才可能为最终盲审启动 DSH 子智能体；不限同回合重试（默认0），无需用户点继续。
- 盲审提示词是**只读要求**，不是工具层限制；子智能体继承父会话的预设工具，有写工具的能力。子智能体被明确要求不得修改文件/运行写命令/调用 `verify_*`、`longguard_*`、`subagent`、`workflow`、`present`、`ask_user_question`。需要严格只读时，应给盲审使用只读预设或只读权限。
- 本插件在 `tools.guard` 中拦 `longguard_task_complete`（完成门禁），并对根模型直接调用全新上下文 `subagent` 做【只读取证】标记检查；`subagent_fork` 与内部最终盲审不拦。如果用户中止、调用 `ask_user_question`、或用户用 `/verify gate off` 关闭门禁，门禁不强行继续。
- 检查命令、源清单、用户消息和附件路径都会进入盲审子智能体上下文；不要在不信任的工作区使用。图片附件只有在 `attachments` 服务能解析出本地路径时才会给盲审路径。

## 已知限制

- 检查和检查计划仍由模型编写；追加锁定能防止执行中改写测试，但不能保证模型一开始就写对断言。盲审用全新的上下文、原始用户消息和锁定事实，能降低“自己批改自己”的概率，但不是正确性的绝对保证。
- 任务完成确认后旧计划失效，这是为了避免上一任务的计划卡住后续问答；因此**新任务必须重新 `verify_plan`**。默认 `gateWithoutPlan: true` 会在新任务第一次尝试未验收的完成确认时拦住它。若上一任务失败/放弃，旧计划不会仅因换了话题自动过期，但用不同路径的新任务源清单调用 `verify_plan` 会按新任务重建并清除旧检查；同一路径复用需 `/verify reset-plan`。纯问答/只读分析仍不受影响。
- 已登记的检查不可改写/删除（只能用 `/verify reset-plan` 后重新登记）；源清单条目本身可按用户新要求更新，但盲审以 `verify_pin` 锁定的原始用户消息与文件哈希为准，防止模型只缩小源清单范围。
- 完成门禁覆盖 `longguard_task_complete`，另有根模型直接 `subagent` 的【只读取证】标记准入；`subagent_fork` 和插件内部最终盲审不受该标记检查。`gateShell: 'auto'` 的 shell 分类是启发式的（`python`、`node`、`Set-Content`、重定向、未知命令算工作；只读命令白名单不算）；需要最严格行为时设 `gateShell: true`。
- 盲审只取最近 N 条用户消息；更早的要求依赖源清单与用户消息中的路径/文本。原始图片只有本地附件路径可读时才能被盲审直接查看。
- `verify_pin` 的 `messages` 只接受会话日志中真实存在的 user/message seq；不会接受模型自己写的“用户要求摘要”。文件哈希记录是追加式历史，同一路径变了会留下新的哈希记录而不是覆盖旧记录。
- 运行中如果用户/模型并行改了文件而工具分类没有捕获到，`verify_run` 期间的 `state.workSeq` 检查可能看不到。`verify_run` 与写工具应串行使用（不要在同一批里并发）。
- `verify_run` 串行执行所有命令，可能较慢；单项/盲审都有超时。`stage:'local'` 不启盲审；只有 `stage:'final'` 才多用一次盲审模型请求。
- 插件重载会丢失内存中的验收记录，但不会丢失计划和源清单哈希；重载后需重新 `verify_run({stage:'final'})` 才能完成交付。
- “同一阻塞连续 3 轮”只按 `blocked_reason` 的空白/大小写/标点归一化后比较指纹；模型用不同措辞描述同一问题会被当作新理由重新计数。这是有意的防绕过取舍，语义等价仍需模型自行保持一致，不可能由插件证明。
- goal 轮纯文字拒绝依赖本机已打补丁的 DSH 核心 `agent/final-message` 事件；未打补丁的安装只能退回回合结束后的提醒，不能真正拦截已发送文字。
- 目前没有 Web UI 面板与设置页，只有工具、`/verify` 命令和插件页元数据。

## 开发与验证

```powershell
& "C:\Users\admin\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" plugins\verification-gate\test\run.mjs
& "C:\Users\admin\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" plugins\verification-gate\test\integration.mjs
```

单元测试覆盖源清单解析、计划校验、覆盖计算、门禁判定、生命周期、真实用户消息、工作工具分类、VERDICT、子代理只读取证标记/fork和包元数据。`test/integration.mjs` 5项：正常生命周期；默认local自检不启子代理；默认 `maxBlindReviewsPerTurn:0` 不限同回合重试（不要求用户继续）；显式正数上限才限制但不要求用户“继续”；**盲审关闭配置下 verify_run({}) 本地检查通过即可完成且 reviewCalls=0**；澄清回合无工作不得final；盲审等待期间真实注入工作调用+源清单变化仍能生成FAIL报告而非const异常。纯问答/只读插件列表不门禁不steer。

## 版本

1.3.10（2026-12-24：修复只读guard误伤个性化页面Creator等系统功能子代理）

- 事故：1.3.9把所有`isSeeded!==true`的fresh子会话都强制只读，结果用户点击个性化页面“Create”后的Creator子会话（也是fresh subagent）被guard禁止`skill/bash/pwsh/write/send_message/structured_output`，多次创建失败。审计两个失败子会话5253ad4c、0d1a2cc4均见这些拒绝。
- 收窄只读角色判定：`isMarkedReadOnlyReviewer(agent,reviewerSessions)`只对①`verify_run`内部blind reviewer启动后登记的childId；②初始prompt含`【只读取证】`的明确标记审查子代理 强制只读。普通fresh子代理与系统功能子代理（Creator）不命中则放行其必要工具。`GROUNDING_RULES`同步：不带标记的普通子代理不是审查者，但不能被误伤。
- 这样单线任务的只读审查仍受硬保护，而个性化页面Creator等合法写操作继续工作。单测20通过（新增Creator not blocked断言）；全量回归+重载+复验。

1.3.9（2026-12-23：用户中断隔离任务纪元；全新上下文子代理工具层真实只读，fork不得冒充盲审）

- **中断不再带走旧检查**：新增纯函数`isAbortedTurnEnd`与`state.epoch`。`turn/end`原因`aborted`（含用户中止）时epoch+1、`workSeq=-1`、完成标记清空；`session/event`立即把旧plan写入`<dataDir>/sessions/aborted-history/`并从活动槽删除、清掉verification；插件重载/状态回放时`ensureStateForSession`也执行同样的归档失效。`planIsActive`校验plan.epoch===state.epoch，`verify_plan`存epoch。用户打断后同session做另一件事不会继续加载旧清单旧检查；新 `verify_plan`从空开始（即使复用同一默认清单路径也不合并旧任务检查）。
- **全新上下文子代理在工具层真实只读**：`tools.guard`对任何`origin:'subagent'`且`isSeeded!==true`的子会话（包括盲审者与主模型直接spawn的取证人）只允许read/read_image/glob/grep/web_search/web_fetch/cordis_inspect及经`shellCommandMayMutate`判定只读的shell；write/edit/apply_patch/verify_*/longguard_*/send_message/subagent等一律拒绝。提示词里的【只读取证】再也不能当作只读保证。继承上下文`subagent_fork`是执行者角色，继续允许做有历史的并行工作。
- **审查者不能变成工人**：插件内部盲审`startActivation`已有`finally activation.dispose()`一次性释放，沿用；主模型的fresh子代理即便审查后收到后续消息也仍受只读guard，不能改文件。`subagent_fork`的description/name/prompt若试图盲审/独立复核/续审/复验，被guard拒绝并提示改由`verify_run`内部全新只读reviewer完成。主会话不得把fork续审当独立盲审结论。GROUNDING_RULES同步明确“审的人不能改、改的人不能自审、fork永远不是独立审查者”。
- 说明：只读shell靠现有分类启发式，若需完全沙箱仍应给子代理独立只读预设；插件自己的最终盲审不经主模型工具入口、不再需要【只读取证】文字。测试：单测20（扩展新角色拒绝/放行断言）；集成5（扩展abort后活动plan删除、归档、新任务不继承旧检查）；全量回归+最终本地验收。

1.3.8（2026-12-23：降摩擦回滚自动盲审与每回合1次强制等待）

- 事故：1.3.6/1.3.7后大量普通任务每次仍显式final走数分钟盲审；`maxBlindReviewsPerTurn:1`让一次FAIL后插件回“预算用尽”，模型直接要求用户回复“继续”，01:59–02:15同任务三次继续、每次再审数分钟；一夜产生23个独立验收子会话。这使简单任务慢、子代理泛滥、用户被反复催点继续。
- 桌面 profile：`requireBlindReview:false`、`requireFinalStageForBlindReview:false`、`maxBlindReviewsPerTurn:0`、`requireWorkBeforeFinalReview:true`。`verify_run`只跑本地确定性检查，通过即可完成，不启动任何子智能体；澄清无工作仍拒绝final；保留可配置的盲审能力（用户显式开才用）。
- 代码默认 `maxBlindReviewsPerTurn` 1→**0=不限**，正数才是显式限额；限额提示明确不得请用户回复“继续”解锁。`GROUNDING_RULES`/工具描述/README同步“不把重试转嫁用户”。长会话守护 `completionNudgeMax`3→1，减少自动催办链。
- 验证：单测20；集成5（新增无限重试与盲审关闭快速完成断言）；全量回归+最终独立验收PASS。

1.3.7（2026-12-22：阻止把澄清/补充误当交付结尾；修 final 验收期间状态变化触发常量赋值异常）

- 真实事故：1.3.6 上线后的另一个会话，在 16:57 用户仅说“按你的判断来吧”、17:02 用户仅澄清“我说的是创新点判断”时，主模型新回合还没有任何工作工具记录就直接调用 `verify_run({stage:'final'})`，又启动盲审子智能体。根因：final 只是模型自报，上一版只限制次数预算（新回合清零）没校验本回合是否真的做了工作；这不是结尾审核而是模型误判阶段。
- 新增默认 `requireWorkBeforeFinalReview:true`：final 前若本回合 `workSeq<0`（无工作工具记录）直接返回“当前回合尚无工作工具记录，这不是交付前稳定快照…不启动最终盲审；直接回答用户”；budget 检查在其后，不消耗、不启子智能体。只有本轮确有修改工作且本地自检通过后才可 final；`/verify gate off` 时仍允许显式验收，可设 false 关闭此保护。
- 修复 final 审查期间的 `Assignment to constant variable`：`changedDuring` 与 `checklistChanged` 在审查返回后都可能因用户中止/新增工作/源清单变化需置 true，旧代码均用 `const`；都改为 `let`。集成第5项新增真实时序（审查 stub 挂起期间注入工作工具调用并改源清单），断言报告为“独立验收：FAIL”、同时列出两条作废原因、仍不能完成；另覆盖新回合澄清调用 final 不增加 reviewCalls。
- 单元测试20项、集成5项（扩展断言后仍5 test）通过；本修改不承担“简单任务是否完全免 final”的策略选择，后者仍需用户选分级方案。

1.3.6（2026-12-22：verify_run 拆为本地自检/最终盲审，限制中间过程滥启子智能体）

- 真实问题：本会话此前 `verify_run` 调用19次、产生26个 parent 为本会话的子会话，抽样全是“独立验收”盲审；原 verify_run 每次都启新上下文，导致审查者反复从头读文件、并发时快照不一致。仅约束主模型直接 `subagent` 不够（本会话主模型没有直接调用）。
- `verify_run` 新增参数 `stage:'local'|'final'`，**默认 local**：local 只跑本地确定性检查，不调 subagents、不产生盲审，不能用于完成确认；只有显式 `stage:'final'` 且本地检查全过才启动一次最终盲审。`GROUNDING_RULES` 也明确：中间自检用 local，final 仅用于稳定交付快照。
- 新增 `requireFinalStageForBlindReview:true`、`maxBlindReviewsPerTurn:1`。同回合再次 final 被预算拒绝（提示 local 修复、下一轮再 final），不发新子代理；用户可配置更高预算或恢复旧语义。计划/源清单/原始事实/完成门禁等原有安全约束不变。
- 集成测试由4项增至5项：默认 local 不启子代理且不能完成；final起一次；同回合再次 final 超预算不启并提示；local修复仍不禁用最终门禁。单元测试20项不变（增加配置默认断言与 GROUNDING_RULES 文本断言）。

1.3.5（2026-12-22：子智能体分工纪律，防止无上下文中间工作造成信息断裂）

- `GROUNDING_RULES` 增补【子智能体分工纪律】：全新上下文 `subagent` 仅用于输入自包含、边界清楚的只读取证或独立审查，prompt 必须含 `【只读取证】` 并写清来源路径/哈希、范围、只读要求、结构化返回“证据/条件/不确定项”；不能把它用于依赖主会话历史的中间裁决、连续改写或写共享成品。
- 有历史背景的中间工作留在主会话；确需并行用 `subagent_fork`（继承已完成上下文），交清任务卡；主会话为唯一事实整合/裁决者，去重、冲突回原始材料；同一共享文件同一时刻一个写入者，最终审阅前冻结快照。
- `tools.guard` 对根会话的原生 `subagent` 调用做执行前准入：缺少只读取证标记即拒绝并返回正确做法（`subagent_fork`/留在主会话）；`subagent_fork` 放行。默认 `enforceFreshSubagentReadOnly:true`，可显式关闭；插件内部 `verify_run` 的最终盲审走 `subagents.startActivation`，不经此工具入口、不需标记。
- 测试：新增 GROUNDING_RULES 子代理纪律断言、`subagent` 缺标记拒绝/带标记放行/JSON字符串args/fork放行/关闭选项测试。单元测试 19→20 项。

1.3.4（2026-12-22：在写前提示 + 盲审两端增加“内容真实性 / 反过度声称”阻断）

- 针对真实大创申请书事故：模型把申请书的计划口吻当成进展、把离线/仿真/目标混写成“实时准确”、纠正一次又漏多工况。根因不是检查频率，而是写作时把旧稿当事实源以及原盲审只按模型自写的源清单查形式。
- `buildReviewPrompt` 新增三项独立核验规则：区分原始权威材料与旧稿/交付物自述；逐条核对数字/状态词的条件和证据，明确把计划→已实现、目标→已达成、受控仿真→外场实测、离线→实时、条件→普适列为 FAIL；文档类需全篇/表格/文本框/图注/嵌图一致性检查。
- 主模型系统上下文新增 `GROUNDING_RULES`（由 `injectGroundingRules` 控制，默认 true）：写前先读最新权威原始材料、旧稿/摘要不能自证；每个数字/结论带来源+处理链+工况+验证类型；改一处回查全文同类表述。不是只在出错后盲审拦截，而是让写作者先有事实约束。
- 单元测试增加对新规则和 config 的断言（现为 19 项）；这不是“自动知道真相”，必须同时提供权威进展原始材料和事实底稿，盲审者需实际读取它们。

1.3.3（2026-12-21：新任务不再继承旧任务的失败验收项）

- 修复真实事故：长会话上一项 v78 任务 `verify_run` 失败后未成功完成，旧计划一直生效；用户转做 PPT 替换/期末报告，模型用新清单 `verify_plan` 时插件只做 append-only merge，把旧 7 条（6 条失败）与新 3 条合并，导致新任务 `verify_run` 4/10 通过、完成被旧任务 6 条失败检查卡住，被迫向用户要 `/verify reset-plan`。
- `verify_plan` 现在以**源清单路径**作为任务边界：同一清单路径保持 append-only 合并、不可改删；传入不同的清单路径时明确返回“已按新任务重建验收计划”，只保留本次新任务的检查并更新 plan 的清单/时间。自动 `verify_run` 仍要求清单全覆盖与盲审。
- 集成测试增加第 4 项：旧计划 + 同清单追加 → 新清单调用 `verify_plan` → 仅保留新检查并可正常 `verify_run PASS`；原有生命周期/纯问答/只读分类断言保持通过。单元测试仍 18 项。
- 已存在且已被旧清单污染的会话（例如本机 `session-c67a16dd…`）需要用户按现有提示 `/verify reset-plan` 或由模型用新清单重新登记一次；新版本防止再次发生。

1.3.2（2026-12-18：停止重复催办循环）

- 将 `nudgeWhenLongguardPresent` 默认与安装配置恢复为 `false`：long-session-guard 在场时由其负责回合停止前的提醒，verification-gate 只负责工具守卫（调用 `longguard_task_complete` 时仍硬性拒绝并给出具体修复提示），不再两个插件各催一遍。
- 本插件的 turn-stopping 纠偏增加无进展止损：同次停止发出提醒后，若模型下一轮只有文字、没有任何新工具调用（包括 verify_plan/verify_run），不再重复提醒。
- 集成测试补断言：默认与 longguard 同场时 turn-stopping 0 次；仅本插件时同回合无新工具动作不再重复 nudge。

1.3.1（2026-12-17：修复完成后的幽灵纠偏）

- `completionGateViolation` 在 `state.completionAccepted` 为真时直接放行：成功完成确认会让计划正常失效，不再被误报为“尚未登记验收计划”并在回合结束时幽灵纠偏。
- 完成确认之后再调用真实工作工具会把 `completionAccepted` 清为 false，重新要求新的计划与验收；`present`、`todo_write`、`verify_status`、`verify_run`、`longguard_*` 等非工作任务工具不会重新打开门禁或重置确认状态。
- 集成测试补断言：接受完成后的同回合 turn-stopping 不纠偏；`present/todo_write` 后仍不纠偏；随后真实工作工具才重新触发 no-plan。

1.3.0（2026-12-17：修复「插件已启用但会话没有实际门禁」）

- 默认 `gateWithoutPlan: true`、`requirePlanBeforeWork: false`：任何做过工作的根会话都必须在 `longguard_task_complete` 前登记计划并通过 `verify_run`；错过计划登记可补，不会死锁。
- 默认 `nudgeWhenLongguardPresent: true`：与 long-session-guard 同时提醒，且无计划时明确提示先 `verify_plan` 再 `verify_run`。
- 保留 1.2.0 的任务级计划失效、纯问答不门禁、盲审和原始事实锁定。
- 修复只读工具误计：`plugin_manager` 的 `list_plugins`/`list_bundles` 等 `list_*` 查询不算工作工具；`set_plugin`/`install_bundle` 等修改动作仍算。新增真实生命周期集成测试 `test/integration.mjs`（3 项）。

1.2.0

1.2.0 — 2026-12-17

- 修复：验收计划现在按任务生效，成功完成确认后旧计划失效；纯问答/只读分析不再被旧计划强制验收。
- 修复：`verify_run` 前自动补锁最新用户消息；新增 `planIsActive` 与真实用户消息过滤测试。
- 新增 `gateWithoutPlan`（默认 `false`）作为严格模式开关。

1.1.0 — 2026-12-17

- 增加 `verify_pin` 原始事实锁定与系统上下文重注、`requirePlanBeforeWork`、计划检查 append-only、`/verify allow-late-plan|reset-plan|reset-facts`。
