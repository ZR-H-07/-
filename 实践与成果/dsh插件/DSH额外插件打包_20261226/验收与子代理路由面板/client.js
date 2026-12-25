window.__ModuleLoader__.load({
  id: '@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useId, useRef, useState } = React

    const CHANNEL = '/verification-routing-a54124be'
    const NS = 'verificationRouting'
    const POLL_MS = 1000

    const en = {
      tabTitle: 'Verification & routing',
      guideDescription: 'Open the acceptance gate, subagent parallelism, and task routing panel.',
      title: 'Verification and subagent routing',
      subtitle: 'Configure the acceptance gate, subagent parallelism, and task routing. Global changes sync immediately; task overrides are temporary.',
      loading: 'Loading current settings and task…',
      loadError: 'Could not read the panel state.',
      retry: 'Retry',
      stale: 'Refresh failed; showing the last successful update.',
      applying: 'Applying…',
      saved: 'Saved and applied.',
      operationFailed: 'Operation failed: {message}',
      startupWarnings: 'Some startup synchronization did not complete:',
      gateSection: 'Acceptance gate',
      gateDesc: 'Per-session setting: choosing a tier updates only this session; other sessions keep their own tier or the default.',
      gateChoiceLabel: 'Verification tier',
      gateOffLabel: 'Off',
      gateLocalLabel: 'Local checks',
      gateReviewLabel: 'Local checks + independent read-only review',
      gateOffHelp: 'No checks or review are required (enforce:false).',
      gateLocalHelp: 'Executable checks are required; no reviewer subagent starts (requireBlindReview:false).',
      gateReviewHelp: 'After local checks pass, a one-shot read-only reviewer decides (requireBlindReview:true).',
      gateDependencyNote: 'Choosing the review tier automatically requires local checks. Local checks are the evidence the independent reviewer inspects; review-only is intentionally not offered.',
      gateLive: 'verification-gate is at: {mode}',
      gateUnavailableBadge: 'verification-gate unavailable',
      gateUnavailable: 'No active verification-gate was found. Your tier preference is kept and will sync when it is installed and enabled.',
      gateEditorUnavailable: 'verification-gate is present, but the configEditor service is unavailable, so the tier cannot be changed here.',
      gateDrift: 'Saved preference is “{desired}”, while verification-gate reports “{actual}”.',
      resync: 'Resync now',
      parallelSection: 'Parallel subagents',
      parallelLabel: 'Allow parallel subagents in this session',
      parallelDesc: 'On enables the automatic parallel router for this session and ensures host capacity is at least 2: a read-only fresh-context planner checks dependencies, and only if at least two independent slices exist does the plugin create fork workers and return their results to the main session. Off blocks subagent calls from this session only. Background jobs are still not subagents.',
      parallelLive: 'Host scheduler limit: {limit} (maxActiveSubagents)',
      parallelUnavailable: 'The DSH subagent scheduler or its live settings entry is unavailable. This switch is disabled.',
      parallelDrift: 'The saved preference does not match the host limit (host {actual}, target {target}).',
      parallelAdvisory: 'The CPU/GPU figures below are advice only. This switch writes only the official host limit; it does not start external processes or use the recommendation as an automatic cap.',
      taskSection: 'Current task routing and temporary overrides',
      taskMeta: 'Current task · human message #{seq}',
      taskNoText: '(No text in this message)',
      taskNone: 'This session has no human task message yet.',
      overrideNote: 'Temporary overrides live in memory only. The next human message is treated as a new task and clears them. This session’s saved settings are unchanged.',
      decisionLabel: 'Routing conclusion',
      decisionMain: 'Main session only',
      decisionParallel: 'Parallel dependency-free slices',
      decisionAuto: 'Automatic planning',
      sourceGlobal: 'Source: this session’s policy',
      sourceTask: 'Source: this task’s override',
      reasonMainExplicit: 'The main session executes continuously. Read-only subagents may only gather evidence and return PASS/FAIL; they do not write, execute slices, or make the final decision.',
      reasonMainAuto: 'Automatic policy: no verifiable confirmation that slices are independent and free of shared write conflicts was recorded, so unresolved dependencies stay on the main session. Read-only subagents may only gather evidence and return PASS/FAIL.',
      reasonParallel: 'Independent, non-dependent slices may be delegated to context-inheriting subagent_fork workers with full permissions. The main session splits, merges, and adjudicates. Final review can only be performed by verify_run’s one-shot, fresh, read-only reviewer; a fork worker is never the final reviewer.',
      reasonAutoRouter: 'Automatic subagent routing is enabled for this session. A read-only planning subagent checks dependencies before work starts. A single-line task stays in the main session; only when at least two independent slices are found does the plugin automatically create fork workers and return their results for the main session to merge and verify.',
      reasonAutoOff: 'Automatic subagent routing is off for this session. The main session executes normally. To let the plugin plan dependencies and dispatch workers, turn on “Allow parallel subagents in this session”.',
      reasonParallelBlocked: 'This session selects parallel routing but subagent use is off. Turn on “Allow parallel subagents in this session” before work; otherwise dispatch is blocked.',
      routingPolicyLabel: 'This session’s routing policy',
      policyAuto: 'Auto (dependency-first)',
      policyMain: 'Main session',
      policyParallel: 'Parallel slices',
      explicitExecSection: 'Require explicit execution before changes',
      explicitExecLabel: 'Do not modify anything unless the user said to execute',
      explicitExecDesc: 'When on, write/edit/apply_patch, mutating shell commands and state-changing tools are refused unless the latest real user message clearly asks to execute, modify, create, fix, generate, etc. Questions and discussion only allow reading and analysis.',
      routeOverrideLabel: 'This task’s routing override',
      overrideFollow: 'Follow global',
      overrideMain: 'Main session',
      overrideParallel: 'Parallel slices',
      gateTaskLabel: 'Temporarily turn the acceptance gate off for this task',
      gateTaskDesc: 'Uses verification-gate’s own /verify gate off for this root session and restores its prior state when cleared. It does not edit the global verification config.',
      gateTaskUnavailableOff: 'The global tier is Off; no task-local override is needed.',
      gateTaskUnavailableSession: 'This session has no live agent, so its gate cannot be switched.',
      gateTaskUnavailableSubagent: 'Subagent sessions cannot use the root verification-gate switch.',
      gateTaskUnavailableGate: 'No active verification-gate or /verify command is available.',
      gateTaskUnavailableUnknown: 'This session cannot take a task-local gate override.',
      gateTaskManualNote: 'This session’s gate was already off before the override. Clearing the override keeps it off.',
      resetOverrides: 'Clear this task’s overrides',
      overridesNone: 'No temporary override is active for this task.',
      overridesActive: 'A temporary override is active for this task.',
      rulesTitle: 'Routing contract (displayed, not enforced by this panel)',
      ruleMain: 'Dependent, single-line work: the main session executes continuously. Fresh-context subagents may only collect evidence and give PASS/FAIL.',
      ruleParallel: 'Independent parallel slices (for example, disjoint frame ranges of a media extraction job) may use full-permission subagent_fork workers that inherit context.',
      ruleFinal: 'Final review is one-shot, fresh-context, read-only and runs only through verify_run. The main session splits, merges, and adjudicates.',
      policyDisclaimer: 'This panel saves and displays routing policy and task choices. It does not intercept tools or force DSH task scheduling; the main session is expected to follow the policy.',
      hardwareSection: 'Local safe parallelism',
      cpuLabel: 'CPU',
      cpuSummary: '{cores} logical processors → recommended parallelism {safe}',
      cpuFormula: 'Half the available logical cores, rounded down, at least 1 and at most 4, leaving headroom for the UI, main session, and system.',
      gpuLabel: 'GPU',
      gpuUnavailable: 'No usable NVIDIA GPU detected (nvidia-smi unavailable). Recommended GPU parallelism: 0.',
      gpuLowMemory: 'NVIDIA GPU detected, but none has at least 2 GiB free; recommended GPU parallelism: 0.',
      gpuDevices: '{count} NVIDIA GPU(s) → recommended parallelism {safe}',
      gpuDevice: '{name}: {free} GiB free / {total} GiB, utilization {util}%, {slots} recommended heavy task(s)',
      gpuFormula: 'Read-only nvidia-smi probe. Each GPU with at least 2 GiB free memory is assigned one recommended heavy task, capped at 4. A failed probe does not mean GPUs from other vendors are unavailable.',
      memoryLine: 'Memory: {free} GiB free / {total} GiB total',
      hardwareAdvisory: 'Host limit currently targeted by the parallel switch: {target}. CPU recommendation: {safe}. The recommendation is shown only and is not written to another process.',
      footer: 'Settings are owned by this plugin. Before changing the global gate or parallel capacity it records the original values, and unload restores items it changed if the live value is still the one it wrote.',
    }

    const zh = {
      tabTitle: '验收与路由',
      guideDescription: '打开验收门禁、子代理并行与任务路由设置面板。',
      title: '验收与子代理路由',
      subtitle: '按会话设置。门禁与只读模式由工具层执行；路由选项只是偏好，不保证模型会照做。',
      loading: '正在读取当前设置与任务…',
      loadError: '无法读取面板状态。',
      retry: '重试',
      stale: '刷新失败，正在显示上一次结果。',
      applying: '正在应用…',
      saved: '已保存并应用。',
      operationFailed: '操作未完成：{message}',
      startupWarnings: '启动时有部分同步未完成：',
      gateSection: '验收门禁',
      gateDesc: '每个会话独立：选择档位只影响当前会话，其他会话保留自己的档位或默认值。',
      gateChoiceLabel: '验收档位',
      gateOffLabel: '关闭',
      gateLocalLabel: '本地检查',
      gateReviewLabel: '本地检查 + 独立只读审查',
      gateOffHelp: '不要求检查或审查（enforce:false）。',
      gateLocalHelp: '最终完成必须提交当前快照的本地检查 PASS；中间修改只标为过期，不催办、不重复执行相同检查。',
      gateReviewHelp: '在本地检查通过后增加一次性只读审查；只在准备交付的快照上运行，成本更高，默认不启用。',
      gateDependencyNote: '选择含审查的档位会自动要求本地检查：本地检查是独立审查要核验的证据，因此不提供“本地检查关 + 盲审开”。',
      gateLive: 'verification-gate 实际档位：{mode}',
      gateUnavailableBadge: 'verification-gate 不可用',
      gateUnavailable: '未找到运行中的 verification-gate。档位偏好已保留，待它安装并启用后会同步。',
      gateEditorUnavailable: 'verification-gate 存在，但 configEditor 服务不可用，无法在此切换档位。',
      gateDrift: '面板保存的偏好是“{desired}”，而 verification-gate 实际为“{actual}”。',
      resync: '立即重新同步',
      parallelSection: '并行子代理',
      parallelLabel: '允许本会话委派给子代理（许可）',
      parallelDesc: '关闭时由工具层拒绝本会话的 subagent、subagent_fork 与 workflow。开启后插件会自动启动只读规划器；只有规划确认至少两个独立且无写冲突的切片，才创建 fork workers 并把结果回传给主会话合并。必要时经 Host 设置服务把 maxActiveSubagents 提高到所需 worker 数（在用户配置上限内），不启动外部进程；单线、无法确认独立或资源不足时留在主会话。',
      parallelLive: '宿主全局调度上限：{limit}（maxActiveSubagents，仅只读展示）',
      parallelUnavailable: 'DSH 子代理调度器或其实时设置入口不可用，此开关已禁用。',
      parallelDrift: '保存的偏好与宿主上限不一致（当前 {actual}，目标 {target}）。',
      parallelAdvisory: '此开关只写本会话许可，不修改全局宿主上限，也不启动外部进程。下方 CPU/GPU 数值仅是参考建议。',
      taskSection: '当前任务路由与临时覆盖',
      taskMeta: '当前任务 · 用户消息 #{seq}',
      taskNoText: '（这条消息没有文字）',
      taskNone: '当前会话还没有用户任务消息。',
      overrideNote: '临时覆盖只驻留内存；下一次用户消息视为新任务并自动清除。本会话已保存的设置不会随之改变。',
      decisionLabel: '当前路由结论',
      decisionMain: '主会话连续完成',
      decisionParallel: '自动并行（规划通过后派发 worker）',
      decisionAuto: '自动建议（模型自行判断）',
      sourceGlobal: '来源：本会话策略',
      sourceTask: '来源：本任务临时覆盖',
      reasonMainExplicit: '主会话连续完成。只读子代理只可取证并给出通过/不通过，不负责写入、切片执行或最终裁决。',
      reasonMainAuto: '自动策略：没有可核验的确认表明切片彼此独立且没有共享写冲突，因此依赖未解除，留在主会话连续完成。只读子代理只可取证并给出通过/不通过。',
      reasonParallel: '插件先让只读规划器判断独立切片；通过后创建继承上下文的 subagent_fork 工作子代理，并把完成/失败结果回传主会话合并与验收。最终审查仍由 verify_run 的一次性全新只读 reviewer 完成。',
      reasonAutoRouter: '自动并行规划与 worker 派发现已启用；只有确认独立、无写冲突且至少两个切片才会派发，单线或不确定时留在主会话。',
      reasonAutoOff: '当前路由为主会话连续：即使子代理许可开启，也不会自动创建 planner 或 worker；若只是不想用自动路由，可显式选择主会话连续。',
      reasonParallelBlocked: '本会话选择了并行偏好但子代理许可关闭。工具层会拒绝委派；打开许可也不保证模型会派发或宿主有足够容量。',
      routingPolicyLabel: '本会话路由偏好（非硬保证）',
      policyAuto: '自动建议（不强制）',
      policyMain: '主会话连续（禁止委派）',
      policyParallel: '允许并行并自动分发',
      explicitExecSection: '只读模式（用户显式控制）',
      explicitExecLabel: '禁止本会话修改，直到我手动关闭',
      explicitExecDesc: '开启后由工具层强制执行只读模式：write/edit/apply_patch、写型 shell 及其他会改状态的工具全部拒绝，不需要猜用户哪句话算执行授权。需要修改时由你手动关闭此开关。',
      routeOverrideLabel: '本任务临时路由覆盖',
      overrideFollow: '跟随全局',
      overrideMain: '主会话连续',
      overrideParallel: '并行切片',
      gateTaskLabel: '本任务临时关闭验收门禁',
      gateTaskDesc: '调用 verification-gate 自己的 /verify gate off，只作用于当前根会话；清除时按原状态恢复，不修改全局验收配置。',
      gateTaskUnavailableOff: '全局档位已关闭，无需任务内覆盖。',
      gateTaskUnavailableSession: '当前会话没有运行中的智能体，无法切换其门禁。',
      gateTaskUnavailableSubagent: '子会话不适用根会话的验收门禁开关。',
      gateTaskUnavailableGate: '没有可用的 verification-gate 或 /verify 命令。',
      gateTaskUnavailableUnknown: '当前会话无法使用任务内门禁覆盖。',
      gateTaskManualNote: '该会话在使用覆盖前已经手动关闭门禁；清除覆盖后会保持关闭。',
      resetOverrides: '清除本任务临时覆盖',
      overridesNone: '当前任务没有生效的临时覆盖。',
      overridesActive: '当前任务有生效的临时覆盖。',
      rulesTitle: '执行边界（强制项与建议项分开）',
      ruleMain: '有依赖的单线任务：主会话连续完成；全新上下文子代理只做只读取证和通过/不通过判断。',
      ruleParallel: '只有本会话允许且宿主容量足够时才可委派。开启许可后，插件会自动启动只读规划器；确认至少两个独立无写冲突切片才创建 fork workers，结果回传主会话合并。单线或不确认独立时留在主会话。',
      ruleFinal: '最终审查只能通过 verify_run 由一次性、全新上下文的只读 reviewer 完成；主会话负责拆分、合并与裁决。',
      policyDisclaimer: '门禁、只读模式和子代理许可由工具层读取同一份会话策略并执行。选择主会话连续会阻止子代理派发；开启并行许可后，路由为并行/自动时插件会实际启动规划与 worker 分发，而不只是提示模型。',
      hardwareSection: '本机安全并行度',
      cpuLabel: 'CPU',
      cpuSummary: '{cores} 个逻辑处理器 → 建议并行度 {safe}',
      cpuFormula: '按可用逻辑核的一半向下取整，至少 1、最多 4，为界面、主会话和系统预留余量。',
      gpuLabel: 'GPU',
      gpuUnavailable: '未检测到可用的 NVIDIA GPU（nvidia-smi 不可用）。GPU 建议并行度：0。',
      gpuLowMemory: '检测到 NVIDIA GPU，但可用显存均不足 2 GiB；GPU 建议并行度：0。',
      gpuDevices: '{count} 张 NVIDIA GPU → 建议并行度 {safe}',
      gpuDevice: '{name}：可用显存 {free} GiB / 共 {total} GiB，利用率 {util}%，建议 {slots} 个重任务',
      gpuFormula: '通过只读 nvidia-smi 探测；可用显存不少于 2 GiB 的每张卡建议 1 个重任务，最多 4。探测失败不代表其他厂商 GPU 不可用。',
      memoryLine: '内存：可用 {free} GiB / 共 {total} GiB',
      hardwareAdvisory: '并行开关当前写入/恢复的宿主上限：{target}。CPU 建议并行度：{safe}；建议值只作展示，不写入其他进程。',
      footer: '设置由本插件持久化。更改全局验收档位或并行上限前会记录原值；插件卸载时，若当前值仍是本插件写入的值，则恢复其改过的项。',
    }

    const CSS = `
.vr-root{box-sizing:border-box;height:100%;overflow-y:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;scrollbar-gutter:stable}
.vr-root *{box-sizing:border-box}
.vr-page{max-width:720px;margin:0 auto;padding:20px 18px 36px;display:flex;flex-direction:column;gap:14px}
.vr-head{display:flex;align-items:flex-start;gap:10px;min-width:0}
.vr-head-icon{flex:none;display:grid;place-items:center;width:30px;height:30px;margin-top:1px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.vr-head-text{min-width:0;display:flex;flex-direction:column;gap:3px}
.vr-title{margin:0;font-size:18px;line-height:26px;font-weight:600;letter-spacing:-0.01em}
.vr-subtitle{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:19px}
.vr-card{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.vr-h2{margin:0;font-size:14px;line-height:22px;font-weight:600;color:var(--dsw-alias-label-primary)}
.vr-help{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.vr-label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.vr-divider{height:1px;background:var(--dsw-alias-border-l1);margin:1px 0}
.vr-seg{display:flex;flex-direction:column;gap:6px;min-width:0;margin:0;padding:0;border:0}
.vr-seg-legend{padding:0;margin:0 0 6px;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.vr-seg-options{display:flex;flex-wrap:wrap;gap:4px;min-width:0;padding:3px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.vr-seg-item{position:relative;display:inline-flex;flex:1 1 110px;align-items:center;justify-content:center;min-width:0;min-height:30px;padding:4px 10px;border:1px solid transparent;border-radius:8px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px;text-align:center;cursor:pointer;user-select:none;transition:background 120ms ease,color 120ms ease,border-color 120ms ease}
.vr-seg-item[data-checked=true]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 36%,var(--dsw-alias-border-l1));color:var(--dsw-alias-label-primary);font-weight:600}
.vr-seg-item[data-disabled=true]{opacity:.5;cursor:not-allowed}
.vr-seg-item:has(input:focus-visible){outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.vr-seg-item input{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
@media (hover:hover){.vr-seg-item:not([data-disabled=true]):not([data-checked=true]):hover{color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent)}}
.vr-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;min-width:0}
.vr-row-main{display:flex;flex:1 1 auto;flex-direction:column;gap:2px;min-width:0}
.vr-row-title{font-weight:500;color:var(--dsw-alias-label-primary)}
.vr-switch{position:relative;display:inline-flex;flex:none;align-items:center;width:38px;height:22px;margin-top:1px;padding:2px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);cursor:pointer;transition:background 140ms ease,border-color 140ms ease}
.vr-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.vr-switch:disabled{opacity:.45;cursor:not-allowed}
.vr-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.vr-switch-knob{display:block;width:16px;height:16px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);transition:transform 140ms ease}
.vr-switch[aria-checked=true] .vr-switch-knob{transform:translateX(16px)}
.vr-status{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.vr-badge{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:1px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:18px;overflow-wrap:anywhere}
.vr-badge[data-tone=ok]{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,var(--dsw-alias-bg-layer-1))}
.vr-badge[data-tone=warn]{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,var(--dsw-alias-bg-layer-1))}
.vr-badge[data-tone=brand]{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1))}
.vr-badge[data-tone=error]{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,var(--dsw-alias-bg-layer-1))}
.vr-warning,.vr-error,.vr-success,.vr-info{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0;padding:9px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.vr-warning{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 35%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,var(--dsw-alias-bg-layer-1))}
.vr-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-1))}
.vr-success{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 8%,var(--dsw-alias-bg-layer-1))}
.vr-info{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 25%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-1))}
.vr-warning-body{display:flex;flex:1 1 auto;flex-direction:column;gap:2px;min-width:0}
.vr-warning-body strong{font-weight:600}
.vr-warning-body ul{margin:0;padding-inline-start:16px}
.vr-button{flex:none;appearance:none;min-height:28px;padding:3px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
.vr-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.vr-button:disabled{opacity:.45;cursor:not-allowed}
@media (hover:hover){.vr-button:not(:disabled):hover{background:var(--dsw-alias-bg-layer-2)}}
.vr-task-quote{display:flex;flex-direction:column;gap:3px;min-width:0;padding:9px 11px;border-inline-start:2px solid var(--dsw-alias-brand-primary);border-radius:0 8px 8px 0;background:var(--dsw-alias-bg-layer-2)}
.vr-task-meta{font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.vr-task-text{margin:0;font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;white-space:pre-wrap}
.vr-reason{margin:0;padding:9px 11px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,var(--dsw-alias-border-l1));border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 5%,var(--dsw-alias-bg-layer-1));font-size:12px;line-height:19px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.vr-list{display:flex;flex-direction:column;gap:5px;margin:0;padding-inline-start:18px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.vr-list li::marker{color:var(--dsw-alias-brand-primary)}
.vr-hw{display:flex;align-items:flex-start;gap:9px;min-width:0}
.vr-hw-main{display:flex;flex:1 1 auto;flex-direction:column;gap:3px;min-width:0}
.vr-hw-main strong{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary)}
.vr-gpu-device{display:block;margin-top:1px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.vr-footer{margin:0;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;overflow-wrap:anywhere}
.vr-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:180px;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px}
.vr-empty p{margin:0}
.vr-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
@media (max-width:420px){.vr-page{padding:14px 12px 28px;gap:12px}.vr-card{padding:12px;gap:11px}.vr-row{flex-direction:column;gap:8px}.vr-switch{align-self:flex-start}.vr-warning,.vr-error,.vr-success,.vr-info{flex-wrap:wrap}}
@media (prefers-reduced-motion:reduce){.vr-seg-item,.vr-switch,.vr-switch-knob{transition:none}}
`

    function ShieldRouteIcon({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true',
      },
      h('path', { d: 'M12 2.8 4.6 5.6v6.2c0 4.7 3 8.8 7.4 10.6 4.4-1.8 7.4-5.9 7.4-10.6V5.6L12 2.8Z', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round' }),
      h('circle', { cx: 8.4, cy: 11.7, r: 1.35, fill: 'currentColor' }),
      h('path', { d: 'M9.8 11.7h2.3M12.1 8.4v6.6M12.1 8.4h2.2M12.1 15h2.2', stroke: 'currentColor', strokeWidth: 1.55, strokeLinecap: 'round' }),
      h('circle', { cx: 15.5, cy: 8.4, r: 1.15, fill: 'currentColor' }),
      h('circle', { cx: 15.5, cy: 15, r: 1.15, fill: 'currentColor' }))
    }

    function Title({ t }) {
      return h(React.Fragment, null,
        h('span', { className: 'vr-title-icon', style: { display: 'inline-flex', flex: 'none' } }, h(ShieldRouteIcon, { size: 16 })),
        h('span', null, t('tabTitle')))
    }

    function GuideIcon({ size = 16 }) {
      return h(ShieldRouteIcon, { size })
    }

    function Segmented({ label, value, options, onChange, disabled, busy }) {
      const groupName = useId()
      return h('fieldset', { className: 'vr-seg' },
        h('legend', { className: 'vr-seg-legend' }, label),
        h('div', { className: 'vr-seg-options' }, options.map((option) => h('label', {
          key: option.value,
          className: 'vr-seg-item',
          'data-checked': value === option.value ? 'true' : 'false',
          'data-disabled': disabled || busy ? 'true' : 'false',
        },
        h('input', {
          type: 'radio',
          name: groupName,
          value: option.value,
          checked: value === option.value,
          disabled: disabled || busy,
          onChange: () => onChange(option.value),
        }),
        h('span', null, option.label)))))
    }

    function Switch({ label, description, checked, onChange, disabled, busy }) {
      const labelId = useId()
      return h('div', { className: 'vr-row' },
        h('div', { className: 'vr-row-main' },
          h('span', { id: labelId, className: 'vr-row-title' }, label),
          description ? h('span', { className: 'vr-help' }, description) : null),
        h('button', {
          type: 'button',
          role: 'switch',
          className: 'vr-switch',
          'aria-checked': checked,
          'aria-labelledby': labelId,
          'aria-busy': busy ? 'true' : undefined,
          disabled: disabled || busy,
          onClick: () => onChange(!checked),
        }, h('span', { className: 'vr-switch-knob' })))
    }

    function gateModeLabel(t, mode) {
      if (mode === 'off') return t('gateOffLabel')
      if (mode === 'review') return t('gateReviewLabel')
      return t('gateLocalLabel')
    }

    function gpuGiB(mib) {
      return Number.isFinite(mib) ? Math.round((mib / 1024) * 10) / 10 : '—'
    }

    function SyncWarning({ text, t, busy, onResync }) {
      return h('div', { className: 'vr-warning', role: 'status' },
        h('span', null, text),
        h('button', {
          type: 'button',
          className: 'vr-button',
          disabled: busy,
          onClick: onResync,
        }, t('resync')))
    }

    function taskGateUnavailableText(t, snapshot) {
      if (snapshot.task.isSubagent) return t('gateTaskUnavailableSubagent')
      if (!snapshot.live.gate.available) return t('gateTaskUnavailableGate')
      if (snapshot.live.gate.mode === 'off') return t('gateTaskUnavailableOff')
      if (!snapshot.task.hasLiveAgent) return t('gateTaskUnavailableSession')
      if (!snapshot.live.commands.verify) return t('gateTaskUnavailableGate')
      return t('gateTaskUnavailableUnknown')
    }

    function Panel({ sessionId, t, load, act }) {
      const [rawSnapshot, setRawSnapshot] = useState(null)
      const [failure, setFailure] = useState(false)
      const [pending, setPending] = useState(null)
      const [actionError, setActionError] = useState(null)
      const [notice, setNotice] = useState(false)
      const [reloadKey, setReloadKey] = useState(0)
      const loadRef = useRef(load)
      const actRef = useRef(act)
      const pendingRef = useRef(null)
      const mountedRef = useRef(true)
      const actionAbortRef = useRef(null)
      loadRef.current = load
      actRef.current = act

      const snapshot = rawSnapshot && rawSnapshot.sessionId === sessionId ? rawSnapshot : null
      const busy = pending !== null

      useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
          actionAbortRef.current?.abort()
        }
      }, [])

      useEffect(() => {
        let stopped = false
        let timer = 0
        let inFlight = false
        let controller = null
        setRawSnapshot(null)
        setFailure(false)
        setActionError(null)
        setNotice(false)

        function schedule() {
          if (!stopped) timer = setTimeout(tick, POLL_MS)
        }

        async function tick() {
          if (stopped || inFlight) return
          inFlight = true
          controller = new AbortController()
          try {
            const result = await loadRef.current(sessionId, controller.signal)
            if (stopped) return
            if (!result || result.ok !== true) {
              throw new Error(result?.error?.message ?? 'panel state unavailable')
            }
            if (!result.value || typeof result.value !== 'object' || result.value.sessionId !== sessionId) {
              throw new Error('panel state payload is invalid')
            }
            if (!pendingRef.current) {
              setRawSnapshot(result.value)
              setFailure(false)
            }
          } catch (error) {
            if (!stopped && error?.name !== 'AbortError') setFailure(true)
          } finally {
            inFlight = false
            schedule()
          }
        }

        function onVisibility() {
          if (stopped || inFlight || (typeof document !== 'undefined' && document.hidden)) return
          clearTimeout(timer)
          tick()
        }

        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
        tick()
        return () => {
          stopped = true
          clearTimeout(timer)
          controller?.abort()
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [sessionId, reloadKey])

      async function run(action) {
        if (pendingRef.current) return
        const type = action.type
        pendingRef.current = type
        setPending(type)
        setActionError(null)
        setNotice(false)
        const controller = new AbortController()
        actionAbortRef.current?.abort()
        actionAbortRef.current = controller
        try {
          const result = await actRef.current(sessionId, action, controller.signal)
          if (!mountedRef.current) return
          if (!result || result.ok !== true) {
            const error = new Error(result?.error?.message ?? 'action failed')
            error.code = result?.error?.code
            throw error
          }
          if (!result.value || result.value.sessionId !== sessionId) throw new Error('action returned an invalid snapshot')
          setRawSnapshot(result.value)
          setFailure(false)
          setNotice(true)
        } catch (error) {
          if (!mountedRef.current || error?.name === 'AbortError') return
          setActionError({ message: error?.message ?? String(error), code: error?.code ?? null })
          try {
            const refreshed = await loadRef.current(sessionId)
            if (mountedRef.current && refreshed?.ok === true && refreshed.value?.sessionId === sessionId) {
              setRawSnapshot(refreshed.value)
              setFailure(false)
            }
          } catch {
            // Keep the original action failure visible.
          }
        } finally {
          if (pendingRef.current === type) {
            pendingRef.current = null
            if (mountedRef.current) setPending(null)
          }
        }
      }

      if (!snapshot) {
        return h('div', { className: 'vr-root' },
          h('style', null, CSS),
          h('div', { className: 'vr-empty', role: 'status' },
            h('p', null, failure ? t('loadError') : t('loading')),
            failure ? h('button', {
              type: 'button',
              className: 'vr-button',
              onClick: () => setReloadKey((value) => value + 1),
            }, t('retry')) : null))
      }

      const settings = snapshot.settings
      const live = snapshot.live
      const task = snapshot.task
      const routing = task.routing
      const hardware = snapshot.hardware
      const gate = live.gate
      const parallelAvailable = live.subagent.available && snapshot.capabilities.parallel
      const gateEditable = gate.available && snapshot.capabilities.gate
      const gateModeOptions = [
        { value: 'off', label: t('gateOffLabel') },
        { value: 'local', label: t('gateLocalLabel') },
        { value: 'review', label: t('gateReviewLabel') },
      ]
      const routingPolicyOptions = [
        { value: 'auto', label: t('policyAuto') },
        { value: 'main', label: t('policyMain') },
        { value: 'parallel', label: t('policyParallel') },
      ]
      const taskRoutingOptions = [
        { value: 'inherit', label: t('overrideFollow') },
        { value: 'main', label: t('overrideMain') },
        { value: 'parallel', label: t('overrideParallel') },
      ]
      const gateHelp = settings.gateMode === 'off'
        ? t('gateOffHelp')
        : settings.gateMode === 'review' ? t('gateReviewHelp') : t('gateLocalHelp')
      const effectiveRoutePolicy = task.routing.override ?? routing.globalPolicy
      const autoDispatch = settings.parallelSubagents === true && effectiveRoutePolicy !== 'main'
      const decisionText = autoDispatch ? t('decisionAuto')
        : effectiveRoutePolicy === 'parallel' ? t('decisionParallel') : t('decisionMain')
      const reasonText = autoDispatch ? t('reasonAutoRouter')
        : effectiveRoutePolicy === 'parallel' && settings.parallelSubagents !== true ? t('reasonParallelBlocked')
          : t('reasonAutoOff')
      const taskGateDisabled = busy || (!task.gateOffOverride && !snapshot.capabilities.taskGateOff)
      const resetDisabled = busy || !task.hasOverride
      const gpu = hardware.gpu ?? { available: false, devices: [], safeParallelism: 0 }
      const cpu = hardware.cpu ?? { logicalCores: 1, safeParallelism: 1 }
      const memory = hardware.memory ?? { totalGiB: null, freeGiB: null }

      return h('div', { className: 'vr-root' },
        h('style', null, CSS),
        h('main', { className: 'vr-page' },
          h('header', { className: 'vr-head' },
            h('span', { className: 'vr-head-icon', 'aria-hidden': 'true' }, h(ShieldRouteIcon, { size: 19 })),
            h('div', { className: 'vr-head-text' },
              h('h1', { className: 'vr-title' }, t('title')),
              h('p', { className: 'vr-subtitle' }, t('subtitle')))),

          failure ? h('div', { className: 'vr-warning', role: 'status' }, t('stale')) : null,
          pending ? h('div', { className: 'vr-info', role: 'status' }, t('applying')) : null,
          actionError ? h('div', { className: 'vr-error', role: 'alert' }, t('operationFailed', { message: actionError.message })) : null,
          notice ? h('div', { className: 'vr-success', role: 'status' }, t('saved')) : null,
          snapshot.warnings?.length > 0 ? h('div', { className: 'vr-warning' },
            h('div', { className: 'vr-warning-body' },
              h('strong', null, t('startupWarnings')),
              h('ul', null, snapshot.warnings.map((warning, index) => h('li', { key: index }, warning))))) : null,

          h('section', { className: 'vr-card', 'aria-label': t('gateSection') },
            h('h2', { className: 'vr-h2' }, t('gateSection')),
            h('p', { className: 'vr-help' }, t('gateDesc')),
            h(Segmented, {
              label: t('gateChoiceLabel'),
              value: settings.gateMode,
              options: gateModeOptions,
              disabled: !gateEditable,
              busy,
              onChange: (value) => run({ type: 'setSessionGateMode', value }),
            }),
            h('p', { className: 'vr-help' }, gateHelp),
            h('p', { className: 'vr-help' }, t('gateDependencyNote')),
            h('div', { className: 'vr-status' },
              gate.available
                ? h('span', { className: 'vr-badge', 'data-tone': gate.mode === settings.gateMode ? 'ok' : 'warn' },
                  t('gateLive', { mode: gateModeLabel(t, gate.mode) }))
                : h('span', { className: 'vr-badge', 'data-tone': 'warn' }, t('gateUnavailableBadge'))),
            !gate.available ? h('p', { className: 'vr-help' }, t('gateUnavailable')) : null,
            gate.available && !snapshot.capabilities.gate ? h('p', { className: 'vr-help' }, t('gateEditorUnavailable')) : null,
            snapshot.drift.gate ? h(SyncWarning, {
              text: t('gateDrift', { desired: gateModeLabel(t, settings.gateMode), actual: gateModeLabel(t, gate.mode) }),
              t, busy,
              onResync: () => run({ type: 'resync' }),
            }) : null),

          h('section', { className: 'vr-card', 'aria-label': t('parallelSection') },
            h('h2', { className: 'vr-h2' }, t('parallelSection')),
            h(Switch, {
              label: t('parallelLabel'),
              description: t('parallelDesc'),
              checked: settings.parallelSubagents,
              disabled: !parallelAvailable,
              busy,
              onChange: (value) => run({ type: 'setSessionParallelSubagents', value }),
            }),
            live.subagent.available
              ? h('div', { className: 'vr-status' },
                h('span', { className: 'vr-badge', 'data-tone': snapshot.drift.parallel ? 'warn' : 'ok' },
                  t('parallelLive', { limit: live.subagent.limit })),
                h('span', { className: 'vr-badge' }, `→ ${snapshot.targetLimit}`))
              : h('p', { className: 'vr-help' }, t('parallelUnavailable')),
            snapshot.drift.parallel ? h(SyncWarning, {
              text: t('parallelDrift', { actual: live.subagent.limit, target: snapshot.targetLimit }),
              t, busy,
              onResync: () => run({ type: 'resync' }),
            }) : null,
            h('p', { className: 'vr-help' }, t('parallelAdvisory'))),

          h('section', { className: 'vr-card', 'aria-label': t('explicitExecSection') },
            h('h2', { className: 'vr-h2' }, t('explicitExecSection')),
            h(Switch, {
              label: t('explicitExecLabel'),
              description: t('explicitExecDesc'),
              checked: settings.requireExplicitExecution === true,
              disabled: !gateEditable,
              busy,
              onChange: (value) => run({ type: 'setSessionExplicitExecution', value }),
            }),
          ),

          h('section', { className: 'vr-card', 'aria-label': t('taskSection') },
            h('h2', { className: 'vr-h2' }, t('taskSection')),
            task.anchorSeq === null
              ? h('p', { className: 'vr-help' }, t('taskNone'))
              : h('div', { className: 'vr-task-quote' },
                h('span', { className: 'vr-task-meta' }, t('taskMeta', { seq: task.anchorSeq })),
                h('p', { className: 'vr-task-text' }, task.snippet || t('taskNoText'))),
            h('p', { className: 'vr-help' }, t('overrideNote')),
            h('div', { className: 'vr-status' },
              h('span', {
                className: 'vr-badge',
                'data-tone': autoDispatch || effectiveRoutePolicy === 'parallel' ? 'brand' : 'ok',
              }, decisionText),
              h('span', { className: 'vr-badge' }, routing.source === 'task-override' ? t('sourceTask') : t('sourceGlobal'))),
            h('p', { className: 'vr-reason' }, reasonText),
            h(Segmented, {
              label: t('routingPolicyLabel'),
              value: routing.globalPolicy,
              options: routingPolicyOptions,
              disabled: false,
              busy,
              onChange: (value) => run({ type: 'setRoutingPolicy', value }),
            }),
            h(Segmented, {
              label: t('routeOverrideLabel'),
              value: routing.override ?? 'inherit',
              options: taskRoutingOptions,
              disabled: !snapshot.capabilities.taskRouting,
              busy,
              onChange: (value) => run({ type: 'setTaskRouting', value: value === 'inherit' ? null : value }),
            }),
            h('div', { className: 'vr-divider' }),
            h('div', { className: 'vr-row' },
              h('div', { className: 'vr-row-main' },
                h('span', { className: 'vr-row-title' }, t('gateTaskLabel')),
                h('span', { className: 'vr-help' }, t('gateTaskDesc')),
                !task.gateOffOverride && !snapshot.capabilities.taskGateOff
                  ? h('span', { className: 'vr-help' }, taskGateUnavailableText(t, snapshot))
                  : null,
                task.gateOffOverride && task.gateOffOverrideManual
                  ? h('span', { className: 'vr-help' }, t('gateTaskManualNote'))
                  : null),
              h('button', {
                type: 'button',
                role: 'switch',
                className: 'vr-switch',
                'aria-checked': task.gateOffOverride,
                'aria-label': t('gateTaskLabel'),
                'aria-busy': busy ? 'true' : undefined,
                disabled: taskGateDisabled,
                onClick: () => run({ type: 'setTaskGateOff', value: !task.gateOffOverride }),
              }, h('span', { className: 'vr-switch-knob' }))),
            h('div', { className: 'vr-row' },
              h('span', { className: 'vr-help' }, task.hasOverride ? t('overridesActive') : t('overridesNone')),
              h('button', {
                type: 'button',
                className: 'vr-button',
                disabled: resetDisabled,
                onClick: () => run({ type: 'resetTaskOverrides' }),
              }, t('resetOverrides'))),
            h('div', { className: 'vr-divider' }),
            h('h3', { className: 'vr-label', style: { margin: 0 } }, t('rulesTitle')),
            h('ul', { className: 'vr-list' },
              h('li', null, t('ruleMain')),
              h('li', null, t('ruleParallel')),
              h('li', null, t('ruleFinal'))),
            h('p', { className: 'vr-help' }, t('policyDisclaimer'))),

          h('section', { className: 'vr-card', 'aria-label': t('hardwareSection') },
            h('h2', { className: 'vr-h2' }, t('hardwareSection')),
            h('div', { className: 'vr-hw' },
              h('span', { className: 'vr-badge', 'data-tone': 'brand' }, t('cpuLabel')),
              h('div', { className: 'vr-hw-main' },
                h('strong', null, t('cpuSummary', { cores: cpu.logicalCores, safe: cpu.safeParallelism })),
                h('p', { className: 'vr-help' }, t('cpuFormula')))),
            h('div', { className: 'vr-hw' },
              h('span', { className: 'vr-badge', 'data-tone': gpu.available && gpu.safeParallelism > 0 ? 'ok' : 'warn' }, t('gpuLabel')),
              h('div', { className: 'vr-hw-main' },
                gpu.available
                  ? h('strong', null, gpu.safeParallelism > 0
                    ? t('gpuDevices', { count: gpu.devices.length, safe: gpu.safeParallelism })
                    : t('gpuLowMemory'))
                  : h('strong', null, t('gpuUnavailable')),
                gpu.available ? gpu.devices.map((device) => h('span', {
                  key: device.index,
                  className: 'vr-gpu-device',
                }, t('gpuDevice', {
                  name: device.name,
                  free: gpuGiB(device.memoryFreeMiB),
                  total: gpuGiB(device.memoryTotalMiB),
                  util: device.utilizationPct,
                  slots: device.recommendedSlots,
                }))) : null,
                h('p', { className: 'vr-help' }, t('gpuFormula')))),
            memory.totalGiB !== null && memory.totalGiB !== undefined
              ? h('p', { className: 'vr-help' }, t('memoryLine', { free: memory.freeGiB ?? '—', total: memory.totalGiB }))
              : null,
            h('p', { className: 'vr-help' }, t('hardwareAdvisory', { safe: cpu.safeParallelism, target: snapshot.targetLimit }))),

          h('p', { className: 'vr-footer' }, t('footer'))))
    }

    return {
      inject: ['slots', 'locale', 'connection', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        const KIND = '@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654'
        const t = ctx.locale.bind(NS)
        const call = (method, payload, signal) => ctx.connection.rpc.call(CHANNEL, method, payload, signal)
        const load = (sessionId, signal) => call('snapshot', { sessionId }, signal)
        const act = (sessionId, action, signal) => call('action', { ...action, sessionId }, signal)

        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'verification-routing: dictionaries')

        let autoOpenStopped = false
        let autoOpenTimer = 0
        let autoOpenAttempts = 0
        let attemptedSession = null
        const autoHandled = new Set()

        function hasOurTab(sessionId) {
          const open = ctx.sidebarRight.openTabs.getSnapshot()
          return Array.isArray(open) && open.some((tab) => tab && tab.kind === KIND && tab.sessionId === sessionId)
        }

        function scheduleAutoOpen(delay = 0) {
          if (autoOpenStopped || autoOpenTimer !== 0) return
          autoOpenTimer = setTimeout(() => {
            autoOpenTimer = 0
            tryAutoOpen()
          }, delay)
        }

        function tryAutoOpen() {
          if (autoOpenStopped) return
          const sessionId = ctx.sidebarRight.mounted.getSnapshot()
          if (!sessionId) {
            attemptedSession = null
            autoOpenAttempts = 0
            return
          }
          if (attemptedSession !== sessionId) {
            attemptedSession = sessionId
            autoOpenAttempts = 0
          }
          if (autoHandled.has(sessionId)) return
          if (hasOurTab(sessionId)) {
            autoHandled.add(sessionId)
            return
          }
          try {
            ctx.sidebarRight.openTab(KIND)
            autoHandled.add(sessionId)
            autoOpenAttempts = 0
          } catch (error) {
            if (autoOpenAttempts < 20) {
              autoOpenAttempts += 1
              scheduleAutoOpen(100)
            } else {
              console.warn('[verification-routing] could not auto-open the sidebar tab', error)
            }
          }
        }

        function onSidebarStateChange() {
          scheduleAutoOpen(0)
        }

        // Elements are kept so the single disposer can remove the type, both
        // keyed slot cells, auto-open listeners/timers, and only our own tabs.
        const disposers = []
        try {
          disposers.push(ctx.sidebarRightTabs.register({
            id: KIND,
            kind: KIND,
            title: () => t('tabTitle'),
            guide: [{
              id: 'panel',
              order: 20,
              title: () => t('tabTitle'),
              description: () => t('guideDescription'),
              icon: GuideIcon,
            }],
          }))
          disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: KIND,
            locale: NS,
            inject: () => ({ load, act }),
          }, Panel)))
          disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key: KIND,
            locale: NS,
          }, Title)))
        } catch (error) {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch { /* best effort */ }
          }
          throw error
        }

        const unsubscribeMounted = ctx.sidebarRight.mounted.subscribe(onSidebarStateChange)
        const unsubscribeTabs = ctx.sidebarRight.openTabs.subscribe(onSidebarStateChange)
        scheduleAutoOpen(0)

        ctx.effect(() => () => {
          autoOpenStopped = true
          if (autoOpenTimer !== 0) {
            clearTimeout(autoOpenTimer)
            autoOpenTimer = 0
          }
          try { unsubscribeMounted() } catch { /* already released */ }
          try { unsubscribeTabs() } catch { /* already released */ }
          // Close only occurrences whose kind is exactly this plugin's kind.
          let tabs = []
          try { tabs = ctx.sidebarRight.openTabs.getSnapshot() } catch { tabs = [] }
          if (Array.isArray(tabs)) {
            for (const tab of tabs) {
              if (!tab || tab.kind !== KIND) continue
              try { ctx.sidebarRight.closeIn(tab.sessionId, tab.tabId) } catch { /* the occurrence may already be gone */ }
            }
          }
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch { /* registration may already be released */ }
          }
        }, 'verification-routing: sidebar type, slots, auto-open subscription and owned tabs')
      },
    }
  },
})
