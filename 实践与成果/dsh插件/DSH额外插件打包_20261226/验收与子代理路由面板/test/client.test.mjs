import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageName = '@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654'
const clientSource = readFileSync(path.join(root, 'client.js'), 'utf8')

function loadFactory() {
  let registered = null
  const window = { __ModuleLoader__: { load(definition) { registered = definition } } }
  vm.runInNewContext(clientSource, { window, setTimeout, clearTimeout, console })
  assert.ok(registered, 'client did not call __ModuleLoader__.load')
  const reactStub = {
    Fragment: Symbol('Fragment'),
    createElement: () => null,
    useEffect: () => {},
    useId: () => 'test-id',
    useRef: (initial) => ({ current: initial }),
    useState: (initial) => [initial, () => {}],
  }
  const module = registered.factory((name) => {
    assert.equal(name, 'react')
    return reactStub
  })
  return { id: registered.id, module }
}

function observable(initial) {
  let value = initial
  const subscribers = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) {
      subscribers.add(fn)
      return () => subscribers.delete(fn)
    },
    set(next) {
      value = next
      for (const fn of [...subscribers]) fn()
    },
    subscriberCount: () => subscribers.size,
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createClientHarness() {
  const effectDisposers = []
  const slotRegistrations = []
  const slotDisposals = []
  const typeDefinitions = []
  const typeDisposals = []
  const openCalls = []
  const closeCalls = []
  const rpcCalls = []
  const localeRegistrations = []
  const mounted = observable('session-1')
  const openTabs = observable([])
  let ownOpen = null

  const slots = {
    inject(name, callback) {
      const dispose = callback()
      return () => { slotDisposals.push(name); dispose?.() }
    },
    register(options, component) {
      slotRegistrations.push({ ...options, component })
      return () => {}
    },
  }
  const sidebarRight = {
    mounted,
    openTabs,
    openTab(kind, options) {
      assert.equal(kind, packageName)
      openCalls.push(kind)
      if (ownOpen && ownOpen.sessionId === mounted.getSnapshot()) return
      ownOpen = { sessionId: mounted.getSnapshot(), tabId: 'owned-tab', kind: packageName, contentId: 'page' }
      openTabs.set([...openTabs.getSnapshot(), ownOpen])
      return ownOpen
    },
    closeIn(sessionId, tabId) {
      closeCalls.push({ sessionId, tabId })
      openTabs.set(openTabs.getSnapshot().filter((tab) => !(tab.sessionId === sessionId && tab.tabId === tabId)))
    },
  }
  const sidebarRightTabs = {
    register(definition) {
      typeDefinitions.push(definition)
      return () => { typeDisposals.push(definition.id) }
    },
  }
  let currentLocale = 'en'
  let dictionaries = null
  const locale = {
    register(ns, dicts) {
      localeRegistrations.push({ ns, dicts })
      dictionaries = dicts
      return () => {}
    },
    bind(ns) {
      return (key, params) => {
        const template = dictionaries?.[currentLocale]?.[key] ?? key
        return params
          ? template.replace(/\{(\w+)\}/g, (match, name) => Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match)
          : template
      }
    },
  }
  const connection = { rpc: { call: (...args) => { rpcCalls.push(args); return Promise.resolve({ ok: true, value: {} }) } } }
  const ctx = {
    locale,
    slots,
    sidebarRight,
    sidebarRightTabs,
    connection,
    effect(fn) {
      const disposer = fn()
      effectDisposers.push(disposer)
      return disposer
    },
  }
  return {
    ctx, mounted, openTabs, openCalls, closeCalls, slotRegistrations, slotDisposals,
    typeDefinitions, typeDisposals, rpcCalls, effectDisposers, localeRegistrations,
    getOwnOpen: () => ownOpen,
    setCurrentLocale: (value) => { currentLocale = value },
    getDictionaries: () => dictionaries,
  }
}

test('client factory identity, required services, and registered slot roles match the contract', () => {
  const { id, module } = loadFactory()
  assert.equal(id, packageName)
  assert.deepEqual(Array.from(module.inject), ['slots', 'locale', 'connection', 'sidebarRight', 'sidebarRightTabs'])
  assert.equal(typeof module.apply, 'function')
  const h = createClientHarness()
  module.apply(h.ctx)
  assert.equal(h.typeDefinitions.length, 1)
  assert.equal(h.typeDefinitions[0].id, packageName)
  assert.equal(h.typeDefinitions[0].kind, packageName)
  assert.equal(h.typeDefinitions[0].title(), 'Verification & routing')
  assert.equal(Array.isArray(h.typeDefinitions[0].guide), true)
  assert.equal(h.typeDefinitions[0].guide.length, 1)
  assert.equal(h.typeDefinitions[0].guide[0].id, 'panel')
  assert.equal(h.typeDefinitions[0].guide[0].title(), 'Verification & routing')
  assert.match(h.typeDefinitions[0].guide[0].description(), /task routing panel/)
  assert.equal(typeof h.typeDefinitions[0].guide[0].icon, 'function')
  assert.deepEqual(h.slotRegistrations.map((entry) => entry.name).sort(), ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
  for (const entry of h.slotRegistrations) {
    assert.equal(entry.key, packageName)
    assert.equal(entry.locale, 'verificationRouting')
    assert.equal(typeof entry.component, 'function')
  }
  const body = h.slotRegistrations.find((entry) => entry.name === 'sidebar.right.pane.tab')
  const injected = body.inject()
  assert.deepEqual(Object.keys(injected).sort(), ['act', 'load'])
  const signal = new AbortController().signal
  injected.load('session-1', signal)
  injected.act('session-1', { type: 'setParallelSubagents', value: false }, signal)
  assert.equal(h.rpcCalls[0][0], '/verification-routing-a54124be')
  assert.equal(h.rpcCalls[0][1], 'snapshot')
  assert.equal(h.rpcCalls[0][2].sessionId, 'session-1')
  assert.equal(h.rpcCalls[0][3], signal)
  assert.equal(h.rpcCalls[1][1], 'action')
  assert.equal(h.rpcCalls[1][2].type, 'setParallelSubagents')
  assert.equal(h.rpcCalls[1][2].value, false)
  assert.equal(h.rpcCalls[1][2].sessionId, 'session-1')
  assert.equal(h.rpcCalls[1][3], signal)
  assert.equal(h.localeRegistrations.length, 1)
  const dictionaries = h.getDictionaries()
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
  assert.equal(dictionaries.zh.tabTitle, '验收与路由')
  for (const locale of ['en', 'zh']) {
    for (const [key, value] of Object.entries(dictionaries[locale])) {
      assert.equal(typeof value, 'string', `${locale}.${key}`)
      assert.ok(value.length > 0, `${locale}.${key} is empty`)
    }
  }
  const usedKeys = new Set([...clientSource.matchAll(/\bt\('([^']+)'/g)].map((match) => match[1]))
  for (const key of usedKeys) {
    assert.ok(key in dictionaries.en, `missing en translation for ${key}`)
    assert.ok(key in dictionaries.zh, `missing zh translation for ${key}`)
  }
  for (const effect of [...h.effectDisposers].reverse()) effect?.()
})

test('auto-open is once per on-screen session, does not fight a user close, and teardown closes only owned tabs', async () => {
  const { module } = loadFactory()
  const h = createClientHarness()
  module.apply(h.ctx)
  await sleep(25)
  assert.equal(h.openCalls.length, 1)
  assert.equal(h.mounted.subscriberCount(), 1)
  assert.equal(h.openTabs.subscriberCount(), 1)
  assert.equal(h.openTabs.getSnapshot().length, 1)
  assert.equal(h.openTabs.getSnapshot()[0].kind, packageName)

  // The user closes our tab while staying on the same session: never auto-reopen it.
  h.ctx.sidebarRight.closeIn('session-1', 'owned-tab')
  assert.equal(h.openTabs.getSnapshot().length, 0)
  await sleep(25)
  assert.equal(h.openCalls.length, 1)

  // A new on-screen session gets its own tab, once.
  h.openTabs.set([
    { sessionId: 'session-1', tabId: 'foreign-1', kind: 'other-plugin', contentId: 'other' },
  ])
  h.mounted.set('session-2')
  await sleep(25)
  assert.equal(h.openCalls.length, 2)
  const afterOpen = h.openTabs.getSnapshot()
  assert.equal(afterOpen.filter((tab) => tab.kind === packageName).length, 1)
  assert.equal(afterOpen.some((tab) => tab.tabId === 'foreign-1'), true)
  await sleep(25)
  assert.equal(h.openCalls.length, 2)

  h.closeCalls.length = 0
  const lifecycleCleanup = h.effectDisposers.at(-1)
  assert.equal(typeof lifecycleCleanup, 'function')
  lifecycleCleanup()
  assert.equal(h.closeCalls.length, 1)
  assert.equal(h.closeCalls[0].tabId, 'owned-tab')
  assert.equal(h.openTabs.getSnapshot().some((tab) => tab.kind === packageName), false)
  assert.equal(h.openTabs.getSnapshot().some((tab) => tab.tabId === 'foreign-1'), true)
  assert.equal(h.mounted.subscriberCount(), 0)
  assert.equal(h.openTabs.subscriberCount(), 0)
  assert.equal(h.typeDisposals.length, 1)
  assert.equal(h.slotDisposals.length, 2)

  // Timers/listeners are gone: another session change cannot reopen anything.
  h.mounted.set('session-3')
  await sleep(25)
  assert.equal(h.openCalls.length, 2)
})

test('an existing saved tab is recognized without calling openTab, and client styles use theme tokens only', async () => {
  const { module } = loadFactory()
  const h = createClientHarness()
  h.openTabs.set([{ sessionId: 'session-1', tabId: 'restored-tab', kind: packageName, contentId: 'page' }])
  module.apply(h.ctx)
  await sleep(25)
  assert.equal(h.openCalls.length, 0)
  for (const effect of [...h.effectDisposers].reverse()) effect?.()
  assert.equal(h.closeCalls.length, 1)
  assert.equal(h.closeCalls[0].tabId, 'restored-tab')

  const cssMatch = clientSource.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(cssMatch, 'CSS block not found')
  const css = cssMatch[1]
  assert.equal(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(css), false, 'literal colors are not allowed in panel CSS')
  for (const match of css.matchAll(/var\((--[\w-]+)/g)) {
    assert.ok(match[1].startsWith('--dsw-alias-'), `unexpected theme token ${match[1]}`)
  }
  assert.equal(/@deepseek-ai\/dsh-client-ui-primitives/.test(clientSource), false)
  assert.equal(/window\.__DSH|document\.body|document\.documentElement/.test(clientSource), false)
})
