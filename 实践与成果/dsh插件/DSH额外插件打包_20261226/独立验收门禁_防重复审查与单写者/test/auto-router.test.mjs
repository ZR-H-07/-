import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

function harness(planText, workerStopReason = 'completed') {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'verification-gate-router-'))
  const sessionId = 'router-test'
  const events = [{ seq: 1, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '把两个独立文件的校验分别完成' }] } }]
  const steers = []
  const calls = []
  const session = { id: sessionId, header: {}, snapshotEvents: () => events }
  const agent = { session, steer: (message) => { steers.push(message) } }
  const guards = []
  const ctx = {
    tools: { register: () => () => {}, guard: (guard) => { guards.push(guard); return () => {} }, get: () => undefined },
    agents: { list: () => [agent], get: (id) => id === sessionId ? agent : undefined },
    get: (name) => name === 'subagents' ? ctx.subagents : undefined,
    on: () => {},
    inject: (deps, callback) => {
      if (deps.includes('commands')) callback({ commands: { register: () => () => {} } })
      if (deps.includes('systemPrompt')) callback({ systemPrompt: { context: () => () => {} } })
    },
    logger: { info: () => {}, warn: () => {} },
    subagents: {
      async startActivation(spec) {
        calls.push(spec)
        const isPlanner = spec.name.startsWith('pp-')
        return {
          childId: `child-${calls.length}`,
          result: Promise.resolve({
            stopReason: isPlanner ? 'completed' : workerStopReason,
            output: [{ type: 'text', text: isPlanner ? planText : 'worker finished slice' }],
          }),
          dispose: async () => {},
        }
      },
    },
  }
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(path.join(dataDir, 'session-policies.json'), JSON.stringify({
    version: 1,
    sessions: { [sessionId]: { gateMode: 'local', parallelSubagents: true, routingPolicy: 'parallel' } },
  }), 'utf8')
  // This file covers only the explicitly experimental opt-in path. Normal
  // profiles keep automatic planning/worker dispatch disabled.
  apply(ctx, { dataDir, experimentalAutoParallelRouter: true })
  return { agent, guard: guards[0], calls, steers, dataDir }
}

test('auto router spawns a readonly planner, creates fork workers and steers their results back', async () => {
  const h = harness(JSON.stringify({
    parallelizable: true,
    reason: 'two independent files',
    workers: [{ name: 'file-a', prompt: 'check file A' }, { name: 'file-b', prompt: 'check file B' }],
  }))
  try {
    assert.equal(typeof h.guard({ name: 'write', arguments: { path: 'x' }, agent: h.agent }), 'string')
    for (let i = 0; i < 20 && h.steers.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(h.calls.length, 3)
    assert.equal(h.calls[0].provider, 'spawn')
    assert.ok(h.calls[0].prompt[0].text.includes('【只读取证】'))
    assert.equal(h.calls[1].provider, 'fork')
    assert.equal(h.calls[2].provider, 'fork')
    assert.notEqual(h.calls[1].name, h.calls[2].name)
    assert.ok(h.steers.some((message) => JSON.stringify(message).includes('worker finished slice')))
    assert.equal(h.guard({ name: 'write', arguments: { path: 'x' }, agent: h.agent }), undefined)
    assert.equal(h.guard({ name: 'verify_run', arguments: {}, agent: h.agent }), undefined, 'after all workers settle the main session must be able to verify while permission remains on')
  } finally {
    rmSync(h.dataDir, { recursive: true, force: true })
  }
})

test('auto router returns single-line plan to main without creating workers', async () => {
  const h = harness(JSON.stringify({ parallelizable: false, reason: 'one dependency chain', workers: [] }))
  try {
    assert.equal(typeof h.guard({ name: 'write', arguments: { path: 'x' }, agent: h.agent }), 'string')
    for (let i = 0; i < 20 && h.steers.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(h.calls.length, 1)
    assert.ok(h.steers.some((message) => JSON.stringify(message).includes('主会话连续执行')))
    assert.equal(h.guard({ name: 'write', arguments: { path: 'x' }, agent: h.agent }), undefined)
  } finally {
    rmSync(h.dataDir, { recursive: true, force: true })
  }
})

test('a worker with non-completed stop reason is reported failed, not completed', async () => {
  const h = harness(JSON.stringify({
    parallelizable: true,
    reason: 'two independent files',
    workers: [{ name: 'file-a', prompt: 'check A' }, { name: 'file-b', prompt: 'check B' }],
  }), 'max-tokens')
  try {
    h.guard({ name: 'write', arguments: { path: 'x' }, agent: h.agent })
    for (let i = 0; i < 20 && h.steers.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    const out = JSON.stringify(h.steers)
    assert.ok(out.includes('failed(max-tokens)'))
    assert.ok(!out.includes('状态：completed'))
  } finally {
    rmSync(h.dataDir, { recursive: true, force: true })
  }
})
