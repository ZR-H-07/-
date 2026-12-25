# Source checklist — 验收与子代理路由面板

以下条目只来自本任务收到的卡片与 lead 消息；工作区没有其他用户原话。

| 编号 | 来源位置 | 要求或要点 | 判定标准 |
|---|---|---|---|
| S01 | 任务卡片 `packageName` / `directory` | 在指定工作区新建独立可移除插件，保留指定包名与目录 | `package.json` 名称为 `@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654`，文件位于指定工作区 |
| S02 | `packaging` | 声明 `version`、`dsh.bundle.patch="./cordis.patch.yml"`；补丁为仅含 `{insert:[...]}` 的简单 YAML/JSON 数组，无 groups/别名/自定义标签/includes；插入 id 与模块名有正确包前缀；所有运行时入口已构建导出 | 清单、补丁解析检查通过；`exports` 指向实际存在的文件；语法检查通过 |
| S03 | `location` / `uiReference` / `lifecycle` | 放在右侧栏，先读取规定的 uiReference；使用其 tab 类型、正文、标题槽位；可打开/切换，卸载只清理本插件的 UI 与 tab，不误伤其他内容 | Host 注册唯一包前缀 kind，Client 用 `sidebar.right.pane.tab` 与 `.title`；注册区分配置；effect 清理且只关闭该 kind；不触碰其他 kind |
| S04 | `brief` 第1句 + lead 澄清 | 常驻设置面板控制验收与并行：lead 明确将验收改为三档（关闭 / 本地检查 / 本地检查+独立只读审查），盲审自动要求本地检查；另设并行执行子代理开关。初始 brief 的“分别开关”由该澄清解释 | 面板有三档验收 radio、并行子代理 switch，有保存中/成功/失败可见反馈；盲审档写明自动要求本地检查的理由 |
| S05 | `brief` 第1句 | 显示当前任务的路由理由 | 面板按当前会话/任务展示路由结论及可理解的依赖判断理由 |
| S06 | `brief` 第2句 + lead 澄清 | 路由按依赖关系判断：有上下文继承的单线任务由主会话连续完成，子代理只做只读取证和通过/不通过判断 | 路由策略解释与结论对单线依赖/自动保守路径给出主会话连续执行；只读子代理角色限定为取证与 PASS/FAIL；lead 明确不宣称本面板强制调度 |
| S07 | `brief` 第2句 + lead 澄清 | 无依赖的并行切片可交给继承上下文的满权限子代理执行（如按帧段分片抽帧），但最终审查只能由一次性只读子代理完成，主会话负责拆分、合并与裁决 | 路由规则展示允许无依赖切片由 `subagent_fork`(继承上下文、满权限)执行；最终审查走 fresh 只读 reviewer 的 `verify_run`；说明主会话负责拆分/合并/裁决；明确仅展示策略不强制工具调度 |
| S08 | `brief` 第2句 + lead 选择 A | 设置跨会话持久化并立即被 verification-gate 和任务调度读取；lead 约束只可经平台 configEditor 编辑 verification-gate 的 profile 配置（仅 `enforce`、`requireBlindReview`）并记录/恢复原值；并行用官方实时 Host settings | 偏好写插件自有存储并重装重放；门禁经 `configEditor.edit` 热同步仅两字段；并行经 `ctx.settings.update('include:subagent',{maxActiveSubagents})` 实时读取；卸载仅在仍为本插件写入值时恢复；真实 API 未在本生成阶段安装验证，需在报告标明 |
| S09 | `brief` 第3句 | 显示本机 CPU/GPU 可用的安全并行度 | 面板展示从宿主环境只读探测得到的 CPU/GPU 信息与保守并行上限，区分无法探测 |
| S10 | `brief` 第4句 + lead 澄清 | 用户可在面板中临时覆盖当前任务的检查或路由选择；路由覆盖仅记录，门禁临时覆盖使用 `/verify gate off/on` 根会话命令 | 当前任务可保存临时路由和临时门禁关闭覆盖，不影响其他会话或跨会话默认；下一条真实用户消息清除；按原状态恢复；面板说明不支持“本任务只开盲审” |
| S11 | `lifecycle` / `completion` | 只生成和构建包；不得安装、启用、移除或编辑现有插件或 profile 配置；调用方负责安装验证 | 工作区只写本包与检查临时文件；未调用 plugin_manager 变更；最终只以 structured_output 返回就绪状态 |
| S12 | `host-plugin.md` / `locale` | 完整插件展示元数据：中英标题/描述、说明文档、原创图标并可导出；没有单图详情时按规范不声明 `meta.detail`，由 README 作为详情回退 | `locale/en.json`、`locale/zh.json` 有 `meta.title`/`meta.description` 且无 `meta.detail`；`README.md`、`icon.svg` 存在；图标合法 ≤256KiB |
| S13 | `verification.md` / `practices.md` | UI 使用宿主主题 token、locale 服务、可用组件模式；不直接导入 Harness Client 包；资源有 teardown | Client 代码使用 `ctx.locale`、CSS 仅 `--dsw-alias-*`/既有特定 token、无 Harness Client runtime import；注册与清理可审查 |

未完成清单在交付前保持为空；无法实现 S08 时不得伪称完成。
