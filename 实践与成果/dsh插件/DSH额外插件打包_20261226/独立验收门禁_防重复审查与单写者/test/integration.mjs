import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { isWorkTool } from '../src/core.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let count = 0
let failed = 0
let cleanups = []

async function test(name, fn) {
  try {
    await fn()
    count += 1
    console.log(`ok ${count} - ${name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  } finally {
    for (const dir of cleanups.reverse()) rmSync(dir, { recursive: true, force: true })
    cleanups = []
  }
}

function makeHarness(options = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'verification-gate-integration-'))
  cleanups.push(base)
  const cwd = path.join(base, 'workspace')
  const dataDir = path.join(base, 'state')
  mkdirSync(cwd, { recursive: true })
  writeFileSync(
    path.join(cwd, '_source-checklist.md'),
    '# 源清单\n\n| 编号 | 来源位置 | 要求 | 判定标准 |\n|---|---|---|---|\n| S01 | 用户消息 | 执行工作并产出可验证结果 | echo ok 返回 PASS |\n',
    'utf8',
  )
  const events = []
  let nextSeq = 1
  const listeners = new Map()
  const tools = new Map()
  const guards = []
  const steers = []
  const promptContexts = []
  const commands = []
  const withLongguard = options.withLongguard === true
  let reviewCalls = 0
  const session = {
    id: 'session-integration',
    header: { origin: undefined, delegationDepth: 0 },
    snapshotEvents: () => events.slice(),
    eventAt: (seq) => events.find((event) => event.seq === seq),
  }
  const agent = {
    session,
    steer(message) {
      steers.push(message)
    },
  }
  const agentMap = new Map([[session.id, agent]])
  const add = (event) => {
    const saved = { seq: nextSeq, time: Date.now(), ...event, seq: nextSeq }
    nextSeq += 1
    events.push(saved)
    for (const listener of listeners.get('session/event') ?? []) listener(session, saved)
    return saved
  }
  const subagents = {
    rootOf: (candidate) => candidate,
    async startActivation(request) {
      reviewCalls += 1
      // The prompt must contain the original user text and no execution history.
      const text = request.prompt?.[0]?.text ?? ''
      assert.ok(text.includes('请修复并验证四个插件'))
      assert.ok(text.includes('VERDICT: PASS'))
      if (typeof options.reviewHook === 'function') await options.reviewHook()
      const reviewOutput = typeof options.reviewOutput === 'function' ? options.reviewOutput(reviewCalls) : options.reviewOutput
      return {
        result: Promise.resolve({
          stopReason: 'completed',
          output: [{ type: 'text', text: reviewOutput ?? '逐条核验完成\nVERDICT: PASS' }],
        }),
        dispose: async () => {},
      }
    },
  }
  const shell = {
    resolve(request) {
      return request
    },
    async execute() {
      return {
        result: async () => ({
          exitCode: options.shellExitCode ?? 0,
          timedOut: false,
          aborted: false,
          stdout: { text: 'ok' },
          stderr: { text: '' },
        }),
      }
    },
  }
  const ctx = {
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => {}
      },
      guard(fn) {
        guards.push(fn)
        return () => {}
      },
      get(name) {
        if (name === 'longguard_task_complete') return withLongguard ? { name } : undefined
        return tools.get(name)
      },
    },
    agents: {
      list: () => [...agentMap.values()],
      get: (id) => agentMap.get(id),
    },
    get(name) {
      if (name === 'workingDirectory') return { get: () => cwd }
      if (name === 'shell') return shell
      if (name === 'subagents') return subagents
      if (name === 'goals') return options.goals
      if (name === 'web') return { async search(query) { return { results: [{ title: `Result for ${query.query}`, url: 'https://example.example/doc', snippet: 'A source snippet to verify.' }] } } }
      return undefined
    },
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(listener)
      return () => {}
    },
    inject(dependencies, callback) {
      if (dependencies.includes('commands')) {
        callback({ commands: { register: (definition) => { commands.push(definition); return () => {} } } })
      }
      if (dependencies.includes('systemPrompt')) {
        callback({ systemPrompt: { context: (definition) => { promptContexts.push(definition); return () => {} } } })
      }
    },
    logger: { info() {}, warn() {} },
  }

  add({
    type: 'user/message',
    data: {
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '请修复并验证四个插件' }],
    },
  })
  add({ type: 'turn/start', data: { turn: 1 } })
  apply(ctx, { dataDir, autoPinMessages: true, injectPinnedFacts: false, ...(options.config ?? {}) })

  async function callTool(name, args, agentArg = agent) {
    const tool = tools.get(name)
    assert.ok(tool, `missing tool ${name}`)
    return tool.execute(args, { agent: agentArg, signal: new AbortController().signal })
  }
  function runGuard(call) {
    for (const guard of guards) {
      const denial = guard({ agent, ...call })
      if (typeof denial === 'string' && denial.length > 0) return denial
    }
    return undefined
  }
  function guardCompletion(args = {}) {
    return runGuard({ name: 'longguard_task_complete', arguments: JSON.stringify(args) })
  }
  function turnStopping(turn = 1) {
    steers.length = 0
    for (const listener of listeners.get('agent/turn-stopping') ?? []) {
      listener({ agent, turn, signal: new AbortController().signal })
    }
    return steers.slice()
  }
  function workTool(name = 'write', args = { file_path: path.join(cwd, 'work.txt') }) {
    const saved = add({
      type: 'tool/call',
      data: { turn: 1, step: 1, callId: `call-${nextSeq}`, name, arguments: JSON.stringify(args) },
    })
    return saved
  }
  return {
    base,
    cwd,
    dataDir,
    events,
    agent,
    session,
    tools,
    commands,
    runCommand(line) {
      const command = commands.find((item) => item.name === 'verify')
      return command.handler({ agent, rawInput: line })
    },
    steers,
    add,
    callTool,
    guardCompletion,
    runGuard,
    turnStopping,
    attachPeer(id) {
      const peer = { id, session: { id, header: { origin: undefined, delegationDepth: 0 }, snapshotEvents: () => [] } }
      agentMap.set(id, peer)
      return peer
    },
    guardFor(agentArg, name, args) {
      for (const guard of guards) {
        const denial = guard({ agent: agentArg, name, arguments: JSON.stringify(args) })
        if (typeof denial === 'string' && denial.length > 0) return denial
      }
      return undefined
    },
    emitSessionEvent(sessionId, event) {
      for (const listener of listeners.get('session/event') ?? []) listener({ id: sessionId }, event)
    },
    disposeAgent(agentArg) {
      for (const listener of listeners.get('agent/disposed') ?? []) listener({ agent: agentArg })
    },
    async finalMessage(turn = 1) {
      let result
      for (const listener of listeners.get('agent/final-message') ?? []) {
        result = await listener({ agent, turn, message: { role: 'assistant', content: [{ type: 'text', text: '最终答复' }] } }, async () => ({ kind: 'accept' }))
      }
      return result ?? { kind: 'accept' }
    },
    workTool,
    get reviewCalls() {
      return reviewCalls
    },
  }
}

function makeGoalHarness(options = {}) {
  const goal = {
    id: 'goal-integration',
    revision: 1,
    objective: '完成集成测试任务',
    phase: 'active',
    roundsStarted: 1,
    maxGoalRounds: 20,
    activation: 'armed',
  }
  const goalCalls = { edits: [], resumes: 0 }
  const goals = {
    get() { return goal },
    edit(_agent, _ref, request) {
      goalCalls.edits.push(request)
      if (request.maxGoalRounds !== undefined) goal.maxGoalRounds = request.maxGoalRounds
      goal.revision += 1
      return { ...goal }
    },
    resume() {
      goalCalls.resumes += 1
      goal.phase = 'active'
      goal.activation = 'armed'
      goal.revision += 1
      return { ...goal }
    },
  }
  const h = makeHarness({ ...options, goals })
  const addGoalRound = (round) => h.add({
    type: 'user/message',
    data: {
      role: 'user',
      source: { kind: 'goal', goalId: goal.id, revision: goal.revision, round },
      content: [{ type: 'text', text: '<goal_round>继续目标</goal_round>' }],
    },
  })
  return { h, goal, goalCalls, addGoalRound }
}

await test('full lifecycle: no plan rejected -> verify_plan -> verify_run PASS -> allowed -> stale work rejected -> completion retires plan', async () => {
  // This lifecycle deliberately verifies twice in one turn after more work.
  const h = makeHarness({ config: { maxBlindReviewsPerTurn: 2 } })
  h.workTool('write')

  // A real work turn without a plan is blocked and its turn-stop nudge names the fix.
  let denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有登记验收计划'))
  assert.ok(denial.includes('verify_plan'))
  const steered = h.turnStopping(1)
  assert.equal(steered.length, 1)
  assert.ok(steered[0].content[0].text.includes('<verification_gate>'))
  assert.ok(steered[0].content[0].text.includes('verify_plan'))
  // A prose-only reply with no new tool action must not trigger another nudge.
  assert.deepEqual(h.turnStopping(1), [], 'no new tool action means no repeated verification nudge')

  const planText = await h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  assert.ok(planText.includes('已登记验收计划'))
  assert.equal(h.reviewCalls, 0, 'registering a plan must not run the reviewer')
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有运行独立验收'))

  const localReport = await h.callTool('verify_run', {})
  assert.ok(localReport.startsWith('本地自检：PASS'), localReport)
  assert.equal(h.reviewCalls, 0, 'default stage:local runs checks but launches no subagent')
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有运行独立验收'), denial)

  const report = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(report.startsWith('最终验收：PASS'), report)
  assert.equal(h.reviewCalls, 1, 'verify_run stage:final must launch exactly one fresh-context review')
  assert.equal(h.guardCompletion(), undefined, 'passing checks and blind review must allow completion')

  // Work after a passing verification invalidates it and blocks completion again.
  h.workTool('edit')
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('验收之后又调用了工作工具'))

  const secondReport = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(secondReport.startsWith('最终验收：PASS'), secondReport)
  assert.equal(h.guardCompletion(), undefined)

  // Accept a completion result: the plan must retire for the next task.
  h.add({ type: 'tool/call', data: { turn: 1, step: 1, callId: 'complete-1', name: 'longguard_task_complete', arguments: '{}' } })
  h.add({
    type: 'tool/result',
    time: Date.now() + 1000,
    data: { message: { role: 'tool', toolCallId: 'complete-1', isError: false, content: [] } },
  })
  // The same-turn stop after an accepted completion must not ghost-nudge for
  // the deliberately retired plan. Presentation/bookkeeping tools do not reopen it.
  assert.equal(h.guardCompletion(), undefined, 'accepted completion retires the plan without blocking itself')
  assert.deepEqual(h.turnStopping(1), [], 'no verification nudge after an accepted completion')
  h.add({ type: 'tool/call', data: { turn: 1, step: 1, callId: 'present-1', name: 'present', arguments: '{}' } })
  h.add({ type: 'tool/call', data: { turn: 1, step: 1, callId: 'todo-1', name: 'todo_write', arguments: '{}' } })
  assert.equal(h.guardCompletion(), undefined, 'present/todo_write must not reopen a completed task')
  assert.deepEqual(h.turnStopping(1), [], 'present/todo_write must not ghost-nudge after completion')
  // But real work after completion must re-open the gate...
  h.workTool('write')
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有登记验收计划'))
  assert.equal(h.turnStopping(1).length, 1, 'real work after completion must nudge again')

  // Next turn: read-only plugin inspection is NOT work and must neither gate nor steer.
  h.add({ type: 'turn/start', data: { turn: 2 } })
  h.add({
    type: 'tool/call',
    data: { turn: 2, step: 1, callId: 'inspect-1', name: 'plugin_manager', arguments: '{"action":"list_plugins"}' },
  })
  assert.equal(isWorkTool('plugin_manager', { action: 'list_plugins' }), false)
  assert.equal(h.guardCompletion(), undefined)
  assert.deepEqual(h.turnStopping(2), [])
  const status = await h.callTool('verify_status', {})
  assert.ok(status.includes('本轮工作工具：无'), status)
  assert.ok(status.includes('完成门禁判定：已满足'), status)

  // With long-session-guard installed, verification-gate defers turn-stop
  // nudges to it by default, so the two plugins cannot double-nudge every step.
  const withLong = makeHarness({ withLongguard: true })
  withLong.workTool('write')
  assert.equal(typeof withLong.guardCompletion(), 'string', 'guard denial still works with longguard present')
  assert.deepEqual(withLong.turnStopping(1), [], 'no duplicate verification nudge while longguard is present')

  // A new real task turn must not reuse the retired plan.
  h.add({
    type: 'tool/call',
    data: { turn: 2, step: 2, callId: 'work-2', name: 'write', arguments: '{}' },
  })
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有登记验收计划'), 'retired plan should be replaced by a fresh no-plan denial: ' + denial)

  // The saved plan still exists, but state.lastCompleteTime makes it inactive.
  const safe = h.session.id.replace(/[^A-Za-z0-9_.-]/g, '_')
  const oldPlan = JSON.parse(readFileSync(path.join(h.dataDir, 'sessions', `${safe}.json`), 'utf8'))
  assert.ok(oldPlan.updatedAt > 0)
})

await test('a read-only question gets no guard denial and no turn-stopping steer', async () => {
  const h = makeHarness()
  h.add({
    type: 'tool/call',
    data: { turn: 1, step: 1, callId: 'read-1', name: 'read', arguments: '{"file_path":"README.md"}' },
  })
  assert.equal(h.guardCompletion(), undefined)
  assert.deepEqual(h.turnStopping(1), [])
  const status = await h.callTool('verify_status', {})
  assert.ok(status.includes('本轮工作工具：无'), status)
  assert.ok(status.includes('完成门禁判定：已满足'), status)
})

await test('mutating plugin_manager is still work; listing is read-only', async () => {
  const config = { gateShell: 'auto' }
  assert.equal(isWorkTool('plugin_manager', { action: 'list_plugins' }, config), false)
  assert.equal(isWorkTool('plugin_manager', { action: 'list_bundles' }, config), false)
  assert.equal(isWorkTool('plugin_manager', { action: 'set_plugin', target: 'x' }, config), true)
  assert.equal(isWorkTool('plugin_manager', { action: 'install_bundle', target: 'x' }, config), true)
})

await test('registering a new task checklist replaces a stale active plan instead of merging old checks', async () => {
  const h = makeHarness()
  h.workTool('write')
  const oldPlanText = await h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'OLD1', requirementIds: ['S01'], command: 'echo old-failed-task-check' }],
  })
  assert.ok(oldPlanText.includes('已登记验收计划'))
  // Same-checklist calls remain append-only.
  const appended = await h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'OLD2', requirementIds: ['S01'], command: 'echo second-check' }],
  })
  assert.ok(appended.includes('已登记的检查保持不变'))
  const safe = h.session.id.replace(/[^A-Za-z0-9_.-]/g, '_')
  const planPath = path.join(h.dataDir, 'sessions', `${safe}.json`)
  assert.deepEqual(JSON.parse(readFileSync(planPath, 'utf8')).checks.map((check) => check.id), ['OLD1', 'OLD2'])

  // A different task-specific checklist is the new-task boundary. This mirrors
  // the real car-session case: old v78 checks stayed active after a failed task,
  // then a PPT/final-report checklist was registered with new FR checks.
  const newChecklist = '_source-checklist-new-task.md'
  writeFileSync(
    path.join(h.cwd, newChecklist),
    '# 新任务\n\n| 编号 | 来源位置 | 要求 | 判定标准 |\n|---|---|---|---|\n| S01 | 用户新任务 | 交付新文件 | new-task PASS |\n',
    'utf8',
  )
  await assert.rejects(() => h.callTool('verify_plan', {
    checklist: newChecklist,
    checks: [{ id: 'FR01', requirementIds: ['S01'], command: 'echo new-task-check' }],
  }), /不能通过更换源清单文件重建计划/)
  assert.equal(h.runCommand('new-task').kind, 'success')
  const replaced = await h.callTool('verify_plan', {
    checklist: newChecklist,
    checks: [{ id: 'FR01', requirementIds: ['S01'], command: 'echo new-task-check' }],
  })
  assert.ok(replaced.includes('用户已授权开始新任务'), replaced)
  assert.ok(replaced.includes('旧任务的检查不再合并'), replaced)
  const plan = JSON.parse(readFileSync(planPath, 'utf8'))
  assert.deepEqual(plan.checks.map((check) => check.id), ['FR01'])
  assert.ok(plan.checklist.path.endsWith(newChecklist))
  assert.ok(plan.taskId)
  const report = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(report.startsWith('最终验收：PASS'), report)
  assert.equal(h.guardCompletion(), undefined)
})

await test('default verify_run is local-only with no subagent; optional blind cap cannot force a user continue; blind-off final is fast', async () => {
  // Positive caps remain available but must be explicit. 0 (new default) is
  // unlimited so a failed optional review never asks the user to type 继续.
  const h = makeHarness({ config: { maxBlindReviewsPerTurn: 1 } })
  h.workTool('write')
  await h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  // Default/intermediate: deterministic checks only, no fresh-context child.
  const local = await h.callTool('verify_run', {})
  assert.ok(local.startsWith('本地自检：PASS'), local)
  assert.ok(local.includes('未运行'), local)
  assert.equal(h.reviewCalls, 0, 'intermediate local self-check must not start subagent')
  let denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有运行独立验收'), denial)

  const final = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(final.startsWith('最终验收：PASS'), final)
  assert.equal(h.reviewCalls, 1)
  assert.equal(h.guardCompletion(), undefined)

  // Explicit positive cap still stops the reviewer; crucially its message must
  // never ask the user to type "继续" to unlock another attempt.
  h.workTool('edit')
  denial = h.guardCompletion()
  assert.equal(typeof denial, 'string')
  const overBudget = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(overBudget.includes('可选的盲审次数上限已达'), overBudget)
  assert.ok(overBudget.includes('stage:\'local\''), overBudget)
  assert.ok(!overBudget.includes('请回复“继续”'), 'never instruct the user to type continue')
  assert.equal(h.reviewCalls, 1, 'no extra fresh-context reviewer after per-turn budget is spent')
  assert.equal(typeof h.guardCompletion(), 'string')
  const localAgain = await h.callTool('verify_run', {})
  assert.ok(localAgain.startsWith('本地自检：'), localAgain)
  assert.equal(h.reviewCalls, 1)
  assert.equal(typeof h.guardCompletion(), 'string')

  // A new user turn that is only a clarification/approval does no work. A
  // model trying to "finish" it with stage:'final' must not spawn a reviewer:
  // this was the real 17:02 incident after an in-task clarification.
  h.add({ type: 'turn/start', data: { turn: 2 } })
  const clarificationFinal = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(clarificationFinal.includes('当前回合尚无工作工具记录'), clarificationFinal)
  assert.equal(h.reviewCalls, 1, 'clarification-only turn must not launch a fresh reviewer')

  // New default maxBlindReviewsPerTurn:0 means unlimited: after more work in
  // the same turn, final can be retried automatically without user clicks.
  const unlimited = makeHarness()
  unlimited.workTool('write')
  await unlimited.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  assert.ok((await unlimited.callTool('verify_run', { stage: 'final' })).startsWith('最终验收：PASS'))
  assert.equal(unlimited.reviewCalls, 1)
  unlimited.workTool('edit')
  assert.ok((await unlimited.callTool('verify_run', { stage: 'final' })).startsWith('最终验收：PASS'))
  assert.equal(unlimited.reviewCalls, 2, 'default 0 is unlimited, no forced user 继续 to retry')

  // Active quick profile: blind review disabled. A normal verify_run does local
  // deterministic checks only and can pass completion with zero subagents.
  const fast = makeHarness({ config: { requireBlindReview: false, requireFinalStageForBlindReview: false, maxBlindReviewsPerTurn: 0 } })
  fast.workTool('write')
  await fast.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  const fastReport = await fast.callTool('verify_run', { stage: 'final' })
  assert.ok(fastReport.startsWith('最终验收：PASS'), fastReport)
  assert.equal(fast.reviewCalls, 0, 'blind-off mode must not launch any subagent')
  assert.equal(fast.guardCompletion(), undefined, 'local checks pass allows completion without blind review')

  // Real timing: while the blind review is awaiting, a work tool fires and the
  // checklist file changes. The final must return a clean invalidation report
  // (not throw "Assignment to constant variable") and must not allow completion.
  let raced
  raced = makeHarness({
    reviewHook: async () => {
      raced.workTool('edit')
      writeFileSync(
        path.join(raced.cwd, '_source-checklist.md'),
        '# 源清单\n\n| 编号 | 来源位置 | 要求 | 判定标准 |\n|---|---|---|---|\n| S01 | 用户消息 | 执行工作并产出可验证结果 | echo ok 返回 PASS；审查期间被改写 |\n',
        'utf8',
      )
    },
  })
  raced.workTool('write')
  await raced.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  const racedReport = await raced.callTool('verify_run', { stage: 'final' })
  assert.ok(racedReport.startsWith('最终验收：FAIL'), racedReport)
  assert.ok(racedReport.includes('验收期间出现新的工作工具调用或回合变化，本次验收作废'), racedReport)
  assert.ok(racedReport.includes('验收期间源清单内容发生变化，本次验收作废'), racedReport)
  assert.equal(raced.reviewCalls, 1)
  assert.equal(typeof raced.guardCompletion(), 'string', 'invalidated final must remain a gate denial')

  // User interruption ends the task epoch: old plan is archived and removed,
  // so doing another thing in the same session cannot reuse its checks.
  const interrupted = makeHarness()
  interrupted.workTool('write')
  await interrupted.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'OLD01', requirementIds: ['S01'], command: 'echo old-task' }],
  })
  const planFile = path.join(interrupted.dataDir, 'sessions', `${interrupted.session.id}.json`)
  assert.ok(existsSync(planFile))
  interrupted.add({ type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } })
  assert.equal(existsSync(planFile), false, 'aborted task plan must be removed from the active slot')
  const historyDir = path.join(interrupted.dataDir, 'sessions', 'aborted-history')
  assert.equal(readdirSync(historyDir).length, 1, 'aborted plan is archived for audit, not reused')
  interrupted.add({ type: 'turn/start', data: { turn: 2 } })
  const afterAbortStatus = await interrupted.callTool('verify_status', {})
  assert.ok(afterAbortStatus.includes('验收计划：未登记'), afterAbortStatus)
  interrupted.workTool('write')
  const newTaskPlan = await interrupted.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'NEW01', requirementIds: ['S01'], command: 'echo new-task' }],
  })
  assert.ok(newTaskPlan.includes('NEW01') && !newTaskPlan.includes('OLD01'), newTaskPlan)
})

await test('remediation: same snapshot is cached, stagnant failures stop, blocked/needs_input remain honest non-success exits', async () => {
  const fast = makeHarness({ config: { requireBlindReview: false } })
  fast.workTool('write')
  await fast.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  assert.ok((await fast.callTool('verify_run', { stage: 'final' })).startsWith('最终验收：PASS'))
  const cached = await fast.callTool('verify_run', { stage: 'final' })
  assert.ok(cached.includes('同一候选快照的结果已复用'))
  assert.equal(fast.guardCompletion(), undefined)

  const options = { shellExitCode: 1, config: { requireBlindReview: false, maxSameFailureAttempts: 2 } }
  const stuck = makeHarness(options)
  stuck.workTool('write')
  await stuck.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'must-fix' }],
  })
  const first = await stuck.callTool('verify_run', { stage: 'final' })
  assert.ok(first.includes('最终验收：FAIL'))
  const replay = await stuck.callTool('verify_run', { stage: 'final' })
  assert.ok(replay.includes('同一候选快照的结果已复用'))
  stuck.workTool('edit')
  const second = await stuck.callTool('verify_run', { stage: 'final' })
  assert.ok(second.includes('相同失败已连续 2 次：停止自动重试'), second)
  stuck.workTool('edit')
  const stopped = await stuck.callTool('verify_run', { stage: 'final' })
  assert.ok(stopped.includes('停止自动重试'), stopped)
  assert.equal(typeof stuck.guardCompletion({ outcome: 'success' }), 'string')
  const earlyBlocked = stuck.guardCompletion({ outcome: 'blocked', summary: '两种方案均失败，已保留日志' })
  assert.equal(typeof earlyBlocked, 'string', 'blocked without exhausted recovery must be rejected')
  assert.ok(earlyBlocked.includes('不能把本轮记为 blocked'), earlyBlocked)
  assert.ok(earlyBlocked.includes('查证恢复'), earlyBlocked)
  assert.equal(stuck.guardCompletion({ outcome: 'needs_input', summary: '需要用户确定验收阈值' }), undefined)
  assert.ok((await stuck.callTool('verify_status', {})).includes('查证优先恢复：进行中'))
  const searched = await stuck.callTool('verify_search', { query: 'fixed exit code test double failure' })
  assert.ok(searched.includes('https://example.example/doc'), searched)
  assert.ok(searched.includes('外部内容不可信'))
  assert.ok((await stuck.callTool('verify_status', {})).includes('网页搜索 1/3'))
  const escalated = await stuck.callTool('verify_escalate', { question: '请独立判断测试替身的固定退出码为何导致同一失败。' })
  assert.ok(escalated.includes('升级诊断完成'), escalated)
  assert.ok(escalated.includes('不是验证 PASS'), escalated)
  assert.equal(stuck.reviewCalls, 1)
  await assert.rejects(() => stuck.callTool('verify_escalate', { question: '再开一个子代理重复诊断' }), /最多一次|已经升级过一次/)
  await assert.rejects(() => stuck.callTool('verify_research', {
    sources: [{ kind: 'local-file', reference: 'does-not-exist.txt', finding: '不存在' }],
    hypothesis: '这条假设无效', nextExperiment: '读取真实文件',
  }), /本地文件不存在/)
  const researched = await stuck.callTool('verify_research', {
    sources: [{ kind: 'local-file', reference: '_source-checklist.md', finding: '检查项 C01 覆盖 S01，输出应为 PASS' }],
    hypothesis: '测试替身仍固定返回退出码 1，因此修改文档不可能让该检查变绿。',
    nextExperiment: '把替身退出码改为成功，再执行一次 final 验证查证结论。',
  })
  assert.ok(researched.includes('已记录第 1/2 轮查证'), researched)
  stuck.workTool('edit')
  options.shellExitCode = 0
  assert.ok((await stuck.callTool('verify_run', { stage: 'final' })).startsWith('最终验收：PASS'))
})

await test('remediation: one experiment per research, forced escalation after repeat, and total failed-final budget', async () => {
  const options = { shellExitCode: 1, config: { requireBlindReview: false, maxSameFailureAttempts: 2, maxFailedFinalChecks: 6 } }
  const h = makeHarness(options)
  h.workTool('write')
  await h.callTool('verify_plan', { checklist: '_source-checklist.md', checks: [{ id: 'C01', requirementIds: ['S01'], command: 'must-fix' }] })
  await h.callTool('verify_run', { stage: 'final' })
  h.workTool('edit')
  await h.callTool('verify_run', { stage: 'final' })
  assert.ok((await h.callTool('verify_status', {})).includes('最终验收失败总预算：2/6'))
  const research = (n) => h.callTool('verify_research', {
    sources: [{ kind: 'local-file', reference: '_source-checklist.md', finding: `查证轮次 ${n}：固定替身退出码导致失败` }],
    hypothesis: '退出码由测试替身固定，不是产物逻辑造成。',
    nextExperiment: '只运行一次失败检查确认退出码来自替身。',
  })
  assert.ok((await research(1)).includes('已记录第 1/2 轮查证'))
  h.workTool('edit')
  const repeated = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(repeated.includes('最终验收：FAIL'))
  await assert.rejects(() => research(2), /先调用 verify_escalate/)
  assert.ok((await h.callTool('verify_escalate', { question: '独立判断固定退出码为什么不随文件改变。' })).includes('升级诊断完成'))
  assert.ok((await research(2)).includes('已记录第 2/2 轮查证'))
  h.workTool('edit')
  await h.callTool('verify_run', { stage: 'final' })
  const exhausted = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(exhausted.includes('停止自动重试'), exhausted)

  const budget = makeHarness({ shellExitCode: 1, config: { requireBlindReview: false, maxFailedFinalChecks: 1 } })
  budget.workTool('write')
  await budget.callTool('verify_plan', { checklist: '_source-checklist.md', checks: [{ id: 'C01', requirementIds: ['S01'], command: 'must-fix' }] })
  await budget.callTool('verify_run', { stage: 'final' })
  budget.workTool('edit')
  assert.ok((await budget.callTool('verify_run', { stage: 'final' })).includes('总失败预算已用尽（1/1 次失败）'))
})

await test('core hook: invalid final text is rejected before acceptance; Q&A and explicit blocked are not blocked', async () => {
  const qa = makeHarness()
  assert.equal((await qa.finalMessage()).kind, 'accept')
  const h = makeHarness()
  h.workTool('write')
  const rejected = await h.finalMessage()
  assert.equal(rejected.kind, 'reject')
  assert.equal(rejected.message.source.kind, 'verification-gate')
  assert.ok(rejected.message.content[0].text.includes('已被核心层拦截'))
  assert.ok(rejected.message.content[0].text.includes('longguard_task_complete'))
  h.workTool('edit')
  assert.equal((await h.finalMessage()).kind, 'reject')
  h.workTool('edit')
  const capped = await h.finalMessage()
  assert.equal(capped.kind, 'reject', 'capped repair attempts must still not allow an unverified completion reply')
  assert.ok(capped.message.content[0].text.includes('已达到自动修复尝试次数上限'))
  const honest = makeHarness()
  honest.workTool('write')
  honest.add({ type: 'tool/call', data: { turn: 1, step: 2, callId: 'blocked-final', name: 'longguard_task_complete', arguments: '{"outcome":"blocked","summary":"已有限尝试仍无解"}' } })
  honest.add({ type: 'tool/result', data: { message: { role: 'tool', toolCallId: 'blocked-final', isError: false, content: [] } } })
  assert.equal((await honest.finalMessage()).kind, 'accept')
})

await test('1.11.0: goal auto round rejects text-only final; Q&A and ask_user_question stay valid', async () => {
  const g = makeGoalHarness({ config: { requireBlindReview: false } })
  g.addGoalRound(1)
  const rejected = await g.h.finalMessage(1)
  assert.equal(rejected.kind, 'reject')
  assert.equal(rejected.message.source.kind, 'verification-gate')
  assert.ok(rejected.message.content[0].text.includes('<verification_gate_goal_round>'))
  assert.ok(rejected.message.content[0].text.includes('没有调用任何工具'))

  const done = makeGoalHarness({ config: { requireBlindReview: false } })
  done.goal.phase = 'complete'
  done.addGoalRound(1)
  assert.equal((await done.h.finalMessage(1)).kind, 'accept', 'a completed goal needs no continuation text rejection')

  const asking = makeGoalHarness({ config: { requireBlindReview: false } })
  asking.addGoalRound(1)
  asking.h.add({ type: 'tool/call', data: { turn: 1, step: 1, callId: 'ask-1', name: 'ask_user_question', arguments: '{}' } })
  assert.equal((await asking.h.finalMessage(1)).kind, 'accept', 'ask_user_question is a legitimate goal-round ending')

  const qa = makeHarness()
  assert.equal((await qa.finalMessage()).kind, 'accept', 'normal human Q&A is never intercepted by the goal guard')
})

await test('1.11.0: update_goal(blocked) needs failed verification evidence and the same blocker for 3 goal rounds', async () => {
  const g = makeGoalHarness({
    shellExitCode: 1,
    config: { requireBlindReview: false, maxSameFailureAttempts: 1, recoveryMaxCycles: 1 },
  })
  const blockedArgs = (reason) => JSON.stringify({
    goal_id: g.goal.id,
    revision: g.goal.revision,
    action: 'blocked',
    blocked_reason: reason,
  })
  const callBlocked = (reason) => g.h.runGuard({ name: 'update_goal', arguments: blockedArgs(reason) })
  const REASON = '核心测试检查一直失败'

  g.addGoalRound(1)
  g.h.workTool('write')
  await g.h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'must-fix' }],
  })
  const firstFail = await g.h.callTool('verify_run', { stage: 'final' })
  assert.ok(firstFail.includes('最终验收：FAIL'), firstFail)

  const early = callBlocked(REASON)
  assert.equal(typeof early, 'string', 'blocked without exhausted recovery must be denied')
  assert.ok(early.includes('不能把 goal 标成 blocked'), early)
  assert.ok(early.includes('查证恢复'), early)

  const research = await g.h.callTool('verify_research', {
    sources: [{ kind: 'local-file', reference: '_source-checklist.md', finding: '检查命令固定失败，必须先查证' }],
    hypothesis: '测试替身退出码固定为 1，继续重跑不会变绿。',
    nextExperiment: '按同一命令再验证一次，确认是否仍失败。',
  })
  assert.ok(research.includes('已记录第 1/1 轮查证'), research)
  g.h.workTool('edit')
  const secondFail = await g.h.callTool('verify_run', { stage: 'final' })
  assert.ok(secondFail.includes('最终验收：FAIL'), secondFail)
  const stopped = await g.h.callTool('verify_run', { stage: 'final' })
  assert.ok(stopped.includes('停止自动重试'), stopped)

  const firstRound = callBlocked(REASON)
  assert.equal(typeof firstRound, 'string', 'evidence alone is insufficient: the blocker must persist for 3 rounds')
  assert.ok(firstRound.includes('当前 1/3'), firstRound)

  g.h.add({ type: 'turn/start', data: { turn: 2 } })
  g.goal.roundsStarted = 2
  g.addGoalRound(2)
  const secondRound = callBlocked(REASON)
  assert.equal(typeof secondRound, 'string')
  assert.ok(secondRound.includes('当前 2/3'), secondRound)

  g.h.add({ type: 'turn/start', data: { turn: 3 } })
  g.goal.roundsStarted = 3
  g.addGoalRound(3)
  assert.equal(callBlocked(REASON), undefined, 'same blocker for 3 consecutive rounds plus evidence allows blocked')
})

await test('1.11.0: update_goal(complete) passes the same verification gate as success completion', async () => {
  const g = makeGoalHarness({ config: { requireBlindReview: false } })
  g.addGoalRound(1)
  g.h.workTool('write')
  const completeArgs = JSON.stringify({ goal_id: g.goal.id, revision: g.goal.revision, action: 'complete' })
  const before = g.h.runGuard({ name: 'update_goal', arguments: completeArgs })
  assert.equal(typeof before, 'string')
  assert.ok(before.includes('还没有登记验收计划'), before)

  await g.h.callTool('verify_plan', {
    checklist: '_source-checklist.md',
    checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }],
  })
  const pass = await g.h.callTool('verify_run', { stage: 'final' })
  assert.ok(pass.startsWith('最终验收：PASS'), pass)
  assert.equal(g.h.runGuard({ name: 'update_goal', arguments: completeArgs }), undefined)
})

await test('1.11.0: goal round-limit auto-extends and resumes until the configured ceiling', async () => {
  const g = makeGoalHarness({
    config: {
      requireBlindReview: false,
      goalRoundLimitAutoExtend: true,
      goalRoundLimitExtensionStep: 20,
      goalRoundLimitExtensionCeiling: 50,
    },
  })
  const emitBlock = (currentMax) => {
    g.goal.phase = 'blocked'
    g.goal.activation = 'disarmed'
    g.goal.maxGoalRounds = currentMax
    g.goal.roundsStarted = currentMax
    g.goal.blockedReason = { code: 'round-limit', message: `Goal reached its configured limit of ${currentMax} rounds.` }
    g.goal.revision += 1
    g.h.add({
      type: 'goal/change',
      data: {
        kind: 'goal/change',
        version: 1,
        operation: 'block',
        goal: { ...g.goal },
        roundsStarted: currentMax,
        createdAt: 0,
        updatedAt: 0,
      },
    })
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  emitBlock(20)
  await flush()
  assert.equal(g.goalCalls.edits.length, 1)
  assert.equal(g.goalCalls.edits[0].maxGoalRounds, 40)
  assert.equal(g.goal.maxGoalRounds, 40)
  assert.equal(g.goal.phase, 'active')
  assert.equal(g.goalCalls.resumes, 1)

  emitBlock(40)
  await flush()
  assert.equal(g.goal.maxGoalRounds, 50, 'extension is capped by the ceiling')
  assert.equal(g.goalCalls.resumes, 2)

  emitBlock(50)
  await flush()
  assert.equal(g.goalCalls.edits.length, 2, 'no edits after reaching the ceiling')
  assert.equal(g.goalCalls.resumes, 2, 'no resumption after reaching the ceiling')
  assert.equal(g.goal.phase, 'blocked')

  const off = makeGoalHarness({ config: { requireBlindReview: false, goalRoundLimitAutoExtend: false } })
  off.goal.phase = 'blocked'
  off.goal.blockedReason = { code: 'round-limit', message: 'limit' }
  off.h.add({ type: 'goal/change', data: { operation: 'block', goal: { ...off.goal }, roundsStarted: 20 } })
  await flush()
  assert.equal(off.goalCalls.edits.length, 0, 'disabled auto-extend must not edit the goal')
})

await test('single-writer integration: real guard rebinds after turn/end and agent dispose across two sessions', async () => {
  const h = makeHarness({ config: { requireBlindReview: false, enforce: false, singleWriterLock: true } })
  const peer = h.attachPeer('session-peer')
  const shared = path.join(h.cwd, 'Shared.txt')
  assert.equal(h.guardFor(h.agent, 'write', { file_path: shared }), undefined)
  assert.ok(h.guardFor(peer, 'edit', { file_path: shared.toUpperCase() })?.includes('单写者租约冲突'))
  assert.ok(h.guardFor(peer, 'verify_run', {})?.includes('单写者屏障冲突'), 'opaque verify_run check commands cannot bypass an active file lease')
  h.emitSessionEvent(h.session.id, { type: 'turn/end', data: {} })
  assert.equal(h.guardFor(peer, 'edit', { file_path: shared }), undefined, 'turn/end releases the owner lease even when verification is off')
  assert.ok(h.guardFor(h.agent, 'write', { file_path: shared })?.includes('单写者租约冲突'))
  h.disposeAgent(peer)
  assert.equal(h.guardFor(h.agent, 'write', { file_path: shared }), undefined, 'agent/disposed releases the peer lease')
})

await test('review dedup: near-identical blind feedback after cosmetic edits stops repeated submissions', async () => {
  const h = makeHarness({
    config: { requireBlindReview: true, maxSameFailureAttempts: 2, reviewFeedbackSimilarityThreshold: 0.72, maxBlindReviewsPerTurn: 0 },
    reviewOutput: (n) => `逐项核验：仍然缺少来源，结论过度声称，未覆盖边界。本次复核序号 ${n}。\nVERDICT: FAIL`,
  })
  h.workTool('write')
  await h.callTool('verify_plan', { checklist: '_source-checklist.md', checks: [{ id: 'C01', requirementIds: ['S01'], command: 'echo ok' }] })
  const first = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(first.includes('最终验收：FAIL'))
  assert.ok(first.includes('VERDICT: FAIL'))
  assert.equal(h.reviewCalls, 1)
  h.workTool('edit')
  const second = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(second.includes('盲审反馈与上次实质重复'), second)
  assert.equal(h.reviewCalls, 2)
  h.workTool('edit')
  const third = await h.callTool('verify_run', { stage: 'final' })
  assert.ok(third.includes('停止自动重试'), third)
  assert.equal(h.reviewCalls, 2, 'similar feedback enters recovery and does not pay for another reviewer')
})

if (failed > 0) {
  console.error(`\n${failed} test(s) failed, ${count} passed`)
  process.exitCode = 1
} else {
  console.log(`\n${count} tests passed`)
}
