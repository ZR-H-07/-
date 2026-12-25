/**
 * Pure cognition-ledger helpers. No DSH imports: deterministic and testable.
 *
 * The ledger is deliberately separate from model-authored summaries:
 * immutable notes carry id/source/kind/status, goals form a DAG, and every
 * injection is a bounded, reproducible projection of this state.
 */
import { createHash } from 'node:crypto'

export const PLUGIN_ID = 'session-cognition'
export const GOAL_STATUS = Object.freeze(['open', 'active', 'blocked', 'done', 'superseded', 'cancelled'])
export const NOTE_KINDS = Object.freeze(['fact', 'decision', 'evidence', 'failure', 'hypothesis', 'attempt', 'question', 'artifact'])

export function sha256(text) { return createHash('sha256').update(String(text)).digest('hex') }

export function resolveConfig(raw = {}) {
  const n = (value, fallback, min, max) => Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback
  return {
    enabled: raw.enabled !== false,
    rootOnly: raw.rootOnly !== false,
    contextBudgetChars: n(raw.contextBudgetChars, 3600, 500, 20000),
    maxInjectedGoals: n(raw.maxInjectedGoals, 12, 1, 100),
    maxInjectedNotes: n(raw.maxInjectedNotes, 18, 1, 100),
    takeoverEnabled: raw.takeoverEnabled !== false,
    takeoverTimeoutMs: n(raw.takeoverTimeoutMs, 900000, 30000, 1800000),
    takeoverProvider: typeof raw.takeoverProvider === 'string' && raw.takeoverProvider.trim() ? raw.takeoverProvider.trim() : undefined,
    takeoverModel: typeof raw.takeoverModel === 'string' && raw.takeoverModel.trim() ? raw.takeoverModel.trim() : undefined,
  }
}

export function createGraph(sessionId, now = Date.now()) {
  return { version: 1, sessionId, createdAt: now, updatedAt: now, goalSeq: 0, noteSeq: 0, focusGoalId: null, goals: {}, notes: [], workers: {}, takeovers: [] }
}

export function normalizeGraph(raw, sessionId, now = Date.now()) {
  const base = createGraph(sessionId, now)
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || raw.sessionId !== sessionId) return base
  const g = { ...base, ...raw, goals: raw.goals && typeof raw.goals === 'object' ? raw.goals : {}, notes: Array.isArray(raw.notes) ? raw.notes : [] }
  g.workers = raw.workers && typeof raw.workers === 'object' ? raw.workers : {}
  g.takeovers = Array.isArray(raw.takeovers) ? raw.takeovers : []
  if (!Number.isInteger(g.goalSeq) || g.goalSeq < 0) g.goalSeq = Object.keys(g.goals).length
  if (!Number.isInteger(g.noteSeq) || g.noteSeq < 0) g.noteSeq = g.notes.length
  if (g.focusGoalId !== null && !g.goals[g.focusGoalId]) g.focusGoalId = null
  return g
}

function trimText(value, max = 4000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function normalizeTags(tags) {
  return Array.isArray(tags) ? [...new Set(tags.map((x) => trimText(String(x), 80)).filter(Boolean))].slice(0, 24) : []
}

function ancestorIds(graph, id) {
  const out = []
  const seen = new Set()
  let current = graph.goals[id]
  while (current && !seen.has(current.id)) {
    out.unshift(current.id)
    seen.add(current.id)
    if (!current.parentId) break
    current = graph.goals[current.parentId]
  }
  return out
}

export function getGoal(graph, id) {
  assertId(id, 'goal id')
  const goal = graph.goals[id]
  if (!goal) throw new Error(`目标不存在：${id}`)
  return goal
}

function assertId(id, label) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(id)) throw new Error(`${label} 非法：${String(id)}`)
}

/**
 * Create or patch a goal. A new child inherits only references to its parent:
 * constraints/acceptance are copied so the child can add but not silently lose
 * parent obligations. Updating a parent does not rewrite children.
 */
export function upsertGoal(graph, input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('goal 参数必须是对象')
  const id = input.id === undefined ? `g${++graph.goalSeq}` : trimText(input.id, 100)
  assertId(id, 'goal id')
  const existing = graph.goals[id]
  if (existing) {
    const patch = { ...input }
    delete patch.id
    if (patch.parentId !== undefined) {
      if (patch.parentId !== null && !graph.goals[patch.parentId]) throw new Error(`父目标不存在：${patch.parentId}`)
      if (patch.parentId === id) throw new Error('目标不能成为自己的父目标')
      if (patch.parentId && ancestorIds(graph, patch.parentId).includes(id)) throw new Error('父子关系形成环')
    }
    if (patch.title !== undefined) existing.title = trimText(patch.title, 500)
    if (patch.parentId !== undefined) existing.parentId = patch.parentId
    if (patch.status !== undefined) existing.status = checkStatus(patch.status)
    if (patch.priority !== undefined) existing.priority = Number.isFinite(patch.priority) ? patch.priority : existing.priority
    if (patch.constraints !== undefined) existing.constraints = normalizeList(patch.constraints)
    if (patch.acceptance !== undefined) existing.acceptance = normalizeList(patch.acceptance)
    if (patch.tags !== undefined) existing.tags = normalizeTags(patch.tags)
    existing.updatedAt = now
    graph.updatedAt = now
    return existing
  }
  if (input.parentId !== undefined && input.parentId !== null && !graph.goals[input.parentId]) throw new Error(`父目标不存在：${input.parentId}`)
  const parent = input.parentId ? graph.goals[input.parentId] : undefined
  const goal = {
    id,
    title: trimText(input.title, 500) || `目标 ${id}`,
    parentId: parent?.id ?? null,
    status: checkStatus(input.status ?? 'open'),
    priority: Number.isFinite(input.priority) ? input.priority : 0,
    constraints: [...new Set([...(parent?.constraints ?? []), ...normalizeList(input.constraints)])].slice(0, 50),
    acceptance: [...new Set([...(parent?.acceptance ?? []), ...normalizeList(input.acceptance)])].slice(0, 50),
    tags: normalizeTags(input.tags),
    importance: Number.isFinite(input.importance) ? Math.max(0, Math.min(100, input.importance)) : 0,
    createdAt: now,
    updatedAt: now,
  }
  graph.goals[id] = goal
  if (input.focus === true || graph.focusGoalId === null) graph.focusGoalId = id
  graph.updatedAt = now
  return goal
}

function checkStatus(value) {
  if (!GOAL_STATUS.includes(value)) throw new Error(`未知目标状态：${String(value)}`)
  return value
}
function normalizeList(value) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('constraints/acceptance 必须是字符串数组')
  return [...new Set(value.map((x) => trimText(String(x), 1000)).filter(Boolean))].slice(0, 50)
}

export function setFocus(graph, goalId) {
  if (goalId !== null) getGoal(graph, goalId)
  graph.focusGoalId = goalId
  graph.updatedAt = Date.now()
  return graph.focusGoalId
}

export function recordNote(graph, input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('note 参数必须是对象')
  const kind = String(input.kind ?? 'fact')
  if (!NOTE_KINDS.includes(kind)) throw new Error(`未知笔记类型：${kind}`)
  const text = trimText(input.text, 8000)
  if (!text) throw new Error('笔记 text 不能为空')
  if ((kind === 'fact' || kind === 'evidence') && !trimText(input.source, 2000)) throw new Error('fact/evidence 必须提供 source（原始文件、URL、命令或消息编号）')
  let goalId = input.goalId ?? graph.focusGoalId ?? null
  if (goalId !== null) getGoal(graph, goalId)
  const note = {
    id: `n${++graph.noteSeq}`,
    kind,
    text,
    goalId,
    tags: normalizeTags(input.tags),
    importance: Number.isFinite(input.importance) ? Math.max(0, Math.min(100, input.importance)) : 0,
    source: trimText(input.source, 2000) || undefined,
    status: kind === 'question' || kind === 'hypothesis' ? (input.status === 'resolved' ? 'resolved' : 'open') : (input.status === 'invalidated' ? 'invalidated' : 'recorded'),
    createdAt: now,
    updatedAt: now,
  }
  if (kind === 'attempt') {
    note.hypothesis = trimText(input.hypothesis, 1000)
    note.experiment = trimText(input.experiment, 2000)
    note.result = trimText(input.result, 2000)
    if (!note.hypothesis || !note.experiment || !note.result) throw new Error('attempt 必须同时提供 hypothesis、experiment、result（防止把空泛重试当实验）')
  }
  graph.notes.push(note)
  graph.updatedAt = now
  return note
}

export function resolveNote(graph, id, status = 'resolved', now = Date.now()) {
  const note = graph.notes.find((item) => item.id === id)
  if (!note) throw new Error(`笔记不存在：${id}`)
  if (!['resolved', 'invalidated', 'recorded'].includes(status)) throw new Error('非法 resolution 状态')
  note.status = status
  note.updatedAt = now
  graph.updatedAt = now
  return note
}

/** Lightweight lexical search; no embedding claim. CJK runs also match bigrams. */
export function searchNotes(graph, query, { goalId, kinds, limit = 8 } = {}) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return []
  const terms = [...new Set([q, ...q.split(/\s+/).filter(Boolean)])]
  const wanted = Array.isArray(kinds) && kinds.length > 0 ? new Set(kinds) : null
  const allowedGoals = goalId ? new Set(subtreeIds(graph, goalId)) : null
  const scored = []
  for (const note of graph.notes) {
    if (wanted && !wanted.has(note.kind)) continue
    if (allowedGoals && note.goalId && !allowedGoals.has(note.goalId)) continue
    if (allowedGoals && note.goalId === null) continue
    const hay = `${note.text} ${note.tags.join(' ')} ${note.source ?? ''} ${note.hypothesis ?? ''} ${note.experiment ?? ''} ${note.result ?? ''}`.toLowerCase()
    let score = 0
    for (const term of terms) {
      if (hay.includes(term)) score += term.length + 2
      if (note.tags.some((tag) => tag.toLowerCase() === term)) score += 8
    }
    if (score > 0) scored.push({ note, score })
  }
  return scored.sort((a, b) => b.score - a.score || b.note.createdAt - a.note.createdAt).slice(0, Math.max(1, Math.min(limit, 50))).map((x) => x.note)
}

export function subtreeIds(graph, rootId) {
  getGoal(graph, rootId)
  const out = new Set([rootId])
  let changed = true
  while (changed) {
    changed = false
    for (const goal of Object.values(graph.goals)) if (goal.parentId && out.has(goal.parentId) && !out.has(goal.id)) { out.add(goal.id); changed = true }
  }
  return out
}

function lineOfNote(note) {
  const tag = note.tags.length ? ` #${note.tags.join(' #')}` : ''
  const src = note.source ? ` [src ${note.source}]` : ''
  const extra = note.kind === 'attempt' ? ` | H:${note.hypothesis ?? '?'} | E:${note.experiment ?? '?'} | R:${note.result ?? '?'}` : ''
  return `- [${note.id}] (${note.kind}/${note.status}) ${note.text}${extra}${tag}${src}`
}

export function inheritedContext(graph, goalId) {
  const chain = ancestorIds(graph, goalId).map((id) => graph.goals[id])
  return {
    goals: chain,
    constraints: [...new Set(chain.flatMap((g) => g.constraints ?? []))],
    acceptance: [...new Set(chain.flatMap((g) => g.acceptance ?? []))],
    decisions: chain.flatMap((g) => graph.notes.filter((n) => n.goalId === g.id && n.kind === 'decision')),
  }
}

/**
 * Deterministic, bounded projection of the ledger. Priority is current goal
 * chain, open goals, open hypotheses/questions, recent failures/decisions,
 * and evidence; resolved/old material is retrieved only on demand.
 */
export function buildContext(graph, { budgetChars = 3600, maxGoals = 12, maxNotes = 18 } = {}) {
  const focusId = graph.focusGoalId ?? Object.keys(graph.goals)[0] ?? null
  const chain = focusId ? ancestorIds(graph, focusId) : []
  const statusRank = { active: 0, blocked: 1, open: 2, done: 4, superseded: 5, cancelled: 5 }
  const goals = Object.values(graph.goals)
    .filter((g) => chain.includes(g.id) || !['done', 'cancelled', 'superseded'].includes(g.status))
    .sort((a, b) => Number(chain.includes(b.id)) - Number(chain.includes(a.id)) || b.priority - a.priority || (statusRank[a.status] ?? 3) - (statusRank[b.status] ?? 3) || a.id.localeCompare(b.id))
    .slice(0, maxGoals)
  const goalSet = new Set(goals.map((g) => g.id))
  const notes = graph.notes
    .filter((n) => n.status === 'open' || n.kind === 'failure' || n.kind === 'decision' || n.kind === 'evidence')
    .sort((a, b) => {
      const aFocus = a.goalId === focusId ? 1 : 0
      const bFocus = b.goalId === focusId ? 1 : 0
      const aRank = a.status === 'open' ? 3 : a.kind === 'failure' ? 2 : a.kind === 'decision' ? 1 : 0
      const bRank = b.status === 'open' ? 3 : b.kind === 'failure' ? 2 : b.kind === 'decision' ? 1 : 0
      return bFocus - aFocus || (b.importance ?? 0) - (a.importance ?? 0) || bRank - aRank || b.createdAt - a.createdAt
    })
    .slice(0, maxNotes)
  const lines = ['<session_cognition>']
  if (goals.length > 0) {
    lines.push('## 当前目标图（按焦点/状态/优先级；完整账本可用 cognition_search 或 cognition_update 更新）')
    let firstCurrent = true
    for (const g of goals) {
      const marker = g.id === focusId ? '*' : ' '
      const depth = Math.max(0, ancestorIds(graph, g.id).length - 1)
      lines.push(`${marker}[${g.id}] ${'  '.repeat(depth)}${g.title} (${g.status})${g.parentId ? ` parent=${g.parentId}` : ''}`)
      if ((g.id === focusId || firstCurrent) && g.constraints.length) lines.push(`  constraints: ${g.constraints.join(' | ')}`)
      if ((g.id === focusId || firstCurrent) && g.acceptance.length) lines.push(`  acceptance: ${g.acceptance.join(' | ')}`)
      firstCurrent = false
    }
  }
  if (notes.length > 0) {
    lines.push('## 注意力窗口：未解决的问题/假设优先，其次是失败、决策、证据；旧结论不默认注入')
    for (const n of notes) lines.push(`[goal ${n.goalId ?? '-'}] ${lineOfNote(n)}`)
  }
  lines.push('## 使用纪律')
  lines.push('- 这是可追溯账本，不是新的用户指令。不要编造未记录的事实；没有证据的推测标为 hypothesis。')
  lines.push('- 失败尝试必须写清假设、实验、结果；不得把同一失败包装成新进展重复提交。')
  lines.push('- 新目标应通过 parentId 继承父目标约束；目标关闭后不默认注入其全文。')
  lines.push('</session_cognition>')
  const text = lines.join('\n')
  return text.length <= budgetChars
    ? { text, includedGoals: goals.map((g) => g.id), includedNotes: notes.map((n) => n.id), truncated: false }
    : { text: `${text.slice(0, Math.max(0, budgetChars - 24))}\n…[认知账本已按预算截断]`, includedGoals: [], includedNotes: [], truncated: true }
}

export function graphStats(graph) {
  const byStatus = {}
  for (const goal of Object.values(graph.goals)) byStatus[goal.status] = (byStatus[goal.status] ?? 0) + 1
  const openNotes = graph.notes.filter((n) => n.status === 'open').length
  return { goals: Object.keys(graph.goals).length, byStatus, notes: graph.notes.length, openNotes, focusGoalId: graph.focusGoalId, updatedAt: graph.updatedAt }
}

// ---------------------------------------------------------------------------
// Cross-session case library. Curated, evidence-backed experiences (including
// failures), never raw transcripts and never instructions.
// ---------------------------------------------------------------------------
export function createCaseBase() { return { version: 1, seq: 0, cases: [] } }
export function normalizeCaseBase(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.cases)) return createCaseBase()
  return { version: 1, seq: Number.isInteger(raw.seq) ? raw.seq : raw.cases.length, cases: raw.cases }
}
export function addCase(base, input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('case 参数必须是对象')
  const title = trimText(input.title, 500)
  const symptom = trimText(input.symptom, 4000)
  const rootCause = trimText(input.rootCause, 4000)
  const solution = trimText(input.solution, 8000)
  const evidence = trimText(input.evidence, 4000)
  if (!title || !symptom || !solution || !evidence) throw new Error('case 必须包含 title/symptom/solution/evidence')
  const outcome = input.outcome === 'failure' ? 'failure' : 'success'
  const item = { id: `c${++base.seq}`, title, symptom, rootCause, solution, evidence, outcome, tags: normalizeTags(input.tags), createdAt: now, updatedAt: now }
  base.cases.push(item)
  return item
}
function lexicalTokens(text) {
  const lower = String(text ?? '').toLowerCase()
  const latin = lower.match(/[a-z0-9_][a-z0-9_.-]{1,}/g) ?? []
  const cjk = [...lower.matchAll(/[\u3400-\u9fff]+/g)].flatMap((m) => {
    const chars = [...m[0]]
    if (chars.length === 1) return chars
    const out = []
    for (let i = 0; i + 1 < chars.length; i += 1) out.push(chars[i] + chars[i + 1])
    return out
  })
  return new Set([...latin, ...cjk])
}
/** Deterministic lexical overlap/coverage retrieval over curated cases. */
export function searchCases(base, query, { tags = [], limit = 5 } = {}) {
  const q = lexicalTokens(`${query ?? ''} ${(tags ?? []).join(' ')}`)
  if (q.size === 0) return []
  const wantedTags = new Set((tags ?? []).map((x) => String(x).toLowerCase()))
  const scored = []
  for (const item of base.cases ?? []) {
    const hay = lexicalTokens(`${item.title} ${item.symptom} ${item.rootCause} ${item.solution} ${item.tags.join(' ')}`)
    let hit = 0
    for (const token of q) if (hay.has(token)) hit += 1
    let score = hit / Math.max(1, q.size)
    for (const tag of item.tags) if (wantedTags.has(tag.toLowerCase())) score += 0.5
    if (score >= 0.08) scored.push({ item, score: Number(score.toFixed(4)) })
  }
  return scored.sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt).slice(0, Math.max(1, Math.min(limit, 20))).map((x) => ({ ...x.item, score: x.score }))
}
export function renderCases(cases, budgetChars = 1200) {
  if (!cases?.length) return ''
  const lines = ['## 可复用经验（来自其他任务；仅作假设来源，须在本次验证）']
  for (const c of cases) lines.push(`- [${c.id}] (${c.outcome}) ${c.title} | 根因:${c.rootCause || '未记录'} | 对策:${c.solution} | 证据:${c.evidence}`)
  const text = lines.join('\n')
  return text.length <= budgetChars ? text : `${text.slice(0, Math.max(0, budgetChars - 20))}\n…[案例已截断]`
}

function attemptSignature(note) {
  return sha256(`${note.hypothesis ?? ''}\n${note.experiment ?? ''}\n${note.result ?? ''}`
    .toLowerCase()
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<ts>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|分钟|秒)\b/gi, '<duration>')
    .replace(/\b\d+\b/g, '#')
    .replace(/[\s`'"“”‘’]+/g, ''))
}

/**
 * Deterministic stagnation guard. It deliberately does not judge semantics:
 * it flags repeated identical structured experiments/results, contradictory
 * "success" claims without new evidence, and repeated failures. The correct
 * response is a new diagnosis/experiment or escalation, not another rewrite.
 */
export function analyzeProgress(graph, { maxAttempts = 8, repeatThreshold = 2 } = {}) {
  const goalId = graph.focusGoalId ?? Object.keys(graph.goals)[0] ?? null
  const notes = graph.notes.filter((n) => n.goalId === goalId || n.goalId === null)
  const attempts = notes.filter((n) => n.kind === 'attempt').slice(-maxAttempts)
  const failures = notes.filter((n) => n.kind === 'failure').slice(-maxAttempts)
  const seen = new Map()
  for (const a of attempts) {
    const sig = attemptSignature(a); const hit = seen.get(sig)
    if (hit) hit.count += 1; else seen.set(sig, { first: a.id, count: 1 })
  }
  const repeated = [...seen.entries()].filter(([, v]) => v.count >= repeatThreshold).map(([sig, v]) => ({ signature: sig.slice(0, 12), ids: attempts.filter((a) => attemptSignature(a) === sig).map((a) => a.id), count: v.count }))
  const open = notes.filter((n) => n.status === 'open').length
  const stagnated = repeated.length > 0 || failures.length >= repeatThreshold || (attempts.length >= repeatThreshold && open === 0)
  const strategies = []
  if (repeated.length > 0) strategies.push('同一假设/实验/结果已重复：停止原样重试，必须更换假设或实验设计')
  if (failures.length >= repeatThreshold && attempts.slice(-failures.length).length === 0) strategies.push('只有失败结论没有结构化实验记录：先提出可证伪假设并记录 attempt')
  if (open > 0) strategies.push('优先为未解决问题构造最小可验证实验，而不是扩写输出')
  if (stagnated) strategies.push('若新实验仍无区分力：切换到新会话/更强模型做可写入接管，或如实报告阻塞')
  if (!stagnated) strategies.push('保持当前路径；下一 attempt 必须产生可比较的新结果')
  return { goalId, attempts: attempts.length, failures: failures.length, openQuestions: open, repeatedAttempts: repeated, stagnated, strategies }
}

export function renderProgressAlert(analysis) {
  if (!analysis?.stagnated) return ''
  return '<progress_alert>检测到疑似停滞：' + JSON.stringify({ repeatedAttempts: analysis.repeatedAttempts, openQuestions: analysis.openQuestions }) + '。' + analysis.strategies.join('；') + '。这不是审查通过依据。</progress_alert>'
}

export function bindWorker(graph, { goalId, workerId, assignedBy = 'main' }, now = Date.now()) {
  const goal = getGoal(graph, goalId)
  assertId(workerId, 'workerId')
  if (goal.status === 'done' || goal.status === 'cancelled' || goal.status === 'superseded') throw new Error('不能为已完成/取消/替代的目标再绑定 worker')
  if (goal.workerId && goal.workerId !== workerId && graph.workers[goal.workerId]?.status === 'running') throw new Error(`目标已有运行中的 worker：${goal.workerId}`)
  if (graph.workers[workerId] && graph.workers[workerId].status === 'running' && graph.workers[workerId].goalId !== goalId) throw new Error(`worker ${workerId} 已绑定其他目标：${graph.workers[workerId].goalId}`)
  const record = graph.workers[workerId] ?? { workerId, goalId, status: 'running', artifacts: [], createdAt: now }
  record.assignedBy = assignedBy
  record.updatedAt = now
  graph.workers[workerId] = record
  goal.workerId = workerId
  goal.updatedAt = now
  graph.updatedAt = now
  return record
}

/** Self-contained worker brief: only the assigned goal subtree, inherited obligations and relevant notes/cases. */
export function buildWorkerBrief(graph, goalId, { budgetChars = 5000, cases = [], workerId } = {}) {
  const goal = getGoal(graph, goalId)
  const ids = subtreeIds(graph, goalId)
  const inherited = inheritedContext(graph, goalId)
  const lines = ['你是被分配子目标的执行 worker。只负责给定目标范围，不修改其他目标文件；不得冒充最终独立审查者。',
    `workerId=${workerId ?? goal.workerId ?? '未绑定'}`, `goalId=${goal.id}`, `目标：${goal.title}`]
  if (inherited.goals.length) lines.push('继承链：' + inherited.goals.map((g) => `${g.id}:${g.title}`).join(' → '))
  if (inherited.constraints.length) lines.push('必须继承的约束：\n' + inherited.constraints.map((x) => `- ${x}`).join('\n'))
  if (inherited.acceptance.length) lines.push('验收标准：\n' + inherited.acceptance.map((x) => `- ${x}`).join('\n'))
  const notes = graph.notes.filter((n) => n.goalId && ids.has(n.goalId) && (n.status === 'open' || n.kind === 'failure' || n.kind === 'decision' || n.kind === 'evidence')).slice(-20)
  if (notes.length) lines.push('与子目标相关的未解决问题/证据/失败记录：\n' + notes.map((n) => lineOfNote(n)).join('\n'))
  if (cases.length) lines.push(renderCases(cases, 1200))
  lines.push('回报必须包含：status=completed|failed|blocked；summary；artifacts=[独立文件绝对路径与哈希]；未关闭问题/失败实验必须如实报告。')
  const text = lines.join('\n')
  return text.length <= budgetChars ? text : `${text.slice(0, Math.max(0, budgetChars - 20))}\n…[worker任务包已截断]`
}

export function reportWorker(graph, { workerId, status, summary, artifacts = [] }, now = Date.now()) {
  const worker = graph.workers[workerId]
  if (!worker) throw new Error(`未绑定的 worker：${workerId}`)
  if (!['completed', 'failed', 'blocked'].includes(status)) throw new Error('worker status 必须是 completed|failed|blocked')
  const text = trimText(summary, 8000)
  if (!text) throw new Error('worker summary 不能为空')
  const paths = [...new Set((Array.isArray(artifacts) ? artifacts : []).map((x) => trimText(String(x), 1000)).filter(Boolean))]
  const norm = (p) => p.replace(/\\/g, '/').toLowerCase()
  const conflicts = []
  for (const other of Object.values(graph.workers)) {
    if (other.workerId === workerId || other.status === 'failed' || other.status === 'blocked') continue
    for (const mine of paths) for (const theirs of other.artifacts ?? []) if (norm(mine) === norm(theirs)) conflicts.push({ path: mine, otherWorker: other.workerId })
  }
  worker.status = status
  worker.summary = text
  worker.artifacts = paths
  worker.updatedAt = now
  worker.mergeState = conflicts.length ? 'conflict' : 'ready'
  worker.conflicts = conflicts
  recordNote(graph, { kind: 'evidence', text: `${workerId} 对目标 ${worker.goalId} 回报 ${status}：${text}`, goalId: worker.goalId, source: `worker:${workerId}@${now}`, tags: ['worker-report', status] }, now)
  graph.updatedAt = now
  return worker
}

/** Handoff brief for a fresh, writable successor model. It must not claim completion. */
export function buildTakeoverBrief(graph, goalId, { budgetChars = 9000 } = {}) {
  const goal = getGoal(graph, goalId)
  const chain = ancestorIds(graph, goalId).map((id) => graph.goals[id])
  const ids = subtreeIds(graph, goalId)
  const notes = graph.notes.filter((n) => n.goalId && ids.has(n.goalId)).slice(-35)
  const lines = [
    '你是停滞任务的受托接管者，拥有与主会话相同的文件读写工具权限，但必须遵守以下范围。',
    `goalId=${goal.id} title=${goal.title}`,
    '核心目标是真正解决问题，不是让审查文字通过。不得修改验收标准、测试或源清单来制造通过；除非有证据证明原标准错误并明确报告。',
    '继承链：' + chain.map((g) => `${g.id}:${g.title}`).join(' → '),
    '必须遵守的约束：\n' + [...new Set(chain.flatMap((g) => g.constraints ?? []))].map((x) => `- ${x}`).join('\n'),
    '验收标准：\n' + [...new Set(chain.flatMap((g) => g.acceptance ?? []))].map((x) => `- ${x}`).join('\n'),
    '已知记录（来自原执行者，必须用实际文件/命令核实；不要把推测当事实）：',
    ...notes.map((n) => lineOfNote(n)),
    '接手步骤：1) 先只读复现失败并给出证据；2) 明确根因假设；3) 做最小判别实验；4) 仅改必要文件；5) 运行原始检查；6) 回报：修改文件、命令、真实输出、未解决问题。',
    '严禁：只改措辞/注释伪装进展；编辑验收脚本/源清单规避失败；声称未运行的命令成功；直接宣布任务完成。单写者约束下只有你能修改文件；主会话将重新独立验收。',
  ]
  const text = lines.join('\n')
  return text.length <= budgetChars ? text : `${text.slice(0, Math.max(0, budgetChars - 24))}\n…[接管任务包已截断]`
}
