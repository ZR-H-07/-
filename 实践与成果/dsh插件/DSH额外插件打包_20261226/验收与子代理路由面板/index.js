/**
 * Verification and subagent-routing control panel — Host half.
 *
 * This plugin owns two small, real integrations and one policy record:
 *  - verification-gate is changed only through the platform configEditor and
 *    only in its `enforce` / `requireBlindReview` fields;
 *  - parallel delegation is changed only through the official live
 *    `@deepseek-ai/dsh-subagent` Host setting `maxActiveSubagents`;
 *  - routing is a persisted, displayed policy and a task-local selection. It is
 *    deliberately not advertised as a scheduler or a tool guard.
 *
 * Original values are remembered before the first edit and restored on unload
 * when the live value is still the one this plugin last wrote.
 */

import os from 'node:os'
import path from 'node:path'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import {
  PLUGIN_ID,
  DATA_DIR_NAME,
  GATE_MODES,
  ROUTING_POLICIES,
  TASK_ROUTING_OVERRIDES,
  gateTarget,
  gateModeFromFields,
  gateFieldsEqual,
  clonePreferencesForState,
  defaultPreferences,
  parallelTargetLimit,
  routingDecision,
  latestTaskInfo,
  parseGateOffFromStatus,
  isGateMode,
  isRoutingPolicy,
} from './src/policy.js'
import { loadPreferences, savePreferences } from './src/preferences.js'
import { probeHardware } from './src/hardware.js'

export const name = PLUGIN_ID

const CHANNEL = '/verification-routing-a54124be'
const GATE_PACKAGE = '@local/verification-gate'
const GATE_ENTRY_ID = 'verification-gate'
const SUBAGENT_PACKAGE = '@deepseek-ai/dsh-subagent'
const COMMAND_TIMEOUT_MS = 4000
const QUARANTINE = Symbol('quarantine')

class ActionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ActionError'
    this.code = code
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error) {
  return typeof error?.code === 'string' ? error.code : 'internal'
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validSessionId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 256
}

function sessionPolicyFile() {
  return path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'verification-gate', 'session-policies.json')
}

function readSessionPolicies() {
  try {
    const value = JSON.parse(readFileSync(sessionPolicyFile(), 'utf8'))
    if (value && value.version === 1 && plainObject(value.sessions)) return value.sessions
  } catch {}
  return {}
}

function readSessionPolicy(sessionId) {
  const value = readSessionPolicies()[sessionId]
  return plainObject(value) ? value : null
}

function writeSessionPolicy(sessionId, patch) {
  const sessions = readSessionPolicies()
  sessions[sessionId] = { ...(sessions[sessionId] || {}), ...patch }
  const file = sessionPolicyFile()
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}

function isActiveGateEntry(entry) {
  return entry?.options?.id === GATE_ENTRY_ID || entry?.options?.name === GATE_PACKAGE
    ? entry?.fiber?.state === 2
    : false
}

/** The active verification-gate entry and the only two fields we may change. */
function readGateEntry(ctx) {
  const editor = ctx.get('configEditor')
  if (!editor || typeof editor.entries !== 'function') return null
  let entries
  try {
    entries = editor.entries()
  } catch {
    return null
  }
  if (!Array.isArray(entries)) return null
  const entry = entries.find((candidate) => candidate?.options?.id === GATE_ENTRY_ID)
    ?? entries.find((candidate) => candidate?.options?.name === GATE_PACKAGE)
  if (!entry || !isActiveGateEntry(entry)) return null
  const raw = plainObject(entry.options?.config) ? entry.options.config : {}
  const current = {
    enforce: typeof raw.enforce === 'boolean' ? raw.enforce : true,
    requireBlindReview: typeof raw.requireBlindReview === 'boolean' ? raw.requireBlindReview : true,
    requireExplicitExecution: raw.requireExplicitExecution === true,
  }
  return { entry, current, mode: gateModeFromFields(current) }
}

function readHostLimit(ctx) {
  try {
    const value = ctx.get('config')?.resolveConfigByPackage?.(SUBAGENT_PACKAGE)?.maxActiveSubagents?.get?.()
    if (Number.isSafeInteger(value) && value >= 1) return value
  } catch {
    // Fall through to the service's own public getter.
  }
  try {
    const value = ctx.get('subagents')?.maxActiveSubagents
    if (Number.isSafeInteger(value) && value >= 1) return value
  } catch {
    // No active subagent scheduler.
  }
  return null
}

async function editGateFields(ctx, nextFields) {
  const editor = ctx.get('configEditor')
  if (!editor || typeof editor.edit !== 'function') {
    throw new ActionError('gate-unavailable', 'The configEditor service is not available; verification-gate cannot be changed.')
  }
  const gate = readGateEntry(ctx)
  if (!gate) {
    throw new ActionError('gate-unavailable', 'No active verification-gate entry is available to edit.')
  }
  try {
    await editor.edit(gate.entry, (current) => ({
      ...current,
      enforce: nextFields.enforce,
      requireBlindReview: nextFields.requireBlindReview,
    }))
  } catch (error) {
    throw new ActionError('gate-edit-failed', `Could not update verification-gate: ${errorMessage(error)}`)
  }
}

async function updateHostLimit(ctx, value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ActionError('invalid-request', 'maxActiveSubagents must be a positive safe integer.')
  }
  const settings = ctx.get('settings')
  if (!settings || typeof settings.describe !== 'function' || typeof settings.update !== 'function') {
    throw new ActionError('settings-unavailable', 'The DSH settings service is not available for live subagent scheduling.')
  }
  let descriptors
  try {
    descriptors = settings.describe()
  } catch (error) {
    throw new ActionError('settings-unavailable', `Could not read live DSH settings: ${errorMessage(error)}`)
  }
  const descriptor = Array.isArray(descriptors)
    ? descriptors.find((item) => plainObject(item?.value) && Object.prototype.hasOwnProperty.call(item.value, 'maxActiveSubagents'))
    : undefined
  if (!descriptor) {
    throw new ActionError('settings-unavailable', 'No editable maxActiveSubagents setting was found for the DSH subagent scheduler.')
  }
  try {
    await settings.update(descriptor.ns, { maxActiveSubagents: value }, descriptor.revision)
  } catch (error) {
    throw new ActionError('parallel-update-failed', `Could not update the subagent capacity: ${errorMessage(error)}`)
  }
  const observed = readHostLimit(ctx)
  if (observed !== null && observed !== value) {
    throw new ActionError('parallel-update-failed', `The subagent scheduler still reports ${observed} instead of ${value}.`)
  }
}

function getSession(ctx, sessionId) {
  try {
    return ctx.get('sessions')?.get?.(sessionId)
  } catch {
    return undefined
  }
}

function getAgent(ctx, sessionId) {
  try {
    return ctx.get('agents')?.get?.(sessionId)
  } catch {
    return undefined
  }
}

function isSubagentSession(session) {
  return session?.header?.origin === 'subagent'
}

/** Invoke only verification-gate's existing human commands, never its tools. */
async function runVerifyCommand(ctx, sessionId, subcommand) {
  const commands = ctx.get('commands')
  if (!commands || typeof commands.execute !== 'function') {
    throw new ActionError('verify-command-unavailable', 'The DSH commands service is not available.')
  }
  const agent = getAgent(ctx, sessionId)
  if (!agent) {
    throw new ActionError('session-not-live', 'The session has no live agent, so /verify cannot be invoked for it.')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), COMMAND_TIMEOUT_MS)
  try {
    const execution = await commands.execute(agent, `/verify ${subcommand}`, [], controller.signal)
    if (!execution || !execution.result) {
      throw new ActionError('verify-command-unavailable', 'verification-gate did not provide its /verify command for this session.')
    }
    if (execution.result.kind !== 'success') {
      throw new ActionError('verify-command-failed', execution.result.text || 'verification-gate rejected the command.')
    }
    return execution.result.text ?? ''
  } catch (error) {
    if (error instanceof ActionError) throw error
    if (controller.signal.aborted) {
      throw new ActionError('verify-command-failed', 'The /verify command timed out.')
    }
    throw new ActionError('verify-command-failed', `The /verify command failed: ${errorMessage(error)}`)
  } finally {
    clearTimeout(timer)
  }
}

async function readSessionGateOff(ctx, sessionId) {
  const text = await runVerifyCommand(ctx, sessionId, 'status')
  return parseGateOffFromStatus(text)
}

export function apply(ctx, rawConfig = {}) {
  const dataDir = typeof rawConfig?.dataDir === 'string' && rawConfig.dataDir.trim() !== ''
    ? path.resolve(rawConfig.dataDir)
    : path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), DATA_DIR_NAME)

  const state = {
    dataDir,
    prefs: null,
    overrides: new Map(),
    warnings: [],
    accepting: true,
    hardwarePromise: null,
    shutdownPromise: null,
    ready: null,
  }
  const log = ctx.logger ?? console
  let tail = Promise.resolve()

  function enqueue(task) {
    const run = tail.then(task)
    tail = run.then(() => undefined, () => undefined)
    return run
  }

  function warn(message) {
    state.warnings.push(message)
    if (state.warnings.length > 20) state.warnings.splice(0, state.warnings.length - 20)
    try { log.warn?.(`[verification-routing] ${message}`) } catch { /* logging must not break the panel */ }
  }

  function saveCurrentPreferences() {
    savePreferences(state.dataDir, state.prefs)
  }

  async function syncGateTarget() {
    const gate = readGateEntry(ctx)
    if (!gate) return { available: false, changed: false }
    const before = { ...gate.current }
    const next = clonePreferencesForState(state.prefs)
    if (next.originals.gate === null) next.originals.gate = { ...before }
    const target = gateTarget(next.gateMode)
    let changed = false
    if (!gateFieldsEqual(before, target)) {
      await editGateFields(ctx, target)
      changed = true
    }
    next.applied.gate = { ...target }
    try {
      savePreferences(state.dataDir, next)
    } catch (error) {
      if (changed) {
        try {
          await editGateFields(ctx, before)
        } catch (rollbackError) {
          warn(`gate rollback after a storage failure also failed: ${errorMessage(rollbackError)}`)
        }
      }
      throw new ActionError('storage-failed', `The gate change could not be persisted: ${errorMessage(error)}`)
    }
    state.prefs = next
    return { available: true, changed }
  }

  async function syncParallelTarget() {
    const live = readHostLimit(ctx)
    if (live === null) return { available: false, changed: false }
    const next = clonePreferencesForState(state.prefs)
    if (next.originals.parallelLimit === null) next.originals.parallelLimit = live
    const target = parallelTargetLimit(next)
    let changed = false
    if (live !== target) {
      await updateHostLimit(ctx, target)
      changed = true
    }
    next.applied.parallelLimit = target
    try {
      savePreferences(state.dataDir, next)
    } catch (error) {
      if (changed) {
        try {
          await updateHostLimit(ctx, live)
        } catch (rollbackError) {
          warn(`subagent capacity rollback after a storage failure also failed: ${errorMessage(rollbackError)}`)
        }
      }
      throw new ActionError('storage-failed', `The parallel setting could not be persisted: ${errorMessage(error)}`)
    }
    state.prefs = next
    return { available: true, changed }
  }

  async function initialize() {
    const gate = readGateEntry(ctx)
    const liveLimit = readHostLimit(ctx)
    let preferences = null
    let fresh = false
    try {
      preferences = loadPreferences(dataDir)
    } catch (error) {
      warn(`could not read panel preferences: ${errorMessage(error)}`)
    }
    if (preferences === null) {
      fresh = true
      preferences = defaultPreferences({
        gateMode: gate ? gate.mode : 'local',
        parallelSubagents: liveLimit !== null ? liveLimit > 1 : false,
        parallelLimit: liveLimit,
      })
    }
    if (gate && preferences.originals.gate === null) preferences.originals.gate = { ...gate.current }
    if (liveLimit !== null && preferences.originals.parallelLimit === null) preferences.originals.parallelLimit = liveLimit
    state.prefs = preferences
    try {
      saveCurrentPreferences()
    } catch (error) {
      warn(`could not save initial panel preferences: ${errorMessage(error)}`)
    }
    // Session controls never replay or overwrite global values at startup.
    // Existing legacy preference files remain readable but do not control the gate.
  }

  async function getHardware() {
    if (!state.hardwarePromise) {
      state.hardwarePromise = probeHardware().catch((error) => ({
        cpu: { logicalCores: 1, safeParallelism: 1 },
        gpu: { available: false, reason: 'probe-failed', detail: errorMessage(error), devices: [], safeParallelism: 0 },
        memory: { totalGiB: null, freeGiB: null },
        probedAt: Date.now(),
      }))
    }
    return state.hardwarePromise
  }

  function effectiveOverride(sessionId, taskInfo) {
    const override = state.overrides.get(sessionId)
    if (!override || override.anchorSeq !== taskInfo.anchorSeq) return undefined
    return override
  }

  async function buildSnapshot(sessionId, hardware) {
    const preferences = state.prefs
    if (!preferences) throw new ActionError('not-ready', 'The verification-routing panel has not initialized.')
    const gate = readGateEntry(ctx)
    const liveLimit = readHostLimit(ctx)
    const targetLimit = parallelTargetLimit(preferences)
    const session = getSession(ctx, sessionId)
    let events = []
    try {
      events = session?.snapshotEvents?.() ?? []
    } catch {
      events = []
    }
    const taskInfo = latestTaskInfo(events)
    const override = effectiveOverride(sessionId, taskInfo)
    const liveGate = gate
      ? { available: true, mode: gate.mode, enforce: gate.current.enforce, requireBlindReview: gate.current.requireBlindReview }
      : { available: false, mode: null, enforce: null, requireBlindReview: null }
    const hasAgent = Boolean(getAgent(ctx, sessionId))
    const subagentSession = session ? isSubagentSession(session) : null
    const commandsAvailable = Boolean(ctx.get('commands') && typeof ctx.get('commands')?.execute === 'function')
    const gateEditable = Boolean(gate && typeof ctx.get('configEditor')?.edit === 'function')
    const settings = ctx.get('settings')
    const parallelEditable = liveLimit !== null && Boolean(settings
      && typeof settings.update === 'function' && typeof settings.describe === 'function')
    const sessionPolicy = readSessionPolicy(sessionId) || {}
    // The effective value is the one the guards will actually read. Unset
    // sessions inherit the live conservative defaults, never a stale panel
    // preference that can drift from verification-gate.
    const effectiveGateMode = isGateMode(sessionPolicy.gateMode) ? sessionPolicy.gateMode : (gate?.mode ?? 'off')
    const effectiveParallel = typeof sessionPolicy.parallelSubagents === 'boolean' ? sessionPolicy.parallelSubagents : false
    const effectiveExecution = typeof sessionPolicy.requireExplicitExecution === 'boolean' ? sessionPolicy.requireExplicitExecution : false
    const effectiveRoutingPolicy = isRoutingPolicy(sessionPolicy.routingPolicy) ? sessionPolicy.routingPolicy : 'main'
    const routing = routingDecision(effectiveRoutingPolicy, override?.routing ?? null)
    return {
      sessionId,
      sampledAt: Date.now(),
      settings: {
        gateMode: effectiveGateMode,
        parallelSubagents: effectiveParallel === true,
        requireExplicitExecution: effectiveExecution === true,
        routingPolicy: effectiveRoutingPolicy,
        gateSource: isGateMode(sessionPolicy.gateMode) ? 'session' : 'default',
      },
      live: {
        // `mode` is the effective per-session mode the gate will enforce.
        // Preserve the raw global mode separately for audit.
        gate: { ...liveGate, globalMode: liveGate.mode, mode: effectiveGateMode },
        subagent: { available: liveLimit !== null, limit: liveLimit },
        commands: { verify: commandsAvailable },
      },
      drift: {
        gate: false,
        parallel: false,
      },
      targetLimit: liveLimit ?? targetLimit,
      hardware,
      task: {
        anchorSeq: taskInfo.anchorSeq,
        snippet: taskInfo.snippet,
        time: taskInfo.time,
        isSubagent: subagentSession,
        hasLiveAgent: hasAgent,
        routing: {
          globalPolicy: effectiveRoutingPolicy,
          override: override?.routing ?? null,
          ...routing,
        },
        gateOffOverride: override?.gateOff === true,
        gateOffOverrideManual: override?.gateOff === true && override?.manuallyOff === true,
        hasOverride: Boolean(override && (override.gateOff || override.routing !== null)),
      },
      capabilities: {
        gate: gateEditable,
        parallel: parallelEditable,
        taskGateOff: Boolean(gateEditable && gate.mode !== 'off' && session && !subagentSession
          && hasAgent && commandsAvailable),
        taskRouting: Boolean(session && taskInfo.anchorSeq !== null),
      },
      warnings: [...state.warnings].slice(-6),
      originalsRemembered: {
        gate: preferences.originals.gate !== null,
        parallel: preferences.originals.parallelLimit !== null,
      },
    }
  }

  async function reapplyGateOffOverrides() {
    const gate = readGateEntry(ctx)
    if (!gate || gate.mode === 'off') return
    for (const [sessionId, override] of state.overrides) {
      if (!override.gateOff) continue
      if (!getAgent(ctx, sessionId)) continue
      try {
        await runVerifyCommand(ctx, sessionId, 'gate off')
        override.changed = true
      } catch (error) {
        warn(`could not reapply the task-local gate off override after a gate reload: ${errorMessage(error)}`)
      }
    }
  }

  async function setGateMode(value) {
    if (!isGateMode(value)) throw new ActionError('invalid-request', `Unknown verification gate mode: ${String(value)}`)
    const gate = readGateEntry(ctx)
    if (!gate) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    const previous = state.prefs
    const next = clonePreferencesForState(previous)
    next.gateMode = value
    state.prefs = next
    try {
      await syncGateTarget()
    } catch (error) {
      state.prefs = previous
      // A failed edit may already have reloaded gate once (for example while
      // rolling back a save failure). Re-assert task-local off overrides.
      await reapplyGateOffOverrides()
      throw error
    }
    await reapplyGateOffOverrides()
  }

  async function setParallelSubagents(value) {
    if (typeof value !== 'boolean') throw new ActionError('invalid-request', 'parallelSubagents must be a boolean.')
    if (readHostLimit(ctx) === null) {
      throw new ActionError('settings-unavailable', 'The DSH subagent scheduler is not available.')
    }
    const previous = state.prefs
    const next = clonePreferencesForState(previous)
    next.parallelSubagents = value
    state.prefs = next
    try {
      await syncParallelTarget()
    } catch (error) {
      state.prefs = previous
      throw error
    }
  }

  async function setRoutingPolicy(value, sessionId = null) {
    if (!isRoutingPolicy(value)) throw new ActionError('invalid-request', `Unknown routing policy: ${String(value)}`)
    if (sessionId) {
      writeSessionPolicy(sessionId, { routingPolicy: value, taskRouting: undefined, taskAnchorSeq: undefined })
      const override = state.overrides.get(sessionId)
      if (override) {
        override.routing = null
        if (!override.gateOff) state.overrides.delete(sessionId)
      }
      return
    }
    const next = clonePreferencesForState(state.prefs)
    next.routingPolicy = value
    try {
      savePreferences(state.dataDir, next)
    } catch (error) {
      throw new ActionError('storage-failed', `The routing policy could not be persisted: ${errorMessage(error)}`)
    }
    state.prefs = next
  }

  async function setExplicitExecution(value) {
    if (typeof value !== 'boolean') throw new ActionError('invalid-request', 'requireExplicitExecution must be a boolean.')
    const gate = readGateEntry(ctx)
    if (!gate) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    const editor = ctx.get('configEditor')
    if (!editor || typeof editor.edit !== 'function') throw new ActionError('gate-unavailable', 'configEditor is unavailable.')
    const previous = state.prefs
    const next = clonePreferencesForState(previous)
    next.requireExplicitExecution = value
    try {
      await editor.edit(gate.entry, (current) => ({ ...current, requireExplicitExecution: value }))
      savePreferences(state.dataDir, next)
    } catch (error) {
      try { await editor.edit(gate.entry, (current) => ({ ...current, requireExplicitExecution: previous.requireExplicitExecution === true })) } catch {}
      throw new ActionError('execution-guard-failed', `Could not update execution guard: ${errorMessage(error)}`)
    }
    state.prefs = next
    await reapplyGateOffOverrides()
  }

  async function setSessionGateMode(sessionId, value) {
    if (!isGateMode(value)) throw new ActionError('invalid-request', `Unknown verification gate mode: ${String(value)}`)
    if (!readGateEntry(ctx)) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    writeSessionPolicy(sessionId, { gateMode: value })
  }

  async function setSessionExplicitExecution(sessionId, value) {
    if (typeof value !== 'boolean') throw new ActionError('invalid-request', 'requireExplicitExecution must be a boolean.')
    if (!readGateEntry(ctx)) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    writeSessionPolicy(sessionId, { requireExplicitExecution: value })
  }

  async function setSessionParallelSubagents(sessionId, value) {
    if (typeof value !== 'boolean') throw new ActionError('invalid-request', 'parallelSubagents must be a boolean.')
    if (!readGateEntry(ctx)) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    // Setting a session permission must never alter the host's global
    // capacity. If the global cap is 1, enabling this only allows delegation;
    // it does not magically create parallel capacity.
    // Turning the permission ON is the user's instruction to use automatic
    // planning/dispatch; clear a stale manual-only preference for this session.
    writeSessionPolicy(sessionId, value ? { parallelSubagents: true, routingPolicy: 'parallel' } : { parallelSubagents: false })
  }

  async function taskContext(sessionId) {
    const session = getSession(ctx, sessionId)
    if (!session) throw new ActionError('session-unavailable', 'The session is not available in this Host.')
    let events = []
    try {
      events = session.snapshotEvents?.() ?? []
    } catch {
      events = []
    }
    const taskInfo = latestTaskInfo(events)
    if (taskInfo.anchorSeq === null) {
      throw new ActionError('task-unavailable', 'The session has no real user task message yet.')
    }
    return { session, taskInfo }
  }

  async function releaseGateOverride(sessionId, override) {
    if (!override?.gateOff) return
    const agent = getAgent(ctx, sessionId)
    if (!agent) return
    if (override.manuallyOff) {
      // The user had already turned this session's gate off before our override.
      // Re-assert that prior state (also covers a gate reload resetting it to on).
      await runVerifyCommand(ctx, sessionId, 'gate off')
    } else if (override.changed) {
      await runVerifyCommand(ctx, sessionId, 'gate on')
    }
  }

  async function setTaskRouting(sessionId, value) {
    if (value !== null && !TASK_ROUTING_OVERRIDES.includes(value)) {
      throw new ActionError('invalid-request', 'A task routing override must be main, parallel, or null.')
    }
    const { session, taskInfo } = await taskContext(sessionId)
    if (isSubagentSession(session)) {
      throw new ActionError('unsupported-session', 'Routing for a subagent session is not set from this panel.')
    }
    let override = effectiveOverride(sessionId, taskInfo)
    if (!override) override = { anchorSeq: taskInfo.anchorSeq, routing: null, gateOff: false }
    override.routing = value
    if (override.gateOff || override.routing !== null) state.overrides.set(sessionId, override)
    else state.overrides.delete(sessionId)
    writeSessionPolicy(sessionId, { taskRouting: value ?? undefined, taskAnchorSeq: value ? taskInfo.anchorSeq : undefined })
  }

  async function setTaskGateOff(sessionId, off) {
    if (typeof off !== 'boolean') throw new ActionError('invalid-request', 'off must be a boolean.')
    const gate = readGateEntry(ctx)
    if (!gate) throw new ActionError('gate-unavailable', 'No active verification-gate plugin is available.')
    if (gate.mode === 'off') {
      throw new ActionError('gate-not-active', 'Global verification is already off; no task-local override is needed.')
    }
    const { session, taskInfo } = await taskContext(sessionId)
    if (isSubagentSession(session)) {
      throw new ActionError('unsupported-session', 'Only a root session can use the verification-gate switch.')
    }
    if (!getAgent(ctx, sessionId)) {
      throw new ActionError('session-not-live', 'The session has no live agent, so its verification gate cannot be switched.')
    }
    if (!state.accepting) throw new ActionError('closing', 'The panel is unloading.')
    let override = effectiveOverride(sessionId, taskInfo)
    if (off) {
      if (override?.gateOff) return
      if (!override) override = { anchorSeq: taskInfo.anchorSeq, routing: null, gateOff: false }
      let alreadyOff = null
      try {
        alreadyOff = await readSessionGateOff(ctx, sessionId)
      } catch (error) {
        // Status parsing is best-effort for remembering a pre-existing manual
        // state; the command itself is still required and reports real errors.
        if (!(error instanceof ActionError) || (error.code !== 'verify-command-failed' && error.code !== 'verify-command-unavailable')) {
          throw error
        }
        warn(`could not inspect the pre-existing session gate state: ${errorMessage(error)}`)
      }
      const wasAlreadyOff = alreadyOff === true
      if (!wasAlreadyOff) await runVerifyCommand(ctx, sessionId, 'gate off')
      override.gateOff = true
      override.manuallyOff = wasAlreadyOff
      override.changed = !wasAlreadyOff
      state.overrides.set(sessionId, override)
      return
    }
    if (!override?.gateOff) return
    await releaseGateOverride(sessionId, override)
    override.gateOff = false
    override.manuallyOff = false
    override.changed = false
    if (override.routing !== null) state.overrides.set(sessionId, override)
    else state.overrides.delete(sessionId)
  }

  async function resetTaskOverrides(sessionId) {
    const session = getSession(ctx, sessionId)
    let override = session ? state.overrides.get(sessionId) : undefined
    if (!override) return
    if (override.gateOff) await releaseGateOverride(sessionId, override)
    state.overrides.delete(sessionId)
    writeSessionPolicy(sessionId, { taskRouting: undefined, taskAnchorSeq: undefined })
  }

  async function resync() {
    state.warnings = []
    // Refresh read-only state from the live services; never overwrite an
    // externally changed global gate or host capacity.
    await reapplyGateOffOverrides()
  }

  async function executeAction(payload) {
    const type = payload?.type
    const sessionId = payload?.sessionId
    if (typeof type !== 'string') throw new ActionError('invalid-request', 'An action type is required.')
    if (!validSessionId(sessionId)) throw new ActionError('invalid-request', 'A valid sessionId is required.')
    if (!state.accepting) throw new ActionError('closing', 'The panel is unloading.')
    switch (type) {
      case 'setSessionGateMode':
        await setSessionGateMode(sessionId, payload.value)
        break
      case 'setSessionExplicitExecution':
        await setSessionExplicitExecution(sessionId, payload.value)
        break
      case 'setSessionParallelSubagents':
        await setSessionParallelSubagents(sessionId, payload.value)
        break
      case 'setRoutingPolicy':
        await setRoutingPolicy(payload.value, sessionId)
        break
      case 'setTaskRouting':
        await setTaskRouting(sessionId, payload.value)
        break
      case 'setTaskGateOff':
        await setTaskGateOff(sessionId, payload.value)
        break
      case 'resetTaskOverrides':
        await resetTaskOverrides(sessionId)
        break
      case 'resync':
        await resync()
        break
      default:
        throw new ActionError('unknown-action', `Unknown action: ${String(type)}`)
    }
  }

  function rpcFailure(code, message) {
    return { ok: false, error: { code: `verification-routing/${code}`, message, details: {} } }
  }

  async function requestSnapshot(sessionId, signal) {
    await state.ready
    if (signal?.aborted) throw new ActionError('cancelled', 'The request was cancelled.')
    const hardware = await getHardware()
    return enqueue(async () => {
      if (!state.accepting) throw new ActionError('closing', 'The panel is unloading.')
      return buildSnapshot(sessionId, hardware)
    })
  }

  async function requestAction(payload, signal) {
    await state.ready
    if (signal?.aborted) throw new ActionError('cancelled', 'The request was cancelled.')
    const hardware = await getHardware()
    return enqueue(async () => {
      try {
        await executeAction(payload)
      } catch (error) {
        // A failed command can leave a live gate/override state worth showing.
        throw error
      }
      return buildSnapshot(payload.sessionId, hardware)
    })
  }

  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.connection.rpc.handle(CHANNEL, async (method, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        return rpcFailure('forbidden', 'This panel requires owner access.')
      }
      if (method !== 'snapshot' && method !== 'action') {
        return rpcFailure('unknown-method', `Unknown method: ${String(method)}`)
      }
      if (!plainObject(payload) || !validSessionId(payload.sessionId)) {
        return rpcFailure('invalid-request', 'A valid sessionId is required.')
      }
      try {
        const value = method === 'snapshot'
          ? await requestSnapshot(payload.sessionId, signal)
          : await requestAction(payload, signal)
        return { ok: true, value }
      } catch (error) {
        if (signal?.aborted) throw error
        return {
          ok: false,
          error: {
            code: `verification-routing/${errorCode(error)}`,
            message: errorMessage(error),
            details: {},
          },
        }
      }
    })
  })

  async function shutdown() {
    if (state.shutdownPromise) return state.shutdownPromise
    state.accepting = false
    state.shutdownPromise = enqueue(async () => {
      const preferences = state.prefs
      try {
        const gate = readGateEntry(ctx)
        if (gate && preferences?.applied.gate && preferences?.originals.gate
          && gateFieldsEqual(gate.current, preferences.applied.gate)
          && !gateFieldsEqual(gate.current, preferences.originals.gate)) {
          await editGateFields(ctx, preferences.originals.gate)
        }
      } catch (error) {
        try { log.warn?.(`[verification-routing] could not restore verification-gate on unload: ${errorMessage(error)}`) } catch { /* ignore */ }
      }
      // Release session-scoped overrides after the global gate has settled, so
      // a gate reload cannot erase a restored "manually off" session state.
      for (const [sessionId, override] of [...state.overrides]) {
        try {
          await releaseGateOverride(sessionId, override)
        } catch (error) {
          try { log.warn?.(`[verification-routing] could not release task gate override on unload: ${errorMessage(error)}`) } catch { /* ignore */ }
        }
        state.overrides.delete(sessionId)
      }
      if (!preferences) return
      try {
        const live = readHostLimit(ctx)
        const applied = preferences.applied.parallelLimit
        const original = preferences.originals.parallelLimit
        if (live !== null && applied !== null && original !== null && live === applied && live !== original) {
          await updateHostLimit(ctx, original)
        }
      } catch (error) {
        try { log.warn?.(`[verification-routing] could not restore subagent capacity on unload: ${errorMessage(error)}`) } catch { /* ignore */ }
      }
      const cleaned = clonePreferencesForState(preferences)
      cleaned.applied.gate = null
      cleaned.applied.parallelLimit = null
      state.prefs = cleaned
      try {
        savePreferences(state.dataDir, cleaned)
      } catch (error) {
        try { log.warn?.(`[verification-routing] could not record unload cleanup: ${errorMessage(error)}`) } catch { /* ignore */ }
      }
    })
    return state.shutdownPromise
  }

  ctx.on('session/event', (session, event) => {
    if (!session?.id || event?.type !== 'user/message') return
    const data = event.data ?? {}
    if (data.role !== 'user' || data.source?.kind !== 'user') return
    const existing = state.overrides.get(session.id)
    if (!existing || existing.anchorSeq === event.seq) return
    const sessionId = session.id
    const anchorSeq = existing.anchorSeq
    void enqueue(async () => {
      const current = state.overrides.get(sessionId)
      if (!current || current.anchorSeq !== anchorSeq) return
      try {
        if (current.gateOff) await releaseGateOverride(sessionId, current)
      } catch (error) {
        warn(`could not restore the previous task's session gate: ${errorMessage(error)}`)
        return
      }
      state.overrides.delete(sessionId)
      writeSessionPolicy(sessionId, { taskRouting: undefined, taskAnchorSeq: undefined })
    }).catch((error) => warn(`task override cleanup failed: ${errorMessage(error)}`))
  })

  ctx.on('agent/disposed', ({ agent } = {}) => {
    const sessionId = agent?.session?.id ?? agent?.id
    if (typeof sessionId === 'string') state.overrides.delete(sessionId)
  })

  state.ready = enqueue(async () => {
    try {
      await initialize()
    } catch (error) {
      warn(`initialization failed: ${errorMessage(error)}`)
      if (!state.prefs) state.prefs = defaultPreferences()
    }
  })

  ctx.effect(() => () => shutdown(), 'verification-routing: restore original verification and capacity values')
}
