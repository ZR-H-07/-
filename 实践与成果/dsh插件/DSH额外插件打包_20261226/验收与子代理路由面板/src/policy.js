/**
 * Pure policy and snapshot vocabulary for the verification-and-routing panel.
 * No Cordis or Node service is touched here, so the same rules can be exercised
 * by the Host tests and audited without starting a Harness process.
 */

export const PLUGIN_ID = '@dsh-local/view-a54124be-f2ce-43d6-91f9-c42f73626654'
export const DATA_DIR_NAME = 'view-a54124be-f2ce-43d6-91f9-c42f73626654'
export const PREFERENCES_VERSION = 1

/** The three supported verification-gate tiers. The panel never offers
 * "blind review without local checks": verification-gate cannot express it and
 * local checks are the evidence a reviewer consumes. */
export const GATE_MODES = ['off', 'local', 'review']
export const ROUTING_POLICIES = ['auto', 'main', 'parallel']
export const TASK_ROUTING_OVERRIDES = ['main', 'parallel']
/** Restoring parallelism when the remembered host value was already serial. */
export const PARALLEL_REMEMBERED_FALLBACK = 2

export const GATE_TARGETS = Object.freeze({
  off: Object.freeze({ enforce: false, requireBlindReview: false }),
  local: Object.freeze({ enforce: true, requireBlindReview: false }),
  review: Object.freeze({ enforce: true, requireBlindReview: true }),
})

export function isGateMode(value) {
  return GATE_MODES.includes(value)
}

export function isRoutingPolicy(value) {
  return ROUTING_POLICIES.includes(value)
}

export function gateTarget(mode) {
  if (!isGateMode(mode)) throw new Error(`Unknown gate mode: ${String(mode)}`)
  return { ...GATE_TARGETS[mode] }
}

/** The two fields are the only verification-gate settings this plugin owns. */
export function gateModeFromFields(fields) {
  if (fields?.enforce === false) return 'off'
  return fields?.requireBlindReview === true ? 'review' : 'local'
}

export function gateFieldsEqual(left, right) {
  return left?.enforce === right?.enforce
    && left?.requireBlindReview === right?.requireBlindReview
}

function normalizedGateFields(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || typeof value.enforce !== 'boolean' || typeof value.requireBlindReview !== 'boolean') return undefined
  return { enforce: value.enforce, requireBlindReview: value.requireBlindReview }
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 1
}

function clonePreferences(preferences) {
  return {
    version: PREFERENCES_VERSION,
    gateMode: preferences.gateMode,
    parallelSubagents: preferences.parallelSubagents,
    requireExplicitExecution: preferences.requireExplicitExecution === true,
    routingPolicy: preferences.routingPolicy,
    originals: {
      gate: preferences.originals.gate ? { ...preferences.originals.gate } : null,
      parallelLimit: preferences.originals.parallelLimit ?? null,
    },
    applied: {
      gate: preferences.applied.gate ? { ...preferences.applied.gate } : null,
      parallelLimit: preferences.applied.parallelLimit ?? null,
    },
  }
}

export function clonePreferencesForState(preferences) {
  return clonePreferences(preferences)
}

/**
 * Fresh plugin-owned settings. Gate mode and parallel state are adopted from
 * the live installation on first use; nothing external is changed by adopting.
 */
export function defaultPreferences({ gateMode = 'local', parallelSubagents = false, parallelLimit = null } = {}) {
  return {
    version: PREFERENCES_VERSION,
    gateMode: isGateMode(gateMode) ? gateMode : 'local',
    parallelSubagents: parallelSubagents === true,
    requireExplicitExecution: false,
    routingPolicy: 'auto',
    originals: {
      gate: null,
      parallelLimit: isPositiveSafeInteger(parallelLimit) ? parallelLimit : null,
    },
    applied: {
      gate: null,
      parallelLimit: null,
    },
  }
}

/** Validate persisted JSON. Returning null lets the store quarantine bad data. */
export function normalizePreferences(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.version !== PREFERENCES_VERSION) return null
  if (!isGateMode(value.gateMode) || !isRoutingPolicy(value.routingPolicy) || typeof value.parallelSubagents !== 'boolean') return null
  if (value.originals === null || typeof value.originals !== 'object' || value.applied === null || typeof value.applied !== 'object') return null

  const originalGate = normalizedGateFields(value.originals.gate)
  const appliedGate = normalizedGateFields(value.applied.gate)
  if (originalGate === undefined || appliedGate === undefined) return null

  const originalLimit = value.originals.parallelLimit
  const appliedLimit = value.applied.parallelLimit
  if (originalLimit !== null && originalLimit !== undefined && !isPositiveSafeInteger(originalLimit)) return null
  if (appliedLimit !== null && appliedLimit !== undefined && !isPositiveSafeInteger(appliedLimit)) return null

  return {
    version: PREFERENCES_VERSION,
    gateMode: value.gateMode,
    parallelSubagents: value.parallelSubagents,
    requireExplicitExecution: value.requireExplicitExecution === true,
    routingPolicy: value.routingPolicy,
    originals: {
      gate: originalGate,
      parallelLimit: isPositiveSafeInteger(originalLimit) ? originalLimit : null,
    },
    applied: {
      gate: appliedGate,
      parallelLimit: isPositiveSafeInteger(appliedLimit) ? appliedLimit : null,
    },
  }
}

/**
 * Capacity target owned by the boolean setting. Turning parallelism off leaves
 * exactly one admission slot. Turning it on restores the remembered host limit
 * (at least two). The hardware recommendation is deliberately not written here.
 */
export function parallelTargetLimit(preferences) {
  if (preferences.parallelSubagents !== true) return 1
  const remembered = preferences.originals?.parallelLimit
  return Math.max(PARALLEL_REMEMBERED_FALLBACK, isPositiveSafeInteger(remembered) ? remembered : PARALLEL_REMEMBERED_FALLBACK)
}

/** Combine the persistent policy with an in-memory, task-anchored override. */
export function routingDecision(globalPolicy, override) {
  if (override === 'main' || override === 'parallel') {
    return {
      selected: override,
      resolved: override,
      basis: 'explicit',
      source: 'task-override',
    }
  }
  if (globalPolicy === 'main' || globalPolicy === 'parallel') {
    return {
      selected: globalPolicy,
      resolved: globalPolicy,
      basis: 'explicit',
      source: 'global',
    }
  }
  // Dependency information is not machine-verifiable here. Unknown dependency
  // is treated as unresolved, so the conservative recommendation stays linear.
  return {
    selected: 'auto',
    resolved: 'main',
    basis: 'conservative-auto',
    source: 'global',
  }
}

export function isHumanUserMessageEvent(event) {
  if (!event || event.type !== 'user/message') return false
  const data = event.data ?? {}
  return data.role === 'user' && data.source?.kind === 'user'
}

export function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('')
}

export function compactSnippet(text, maxChars = 160) {
  const compact = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (compact.length <= maxChars) return compact
  return `${compact.slice(0, maxChars - 1)}…`
}

/**
 * Current task = the latest real human user message. This is deliberately
 * narrow: synthetic notices, command receipts and subagent messages do not
 * start a new task, while a new human request does and expires overrides.
 */
export function latestTaskInfo(events) {
  if (!Array.isArray(events)) return { anchorSeq: null, snippet: '', time: null }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (!isHumanUserMessageEvent(event)) continue
    return {
      anchorSeq: Number.isFinite(event.seq) ? event.seq : null,
      snippet: compactSnippet(messageText(event.data)),
      time: Number.isFinite(event.time) ? event.time : null,
    }
  }
  return { anchorSeq: null, snippet: '', time: null }
}

/** Parse verification-gate's status text without caching gate internals. */
export function parseGateOffFromStatus(text) {
  if (typeof text !== 'string') return null
  if (text.includes('/verify gate off')) return true
  if (text.includes('门禁：开启') || text.includes('门禁: 开启')) return false
  if (text.includes('门禁：关闭') || text.includes('门禁: 关闭')) return false
  return null
}

export function cpuSafeParallelism(logicalCores) {
  if (!Number.isFinite(logicalCores) || logicalCores < 1) return 1
  return Math.max(1, Math.min(4, Math.floor(logicalCores / 2) || 1))
}

export const GPU_MIN_FREE_MIB = 2048
export const GPU_MAX_RECOMMENDED = 4

export function gpuSafeParallelism(devices) {
  if (!Array.isArray(devices)) return 0
  const eligible = devices.filter((device) => Number.isFinite(device.memoryFreeMiB)
    && device.memoryFreeMiB >= GPU_MIN_FREE_MIB).length
  return Math.min(GPU_MAX_RECOMMENDED, eligible)
}
