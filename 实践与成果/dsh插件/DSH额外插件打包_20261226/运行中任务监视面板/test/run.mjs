import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let count = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    count += 1
    console.log(`ok ${count} - ${name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  }
}

function fakeHost() {
  const services = {}
  const entries = []
  const listeners = new Map()
  let route
  let handler
  const connection = {
    rpc: {
      handle(channel, definition) {
        // Mirrors dsh-client-connection rpc-host.ts: register() needs the
        // WebServer service at the moment handle() runs.
        if (!services.webServer) throw new Error('connection: RPC channels require a WebServer')
        route = { kind: 'prefix', path: channel, auth: 'required' }
        handler = definition
        return async () => {}
      },
    },
  }
  services.connection = connection
  const scopeFor = (dependencies) => {
    const scope = {}
    for (const name of dependencies) {
      Object.defineProperty(scope, name, { enumerable: true, get: () => services[name] })
    }
    return scope
  }
  const runReady = (entry) => {
    if (entry.ran || !entry.dependencies.every((name) => services[name] !== undefined)) return
    entry.ran = true
    entry.callback(scopeFor(entry.dependencies))
  }
  const ctx = {
    on(event, listener) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(listener)
      return () => {}
    },
    effect(fn) {
      return fn()
    },
    get(name) {
      return services[name]
    },
    inject(dependencies, callback) {
      const entry = { dependencies: [...dependencies], callback, ran: false }
      entries.push(entry)
      runReady(entry)
    },
    logger: { info() {}, warn() {} },
  }
  apply(ctx)
  return {
    services,
    entries,
    listeners,
    get route() {
      return route
    },
    get handler() {
      return handler
    },
    provide(name, value) {
      services[name] = value
      for (const entry of entries) runReady(entry)
    },
  }
}

await test('RPC registration waits for both connection and webServer', async () => {
  const host = fakeHost()
  // Connection becomes ready first, WebServer later: the old dependency list
  // ['connection'] threw here and never retried.
  assert.equal(host.route, undefined)
  assert.deepEqual(host.entries.map((entry) => entry.dependencies), [['connection', 'webServer']])
  host.provide('webServer', { register() { return () => {} } })
  assert.equal(host.route.path, '/running-tasks')
  assert.equal(typeof host.handler, 'function')
})

await test('RPC handler enforces owner and request validation', async () => {
  const host = fakeHost()
  host.provide('webServer', { register() { return () => {} } })
  const forbidden = await host.handler('snapshot', {}, new AbortController().signal, { principal: { kind: 'client' } })
  assert.equal(forbidden.ok, false)
  assert.equal(forbidden.error.code, 'running-tasks/forbidden')
  const unknown = await host.handler('bogus', {}, new AbortController().signal, { principal: { kind: 'owner' } })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'running-tasks/unknown-method')
  const invalid = await host.handler('snapshot', {}, new AbortController().signal, { principal: { kind: 'owner' } })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error.code, 'running-tasks/invalid-request')
})

await test('snapshot reports an in-flight tool and then idle', async () => {
  const host = fakeHost()
  host.provide('webServer', { register() { return () => {} } })
  host.provide('sessions', new Map([['s-test', { id: 's-test', snapshotEvents: () => [] }]]))
  let release
  const wrapped = host.listeners.get('tools/execute')[0]
  const pending = wrapped(
    {
      agent: { id: 's-test' },
      name: 'pwsh',
      callId: 'call-1',
      token: Symbol('tool'),
      arguments: { description: 'Run real test', command: 'Start-Sleep 5' },
    },
    () => new Promise((resolve) => { release = resolve }),
  )
  const owner = { principal: { kind: 'owner' } }
  const active = await host.handler('snapshot', { sessionId: 's-test' }, new AbortController().signal, owner)
  assert.equal(active.ok, true)
  assert.equal(active.value.sessionId, 's-test')
  assert.equal(active.value.counts.agents, 1)
  assert.equal(active.value.counts.tools, 1)
  assert.equal(active.value.agents[0].isRoot, true)
  assert.equal(active.value.agents[0].tools[0].name, 'pwsh')
  assert.equal(active.value.agents[0].tools[0].summary, 'Run real test')
  release({ ok: true })
  await pending
  const idle = await host.handler('snapshot', { sessionId: 's-test' }, new AbortController().signal, owner)
  assert.equal(idle.ok, true)
  assert.deepEqual(idle.value.agents, [])
  assert.deepEqual(idle.value.counts, { agents: 0, tools: 0 })
})

await test('package manifest and client wiring remain intact', async () => {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@local/running-tasks')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  const client = readFileSync(path.join(root, 'client.js'), 'utf8')
  assert.ok(client.includes("const CHANNEL = '/running-tasks'"))
  assert.ok(client.includes("ctx.connection.rpc.call"))
})

if (failed > 0) {
  console.error(`\n${failed} test(s) failed, ${count} passed`)
  process.exitCode = 1
} else {
  console.log(`\n${count} tests passed`)
}
