import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GATE_MODES,
  GATE_TARGETS,
  PARALLEL_REMEMBERED_FALLBACK,
  clonePreferencesForState,
  cpuSafeParallelism,
  defaultPreferences,
  gateFieldsEqual,
  gateModeFromFields,
  gateTarget,
  gpuSafeParallelism,
  latestTaskInfo,
  normalizePreferences,
  parallelTargetLimit,
  parseGateOffFromStatus,
  routingDecision,
} from '../src/policy.js'

test('the three gate tiers map to the agreed verification-gate fields only', () => {
  assert.deepEqual(GATE_MODES, ['off', 'local', 'review'])
  assert.deepEqual(gateTarget('off'), { enforce: false, requireBlindReview: false })
  assert.deepEqual(gateTarget('local'), { enforce: true, requireBlindReview: false })
  assert.deepEqual(gateTarget('review'), { enforce: true, requireBlindReview: true })
  assert.equal(gateModeFromFields(gateTarget('off')), 'off')
  assert.equal(gateModeFromFields(gateTarget('local')), 'local')
  assert.equal(gateModeFromFields(gateTarget('review')), 'review')
  // Reading an external off-tier value with a leftover review flag still means off.
  assert.equal(gateModeFromFields({ enforce: false, requireBlindReview: true }), 'off')
  assert.ok(gateFieldsEqual({ enforce: true, requireBlindReview: false }, { enforce: true, requireBlindReview: false }))
  assert.ok(!gateFieldsEqual({ enforce: true, requireBlindReview: false }, { enforce: true, requireBlindReview: true }))
})

test('the parallel switch writes only 1 or the remembered original (minimum 2)', () => {
  assert.equal(parallelTargetLimit({ parallelSubagents: false, originals: { parallelLimit: 8 } }), 1)
  assert.equal(parallelTargetLimit({ parallelSubagents: true, originals: { parallelLimit: 8 } }), 8)
  assert.equal(parallelTargetLimit({ parallelSubagents: true, originals: { parallelLimit: 1 } }), 2)
  assert.equal(parallelTargetLimit({ parallelSubagents: true, originals: { parallelLimit: null } }), 2)
  assert.equal(typeof PARALLEL_REMEMBERED_FALLBACK, 'number')
})

test('routing resolves automatic dependency-first to the conservative main-session path', () => {
  assert.deepEqual(routingDecision('auto', null), {
    selected: 'auto', resolved: 'main', basis: 'conservative-auto', source: 'global',
  })
  assert.deepEqual(routingDecision('main', null), {
    selected: 'main', resolved: 'main', basis: 'explicit', source: 'global',
  })
  assert.deepEqual(routingDecision('parallel', null), {
    selected: 'parallel', resolved: 'parallel', basis: 'explicit', source: 'global',
  })
  assert.deepEqual(routingDecision('auto', 'parallel'), {
    selected: 'parallel', resolved: 'parallel', basis: 'explicit', source: 'task-override',
  })
  assert.deepEqual(routingDecision('parallel', 'main'), {
    selected: 'main', resolved: 'main', basis: 'explicit', source: 'task-override',
  })
})

test('current task is the latest real human message, not a synthetic notice', () => {
  const events = [
    { seq: 1, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'first   task' }] } },
    { seq: 2, type: 'assistant/message', data: {} },
    { seq: 3, type: 'user/message', data: { role: 'user', source: { kind: 'plugin' }, content: [{ type: 'text', text: 'synthetic notice' }] } },
    { seq: 4, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '  second\n task with a very long\n description  ' }] } },
  ]
  const task = latestTaskInfo(events)
  assert.equal(task.anchorSeq, 4)
  assert.match(task.snippet, /^second task/)
  assert.ok(task.snippet.length <= 160)
  assert.deepEqual(latestTaskInfo([]), { anchorSeq: null, snippet: '', time: null })
})

test('status parsing remembers a pre-existing manual gate-off session state', () => {
  assert.equal(parseGateOffFromStatus('门禁：开启（本会话 /verify gate off）\n最近验收：未运行'), true)
  assert.equal(parseGateOffFromStatus('门禁：开启\n最近验收：未运行'), false)
  assert.equal(parseGateOffFromStatus('门禁：关闭'), false)
  assert.equal(parseGateOffFromStatus('something else'), null)
})

test('hardware recommendations are conservative, bounded, and advisory', () => {
  assert.equal(cpuSafeParallelism(1), 1)
  assert.equal(cpuSafeParallelism(2), 1)
  assert.equal(cpuSafeParallelism(8), 4)
  assert.equal(cpuSafeParallelism(16), 4)
  assert.equal(cpuSafeParallelism(64), 4)
  assert.equal(cpuSafeParallelism(0), 1)
  assert.equal(gpuSafeParallelism([{ memoryFreeMiB: 1500 }, { memoryFreeMiB: 2048 }, { memoryFreeMiB: 8192 }]), 2)
  assert.equal(gpuSafeParallelism([]), 0)
  assert.equal(gpuSafeParallelism(Array.from({ length: 10 }, () => ({ memoryFreeMiB: 16000 }))), 4)
})

test('preferences validate and clone without shared nested fields', () => {
  const fresh = defaultPreferences({ gateMode: 'review', parallelSubagents: true, parallelLimit: 8 })
  fresh.originals.gate = gateTarget('local')
  fresh.applied.gate = gateTarget('review')
  fresh.originals.parallelLimit = 8
  fresh.applied.parallelLimit = 1
  const normalized = normalizePreferences(fresh)
  assert.deepEqual(normalized, fresh)
  const clone = clonePreferencesForState(fresh)
  clone.originals.gate.enforce = false
  assert.equal(fresh.originals.gate.enforce, true)
  assert.equal(normalizePreferences({ ...fresh, gateMode: 'review-only' }), null)
  assert.equal(normalizePreferences({ ...fresh, version: 2 }), null)
  assert.equal(normalizePreferences({ ...fresh, originals: { ...fresh.originals, parallelLimit: 0 } }), null)
})
