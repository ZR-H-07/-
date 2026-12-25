import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const index = readFileSync(path.join(root, 'index.js'), 'utf8')
const core = readFileSync(path.join(root, 'src', 'core.js'), 'utf8')
const readme = readFileSync(path.join(root, 'README.md'), 'utf8')

// Existing plugins already own these capabilities. This plugin must not
// re-register them under their old names.
for (const forbidden of [
  'longguard_anchor_get',
  'longguard_anchor_update',
  'longguard_recall',
  "name: 'checklist'",
  "name: 'acceptance'",
  "name: 'violation'",
  "name: 'gate'",
]) {
  assert.equal(index.includes(forbidden), false, `must not duplicate ${forbidden}`)
}

// No anchor injection: long-session-guard owns the mutable agent anchor. This
// plugin only injects its own immutable source-facts card.
assert.equal(index.includes('long-session-guard:anchor'), false, 'must not inject the anchor')
assert.equal(index.includes('longguard_anchor'), false, 'must not touch the anchor')
assert.ok(index.includes('verification-gate:source-facts'), 'must inject its own source-facts card')

// The blind review is a fresh spawn and is not delivered to the parent as a
// duplicate auto-review; it returns only to the verify_run caller.
assert.ok(index.includes("provider: 'spawn'"))
assert.ok(index.includes("delivery: 'caller'"))
assert.ok(index.includes('collectSourceMessages(agent)'))

// Raw user messages are the source; system reminders and assistant history are
// not.
assert.ok(index.includes('isHumanUserMessageEvent(event)'))
assert.ok(core.includes('isHumanUserMessageEvent'))
assert.ok(core.includes('原始用户消息'))
assert.ok(!core.includes('assistant/message'))

assert.ok(readme.includes('与现有插件不重复'))
assert.ok(readme.includes('long-session-guard'))
assert.ok(readme.includes('global-commands'))
assert.ok(readme.includes('running-tasks'))

console.log('scope checks passed: no duplicated plugin capabilities; fresh blind review wiring present')
