/**
 * Live running-task tracker for one DSH session and its local subagent tree.
 *
 * The Host keeps only process-local observations (tool dispatch boundaries and
 * subagent activation lifetimes). The browser polls one tiny snapshot through
 * an owner-only RPC channel; the session log remains the source of truth for
 * turns, while each tool's `execute` boundary tells us what is actually running.
 */

const CHANNEL = '/running-tasks'
const METHOD = 'snapshot'
const MAX_SUMMARY_CHARS = 100
const MAX_TOOL_NAME_CHARS = 80

/** Return a one-line, bounded preview of a tool argument. */
function oneLine(value, maxChars = MAX_SUMMARY_CHARS) {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/gu, ' ').trim()
  if (text.length === 0) return null
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text
}

/** Pick the argument that best explains what a running tool call is doing. */
function summarizeToolArguments(name, raw) {
  let args = raw
  if (typeof raw === 'string') {
    const text = oneLine(raw)
    if (text !== null) return text
    try {
      args = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return null

  const pick = (keys) => {
    for (const key of keys) {
      const text = oneLine(args[key])
      if (text !== null) return text
    }
    return null
  }

  switch (name) {
    case 'bash':
    case 'pwsh':
      return pick(['description', 'command'])
    case 'read':
    case 'write':
    case 'edit':
      return pick(['file_path', 'path', 'filename'])
    case 'apply_patch':
      return pick(['patch', 'input', 'description'])
    case 'grep':
    case 'glob':
      return pick(['pattern', 'path', 'query'])
    case 'web_fetch':
      return pick(['url'])
    case 'web_search':
      return pick(['query'])
    case 'subagent':
    case 'subagent_fork':
    case 'team_task_create':
      return pick(['description', 'label', 'name', 'prompt'])
    default: {
      const preferred = pick([
        'description',
        'title',
        'command',
        'file_path',
        'path',
        'pattern',
        'url',
        'query',
        'prompt',
      ])
      if (preferred !== null) return preferred
      for (const value of Object.values(args)) {
        const text = oneLine(value)
        if (text !== null) return text
      }
      return null
    }
  }
}

/** Read one session projection value without making projection failure fatal. */
function projectionValue(ctx, session, key) {
  if (!session) return undefined
  const projections = ctx.get('sessionProjections')
  if (!projections || typeof projections.getProjections !== 'function') return undefined
  try {
    return projections.getProjections(session, [key]).values[key]
  } catch {
    return undefined
  }
}

/** Seq of the currently open turn's start event, or null between turns. */
function openTurnStartSeq(ctx, session) {
  if (!session) return null
  const agents = ctx.get('agents')
  try {
    if (agents && typeof agents.turnBoundaryOf === 'function') {
      const boundary = agents.turnBoundaryOf(session)
      const seq = boundary?.openTurnStartSeq
      if (seq === null || seq === undefined) return null
      return seq
    }
    const events = session.snapshotEvents()
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event.type === 'turn/end') return null
      if (event.type === 'turn/start') return event.seq
    }
  } catch {
    return null
  }
  return null
}

/** Current open turn and its elapsed time, or null when the session is between turns. */
function openTurn(ctx, session, now) {
  const seq = openTurnStartSeq(ctx, session)
  if (seq === null) return null
  try {
    const startedAt = session?.eventAt(seq)?.time
    return { elapsedMs: typeof startedAt === 'number' ? Math.max(0, now - startedAt) : 0 }
  } catch {
    return null
  }
}

/** The subagent identity/label of a descriptor-backed session, when present. */
function subagentIdentity(ctx, session) {
  const identity = projectionValue(ctx, session, 'subagent')
  if (identity === null || typeof identity !== 'object') return null
  return identity
}

/** Name of the lead or subagent tree path for one live agent. */
function agentName(ctx, agent) {
  if (!agent) return null
  const subagents = ctx.get('subagents')
  if (!subagents || typeof subagents.namesOf !== 'function') return null
  try {
    return subagents.namesOf(agent).self ?? null
  } catch {
    return null
  }
}

/** Pick arguments from the registered tool definition's own previewer when available. */
function previewFor(ctx, exec) {
  try {
    if (typeof exec.definition?.presentCall === 'function') {
      const view = exec.definition.presentCall(exec.arguments)
      if (view && typeof view.title === 'string') {
        const title = oneLine(view.title)
        if (title !== null) return title
      }
    }
  } catch {
    // A presentation helper must never be able to drop a running task.
  }
  return null
}

/** Parse a durable tool-call argument payload without making malformed input fatal. */
function parseArguments(raw) {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** Use the registered tool's own previewer for a durable tool call. */
function previewFromDefinition(ctx, name, args) {
  try {
    const tools = ctx.get('tools')
    const definition = tools && typeof tools.get === 'function' ? tools.get(name) : undefined
    if (definition && typeof definition.presentCall === 'function') {
      const view = definition.presentCall(args)
      if (view && typeof view.title === 'string') {
        const title = oneLine(view.title)
        if (title !== null) return title
      }
    }
  } catch {
    // Presentation metadata must never hide a running tool.
  }
  return null
}

/**
 * Register live tool/subagent tracking and the owner-only snapshot RPC.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  /** @type {Map<string, Map<symbol, { callId: string, name: string, summary: string | null, startedAt: number }>>} */
  const activeTools = new Map()
  /** @type {Map<string, { id: string, runId: string, provider: string, parentSessionId: string, local: boolean, startedAt: number }>} */
  const liveRuns = new Map()
  /** @type {Map<string, Map<string, { callId: string, name: string, summary: string | null, startedAt: number, turn: number | null }>>} */
  const eventTools = new Map()
  const seededSessions = new Set()

  const durableTool = (name, argumentsPayload, time, turn) => {
    const toolName = String(name ?? 'tool').slice(0, MAX_TOOL_NAME_CHARS)
    const args = parseArguments(argumentsPayload)
    return {
      name: toolName,
      summary: summarizeToolArguments(toolName, args) ?? previewFromDefinition(ctx, toolName, args),
      startedAt: typeof time === 'number' ? time : Date.now(),
      turn: typeof turn === 'number' ? turn : null,
    }
  }

  const seedEventTools = (sessionId, session) => {
    if (!session || seededSessions.has(sessionId)) return
    seededSessions.add(sessionId)
    try {
      const startSeq = openTurnStartSeq(ctx, session)
      if (startSeq === null) return
      const events = session.snapshotEvents(startSeq)
      let bucket = eventTools.get(sessionId)
      if (!bucket) {
        bucket = new Map()
        eventTools.set(sessionId, bucket)
      }
      for (const event of events) {
        if (event.type === 'tool/call') {
          const callId = event.data?.callId
          if (callId === undefined) continue
          const record = durableTool(event.data?.name, event.data?.arguments, event.time, event.data?.turn)
          bucket.set(String(callId), { callId: String(callId), ...record })
        } else if (event.type === 'tool/result') {
          const callId = event.data?.message?.toolCallId
          if (callId !== undefined) bucket.delete(String(callId))
        }
      }
    } catch {
      // A damaged or truncated log must not prevent live observation.
    }
  }

  const addTool = (exec) => {
    const sessionId = exec?.agent?.id
    if (typeof sessionId !== 'string' || sessionId.length === 0) return null
    const token = exec.token ?? Symbol('tool')
    let bucket = activeTools.get(sessionId)
    if (!bucket) {
      bucket = new Map()
      activeTools.set(sessionId, bucket)
    }
    const name = String(exec.name ?? 'tool').slice(0, MAX_TOOL_NAME_CHARS)
    const summary = summarizeToolArguments(name, exec.arguments) ?? previewFor(ctx, exec)
    bucket.set(token, {
      callId: String(exec.callId ?? token.toString()),
      name,
      summary,
      startedAt: Date.now(),
    })
    return { sessionId, token }
  }

  const removeTool = (sessionId, token) => {
    const bucket = activeTools.get(sessionId)
    if (!bucket) return
    bucket.delete(token)
    if (bucket.size === 0) activeTools.delete(sessionId)
  }

  ctx.on('tools/execute', async (exec, next) => {
    const added = addTool(exec)
    try {
      return await next()
    } finally {
      if (added) removeTool(added.sessionId, added.token)
    }
  })

  // The committed session log is a second source for in-flight tool calls. It
  // fills the gap when the plugin is enabled while a long command is already
  // running and closes calls that ended before tools/execute unwound.
  ctx.on('session/event', (session, event) => {
    if (!session || !event) return
    let bucket = eventTools.get(session.id)
    if (event.type === 'tool/call') {
      const callId = event.data?.callId
      if (callId === undefined) return
      if (!bucket) {
        bucket = new Map()
        eventTools.set(session.id, bucket)
      }
      const record = durableTool(event.data?.name, event.data?.arguments, event.time, event.data?.turn)
      bucket.set(String(callId), { callId: String(callId), ...record })
    } else if (event.type === 'tool/result') {
      const callId = event.data?.message?.toolCallId
      if (callId === undefined || !bucket) return
      bucket.delete(String(callId))
      if (bucket.size === 0) eventTools.delete(session.id)
    } else if (event.type === 'turn/end') {
      if (!bucket) return
      for (const [callId, tool] of bucket) {
        if (tool.turn === event.data?.turn) bucket.delete(callId)
      }
      if (bucket.size === 0) eventTools.delete(session.id)
    }
  })

  ctx.on('session/disposed', (session) => {
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    activeTools.delete(sessionId)
    eventTools.delete(sessionId)
    seededSessions.delete(sessionId)
  })

  ctx.on('subagent/start', (info) => {
    if (typeof info?.id !== 'string') return
    liveRuns.set(info.id, {
      id: info.id,
      runId: String(info.runId),
      provider: String(info.provider ?? ''),
      parentSessionId: String(info.parentSessionId ?? ''),
      local: info.local === true,
      startedAt: Date.now(),
    })
  })

  ctx.on('subagent/end', (info) => {
    if (typeof info?.id !== 'string') return
    const current = liveRuns.get(info.id)
    if (current && current.runId === String(info.runId)) liveRuns.delete(info.id)
  })

  ctx.effect(() => () => {
    activeTools.clear()
    liveRuns.clear()
    eventTools.clear()
    seededSessions.clear()
  }, 'running-tasks: live state')

  const snapshot = async (rootId, signal) => {
    const now = Date.now()
    const sessions = ctx.get('sessions')
    const agents = ctx.get('agents')
    const subagents = ctx.get('subagents')
    const rows = []
    let partial = false

    const addRow = (id, meta) => {
      const session = sessions?.get(id)
      const liveAgent = agents?.get(id)
      const run = liveRuns.get(id)
      seedEventTools(id, session)
      const merged = new Map()
      if (!agents || liveAgent !== undefined) {
        for (const tool of eventTools.get(id)?.values() ?? []) merged.set(tool.callId, tool)
      }
      for (const tool of activeTools.get(id)?.values() ?? []) {
        const existing = merged.get(tool.callId)
        merged.set(tool.callId, existing
          ? {
              ...existing,
              name: tool.name,
              summary: tool.summary ?? existing.summary,
              startedAt: Math.min(existing.startedAt, tool.startedAt),
            }
          : tool)
      }
      const tools = [...merged.values()]
        .map((tool) => ({
          callId: tool.callId,
          name: tool.name,
          summary: tool.summary,
          elapsedMs: Math.max(0, now - tool.startedAt),
        }))
        .sort((left, right) => left.elapsedMs > right.elapsedMs ? -1 : left.elapsedMs < right.elapsedMs ? 1 : 0)

      const turn = (!agents || liveAgent !== undefined) ? openTurn(ctx, session, now) : null
      const identity = subagentIdentity(ctx, session)
      const active = tools.length > 0 || turn !== null || (session === undefined && run !== undefined)
      const status = !active
        ? 'idle'
        : tools.length > 0
          ? 'tools'
          : turn !== null
            ? 'turn'
            : 'run'

      rows.push({
        id,
        parentId: meta.parentId ?? null,
        depth: meta.depth ?? 0,
        isRoot: meta.isRoot === true,
        name: meta.name ?? (liveAgent ? agentName(ctx, liveAgent) : null),
        label: meta.label ?? identity?.label ?? null,
        path: meta.path ?? null,
        provider: run?.provider || null,
        local: run ? run.local : session !== undefined,
        active,
        status,
        turnElapsedMs: turn?.elapsedMs ?? null,
        runElapsedMs: run ? Math.max(0, now - run.startedAt) : null,
        tools,
      })
    }

    const rootSession = sessions?.get(rootId)
    const rootAgent = agents?.get(rootId)
    addRow(rootId, {
      isRoot: true,
      name: rootAgent ? agentName(ctx, rootAgent) : null,
      label: subagentIdentity(ctx, rootSession)?.label ?? null,
    })

    if (!subagents || typeof subagents.listDescendants !== 'function') {
      partial = true
    } else {
        try {
          const descendants = await subagents.listDescendants(rootId, signal)
          for (const item of descendants) {
            if (item?.kind !== 'child' || typeof item.id !== 'string') {
              partial = true
              continue
            }
            addRow(item.id, {
              parentId: item.parentId,
              depth: item.depth,
              name: item.name ?? null,
              label: item.label ?? null,
              path: item.path ?? null,
            })
          }
        } catch (error) {
          if (signal?.aborted) throw error
          partial = true
        }
    }

    // A starting local child or an external child can be live before its
    // catalog row arrives (or when the catalog cannot be read). Show those
    // activations too, tracing their ancestry through the live run records.
    const known = new Set(rows.map((row) => row.id))
    for (const run of liveRuns.values()) {
      if (known.has(run.id)) continue
      let cursor = run.parentSessionId
      let steps = 1
      let depth = null
      const seen = new Set()
      while (cursor && !seen.has(cursor)) {
        if (cursor === rootId) {
          depth = steps
          break
        }
        seen.add(cursor)
        const knownParent = rows.find((row) => row.id === cursor)
        if (knownParent) {
          depth = knownParent.depth + steps
          break
        }
        const parentRun = liveRuns.get(cursor)
        if (!parentRun) break
        cursor = parentRun.parentSessionId
        steps += 1
      }
      if (depth === null) continue
      addRow(run.id, { parentId: run.parentSessionId, depth })
    }

    const activeRows = rows.filter((row) => row.active)
    return {
      sessionId: rootId,
      sampledAt: now,
      partial,
      counts: {
        agents: activeRows.length,
        tools: activeRows.reduce((total, row) => total + row.tools.length, 0),
      },
      agents: activeRows,
    }
  }

  // `connection.rpc.handle()` registers its route through `webServer`.  Waiting
  // only for `connection` is a startup race: Connection becomes available
  // before WebServer, registration throws, and this callback never runs again
  // when WebServer arrives.  Depend on both services so the route is registered
  // once and stays registered for every session in the profile.
  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.connection.rpc.handle(CHANNEL, async (method, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        return {
          ok: false,
          error: {
            code: 'running-tasks/forbidden',
            message: 'Running tasks require owner access.',
            details: {},
          },
        }
      }
      if (method !== METHOD) {
        return {
          ok: false,
          error: {
            code: 'running-tasks/unknown-method',
            message: `Unknown method: ${String(method)}`,
            details: {},
          },
        }
      }
      const sessionId = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload.sessionId
        : undefined
      if (typeof sessionId !== 'string' || sessionId.trim().length === 0 || sessionId.length > 256) {
        return {
          ok: false,
          error: {
            code: 'running-tasks/invalid-request',
            message: 'A non-empty sessionId is required.',
            details: {},
          },
        }
      }
      try {
        const value = await snapshot(sessionId, signal)
        return { ok: true, value }
      } catch (error) {
        if (signal?.aborted) throw error
        return {
          ok: false,
          error: {
            code: 'running-tasks/snapshot-failed',
            message: error instanceof Error ? error.message : 'Running status could not be read.',
            details: {},
          },
        }
      }
    })
  })
}
