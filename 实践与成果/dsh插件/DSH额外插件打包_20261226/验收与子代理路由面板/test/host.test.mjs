import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const testRoot = path.dirname(fileURLToPath(import.meta.url))
const tempDirs = []

function makeTempDir() {
  const dir = mkdtempSync(path.join(testRoot, 'tmp-host-'))
  tempDirs.push(dir)
  return dir
}

test.after(() => {
  for (const dir of tempDirs) {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
})

function taskEvent(seq, text, source = 'user') {
  return {
    seq,
    type: 'user/message',
    time: 1700000000000 + seq,
    data: {
      role: 'user',
      source: { kind: source },
      content: [{ type: 'text', text }],
    },
  }
}

function createHarness(options = {}) {
  const dataDir = options.dataDir ?? makeTempDir()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = path.join(dataDir, 'home')
  const sessionId = options.sessionId ?? 'session-root'
  const logs = []
  const effects = []
  const listeners = new Map()
  const gateEdits = []
  const settingsUpdates = []
  const commands = []
  let rpcHandler = null
  let editFailNext = 0
  let settingsFailNext = 0
  let settingsRevision = options.settingsRevision ?? 1
  let gateEnabled = options.gateEnabled !== false
  let gateRaw = {
    enforce: true,
    requireBlindReview: false,
    reviewTimeoutMs: 600000,
    maxChecks: 30,
    nudgeMax: 5,
    ...(options.gateConfig ?? {}),
  }
  let hostLimit = options.hostLimit === undefined ? 8 : options.hostLimit
  let gateOffState = false

  const events = [...(options.events ?? [taskEvent(1, 'Complete the current linear task')])]
  const session = {
    id: sessionId,
    header: { origin: 'root' },
    snapshotEvents: () => events.slice(),
  }
  const agent = { id: sessionId, session }
  const agents = new Map(options.withAgent === false ? [] : [[sessionId, agent]])
  const sessions = new Map([[sessionId, session]])

  const configEditor = {
    entries: () => gateEnabled
      ? [{
          options: { id: 'verification-gate', name: '@local/verification-gate', config: { ...gateRaw } },
          fiber: { state: 2 },
        }]
      : [],
    edit: async (entry, change) => {
      if (editFailNext > 0) {
        editFailNext -= 1
        throw new Error('simulated config edit rejection')
      }
      const before = { ...entry.options.config }
      const next = change({ ...before })
      assert.equal(typeof next, 'object')
      gateEdits.push({ before, after: { ...next } })
      gateRaw = { ...next }
      // A real verification-gate reload rebuilds its in-memory states.
      gateOffState = false
    },
  }
  const settings = {
    describe: () => [{ ns: 'include:subagent', revision: settingsRevision, value: { maxDepth: 1, maxActiveSubagents: hostLimit } }],
    update: async (ns, patch, revision) => {
      if (settingsFailNext > 0) {
        settingsFailNext -= 1
        throw new Error('simulated settings update rejection')
      }
      assert.equal(ns, 'include:subagent')
      assert.equal(revision, settingsRevision)
      assert.deepEqual(Object.keys(patch), ['maxActiveSubagents'])
      settingsUpdates.push({ ...patch })
      hostLimit = patch.maxActiveSubagents
      settingsRevision += 1
    },
  }
  const config = {
    resolveConfigByPackage: (name) => name === '@deepseek-ai/dsh-subagent'
      ? { maxActiveSubagents: { get: () => hostLimit } }
      : undefined,
  }
  const subagents = { get maxActiveSubagents() { return hostLimit } }
  const agentsService = { get: (id) => agents.get(id) }
  const sessionsService = { get: (id) => sessions.get(id) }
  const commandsService = {
    execute: async (caller, line, attachments, signal) => {
      assert.equal(caller, agent)
      assert.equal(attachments.length, 0)
      commands.push({ sessionId: sessionId, line, aborted: signal.aborted })
      if (signal.aborted) throw new Error('aborted')
      if (line === '/verify status') {
        return {
          commandId: `status-${commands.length}`,
          result: {
            kind: 'success',
            text: `门禁：${gateOffState ? '开启（本会话 /verify gate off）' : (gateRaw.enforce ? '开启' : '关闭')}\n最近验收：未运行`,
          },
        }
      }
      if (line === '/verify gate off') {
        if (!gateRaw.enforce) return { commandId: `off-${commands.length}`, result: { kind: 'error', text: 'simulated disabled gate' } }
        gateOffState = true
        return { commandId: `off-${commands.length}`, result: { kind: 'success', text: 'off' } }
      }
      if (line === '/verify gate on') {
        gateOffState = false
        return { commandId: `on-${commands.length}`, result: { kind: 'success', text: 'on' } }
      }
      return undefined
    },
  }
  const connection = {
    rpc: {
      handle: (channel, handler) => {
        assert.equal(channel, '/verification-routing-a54124be')
        rpcHandler = handler
        return () => { rpcHandler = null }
      },
    },
  }
  const webServer = {}
  const services = {
    configEditor,
    settings,
    config,
    subagents,
    agents: agentsService,
    sessions: sessionsService,
    commands: commandsService,
    connection,
    webServer,
  }
  const ctx = {
    logger: { warn: (...args) => logs.push(args.map(String).join(' ')), error: (...args) => logs.push(args.map(String).join(' ')) },
    effect: (fn) => {
      const disposer = fn()
      effects.push(disposer)
      return disposer
    },
    on: (event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(fn)
      return () => listeners.get(event)?.delete(fn)
    },
    inject: (_names, fn) => {
      fn({ connection, webServer })
      return () => {}
    },
    get: (name) => services[name],
  }
  const owner = { principal: { kind: 'owner' } }
  const h = {
    dataDir, sessionId, ctx, session, agent, events, gateEdits, settingsUpdates, commands, logs, owner,
    get gateRaw() { return gateRaw },
    get hostLimit() { return hostLimit },
    get gateOffState() { return gateOffState },
    set gateRaw(value) { gateRaw = { ...value }; gateOffState = false },
    set hostLimit(value) { hostLimit = value; settingsRevision += 1 },
    set editFailNext(value) { editFailNext = value },
    set settingsFailNext(value) { settingsFailNext = value },
    set gateEnabled(value) { gateEnabled = value },
    rpc: async (method, payload, peer = owner, signal = new AbortController().signal) => {
      assert.equal(typeof rpcHandler, 'function')
      return rpcHandler(method, payload, signal, peer)
    },
    snapshot: async () => {
      const result = await h.rpc('snapshot', { sessionId })
      assert.equal(result.ok, true, JSON.stringify(result.error))
      return result.value
    },
    action: (payload) => h.rpc('action', { sessionId, ...payload }),
    goodAction: async (payload) => {
      const result = await h.action(payload)
      assert.equal(result.ok, true, JSON.stringify(result.error))
      return result.value
    },
    addUserMessage: async (seq, text, source = 'user') => {
      const event = taskEvent(seq, text, source)
      events.push(event)
      for (const fn of listeners.get('session/event') ?? []) fn(session, event)
      return h.snapshot()
    },
    shutdown: async () => {
      for (const dispose of [...effects].reverse()) await dispose?.()
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
    },
  }
  apply(ctx, { dataDir })
  return h
}

test('remediation: first snapshot reports live conservative defaults, not stale preferences', async () => {
  const h = createHarness({ hostLimit: 8 })
  const snapshot = await h.snapshot()
  assert.equal(snapshot.settings.gateMode, 'local')
  assert.equal(snapshot.settings.parallelSubagents, false)
  assert.equal(snapshot.settings.routingPolicy, 'main')
  assert.equal(snapshot.live.gate.mode, 'local')
  assert.equal(snapshot.live.subagent.limit, 8)
  assert.equal(snapshot.task.routing.resolved, 'main')
  assert.equal(h.gateEdits.length, 0)
  assert.equal(h.settingsUpdates.length, 0)
  await h.shutdown()
  assert.equal(h.gateRaw.enforce, true)
  assert.equal(h.hostLimit, 8)
})

test('remediation: gate tier is written as a session policy and never edits the global gate', async () => {
  const h = createHarness()
  await h.snapshot()
  let snapshot = await h.goodAction({ type: 'setSessionGateMode', value: 'review' })
  assert.equal(snapshot.settings.gateMode, 'review')
  assert.equal(snapshot.settings.gateSource, 'session')
  assert.equal(h.gateEdits.length, 0)
  assert.equal(h.gateRaw.requireBlindReview, false)
  const policyFile = path.join(process.env.DSH_HOME, 'verification-gate', 'session-policies.json')
  assert.equal(JSON.parse(readFileSync(policyFile, 'utf8')).sessions[h.sessionId].gateMode, 'review')
  snapshot = await h.goodAction({ type: 'setSessionGateMode', value: 'off' })
  assert.equal(snapshot.settings.gateMode, 'off')
  assert.equal(snapshot.live.gate.mode, 'off', 'live label shows the effective session mode enforced by the gate')
  assert.equal(snapshot.live.gate.globalMode, 'local', 'raw global mode remains available for audit')
  assert.equal(h.gateEdits.length, 0)
})

test('remediation: subagent permission writes only session policy, never the global cap', async () => {
  for (const hostLimit of [1, 8]) {
    const h = createHarness({ hostLimit })
    await h.snapshot()
    let snapshot = await h.goodAction({ type: 'setSessionParallelSubagents', value: true })
    assert.equal(snapshot.settings.parallelSubagents, true)
    assert.equal(h.hostLimit, hostLimit, 'permission must not magically raise host capacity')
    assert.equal(h.settingsUpdates.length, 0)
    snapshot = await h.goodAction({ type: 'setSessionParallelSubagents', value: false })
    assert.equal(snapshot.settings.parallelSubagents, false)
    assert.equal(h.hostLimit, hostLimit)
    await h.shutdown()
    assert.equal(h.hostLimit, hostLimit)
  }
})

test('remediation: routing is session preference, labelled non-hard, and task override expires on real user input', async () => {
  const h = createHarness()
  let snapshot = await h.snapshot()
  snapshot = await h.goodAction({ type: 'setRoutingPolicy', value: 'parallel' })
  assert.equal(snapshot.settings.routingPolicy, 'parallel')
  assert.equal(snapshot.task.routing.globalPolicy, 'parallel')
  assert.equal(snapshot.task.routing.resolved, 'parallel')
  snapshot = await h.goodAction({ type: 'setTaskRouting', value: 'main' })
  assert.equal(snapshot.task.routing.override, 'main')
  assert.equal(snapshot.task.routing.source, 'task-override')
  assert.equal(h.gateEdits.length + h.settingsUpdates.length, 0)
  snapshot = await h.addUserMessage(2, 'synthetic evidence', 'plugin')
  assert.equal(snapshot.task.anchorSeq, 1)
  assert.equal(snapshot.task.routing.override, 'main')
  snapshot = await h.addUserMessage(3, 'A new independent task')
  assert.equal(snapshot.task.anchorSeq, 3)
  assert.equal(snapshot.task.routing.override, null)
  assert.equal(snapshot.task.routing.source, 'global')
  assert.equal(snapshot.settings.routingPolicy, 'parallel')
  snapshot = await h.goodAction({ type: 'setTaskRouting', value: 'parallel' })
  assert.equal(snapshot.task.routing.override, 'parallel')
  snapshot = await h.goodAction({ type: 'resetTaskOverrides' })
  assert.equal(snapshot.task.routing.override, null)
  const invalid = await h.action({ type: 'setTaskRouting', value: 'automatic-please' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'verification-routing/invalid-request')
})

test('remediation: read-only mode is a user-controlled hard session switch', async () => {
  const h = createHarness()
  let snapshot = await h.snapshot()
  assert.equal(snapshot.settings.requireExplicitExecution, false)
  snapshot = await h.goodAction({ type: 'setSessionExplicitExecution', value: true })
  assert.equal(snapshot.settings.requireExplicitExecution, true)
  assert.equal(h.gateEdits.length, 0)
  snapshot = await h.goodAction({ type: 'setSessionExplicitExecution', value: false })
  assert.equal(snapshot.settings.requireExplicitExecution, false)
})

test('remediation: unloading does not overwrite global gate or capacity for session controls', async () => {
  const dataDir = makeTempDir()
  const h = createHarness({ dataDir, hostLimit: 8 })
  await h.snapshot()
  await h.goodAction({ type: 'setSessionGateMode', value: 'review' })
  await h.goodAction({ type: 'setSessionParallelSubagents', value: true })
  await h.shutdown()
  assert.equal(h.gateRaw.enforce, true)
  assert.equal(h.gateRaw.requireBlindReview, false)
  assert.equal(h.hostLimit, 8)
  assert.equal(h.settingsUpdates.length, 0)
  assert.equal(h.gateEdits.length, 0)
  const cleaned = JSON.parse(readFileSync(path.join(dataDir, 'preferences.json'), 'utf8'))
  assert.equal(cleaned.applied.gate, null)
  assert.equal(cleaned.applied.parallelLimit, null)
})

test('remediation: external global changes are reported as actual and never silently overwritten by resync', async () => {
  const h = createHarness({ hostLimit: 8 })
  await h.snapshot()
  h.gateRaw = { ...h.gateRaw, enforce: false, requireBlindReview: false }
  h.hostLimit = 5
  let snapshot = await h.snapshot()
  assert.equal(snapshot.live.gate.mode, 'off')
  assert.equal(snapshot.settings.gateMode, 'off', 'unset session reflects actual inherited value')
  assert.equal(snapshot.live.subagent.limit, 5)
  assert.equal(snapshot.settings.parallelSubagents, false)
  snapshot = await h.goodAction({ type: 'resync' })
  assert.equal(h.gateRaw.enforce, false)
  assert.equal(h.hostLimit, 5)
  assert.equal(snapshot.settings.gateMode, 'off')
  assert.equal(h.gateEdits.length, 0)
  assert.equal(h.settingsUpdates.length, 0)
})

test('remediation: legacy global-mutating panel actions are rejected and resync is read-only', async () => {
  const h = createHarness()
  await h.snapshot()
  for (const type of ['setGateMode', 'setParallelSubagents', 'setExplicitExecution']) {
    const result = await h.action({ type, value: type === 'setGateMode' ? 'review' : true })
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'verification-routing/unknown-action')
  }
  h.gateRaw = { ...h.gateRaw, enforce: false, requireBlindReview: false }
  h.hostLimit = 5
  const beforeEdits = h.gateEdits.length
  const beforeUpdates = h.settingsUpdates.length
  const snapshot = await h.goodAction({ type: 'resync' })
  assert.equal(snapshot.settings.gateMode, 'off')
  assert.equal(h.gateRaw.enforce, false)
  assert.equal(h.hostLimit, 5)
  assert.equal(h.gateEdits.length, beforeEdits)
  assert.equal(h.settingsUpdates.length, beforeUpdates)
})

test('RPC requires an owner, a valid session, and a known action; optional integrations degrade safely', async () => {
  const h = createHarness()
  await h.snapshot()
  let result = await h.rpc('snapshot', { sessionId: h.sessionId }, { principal: { kind: 'guest' } })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'verification-routing/forbidden')
  result = await h.rpc('mystery', { sessionId: h.sessionId })
  assert.equal(result.error.code, 'verification-routing/unknown-method')
  result = await h.rpc('snapshot', {})
  assert.equal(result.error.code, 'verification-routing/invalid-request')
  result = await h.action({ type: 'doSomethingElse' })
  assert.equal(result.error.code, 'verification-routing/unknown-action')
  result = await h.action({ type: 'setSessionGateMode', value: 'review-only' })
  assert.equal(result.error.code, 'verification-routing/invalid-request')
  result = await h.action({ type: 'setSessionParallelSubagents', value: 'yes' })
  assert.equal(result.error.code, 'verification-routing/invalid-request')

  const absent = createHarness({ gateEnabled: false, hostLimit: null, withAgent: false })
  const snapshot = await absent.snapshot()
  assert.equal(snapshot.live.gate.available, false)
  assert.equal(snapshot.live.subagent.available, false)
  assert.equal(snapshot.capabilities.gate, false)
  assert.equal(snapshot.capabilities.parallel, false)
  assert.equal(snapshot.capabilities.taskGateOff, false)
  assert.equal((await absent.action({ type: 'setSessionGateMode', value: 'review' })).error.code, 'verification-routing/gate-unavailable')
  assert.equal((await absent.action({ type: 'setSessionParallelSubagents', value: false })).error.code, 'verification-routing/gate-unavailable')
  await absent.shutdown()
})
