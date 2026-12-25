import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  applyAnchorPatch,
  createAnchor,
  foldSessionEvent,
  initializeStateFromEvents,
  isBookkeepingToolName,
  isExecuteCommand,
  resolveConfig,
  renderAnchorCard,
  searchSessionEvents,
} from '../src/core.js'
import { apply } from '../index.js'

let passed = 0
let failed = 0

async function check(name, fn) {
  try {
    await fn()
    console.log(`PASS ${name}`)
    passed += 1
  } catch (error) {
    failed += 1
    console.error(`FAIL ${name}`)
    console.error(error instanceof Error ? error.stack : error)
  }
}

function makeEnv({ events = [], header = {}, sessionId = 'session-test', config = {} } = {}) {
  const listeners = new Map()
  const tools = new Map()
  const commands = new Map()
  const contexts = []
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'longguard-test-'))
  const session = { id: sessionId, header, snapshotEvents: () => events.slice() }
  const agent = {
    id: sessionId,
    session,
    status: 'running',
    steered: [],
    steer(message) {
      this.steered.push(message)
    },
  }
  const agents = new Map([[sessionId, agent]])
  const ctx = {
    logger: { info() {}, warn() {} },
    agents: {
      list: () => [...agents.values()],
      get: (id) => agents.get(id),
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      context(contribution) {
        contexts.push(contribution)
        return () => {}
      },
    },
    inject(names, callback) {
      if (names.includes('commands')) {
        callback({
          commands: {
            register(definition) {
              commands.set(definition.name, definition)
              return () => commands.delete(definition.name)
            },
          },
        })
      }
    },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(fn)
      return () => {}
    },
    get() {
      return undefined
    },
  }
  apply(ctx, { dataDir, minTurns: 2, ...config })
  function emit(name, ...args) {
    for (const fn of listeners.get(name) ?? []) fn(...args)
  }
  let seq = events.reduce((max, event) => Math.max(max, event.seq ?? 0), 0)
  function push(type, data) {
    const event = { type, seq: ++seq, time: Date.now(), data }
    events.push(event)
    emit('session/event', session, event)
    return event
  }
  function complete() {
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
  return { ctx, agent, session, events, tools, commands, contexts, emit, push, dataDir, complete }
}

await check('execute-command detection', () => {
  for (const text of [
    '执行任务',
    '开始任务',
    '继续',
    '记住全局命令，给我重新干',
    '我命令你执行任务。注意全局规则：在我说执行命令的时候，你就需要开始干活',
    '开始干活啊',
    '报告你妈呢，开始干活啊',
    '不要只汇报，执行任务',
    '请你执行任务',
    '执行任务吧',
    '现在开始',
    '继续吧',
    '好的，继续',
    '执行任务，谢谢',
    '开始任务，谢谢',
    '继续，谢谢',
    '那开始吧',
    '那就动手吧',
    '继续干活',
    'start',
    'continue the task',
  ]) {
    assert.equal(isExecuteCommand(text), true, text)
  }
  for (const text of [
    '记住全局命令了吗？',
    '先讨论，不要执行',
    '先别动',
    '执行任务？',
    '我们先讨论方案',
    '你刚才说开始任务的时候是什么意思',
    '不执行任务',
    '暂时不执行任务',
    '执行任务吗',
    '是否可以执行任务',
    '能不能执行任务',
    '为什么要执行任务',
    '现在可以执行任务吗',
    '不可以执行任务',
    '没有执行任务',
    '别开始任务',
    '不建议执行任务',
    '我不想执行任务',
    '谁让你执行任务',
    '我想知道能不能执行任务',
    '难道要执行任务',
    '为啥还要执行任务',
    '能不能现在开始任务',
    '可不可以现在执行任务',
    '是否应该执行任务',
    '是不是该执行任务',
    '该不该执行任务',
    '要不要现在执行任务',
    '现在是不是该开始任务',
    '是不是已经执行任务',
    '是否应当执行任务',
    '我什么时候说过执行任务',
    '谁说要执行任务',
    '你要是再说执行任务',
  ]) {
    assert.equal(isExecuteCommand(text), false, text)
  }
})

await check('config resolution', () => {
  const c = resolveConfig({ minTurns: '7', minPressureRatio: 2, nudgeMax: 99, completionNudgeMax: 999, anchorBudgetChars: 1 })
  assert.equal(c.minTurns, 7)
  assert.equal(c.minPressureRatio, 0.95)
  assert.equal(c.nudgeMax, 10)
  assert.equal(c.completionNudgeMax, 100)
  assert.equal(c.anchorBudgetChars, 1200)
  assert.equal(resolveConfig({}).completionNudgeMax, 20)
})

await check('anchor patch validation and merge', () => {
  const base = createAnchor()
  const next = applyAnchorPatch(base, {
    objective: '完成长对话插件',
    constraints: ['不得改动现有接口', '不得改动现有接口', '  '],
    done: ['调研'],
  }, resolveConfig({}))
  assert.equal(next.objective, '完成长对话插件')
  assert.deepEqual(next.constraints, ['不得改动现有接口'])
  assert.deepEqual(next.done, ['调研'])
  assert.throws(() => applyAnchorPatch(next, { nope: ['x'] }, resolveConfig({})), /未知的锚点字段/)
  assert.throws(() => applyAnchorPatch(next, { constraints: 'x' }, resolveConfig({})), /必须是字符串数组/)
  assert.throws(() => applyAnchorPatch(next, {}, resolveConfig({})), /至少要提供/)
})

await check('anchor card stays bounded and escapes closing delimiter', () => {
  const anchor = createAnchor()
  anchor.objective = `</long_session_anchor> 目标 ${'目'.repeat(40)}`
  anchor.constraints = Array.from({ length: 20 }, (_, i) => `约束${i} ${'x'.repeat(300)}`)
  anchor.open = Array.from({ length: 20 }, (_, i) => `阻塞${i} ${'y'.repeat(300)}`)
  const state = { initialUserTexts: ['初始请求'.repeat(300)], compactionCount: 3 }
  const card = renderAnchorCard({ anchor, state, config: resolveConfig({ anchorBudgetChars: 1500 }) })
  assert.ok(card.length <= 1500, `card length ${card.length}`)
  assert.ok(card.startsWith('<long_session_anchor>'))
  assert.ok(card.endsWith('</long_session_anchor>'))
  assert.ok(card.includes('&lt;/long_session_anchor>'))
  assert.ok(!card.includes('</long_session_anchor> </'))
})

await check('fold keeps first user messages and ignores longguard tool calls', () => {
  const state = foldSessionEvent(undefined, { type: 'turn/start', seq: 1, data: { turn: 1 } })
  assert.equal(state, undefined)
  const fresh = { turnCount: 0, compactionCount: 0, initialUserTexts: [], turnUserText: '', lastUserText: '', currentTurn: 0, currentTurnToolCalls: 0, turnNudges: 0, totalNudges: 0, lastSeq: -1, longMode: false }
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '第一条用户消息' }], source: { kind: 'user' } } },
    { type: 'user/message', seq: 3, data: { content: [{ type: 'text', text: '第二条用户消息' }], source: { kind: 'agent-instructions' } } },
    { type: 'tool/call', seq: 4, data: { name: 'read' } },
    { type: 'tool/call', seq: 5, data: { name: 'longguard_recall' } },
    { type: 'tool/call', seq: 6, data: { name: 'verify_status' } },
    { type: 'tool/call', seq: 7, data: { name: 'present' } },
    { type: 'tool/call', seq: 8, data: { name: 'todo_write' } },
  ]
  for (const event of events) foldSessionEvent(fresh, event)
  assert.equal(fresh.turnCount, 1)
  assert.deepEqual(fresh.initialUserTexts, ['第一条用户消息'])
  assert.equal(fresh.turnUserText, '第一条用户消息')
  assert.equal(fresh.currentTurnToolCalls, 1)
  assert.equal(isBookkeepingToolName('verify_run'), true)
  assert.equal(isBookkeepingToolName('verify_status'), true)
  assert.equal(isBookkeepingToolName('present'), true)
  assert.equal(isBookkeepingToolName('todo_write'), true)
  assert.equal(isBookkeepingToolName('write'), false)
})

await check('recall finds pre-compaction text and compaction summary', () => {
  const events = [
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: '早期约束：必须提交 PDF 版报告。' }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '我稍后会处理。' }] } } },
    { type: 'compaction/summary', seq: 3, data: { summary: [{ type: 'text', text: '旧摘要里包含 key=XYZ-42 和接口地址。' }] } },
  ]
  const out = searchSessionEvents(events, 'PDF', resolveConfig({ recallLimit: 5 }))
  assert.ok(out.includes('早期约束'))
  assert.ok(out.includes('seq=1'))
  const summary = searchSessionEvents(events, 'XYZ-42', resolveConfig({ recallLimit: 5 }))
  assert.ok(summary.includes('压缩摘要'))
  assert.ok(summary.includes('XYZ-42'))
  assert.ok(searchSessionEvents(events, '不存在的词', resolveConfig()).includes('未在本会话'))
})

await check('recall prefers authoritative user text over repeated tool output', () => {
  const events = [
    { type: 'user/message', seq: 1, data: { content: [{ type: 'text', text: '约束：必须保留 PDF 原图。' }], source: { kind: 'user' } } },
    {
      type: 'tool/call',
      seq: 2,
      data: { name: 'pwsh', callId: 'call-1', arguments: '{"command":"grep PDF"}' },
    },
    {
      type: 'tool/result',
      seq: 3,
      data: {
        message: {
          source: { kind: 'tool', callId: 'call-1' },
          content: [{ type: 'text', text: 'PDF '.repeat(40) }],
        },
      },
    },
  ]
  const out = searchSessionEvents(events, 'PDF', resolveConfig({ recallLimit: 2 }))
  const userLine = out.split('\n').findIndex((line) => line.includes('[seq=1 用户]'))
  const toolLine = out.split('\n').findIndex((line) => line.includes('[seq=3 工具结果]'))
  assert.notEqual(userLine, -1)
  assert.ok(toolLine === -1 || userLine < toolLine)
})

await check('replay of the real failing turns would trigger the guard on turns 324/325, not 326', () => {
  const fixture = JSON.parse(
    fs.readFileSync(new URL('./c67-guard-fixture.json', import.meta.url), 'utf8'),
  )
  let state = initializeStateFromEvents([])
  const turns = new Map()
  for (const event of fixture) {
    foldSessionEvent(state, event)
    if (event.type === 'turn/end') {
      turns.set(event.data.turn, {
        toolCalls: state.currentTurnToolCalls,
        command: state.turnUserText,
      })
    }
  }
  assert.deepEqual(turns.get(324), {
    toolCalls: 0,
    command: '我的跑通的意思是整个自动程序可以完全达到最终我所要求的各个目标。执行任务',
  })
  assert.deepEqual(turns.get(325), {
    toolCalls: 0,
    command: '我命令你执行任务。注意全局规则：在我说执行命令的时候，你就需要开始干活',
  })
  assert.equal(turns.get(326).toolCalls, 2)
  assert.equal(isExecuteCommand(turns.get(324).command), true)
  assert.equal(isExecuteCommand(turns.get(325).command), true)
  assert.equal(isExecuteCommand(turns.get(326).command), true)
})

await check('short session has no anchor injection', () => {
  const env = makeEnv({ events: [{ type: 'turn/start', seq: 1, data: { turn: 1 } }] })
  try {
    const text = env.contexts[0].text({ agent: env.agent, session: env.session })
    assert.equal(text, '')
  } finally {
    env.complete()
  }
})

await check('long session injects anchor card with initial request', () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '请完成完整的期末自动小车作业。' }], source: { kind: 'user' } } },
      { type: 'turn/start', seq: 3, data: { turn: 2 } },
    ],
  })
  try {
    const text = env.contexts[0].text({ agent: env.agent, session: env.session })
    assert.ok(text.includes('<long_session_anchor>'))
    assert.ok(text.includes('初始用户请求'))
    assert.ok(text.includes('请完成完整的期末自动小车作业'))
  } finally {
    env.complete()
  }
})

await check('anchor tools write, read, and activate injection', async () => {
  const env = makeEnv()
  try {
    const update = env.tools.get('longguard_anchor_update')
    const get = env.tools.get('longguard_anchor_get')
    const msg = await update.execute(
      { objective: '完成长对话守护插件', constraints: ['不能把 C 盘原有文件弄坏'], done: ['调研开源项目'] },
      { agent: env.agent },
    )
    assert.ok(msg.includes('已更新任务锚点'))
    const file = path.join(env.dataDir, 'sessions', 'session-test.json')
    assert.ok(fs.existsSync(file))
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(stored.objective, '完成长对话守护插件')
    const shown = await get.execute({}, { agent: env.agent })
    assert.ok(shown.includes('完成长对话守护插件'))
    const card = env.contexts[0].text({ agent: env.agent, session: env.session })
    assert.ok(card.includes('完成长对话守护插件'))
    assert.ok(card.includes('不能把 C 盘原有文件弄坏'))
  } finally {
    env.complete()
  }
})

await check('execution guard steers zero-tool execute turns and caps nudges', () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '执行任务' }], source: { kind: 'user' } } },
    ],
  })
  try {
    const signal = { aborted: false }
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    // A prose-only repeat with no new tool action must stop the reminder loop.
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    // After real progress (even a non-work verify_status call), another nudge is allowed.
    env.push('tool/call', { turn: 1, step: 1, callId: 'call-progress', name: 'verify_status', arguments: '{}' })
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 2)
    // No progress after the second nudge: stop again, never reach a long spam loop.
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 2)
    assert.equal(env.agent.steered[0].role, 'user')
    assert.equal(env.agent.steered[0].source.kind, 'long-session-guard')
    assert.equal(Object.hasOwn(env.agent.steered[0].source, 'plugin'), false)
    assert.ok(
      env.agent.steered.every(
        (message) =>
          typeof message.source?.kind === 'string' &&
          message.source.kind.length > 0 &&
          message.source.kind !== 'plugin',
      ),
    )
    assert.ok(env.agent.steered[0].content[0].text.includes('没有调用任何实际工作工具'))
  } finally {
    env.complete()
  }
})

await check('completion guard steers tool-using turns until structured completion', async () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        data: {
          content: [{ type: 'text', text: '帮我检查这份结果。' }],
          source: { kind: 'user' },
        },
      },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' } },
      {
        type: 'assistant/message',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: '暂时先汇报到这里。' }],
          },
          stream: [],
        },
      },
    ],
  })
  try {
    const signal = { aborted: false }
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    assert.equal(env.agent.steered[0].source.kind, 'long-session-guard')
    assert.ok(env.agent.steered[0].content[0].text.includes('<long_session_completion_guard>'))
    assert.ok(env.agent.steered[0].content[0].text.includes('longguard_task_complete'))

    const complete = env.tools.get('longguard_task_complete')
    assert.ok(complete)
    await assert.rejects(
      () => complete.execute({ summary: '完成' }, { agent: env.agent }),
      /checks/,
    )
    await assert.rejects(
      () => complete.execute(
        { summary: '', checks: [{ requirement: '检查结果', evidence: '已读取结果文件' }] },
        { agent: env.agent },
      ),
      /summary/,
    )
    const message = await complete.execute(
      {
        summary: '检查和问题回复全部完成',
        checks: [{ requirement: '检查结果', evidence: '已读取并复核结果文件' }],
      },
      { agent: env.agent },
    )
    assert.ok(message.includes('已记录成功完成确认'))

    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)

    // Presentation/verification/bookkeeping after completion must not reopen it.
    for (const name of ['verify_status', 'present', 'todo_write', 'update_goal']) {
      env.push('tool/call', { turn: 1, step: 2, callId: `bookkeeping-${name}`, name, arguments: '{}' })
    }
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    const afterBookkeeping = env.commands.get('longguard').handler({ agent: env.agent, rawInput: 'status' })
    assert.ok(afterBookkeeping.text.includes('完成确认：已确认'))
    assert.ok(afterBookkeeping.text.includes('工作工具调用 1 次'))

    // More work after the completion declaration re-opens the turn.
    env.push('tool/call', { turn: 1, step: 2, callId: 'call-2', name: 'read', arguments: '{}' })
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 2)
  } finally {
    env.complete()
  }
})

await check('completion guard uses the structured signal, not assistant wording', async () => {
  const withoutCompletion = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '检查这份结果。' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' } },
      {
        type: 'assistant/message',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          message: { role: 'assistant', content: [{ type: 'text', text: '所有要求都已全部完成。' }] },
          stream: [],
        },
      },
    ],
  })
  const withCompletion = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '检查这份结果。' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' } },
      {
        type: 'assistant/message',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          message: { role: 'assistant', content: [{ type: 'text', text: '还没达到要求，不能报完成。' }] },
          stream: [],
        },
      },
    ],
  })
  try {
    const signal = { aborted: false }
    withoutCompletion.emit('agent/turn-stopping', { agent: withoutCompletion.agent, turn: 1, signal })
    assert.equal(withoutCompletion.agent.steered.length, 1)

    await withCompletion.tools.get('longguard_task_complete').execute(
      {
        summary: '完成',
        checks: [{ requirement: '检查结果', evidence: '已读取并复核' }],
      },
      { agent: withCompletion.agent },
    )
    withCompletion.emit('agent/turn-stopping', { agent: withCompletion.agent, turn: 1, signal })
    assert.equal(withCompletion.agent.steered.length, 0)
  } finally {
    withoutCompletion.complete()
    withCompletion.complete()
  }
})

await check('completion guard caps continuation per turn', () => {
  const env = makeEnv({
    config: { completionNudgeMax: 2 },
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '检查结果。' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' } },
    ],
  })
  try {
    const signal = { aborted: false }
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    // Repeated prose with no new action is stopped early.
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 1)
    // One new (bookkeeping) action permits exactly one more, up to the configured cap.
    env.push('tool/call', { turn: 1, step: 2, callId: 'call-progress', name: 'verify_status', arguments: '{}' })
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 2)
    env.push('tool/call', { turn: 1, step: 3, callId: 'call-progress-2', name: 'verify_status', arguments: '{}' })
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal })
    assert.equal(env.agent.steered.length, 2)
    const status = env.commands.get('longguard').handler({ agent: env.agent, rawInput: 'status' })
    assert.ok(status.text.includes('完成确认守卫：开启（工作回合每回合最多 2 次）'))
    assert.ok(status.text.includes('完成确认：未确认'))
  } finally {
    env.complete()
  }
})

await check('ask_user_question is an allowed stop for the completion guard', () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '检查结果，需要时问我。' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, callId: 'call-1', name: 'read', arguments: '{}' } },
      { type: 'tool/call', seq: 4, data: { turn: 1, step: 1, callId: 'call-2', name: 'ask_user_question', arguments: '{}' } },
    ],
  })
  try {
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal: { aborted: false } })
    assert.equal(env.agent.steered.length, 0)
    const status = env.commands.get('longguard').handler({ agent: env.agent, rawInput: 'status' })
    assert.ok(status.text.includes('免续跑'))
  } finally {
    env.complete()
  }
})

await check('guard does not trigger on non-execute or aborted turns', () => {
  const nonExec = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '先讨论方案' }], source: { kind: 'user' } } },
    ],
  })
  const aborted = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '执行任务' }], source: { kind: 'user' } } },
    ],
  })
  try {
    const signal = { aborted: false }
    nonExec.emit('agent/turn-stopping', { agent: nonExec.agent, turn: 1, signal })
    aborted.emit('agent/turn-stopping', { agent: aborted.agent, turn: 1, signal: { aborted: true } })
    assert.equal(nonExec.agent.steered.length, 0)
    assert.equal(aborted.agent.steered.length, 0)
  } finally {
    nonExec.complete()
    aborted.complete()
  }
})

await check('guard does not steer common negated or interrogative commands', () => {
  const env = makeEnv()
  try {
    const texts = [
      '不执行任务',
      '暂时不执行任务',
      '执行任务吗',
      '是否可以执行任务',
      '能不能执行任务',
      '为什么要执行任务',
      '现在可以执行任务吗',
      '别开始任务',
      '没有执行任务',
      '不建议执行任务',
      '能不能现在开始任务',
      '可不可以现在执行任务',
      '是否应该执行任务',
      '是不是该执行任务',
      '该不该执行任务',
      '要不要现在执行任务',
      '现在是不是该开始任务',
      '是不是已经执行任务',
      '是否应当执行任务',
      '我什么时候说过执行任务',
      '谁说要执行任务',
      '你要是再说执行任务',
    ]
    let turn = 0
    for (const text of texts) {
      turn += 1
      env.push('turn/start', { turn })
      env.push('user/message', {
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      })
      env.emit('agent/turn-stopping', { agent: env.agent, turn, signal: { aborted: false } })
    }
    assert.equal(env.agent.steered.length, 0)
  } finally {
    env.complete()
  }
})

await check('guard steers common polite or connective execution commands', () => {
  const env = makeEnv()
  try {
    const texts = [
      '好的，继续',
      '执行任务，谢谢',
      '开始任务，谢谢',
      '继续，谢谢',
      '那开始吧',
      '那就动手吧',
    ]
    let turn = 0
    for (const text of texts) {
      turn += 1
      env.push('turn/start', { turn })
      env.push('user/message', {
        content: [{ type: 'text', text }],
        source: { kind: 'user' },
      })
      env.emit('agent/turn-stopping', { agent: env.agent, turn, signal: { aborted: false } })
    }
    assert.equal(env.agent.steered.length, texts.length)
  } finally {
    env.complete()
  }
})

await check('longguard management tools do not count as execution work', () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '执行任务' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { name: 'longguard_anchor_get' } },
    ],
  })
  try {
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal: { aborted: false } })
    assert.equal(env.agent.steered.length, 1)
  } finally {
    env.complete()
  }
})

await check('subagent sessions are ignored', () => {
  const env = makeEnv({
    header: { origin: 'subagent', delegationDepth: 1 },
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '执行任务' }], source: { kind: 'user' } } },
    ],
  })
  try {
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal: { aborted: false } })
    assert.equal(env.agent.steered.length, 0)
    const card = env.contexts[0].text({ agent: env.agent, session: env.session })
    assert.equal(card, '')
  } finally {
    env.complete()
  }
})

await check('recall tool and /longguard commands work', async () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '早期约束：必须提交 PDF 版报告。' }], source: { kind: 'user' } } },
      { type: 'turn/start', seq: 3, data: { turn: 2 } },
    ],
  })
  try {
    const recall = env.tools.get('longguard_recall')
    const found = await recall.execute({ query: 'PDF', limit: 2 }, { agent: env.agent })
    assert.ok(found.includes('早期约束'))
    const update = env.tools.get('longguard_anchor_update')
    await update.execute({ objective: '完成长对话插件', open: ['测试尚未覆盖 UI'] }, { agent: env.agent })
    const command = env.commands.get('longguard')
    assert.ok(command)
    assert.ok(env.tools.has('longguard_task_complete'))
    const status = command.handler({ agent: env.agent, rawInput: '' })
    assert.equal(status.kind, 'success')
    assert.ok(status.text.includes('长会话守护'))
    assert.ok(status.text.includes('锚点文件'))
    assert.ok(status.text.includes('完成确认守卫'))
    assert.ok(status.text.includes('完成确认：未确认'))
    const help = command.handler({ agent: env.agent, rawInput: 'help' })
    assert.equal(help.kind, 'success')
    assert.ok(help.text.includes('longguard_task_complete'))
    const shown = command.handler({ agent: env.agent, rawInput: 'show' })
    assert.ok(shown.text.includes('完成长对话插件'))
    const recalled = command.handler({ agent: env.agent, rawInput: 'recall PDF' })
    assert.ok(recalled.text.includes('早期约束'))
    const off = command.handler({ agent: env.agent, rawInput: 'off' })
    assert.equal(off.kind, 'success')
    assert.equal(env.contexts[0].text({ agent: env.agent, session: env.session }), '')
    const offStatus = command.handler({ agent: env.agent, rawInput: 'status' })
    assert.ok(offStatus.text.includes('本会话锚点注入：关闭'))
    const on = command.handler({ agent: env.agent, rawInput: 'on' })
    assert.equal(on.kind, 'success')
    assert.ok(env.contexts[0].text({ agent: env.agent, session: env.session }).includes('完成长对话插件'))
    const unknown = command.handler({ agent: env.agent, rawInput: 'nonsense' })
    assert.equal(unknown.kind, 'error')
    assert.ok(unknown.text.includes('未知子命令'))
    const cleared = command.handler({ agent: env.agent, rawInput: 'clear' })
    assert.equal(cleared.kind, 'success')
    assert.ok(!fs.existsSync(path.join(env.dataDir, 'sessions', 'session-test.json')))
    const originalSnapshot = env.session.snapshotEvents
    env.session.snapshotEvents = () => {
      throw new Error('boom')
    }
    const failedRecall = command.handler({ agent: env.agent, rawInput: 'recall PDF' })
    assert.equal(failedRecall.kind, 'error')
    assert.ok(failedRecall.text.includes('boom'))
    env.session.snapshotEvents = originalSnapshot
  } finally {
    env.complete()
  }
})

await check('global injectEnabled=false blocks /longguard on and reports switches accurately', async () => {
  const env = makeEnv({ config: { injectEnabled: false } })
  try {
    const update = env.tools.get('longguard_anchor_update')
    const message = await update.execute({ objective: '测试锚点' }, { agent: env.agent })
    assert.ok(message.includes('不会自动看到'))
    assert.equal(env.contexts[0].text({ agent: env.agent, session: env.session }), '')
    const command = env.commands.get('longguard')
    const on = command.handler({ agent: env.agent, rawInput: 'on' })
    assert.equal(on.kind, 'error')
    assert.ok(on.text.includes('injectEnabled: false'))
    const status = command.handler({ agent: env.agent, rawInput: 'status' })
    assert.ok(status.text.includes('全局锚点注入：关闭'))
    assert.ok(status.text.includes('本会话锚点注入：关闭'))
  } finally {
    env.complete()
  }
})

await check('branch ledger keeps main objective, focus and compact closed-branch summaries', async () => {
  let anchor = applyAnchorPatch(createAnchor(), {
    objective: '主线：发布稳定版本',
    focus: '支线A：排查显卡探测',
    branches: ['active: 支线A — 排查显卡探测', 'closed: 支线B — 结论：超时过短；证据：probe 2.4s'],
  })
  assert.equal(anchor.objective, '主线：发布稳定版本')
  assert.equal(anchor.focus, '支线A：排查显卡探测')
  assert.equal(anchor.branches.length, 2)
  anchor = applyAnchorPatch(anchor, {
    branches: ['closed: 支线A — 结论：超时改12s；证据：RTX 5060已识别', 'closed: 支线B — 结论：超时过短；证据：probe 2.4s'],
  })
  const card = renderAnchorCard({ anchor, state: initializeStateFromEvents([]), config: resolveConfig({}) })
  assert.ok(card.includes('主线：发布稳定版本'))
  assert.ok(card.includes('当前焦点'))
  assert.ok(card.includes('2 条已归档，不注入正文'))
  assert.ok(!card.includes('RTX 5060已识别'))
  assert.ok(card.includes('不主动继续'))
  assert.equal(anchor.objective, '主线：发布稳定版本')
  assert.equal(anchor.focus, '主线')
  assert.throws(() => applyAnchorPatch(anchor, { branches: [`closed: 超长支线 — ${'噪声'.repeat(130)}`] }), /必须压缩/)
})

await check('remediation: blocked/needs_input are honest stops and never success', async () => {
  const env = makeEnv({
    events: [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      { type: 'user/message', seq: 2, data: { content: [{ type: 'text', text: '修复它' }], source: { kind: 'user' } } },
      { type: 'tool/call', seq: 3, data: { turn: 1, step: 1, name: 'read', arguments: '{}' } },
    ],
    config: { completionNudgeMax: 1 },
  })
  try {
    const complete = env.tools.get('longguard_task_complete')
    const blocked = await complete.execute(
      { outcome: 'blocked', summary: '复现成功，两种方案都失败，保留日志。' },
      { agent: env.agent },
    )
    assert.ok(blocked.includes('已记录受阻'))
    assert.ok(!blocked.includes('现在可以结束本轮'), 'blocked must not be advertised as an end-of-turn permission')
    assert.ok(!blocked.includes('已记录成功完成确认'))
    assert.equal(env.agent.steered.length, 0)
    env.emit('agent/turn-stopping', { agent: env.agent, turn: 1, signal: { aborted: false } })
    assert.equal(env.agent.steered.length, 0)
    await assert.rejects(
      () => complete.execute({ outcome: 'success', summary: '伪造完成' }, { agent: env.agent }),
      /checks/,
    )
  } finally {
    env.complete()
  }
})

await check('remediation: abort and a new task after closure archive the old anchor', async () => {
  const env = makeEnv({ config: { injectEnabled: true } })
  try {
    env.push('user/message', { content: [{ type: 'text', text: '旧任务要求保留 Alpha' }], source: { kind: 'user' } })
    env.push('turn/start', { turn: 1 })
    const update = env.tools.get('longguard_anchor_update')
    const get = env.tools.get('longguard_anchor_get')
    await update.execute({ objective: '旧任务 Alpha', done: ['已完成旧支线'] }, { agent: env.agent })
    assert.ok((await get.execute({}, { agent: env.agent })).includes('旧任务 Alpha'))
    env.push('turn/end', { reason: { kind: 'aborted', reason: { kind: 'user' } } })
    assert.ok(!(await get.execute({}, { agent: env.agent })).includes('旧任务 Alpha'))
    const archiveDir = path.join(env.dataDir, 'archive', 'sessions')
    assert.equal(fs.readdirSync(archiveDir).length, 1)
    env.push('user/message', { content: [{ type: 'text', text: '新任务 Beta' }], source: { kind: 'user' } })
    env.push('turn/start', { turn: 2 })
    await update.execute({ objective: '新任务 Beta' }, { agent: env.agent })
    const complete = env.tools.get('longguard_task_complete')
    await complete.execute({ outcome: 'success', summary: '完成 Beta', checks: [{ requirement: 'Beta', evidence: 'ok' }] }, { agent: env.agent })
    env.push('user/message', { content: [{ type: 'text', text: '下一个任务 Gamma' }], source: { kind: 'user' } })
    const anchorNow = await get.execute({}, { agent: env.agent })
    assert.ok(!anchorNow.includes('新任务 Beta'))
    assert.equal(fs.readdirSync(archiveDir).length, 2)
  } finally {
    env.complete()
  }
})

if (failed > 0) {
  console.error(`\n${failed} failed, ${passed} passed`)
  process.exitCode = 1
} else {
  console.log(`\n${passed} passed, 0 failed`)
}
