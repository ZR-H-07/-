import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import {
  blockerReasonFingerprint,
  buildReviewPrompt,
  checklistHonestyIssues,
  FRESH_SUBAGENT_MARKER,
  GROUNDING_RULES,
  completionGateViolation,
  completionOutcomeOf,
  consecutiveBlockerRounds,
  failureContinuationRequired,
  computeCoverage,
  initialPlanAllowed,
  isHumanUserMessageEvent,
  incompleteClaimInSummary,
  isWorkTool,
  mergePlanChecks,
  parseChecklistMarkdown,
  parseVerdict,
  parallelDispatchRequired,
  parseParallelRoutePlan,
  automaticParallelRouterEnabled,
  planIsActive,
  readChecklistFile,
  renderPinnedFacts,
  resolveConfig,
  shellCommandMayMutate,
  validatePlanChecks,
  verificationFailureSignature,
  verificationSnapshotKey,
  detectRepeatedToolFailure,
  explicitWriteTargets,
  WriteLeaseTable,
  safeParallelReadOnlyShell,
  reviewFeedbackSimilarity,
} from '../src/core.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let count = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    count += 1
    console.log(`ok ${count} - ${name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  }
}

const checklist = `# 源清单

STATUS: draft

| 编号 | 来源位置 | 要求 | 判定标准 |
|---|---|---|---|
| S01 | 用户消息 1 | 去掉 A 上方短边 | 检查器中 y=0.5 处不存在横向黑线 |
| S02 | 用户消息 2 | 下方边左延到墙 | 检查器中 y=-1.0 的黑线从 x=-2.9 开始 |
`

test('parseChecklistMarkdown parses complete rows', () => {
  const parsed = parseChecklistMarkdown(checklist)
  assert.equal(parsed.rows.length, 2)
  assert.equal(parsed.rows[0].id, 'S01')
  assert.equal(parsed.rows[0].requirement, '去掉 A 上方短边')
  assert.equal(parsed.rows[1].criterion, '检查器中 y=-1.0 的黑线从 x=-2.9 开始')
  assert.deepEqual(parsed.issues, [])
})

test('parseChecklistMarkdown reports empty criteria and duplicates', () => {
  const parsed = parseChecklistMarkdown(
    '| 编号 | 来源 | 要求 | 判定标准 |\n|---|---|---|---|\n| S01 | a | 要求 |  |\n| S01 | b | 要求2 | 标准2 |',
  )
  assert.ok(parsed.issues.some((issue) => issue.includes('S01 缺少判定标准')))
  assert.ok(parsed.issues.some((issue) => issue.includes('重复条目 S01')))
})

test('validatePlanChecks normalizes and rejects invalid checks', () => {
  const ok = validatePlanChecks([
    { id: 'C01', requirementIds: ['S01', 'S02'], command: 'Get-Content x', expectExitCode: 0 },
  ])
  assert.deepEqual(ok.errors, [])
  assert.equal(ok.checks[0].id, 'C01')
  assert.deepEqual(ok.checks[0].requirementIds, ['S01', 'S02'])
  const bad = validatePlanChecks([{ id: 'bad id', requirementIds: [], command: '' }])
  assert.ok(bad.errors.length >= 3)
})

test('computeCoverage reports missing and unknown checklist items', () => {
  const rows = [{ id: 'S01' }, { id: 'S02' }]
  const result = computeCoverage(rows, [
    { id: 'C01', requirementIds: ['S01'] },
    { id: 'C02', requirementIds: ['S99'] },
  ])
  assert.deepEqual(result.missing, ['S02'])
  assert.deepEqual(result.unknown, ['S99'])
})

test('completionGateViolation orders gate failures correctly', () => {
  const state = { currentTurn: 3, workSeq: 10 }
  assert.equal(completionGateViolation({ state: { currentTurn: 3, workSeq: -1 }, plan: undefined, record: undefined }), undefined)
  assert.equal(completionGateViolation({ state, plan: undefined, record: undefined }), 'no-plan')
  assert.equal(completionGateViolation({ state, plan: {}, record: undefined }), 'no-run')
  assert.equal(completionGateViolation({ state, plan: {}, record: { turn: 2, afterSeq: 10, passed: true } }), 'stale-turn')
  assert.equal(completionGateViolation({ state, plan: {}, record: { turn: 3, afterSeq: 9, passed: true } }), 'stale-work')
  assert.equal(completionGateViolation({ state, plan: {}, record: { turn: 3, afterSeq: 10, passed: false } }), 'failed')
  assert.equal(completionGateViolation({ state, plan: {}, record: { turn: 3, afterSeq: 10, passed: true } }), undefined)
})

test('mergePlanChecks preserves existing checks and rejects edits or deletions', () => {
  const oldCheck = {
    id: 'C01',
    requirementIds: ['S01'],
    command: 'Get-Content x',
    cwd: undefined,
    timeoutMs: undefined,
    expectExitCode: 0,
    stdoutContains: undefined,
  }
  const ok = mergePlanChecks([oldCheck], [oldCheck, { ...oldCheck, id: 'C02' }])
  assert.deepEqual(ok.errors, [])
  assert.deepEqual(ok.checks.map((check) => check.id), ['C01', 'C02'])
  assert.deepEqual(ok.added.map((check) => check.id), ['C02'])
  const changed = mergePlanChecks([oldCheck], [{ ...oldCheck, command: 'echo ok' }])
  assert.ok(changed.errors[0].includes('C01'))
  const omitted = mergePlanChecks([oldCheck], [{ ...oldCheck, id: 'C02' }])
  assert.deepEqual(omitted.checks.map((check) => check.id), ['C01', 'C02'])
})

test('enforced defaults require a plan for work, while allowing a recovery plan after work', () => {
  const config = resolveConfig({})
  assert.equal(config.enforce, true)
  assert.equal(config.gateWithoutPlan, true)
  assert.equal(config.requirePlanBeforeWork, false)
  assert.equal(config.nudgeWhenLongguardPresent, false)
  assert.equal(initialPlanAllowed({ state: { workSeq: -1 }, config }), true)
  // The default must not deadlock a task that has already called a work tool:
  // its first verify_plan is the recovery path demanded by the completion guard.
  assert.equal(initialPlanAllowed({ state: { workSeq: 5 }, config }), true)
  assert.equal(initialPlanAllowed({ state: { workSeq: 5 }, config, latePlanAllowed: true }), true)
  assert.equal(initialPlanAllowed({ state: { workSeq: 5 }, config: { ...config, requirePlanBeforeWork: false } }), true)
  // Strict pre-work registration remains available when explicitly configured.
  const strict = { ...config, gateWithoutPlan: false, requirePlanBeforeWork: true }
  assert.equal(initialPlanAllowed({ state: { workSeq: -1 }, config: strict }), true)
  assert.equal(initialPlanAllowed({ state: { workSeq: 5 }, config: strict }), false)
  assert.equal(initialPlanAllowed({ state: { workSeq: 5 }, config: strict, latePlanAllowed: true }), true)
})

test('planIsActive retires a plan after an accepted completion', () => {
  const plan = { updatedAt: 1000 }
  assert.equal(planIsActive(plan, { lastCompleteTime: 0 }), true)
  assert.equal(planIsActive(plan, { lastCompleteTime: 999 }), true)
  assert.equal(planIsActive(plan, { lastCompleteTime: 1000 }), false)
  assert.equal(planIsActive({ updatedAt: 2000 }, { lastCompleteTime: 1500 }), true)
  assert.equal(planIsActive(plan, { lastCompleteTime: 2000 }), false)
  assert.equal(planIsActive({ ...plan, active: false }, { lastCompleteTime: 0 }), false)
})

test('isHumanUserMessageEvent filters out synthetic and assistant events', () => {
  assert.equal(
    isHumanUserMessageEvent({ type: 'user/message', data: { role: 'user', source: { kind: 'user' } } }),
    true,
  )
  assert.equal(
    isHumanUserMessageEvent({ type: 'user/message', data: { role: 'user', source: { kind: 'time-context' } } }),
    false,
  )
  assert.equal(isHumanUserMessageEvent({ type: 'assistant/message', data: { role: 'assistant' } }), false)
  assert.equal(isHumanUserMessageEvent({ type: 'tool/call', data: { name: 'read' } }), false)
})

test('renderPinnedFacts keeps raw user quotes and file hashes visible', () => {
  const text = renderPinnedFacts({
    messages: [
      {
        seq: 4,
        text: 'A 上 B 下，70cm',
        textHash: 'abc',
        attachments: [{ kind: 'image', path: 'D:/tmp/ref.png' }],
      },
    ],
    files: [{ path: 'D:/tmp/map.pgm', sha256: 'def', bytes: 12, pinnedAt: 1 }],
  })
  assert.ok(text.includes('seq=4'))
  assert.ok(text.includes('A 上 B 下，70cm'))
  assert.ok(text.includes('D:/tmp/ref.png'))
  assert.ok(text.includes('D:/tmp/map.pgm'))
  assert.ok(text.includes('sha256=def'))
  assert.ok(text.includes('以这里为准'))
})

test('isWorkTool separates reading, work and existing plugin tools', () => {
  const config = resolveConfig({ gateShell: 'auto' })
  assert.equal(isWorkTool('read', {}, config), false)
  assert.equal(isWorkTool('write', {}, config), true)
  assert.equal(isWorkTool('apply_patch', {}, config), true)
  assert.equal(isWorkTool('present', {}, config), false)
  assert.equal(isWorkTool('ask_user_question', {}, config), false)
  assert.equal(isWorkTool('longguard_task_complete', {}, config), false)
  assert.equal(isWorkTool('verify_run', {}, config), false)
  assert.equal(isWorkTool('plugin_manager', { action: 'list_plugins' }, config), false)
  assert.equal(isWorkTool('plugin_manager', '{"action":"list_bundles"}', config), false)
  assert.equal(isWorkTool('plugin_manager', { action: 'set_plugin', target: 'x', enabled: true }, config), true)
  assert.equal(isWorkTool('plugin_manager', {}, config), true)
  assert.equal(isWorkTool('plugin_manager', '{bad json', config), true)
  assert.equal(isWorkTool('pwsh', { command: 'Get-ChildItem | Select-Object Name' }, config), false)
  assert.equal(isWorkTool('pwsh', { command: 'Get-Content x 2>$null' }, config), false)
  assert.equal(isWorkTool('pwsh', { command: 'Set-Content x "a"' }, config), true)
  assert.equal(isWorkTool('pwsh', { command: '& "C:\\Python\\python.exe" -c "print(1)"' }, config), true)
  assert.equal(isWorkTool('bash', { command: 'git status' }, config), false)
  assert.equal(isWorkTool('bash', { command: 'git commit -m x' }, config), true)
  assert.equal(isWorkTool('bash', { command: 'Get-Content "install.txt"' }, config), false)
  assert.equal(isWorkTool('bash', { command: 'ls > out.txt' }, config), true)
})

test('shellCommandMayMutate does not split inside quoted patterns', () => {
  assert.equal(shellCommandMayMutate({ command: 'Select-String -Pattern "install|write" file' }), false)
  assert.equal(shellCommandMayMutate({ command: '$env:FOO="x"; Get-Content file' }), false)
})

test('parseVerdict uses the last explicit verdict line', () => {
  assert.deepEqual(parseVerdict('...\nVERDICT: PASS'), { verdict: 'PASS', ok: true })
  assert.deepEqual(parseVerdict('VERDICT: FAIL\nVERDICT: PASS'), { verdict: 'PASS', ok: true })
  assert.deepEqual(parseVerdict('no explicit verdict'), { verdict: undefined, ok: false })
  assert.deepEqual(parseVerdict('VERDICT: FAIL'), { verdict: 'FAIL', ok: false })
})

test('readChecklistFile hashes content and reports missing files', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'verification-gate-'))
  try {
    const file = path.join(directory, '_source-checklist.md')
    writeFileSync(file, checklist, 'utf8')
    const parsed = readChecklistFile(file)
    assert.equal(parsed.exists, true)
    assert.equal(parsed.sha256.length, 64)
    assert.equal(parsed.rows.length, 2)
    const missing = readChecklistFile(path.join(directory, 'missing.md'))
    assert.equal(missing.exists, false)
    assert.ok(missing.issues[0].includes('不存在'))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('buildReviewPrompt carries user evidence and requires a verdict', () => {
  const prompt = buildReviewPrompt({
    cwd: 'D:/tmp/work',
    checklistPath: 'D:/tmp/work/_source-checklist.md',
    checklistText: checklist,
    requirements: parseChecklistMarkdown(checklist).rows,
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'Get-Content x' }],
    checkResults: [
      {
        id: 'C01',
        requirementIds: ['S01'],
        command: 'Get-Content x',
        passed: true,
        exitCode: 0,
        durationMs: 12,
        stdout: 'here',
        stderr: '',
      },
    ],
    userMessages: [{ seq: 4, text: '去掉 A 上方短边', attachments: [] }],
    config: resolveConfig({}),
  })
  assert.ok(prompt.includes('原始用户消息'))
  assert.ok(prompt.includes('seq=4'))
  assert.ok(prompt.includes('去掉 A 上方短边'))
  assert.ok(prompt.includes('VERDICT: PASS'))
  assert.ok(prompt.includes('内容真实性是独立阻断项'))
  assert.ok(prompt.includes('把计划写成已实现'))
  assert.ok(prompt.includes('把受控仿真写成外场实测'))
  assert.ok(prompt.includes('把离线结果写成实时结果'))
  assert.ok(prompt.includes('不能只核对被点名的一段或逐字 diff'))
  assert.ok(!prompt.includes('assistant'))
})

test('primary-agent grounding rules and reviewer integrity rules cover the text-to-text failure modes', () => {
  for (const needle of ['先读最新权威原始材料', '旧稿、摘要、交付物自身都不能当事实证据', '把计划写成已实现', '把受控仿真写成外场实测', '把离线结果写成实时结果', '改完一处必须回查全文同类表述']) {
    assert.ok(GROUNDING_RULES.includes(needle), needle)
  }
  for (const needle of ['全新上下文 subagent 做只读取证或独立审查时', '【只读取证】', '返回证据/条件/不确定项', '带此标记的审查者工具层强制只读', '系统功能子代理（如个性化页面创建器）不受审查只读规则误伤', 'fork 永远不是独立审查者', '改的人不能自审', '同一共享文件同一时刻只能一个写入者', "verify_run({stage:'local'})", "verify_run({stage:'final'})", 'maxBlindReviewsPerTurn:0 表示不限制同回合重试', '不要要求用户回复“继续”才能重试']) {
    assert.ok(GROUNDING_RULES.includes(needle), needle)
  }
  assert.equal(resolveConfig({}).injectGroundingRules, true)
  assert.equal(resolveConfig({ injectGroundingRules: false }).injectGroundingRules, false)
  assert.equal(resolveConfig({}).enforceFreshSubagentReadOnly, true)
  assert.equal(resolveConfig({ enforceFreshSubagentReadOnly: false }).enforceFreshSubagentReadOnly, false)
  assert.equal(resolveConfig({}).requireFinalStageForBlindReview, true)
  assert.equal(resolveConfig({}).maxBlindReviewsPerTurn, 0, '0 means unlimited: never force the user to click continue')
  assert.equal(resolveConfig({ maxBlindReviewsPerTurn: 3 }).maxBlindReviewsPerTurn, 3)
  assert.equal(resolveConfig({}).requireWorkBeforeFinalReview, true)
  assert.equal(resolveConfig({ requireWorkBeforeFinalReview: false }).requireWorkBeforeFinalReview, false)
})

test('fresh subagent guard requires the read-only evidence marker while inherited fork stays allowed', () => {
  const run = fakeContextForGuard([], { config: { allowParallelSubagents: true, routingPolicy: 'auto', experimentalAutoParallelRouter: false } })
  try {
    const denied = run.guard({ name: 'subagent', agent: run.agent, arguments: { prompt: '帮我修改这份文档并给出结论' } })
    assert.equal(typeof denied, 'string')
    assert.ok(denied.includes(FRESH_SUBAGENT_MARKER))
    assert.ok(denied.includes('subagent_fork'))
    assert.ok(denied.includes('只读取证'))
    assert.equal(run.guard({ name: 'subagent', agent: run.agent, arguments: { prompt: FRESH_SUBAGENT_MARKER + ' 只读读取指定原始材料，返回证据/条件/不确定项' } }), undefined)
    assert.equal(run.guard({ name: 'subagent_fork', agent: run.agent, arguments: { prompt: '继续主会话里已确定的中间工作' } }), undefined)
    assert.equal(typeof run.guard({ name: 'subagent_fork', agent: run.agent, arguments: { description: '续跑上轮盲审', prompt: '继续审查' } }), 'string', 'fork may work, but never impersonate independent review')
    // Tool arguments may arrive as a JSON string from some callers.
    assert.equal(typeof run.guard({ name: 'subagent', agent: run.agent, arguments: JSON.stringify({ prompt: 'no marker' }) }), 'string')
    // A fresh-context child is read-only at the tool layer: the prompt tag is
    // not what enforces it. Forks (isSeeded:true) remain workers.
    const markedEvents = [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '【只读取证】独立审查者，只读核验' }] } }]
    const freshChild = { session: { id: 'child-fresh', header: { origin: 'subagent', delegationDepth: 1, isSeeded: false }, snapshotEvents: () => markedEvents } }
    const forkChild = { session: { id: 'child-fork', header: { origin: 'subagent', delegationDepth: 1, isSeeded: true } } }
    const creatorChild = { session: { id: 'child-creator', header: { origin: 'subagent', delegationDepth: 1, isSeeded: false }, snapshotEvents: () => [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: 'Create one new independently removable DSH interface plugin.' }] } }] } }
    for (const name of ['write', 'edit', 'apply_patch', 'verify_run', 'longguard_task_complete', 'send_message', 'subagent', 'subagent_fork']) {
      assert.equal(typeof run.guard({ name, agent: freshChild, arguments: {} }), 'string', `fresh reviewer must not call ${name}`)
    }
    assert.equal(run.guard({ name: 'read', agent: freshChild, arguments: {} }), undefined)
    assert.equal(run.guard({ name: 'grep', agent: freshChild, arguments: {} }), undefined)
    assert.equal(typeof run.guard({ name: 'pwsh', agent: freshChild, arguments: { command: 'Set-Content out.txt x' } }), 'string')
    assert.equal(run.guard({ name: 'edit', agent: forkChild, arguments: {} }), undefined, 'seeded fork remains the executor role')
    assert.equal(run.guard({ name: 'write', agent: creatorChild, arguments: {} }), undefined, 'unmarked feature subagents such as personalized-page Creator must NOT be blocked')
    assert.ok(run.guard({ name: 'bash', agent: creatorChild, arguments: {} })?.includes('只允许严格白名单'), 'parallel root inherited by child refuses non-whitelisted shell even for unmarked subagents')
  } finally {
    rmSync(run.dataDir, { recursive: true, force: true })
  }
  const optedOut = fakeContextForGuard([], { config: { enforceFreshSubagentReadOnly: false, allowParallelSubagents: true, routingPolicy: 'auto', experimentalAutoParallelRouter: false } })
  try {
    assert.equal(optedOut.guard({ name: 'subagent', agent: optedOut.agent, arguments: { prompt: 'no marker' } }), undefined)
  } finally {
    rmSync(optedOut.dataDir, { recursive: true, force: true })
  }
})

test('manifest, locales, patch and icon are present', () => {
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.files.includes('index.js'))
  assert.ok(manifest.files.includes('src'))
  assert.ok(manifest.files.includes('cordis.patch.yml'))
  assert.ok(manifest.files.includes('locale/*.json'))
  assert.ok(manifest.files.includes('icon.svg'))
  assert.ok(manifest.engines.dsh.startsWith('^0.3'))
  assert.equal(existsSync(path.join(root, 'index.js')), true)
  assert.equal(existsSync(path.join(root, 'README.md')), true)
  for (const language of ['en', 'zh']) {
    const locale = JSON.parse(readFileSync(path.join(root, 'locale', `${language}.json`), 'utf8'))
    assert.ok(locale.meta.title.length > 0)
    assert.ok(locale.meta.description.length > 0)
  }
  const patch = readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes('id: verification-gate'))
  assert.ok(patch.includes('@local/verification-gate'))
  const icon = readFileSync(path.join(root, 'icon.svg'), 'utf8')
  assert.ok(icon.includes('<svg'))
  assert.ok(icon.includes('width="36"'))
  assert.ok(!icon.includes('<script'))
})

test('apply registers only the new tools, guard, listener and /verify command', () => {
  const registered = []
  const guards = []
  const listeners = new Map()
  const commands = []
  const promptContexts = []
  const fake = {
    tools: {
      register(tool) {
        registered.push(tool.name)
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
      get() {
        return undefined
      },
    },
    agents: { list: () => [] },
    get() {
      return undefined
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(listener)
    },
    inject(dependencies, callback) {
      if (dependencies.includes('commands')) {
        callback({
          commands: {
            register(definition) {
              commands.push(definition.name)
              return () => {}
            },
          },
        })
      }
      if (dependencies.includes('systemPrompt')) {
        callback({
          systemPrompt: {
            context(definition) {
              promptContexts.push(definition)
              return () => {}
            },
          },
        })
      }
    },
    logger: { info() {}, warn() {} },
  }
  apply(fake, { dataDir: path.join(os.tmpdir(), 'verification-gate-test-state') })
  assert.deepEqual(registered, ['verify_plan', 'verify_pin', 'verify_run', 'verify_status', 'verify_research', 'verify_search', 'verify_escalate'])
  assert.equal(guards.length, 1)
  assert.deepEqual(commands, ['verify'])
  assert.equal(promptContexts.length, 1)
  assert.equal(promptContexts[0].name, 'verification-gate:source-facts')
  assert.ok(listeners.has('agent/turn-stopping'))
  assert.ok(listeners.has('session/event'))
  assert.ok(listeners.has('agent/disposed'))
})

function fakeContextForGuard(events, options = {}) {
  const registered = []
  const guards = []
  const session = {
    id: `test-session-${Math.random().toString(16).slice(2)}`,
    header: { origin: undefined, delegationDepth: 0 },
    snapshotEvents: () => events,
  }
  const agent = { session }
  const fake = {
    tools: {
      register(tool) {
        registered.push(tool.name)
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
      get() {
        return undefined
      },
    },
    agents: { list: () => [agent] },
    get() {
      return undefined
    },
    on() {},
    inject(dependencies, callback) {
      if (dependencies.includes('commands')) {
        callback({ commands: { register() { return () => {} } } })
      }
      if (dependencies.includes('systemPrompt')) {
        callback({ systemPrompt: { context() { return () => {} } } })
      }
    },
    logger: { info() {}, warn() {} },
  }
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'verification-gate-guard-'))
  apply(fake, { dataDir, ...(options.config ?? {}) })
  if (options.plan) {
    const safe = session.id.replace(/[^A-Za-z0-9_.-]/g, '_')
    mkdirSync(path.join(dataDir, 'sessions'), { recursive: true })
    writeFileSync(path.join(dataDir, 'sessions', `${safe}.json`), JSON.stringify(options.plan), 'utf8')
  }
  return { agent, guard: guards[0], registered, dataDir, session }
}

test('the actual tools.guard rejects completion without a plan after work, but not pure Q&A', () => {
  const work = fakeContextForGuard([
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'write', arguments: '{}' } },
  ])
  try {
    // enforce:true now gates a work turn even when the model never registered a plan.
    const denial = work.guard({ name: 'longguard_task_complete', agent: work.agent })
    assert.equal(typeof denial, 'string')
    assert.ok(denial.includes('verify_plan'))
    assert.ok(denial.includes('longguard_task_complete'))
  } finally {
    rmSync(work.dataDir, { recursive: true, force: true })
  }

  const activePlan = {
    version: 1,
    sessionId: 'test',
    cwd: 'D:/tmp',
    checklist: { path: 'D:/tmp/_source-checklist.md', sha256: 'x', rows: [] },
    checks: [],
    updatedAt: Date.now(),
  }
  const gated = fakeContextForGuard(
    [
      { seq: 1, type: 'turn/start', data: { turn: 1 } },
      { seq: 2, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'write', arguments: '{}' } },
    ],
    { plan: activePlan },
  )
  try {
    const denial = gated.guard({ name: 'longguard_task_complete', agent: gated.agent })
    assert.equal(typeof denial, 'string')
    assert.ok(denial.includes('没有运行独立验收'))
  } finally {
    rmSync(gated.dataDir, { recursive: true, force: true })
  }

  const reading = fakeContextForGuard([
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c2', name: 'read', arguments: '{}' } },
  ])
  try {
    assert.equal(reading.guard({ name: 'longguard_task_complete', agent: reading.agent }), undefined)
  } finally {
    rmSync(reading.dataDir, { recursive: true, force: true })
  }

  // Opting out restores the old "only an active plan gates" behaviour.
  const optedOut = fakeContextForGuard(
    [
      { seq: 1, type: 'turn/start', data: { turn: 1 } },
      { seq: 2, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'write', arguments: '{}' } },
    ],
    { config: { gateWithoutPlan: false } },
  )
  try {
    assert.equal(optedOut.guard({ name: 'longguard_task_complete', agent: optedOut.agent }), undefined)
  } finally {
    rmSync(optedOut.dataDir, { recursive: true, force: true })
  }
})

test('completion summary may not admit unfinished requirements while relying on a narrow local PASS', () => {
  assert.equal(incompleteClaimInSummary('已修复全部问题；未完成事项：无。'), false)
  assert.equal(incompleteClaimInSummary('已修复语法和旧测试，全部检查通过。'), false)
  assert.equal(incompleteClaimInSummary('自动调度尚未实现，本轮只修了部分。'), true)
  assert.equal(incompleteClaimInSummary('已经部分修复，自动创建 worker 未修复。'), true)
  assert.equal(incompleteClaimInSummary('没有未完成事项。'), false)
})

test('checklist honesty rejects criteria that accept unimplemented or display-only work', () => {
  assert.equal(checklistHonestyIssues([{ id: 'S01', requirement: '自动派发', criterion: '语法通过且路由已接线' }]).length, 0)
  assert.equal(checklistHonestyIssues([{ id: 'S01', requirement: '自动派发', criterion: '本轮未实现自动派发；静态接线即可' }]).length, 1)
  assert.equal(checklistHonestyIssues([{ id: 'S02', requirement: '临时覆盖', criterion: '只是展示，不接实际逻辑' }]).length, 1)
})

test('failed review continues after follow-up work; passed review keeps low-friction stopping', () => {
  assert.equal(failureContinuationRequired({ passed: false }, 'failed'), true)
  assert.equal(failureContinuationRequired({ passed: false }, 'stale-work'), true)
  assert.equal(failureContinuationRequired({ passed: false }, 'no-run'), true)
  assert.equal(failureContinuationRequired({ passed: true }, 'failed'), false)
  assert.equal(failureContinuationRequired({ passed: true }, 'stale-work'), false)
  assert.equal(failureContinuationRequired(undefined, 'no-plan'), false)
})

test('explicit parallel policy blocks main-agent work until a worker dispatch is recorded', () => {
  const cfg = { ...resolveConfig({}), routingPolicy: 'parallel' }
  assert.equal(parallelDispatchRequired(cfg, 'write', { path: 'x' }, 0), true)
  assert.equal(parallelDispatchRequired(cfg, 'subagent_fork', {}, 0), false)
  assert.equal(parallelDispatchRequired(cfg, 'write', { path: 'x' }, 1), false)
  assert.equal(parallelDispatchRequired({ ...resolveConfig({}), routingPolicy: 'auto' }, 'write', { path: 'x' }, 0), false)
})

test('automatic parallel router activates on parallel permission unless routing is explicitly main', () => {
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: true, routingPolicy: 'auto' }), true)
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: true, routingPolicy: 'parallel' }), true)
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: true, routingPolicy: 'parallel', experimentalAutoParallelRouter: false }), false)
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: true, routingPolicy: 'parallel', experimentalAutoParallelRouter: true }), true)
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: false, routingPolicy: 'parallel' }), false)
  assert.equal(automaticParallelRouterEnabled({ allowParallelSubagents: true, routingPolicy: 'main' }), false)
  assert.deepEqual(parseParallelRoutePlan('{"parallelizable":false,"reason":"single line"}').workers, [])
  assert.equal(parseParallelRoutePlan('{"parallelizable":true,"workers":[{"name":"a","prompt":"do"}]}'), null)
  const p = parseParallelRoutePlan('```json\n{"parallelizable":true,"reason":"independent","workers":[{"name":"chunk-a","prompt":"do A"},{"name":"chunk-b","prompt":"do B"}]}\n```')
  assert.equal(p.parallelizable, true)
  assert.equal(p.workers.length, 2)
  assert.equal(parseParallelRoutePlan('{"parallelizable":true,"workers":[{"name":"dup","prompt":"A"},{"name":"dup","prompt":"B"}]}'), null)
  assert.equal(parseParallelRoutePlan('not json'), null)
})

test('remediation: outcomes, failure fingerprints and snapshot keys are deterministic', () => {
  assert.equal(completionOutcomeOf({}), 'success')
  assert.equal(completionOutcomeOf({ outcome: 'blocked' }), 'blocked')
  assert.equal(completionOutcomeOf({ outcome: 'needs_input' }), 'needs_input')
  assert.equal(completionGateViolation({ state: { workSeq: 1, completionOutcome: 'blocked', completionAccepted: true } }), undefined)
  const a = [{ id: 'C01', passed: false, exitCode: 1, stdout: 'same', stderr: '' }]
  assert.equal(verificationFailureSignature(a), verificationFailureSignature([...a]))
  assert.notEqual(verificationFailureSignature(a), verificationFailureSignature([{ ...a[0], id: 'C02' }]))
  assert.equal(
    verificationFailureSignature([{ id: 'C01', passed: false, exitCode: 1, stderr: 'failed at 2026-12-25T10:00:00Z in 123ms id 123e4567-e89b-12d3-a456-426614174000' }]),
    verificationFailureSignature([{ id: 'C01', passed: false, exitCode: 1, stderr: 'failed at 2026-12-26T11:30:00Z in 987ms id 00000000-0000-0000-0000-000000000000' }]),
    'volatile timestamps, durations and UUIDs must not reset a same-failure streak',
  )
  assert.equal(resolveConfig({ maxFailedFinalChecks: 3 }).maxFailedFinalChecks, 3)
  const plan = { taskId: 't1', checklist: { path: 'x' }, checks: [{ id: 'C01', command: 'r', requirementIds: ['S01'] }] }
  const key1 = verificationSnapshotKey({ plan, checklistSha256: 'h', workSeq: 3 })
  assert.equal(key1, verificationSnapshotKey({ plan, checklistSha256: 'h', workSeq: 3 }))
  assert.notEqual(key1, verificationSnapshotKey({ plan, checklistSha256: 'h', workSeq: 4 }))
})

test('remediation: repeated failed tool actions ignore changing thoughts and reset after real progress', () => {
  const event = (callId, error, thought = 'different explanation') => [
    { type: 'tool/call', data: { callId, name: 'read', arguments: '{"file_path":"missing.txt"}', thought } },
    { type: 'tool/result', data: { message: { toolCallId: callId, isError: true, content: [{ type: 'text', text: error }] } } },
  ]
  const events = [{ type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '读文件' }] } },
    ...event('1', 'ENOENT at 2026-12-25T10:00:00Z', 'first'), ...event('2', 'ENOENT at 2026-12-25T10:00:01Z', 'try again'), ...event('3', 'ENOENT at 2026-12-25T10:00:02Z', 'third explanation')]
  assert.equal(detectRepeatedToolFailure(events, { threshold: 3 }).detected, true)
  assert.equal(detectRepeatedToolFailure(events, { threshold: 4 }).detected, false)
  events.push({ type: 'tool/result', data: { message: { toolCallId: 'other', isError: false, content: [{ type: 'text', text: 'ok' }] } } })
  assert.equal(detectRepeatedToolFailure(events, { threshold: 3 }).detected, false, 'a successful observation resets the failure streak')
})

test('1.11.0: blocker fingerprints, consecutive-round counting and goal guard defaults', () => {
  assert.equal(blockerReasonFingerprint('  Alpha，same  reason。 '), blockerReasonFingerprint('alpha, same REASON'))
  assert.notEqual(blockerReasonFingerprint('原因 A'), blockerReasonFingerprint('原因 B'))
  assert.equal(blockerReasonFingerprint('   '), '')
  const fp = 'abc'
  const attempts = [
    { round: 1, fingerprint: fp },
    { round: 2, fingerprint: fp },
    { round: 2, fingerprint: fp },
    { round: 3, fingerprint: 'other' },
    { round: 4, fingerprint: fp },
  ]
  assert.equal(consecutiveBlockerRounds(attempts, fp, 2), 2, 'duplicate attempts in one round count once')
  assert.equal(consecutiveBlockerRounds(attempts, fp, 4), 1, 'a different fingerprint breaks the streak')
  assert.equal(consecutiveBlockerRounds(attempts, fp, 3), 0)
  assert.equal(consecutiveBlockerRounds(attempts, 'missing', 4), 0)
  const cfg = resolveConfig({})
  assert.equal(cfg.goalBlockedAfterConsecutiveRounds, 3)
  assert.equal(cfg.goalRoundLimitAutoExtend, true)
  assert.equal(cfg.goalRoundLimitExtensionStep, 20)
  assert.equal(cfg.goalRoundLimitExtensionCeiling, 80)
  assert.equal(resolveConfig({ goalRoundLimitExtensionCeiling: 10 }).goalRoundLimitExtensionCeiling, 10)
})

test('single-writer leases: canonical paths, conflict refusal, owner release and TTL expiry', () => {
  const cwd = 'D:\\work\\task'
  const a = explicitWriteTargets('write', { file_path: 'out\\Report.txt' }, cwd, 'win32')
  const b = explicitWriteTargets('edit', { path: 'D:\\WORK\\TASK\\out\\report.TXT' }, cwd, 'win32')
  assert.equal(a.length, 1)
  assert.equal(a[0].key, b[0].key, 'Windows paths differing only by case/slashes must collide')
  const patch = explicitWriteTargets('apply_patch', '*** Begin Patch\n*** Update File: a.txt\n*** Move to: b.txt\n@@\n*** Add File: c.txt\n*** End Patch', cwd, 'win32')
  assert.deepEqual(patch.map((x) => x.key).sort(), [path.resolve(cwd, 'a.txt').toLowerCase(), path.resolve(cwd, 'b.txt').toLowerCase(), path.resolve(cwd, 'c.txt').toLowerCase()].sort())
  const indented = explicitWriteTargets('apply_patch', '*** Begin Patch\n   *** Update File: shared.txt\n*** Move to: moved.txt\n@@\n-a\n+b\n*** End Patch', cwd, 'win32')
  assert.deepEqual(indented.map((x) => path.basename(x.key)).sort(), ['moved.txt', 'shared.txt'], 'indented patch headers accepted by the host parser must still acquire leases')
  for (const gap of ['\u00a0', '\u1680', '\u2000', '\u3000', '\v', '\f']) {
    const unicode = explicitWriteTargets('apply_patch', `*** Begin Patch\n${gap}*** Update File: shared.txt\n*** Move to: moved.txt\n@@\n-a\n+b\n${gap}*** Delete File: gone.txt\n*** End Patch`, cwd, 'win32')
    assert.deepEqual(unicode.map((x) => path.basename(x.key)).sort(), ['gone.txt', 'moved.txt', 'shared.txt'], `Unicode whitespace padding ${JSON.stringify(gap)} must not hide patch targets`)
  }
  const table = new WriteLeaseTable({ ttlMs: 1000 })
  assert.equal(table.acquire('root', a, 100).ok, true)
  const blocked = table.acquire('worker', b, 200)
  assert.equal(blocked.ok, false)
  assert.equal(blocked.conflicts[0].owner, 'root')
  assert.equal(table.acquire('root', b, 250).ok, true, 'owner may renew its own lease')
  assert.equal(table.acquire('worker', b, 1200).ok, false, 'live renewed lease still blocks')
  assert.equal(table.acquire('worker', b, 1300).ok, true, 'expired lease is reclaimed')
  table.releaseOwner('worker')
  assert.equal(table.acquire('root', b, 1400).ok, true)
  assert.equal(table.acquireExclusive('worker', 1450).ok, false, 'shell write barrier cannot bypass an active file lease')
  table.releaseOwner('root')
  assert.equal(table.acquireExclusive('worker', 1500).ok, true)
  assert.equal(table.acquire('root', b, 1600).ok, false, 'file writer cannot bypass another owner shell barrier')
  table.releaseOwner('worker')
  assert.equal(table.acquire('root', b, 1700).ok, true)
  assert.equal(safeParallelReadOnlyShell('git diff --output=D:/tmp/pwned.txt'), false)
  assert.equal(safeParallelReadOnlyShell('git status --short'), true)
  assert.equal(safeParallelReadOnlyShell('git diff --stat'), true)
  assert.equal(safeParallelReadOnlyShell('git log -1'), true)
  assert.equal(safeParallelReadOnlyShell('git branch --show-current'), true)
  assert.equal(safeParallelReadOnlyShell('Get-Acl .'), true)
  assert.equal(safeParallelReadOnlyShell('Get-ChildItem | Measure-Object'), true)
  assert.equal(safeParallelReadOnlyShell('Get-ChildItem | Select-Object -First 5'), true)
  assert.equal(safeParallelReadOnlyShell('rg TODO'), true)
  assert.equal(safeParallelReadOnlyShell('Get-Content -Path "$(Set-Item D:\\x y)"'), false)
  assert.ok(reviewFeedbackSimilarity('检查提示：缺少来源，结论过度声称。\nVERDICT: FAIL', '检查提示: 缺少来源 结论过度声称\nVERDICT: FAIL') > 0.9)
  assert.ok(reviewFeedbackSimilarity('缺少来源，结论过度声称', '测试通过，所有边界覆盖完整') < 0.4)
  const parallel = fakeContextForGuard([], { config: { allowParallelSubagents: true, singleWriterLock: true } })
  try {
    assert.ok(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Set-Content out.txt x' } })?.includes('只允许严格白名单'))
    assert.ok(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: "Get-ChildItem | Select-Object { Set-Content bypass.txt x }" } })?.includes('只允许严格白名单'), 'scriptblock-capable shell is also refused')
    assert.ok(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Get-Content -Path "$(Set-Content -Path D:\\x.txt -Value y)"' } })?.includes('只允许严格白名单'), 'double-quoted PowerShell subexpression is refused')
    assert.equal(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Get-ChildItem' } }), undefined, 'simple read-only shell stays allowed')
    assert.equal(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Get-ChildItem -Path .' } }), undefined)
    assert.equal(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'git status --short' } }), undefined)
    assert.equal(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Get-Date' } }), undefined)
    assert.ok(parallel.guard({ name: 'pwsh', agent: parallel.agent, arguments: { command: 'Get-ChildItem; Set-Content x y' } })?.includes('只允许严格白名单'))
    assert.ok(parallel.guard({ name: 'cua_run_code', agent: parallel.agent, arguments: { code: 'require("fs").writeFileSync("x", "y")' } })?.includes('无法取得文件租约'), 'unclassifiable code runner is refused in parallel mode')
  } finally { rmSync(parallel.dataDir, { recursive: true, force: true }) }
  const serial = fakeContextForGuard([], { config: { allowParallelSubagents: false, singleWriterLock: true, enforce: false } })
  try {
    assert.ok(serial.guard({ name: 'cua_run_code', agent: serial.agent, arguments: { code: 'require("fs").writeFileSync("x", "y")' } })?.includes('无法取得文件租约'), 'opaque code runner is refused regardless of verification enforce setting')
  } finally { rmSync(serial.dataDir, { recursive: true, force: true }) }
})

if (failed > 0) {
  console.error(`\n${failed} test(s) failed, ${count} passed`)
  process.exitCode = 1
} else {
  console.log(`\n${count} tests passed`)
}
