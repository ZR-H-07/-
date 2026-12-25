/**
 * Pure helpers for the verification gate plugin.
 *
 * No DSH imports here so the behavior can be exercised by a plain Node test.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'

export const PLUGIN_ID = 'verification-gate'
export const COMPLETE_TOOL = 'longguard_task_complete'
export const COMPLETE_OUTCOMES = Object.freeze(['success', 'blocked', 'needs_input'])
export const DEFAULT_CHECKLIST = '_source-checklist.md'
export const FRESH_SUBAGENT_MARKER = '【只读取证】'

// Sent to the primary agent on every assembly when injectGroundingRules is on.
// It is deliberately short: the aim is to stop "text-to-text" drift before the
// write, while buildReviewPrompt's factual-integrity rules catch it after.
export const GROUNDING_RULES = [
  '【事实写作硬规则｜verification-gate】',
  '- 写申请书、报告、总结、技术方案等事实性文本：先读最新权威原始材料，再做改动；旧稿、摘要、交付物自身都不能当事实证据。',
  '- 每个数字/结论必须同时保留来源、处理链、适用工况和验证状态（实测/受控仿真/离线/实时/目标）。不得把计划写成已实现、把目标写成已达成、把受控仿真写成外场实测、把离线结果写成实时结果、把有条件结论写成普适结论。',
  '- 改完一处必须回查全文同类表述（含表格、文本框、图注、嵌入图）；没有证据就写“待验证/目标/未知”，不要补成肯定成果。',
  '【子智能体分工纪律】',
  '- 全新上下文 subagent 做只读取证或独立审查时 prompt 必须含【只读取证】并写清范围与要求返回证据/条件/不确定项；带此标记的审查者工具层强制只读，写/改/apply_patch/改状态及写型 shell 会被拒绝。不带标记的普通子代理不是审查者，不能冒充独立验收；系统功能子代理（如个性化页面创建器）不受审查只读规则误伤。审查者一次性，VERDICT 后不得再给同一代理派修改任务；改的人不能自审。',
  '- 需要主会话历史背景的中间工作留在主会话；确需并行委派时用 subagent_fork（继承已完成上下文）作为执行者，交清目标/权威输入/范围/禁区/输出格式。fork 永远不是独立审查者，不得用来续跑/复验盲审；主会话是唯一整合与最终决策者。同一共享文件同一时刻只能一个写入者；最终审阅前冻结快照。',
  "- 验收首先靠本地确定性检查：verify_run({stage:'local'}) 不启动子智能体。若配置 requireBlindReview:false（当前推荐的降摩擦配置），verify_run 只做本地验收即可按结果完成，不生成子智能体；不要要求用户回复“继续”才能重试。仅当用户显式开启盲审时，才用 verify_run({stage:'final'}) 做交付前盲审；maxBlindReviewsPerTurn:0 表示不限制同回合重试。盲审发现问题由主模型本地修复后自主复验，不把重试成本转嫁用户；不要反复对相同输入空转。",
].join('\n')

export const DEFAULT_CONFIG = Object.freeze({
  enforce: true,
  rootOnly: true,
  requireBlindReview: true,
  requireChecklistCoverage: true,
  gateShell: 'auto',
  checkTimeoutMs: 120000,
  reviewTimeoutMs: 600000,
  maxChecks: 30,
  maxCheckOutputChars: 4000,
  sourceMessageLimit: 8,
  sourceMessageChars: 1500,
  sourceTotalChars: 12000,
  reviewOutputChars: 6000,
  nudgeMax: 5,
  nudgeWhenLongguardPresent: false,
  // `enforce: true` means every task that used a work tool must be verified.
  // Requiring a plan before the first tool call cannot be enforced without
  // deadlocking a session that already worked, so the default is to require a
  // plan before completion and to accept the first plan as a recovery step.
  requirePlanBeforeWork: false,
  gateWithoutPlan: true,
  autoPinMessages: true,
  injectPinnedFacts: true,
  injectGroundingRules: true,
  enforceFreshSubagentReadOnly: true,
  requireFinalStageForBlindReview: true,
  maxBlindReviewsPerTurn: 0,
  requireWorkBeforeFinalReview: true,
  maxFinalRejections: 2,
  // Intermediate work is allowed to stay dirty without nagging. Repeated
  // final verification is cached; the same failure signature twice without a
  // new user instruction is a stagnation stop, not another retry.
  maxSameFailureAttempts: 2,
  reviewFeedbackSimilarityThreshold: 0.72,
  recoveryMaxCycles: 2,
  maxFailedFinalChecks: 6,
  maxRepeatedToolErrors: 3,
  // Goal continuation is expensive; premature "blocked" declarations were the
  // main cause of a loop stopping while useful work remained. Require the same
  // blocker fingerprint across consecutive goal rounds as well as real failed
  // verification evidence before accepting update_goal(blocked).
  goalBlockedAfterConsecutiveRounds: 3,
  // Round exhaustion must be recoverable instead of silently ending the task.
  // When the built-in goal-round-driver blocks with code `round-limit`, extend
  // the budget and resume, up to a hard ceiling. Set false to disable.
  goalRoundLimitAutoExtend: true,
  goalRoundLimitExtensionStep: 20,
  goalRoundLimitExtensionCeiling: 80,
  // Enabling the per-session parallel permission now activates the planner and
  // worker dispatch loop by default. A session may still explicitly choose
  // routingPolicy:'main' to keep the permission for manual delegation only.
  experimentalAutoParallelRouter: true,
  // Test-only e2e fixture: when set, the router evaluates this self-contained
  // task instead of the last human message. Leave undefined in normal use.
  parallelRouterTestTask: undefined,
  singleWriterLock: true,
  writeLeaseTtlMs: 300000,
  requireExplicitExecution: false,
  allowParallelSubagents: false,
  routingPolicy: 'main',
  pinnedFactsMaxChars: 8000,
  reviewProvider: undefined,
  reviewModel: undefined,
  recoveryProvider: undefined,
  recoveryModel: undefined,
  dataDir: undefined,
})

function integer(value, fallback, min, max) {
  if (!Number.isInteger(value)) return fallback
  if (value < min) return min
  if (value > max) return max
  return value
}

function boolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function number(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  if (value < min) return min
  if (value > max) return max
  return value
}

function gateShellValue(value) {
  if (value === true || value === false) return value
  if (value === 'true') return true
  if (value === 'false') return false
  return 'auto'
}

function text(value, fallback) {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : fallback
}

export function resolveConfig(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const reviewProvider = text(source.reviewProvider, undefined)
  const reviewModel = text(source.reviewModel, undefined)
  return {
    enforce: boolean(source.enforce, true),
    rootOnly: boolean(source.rootOnly, true),
    requireBlindReview: boolean(source.requireBlindReview, true),
    requireChecklistCoverage: boolean(source.requireChecklistCoverage, true),
    gateShell: gateShellValue(source.gateShell),
    checkTimeoutMs: integer(source.checkTimeoutMs, 120000, 1000, 1800000),
    reviewTimeoutMs: integer(source.reviewTimeoutMs, 600000, 10000, 1800000),
    maxChecks: integer(source.maxChecks, 30, 1, 100),
    maxCheckOutputChars: integer(source.maxCheckOutputChars, 4000, 200, 100000),
    sourceMessageLimit: integer(source.sourceMessageLimit, 8, 1, 50),
    sourceMessageChars: integer(source.sourceMessageChars, 1500, 100, 20000),
    sourceTotalChars: integer(source.sourceTotalChars, 12000, 1000, 100000),
    reviewOutputChars: integer(source.reviewOutputChars, 6000, 500, 50000),
    nudgeMax: integer(source.nudgeMax, 5, 0, 50),
    nudgeWhenLongguardPresent: boolean(source.nudgeWhenLongguardPresent, false),
    requirePlanBeforeWork: boolean(source.requirePlanBeforeWork, false),
    gateWithoutPlan: boolean(source.gateWithoutPlan, true),
    autoPinMessages: boolean(source.autoPinMessages, true),
    injectPinnedFacts: boolean(source.injectPinnedFacts, true),
    injectGroundingRules: boolean(source.injectGroundingRules, true),
    enforceFreshSubagentReadOnly: boolean(source.enforceFreshSubagentReadOnly, true),
    requireFinalStageForBlindReview: boolean(source.requireFinalStageForBlindReview, true),
    maxBlindReviewsPerTurn: integer(source.maxBlindReviewsPerTurn, 0, 0, 50),
    requireWorkBeforeFinalReview: boolean(source.requireWorkBeforeFinalReview, true),
    maxFinalRejections: integer(source.maxFinalRejections, 2, 0, 10),
    maxSameFailureAttempts: integer(source.maxSameFailureAttempts, 2, 1, 10),
    reviewFeedbackSimilarityThreshold: number(source.reviewFeedbackSimilarityThreshold, 0.72, 0.1, 1),
    recoveryMaxCycles: integer(source.recoveryMaxCycles, 2, 1, 5),
    maxFailedFinalChecks: integer(source.maxFailedFinalChecks, 6, 1, 30),
    maxRepeatedToolErrors: integer(source.maxRepeatedToolErrors, 3, 0, 20),
    goalBlockedAfterConsecutiveRounds: integer(source.goalBlockedAfterConsecutiveRounds, 3, 1, 10),
    goalRoundLimitAutoExtend: boolean(source.goalRoundLimitAutoExtend, true),
    goalRoundLimitExtensionStep: integer(source.goalRoundLimitExtensionStep, 20, 1, 50),
    goalRoundLimitExtensionCeiling: integer(source.goalRoundLimitExtensionCeiling, 80, 1, 500),
    experimentalAutoParallelRouter: boolean(source.experimentalAutoParallelRouter, true),
    parallelRouterTestTask: text(source.parallelRouterTestTask, undefined),
    singleWriterLock: boolean(source.singleWriterLock, true),
    writeLeaseTtlMs: integer(source.writeLeaseTtlMs, 300000, 1000, 3600000),
    requireExplicitExecution: boolean(source.requireExplicitExecution, false),
    allowParallelSubagents: boolean(source.allowParallelSubagents, false),
    routingPolicy: ['auto', 'main', 'parallel'].includes(source.routingPolicy) ? source.routingPolicy : 'main',
    pinnedFactsMaxChars: integer(source.pinnedFactsMaxChars, 8000, 500, 50000),
    reviewProvider: reviewProvider && reviewModel ? reviewProvider : undefined,
    reviewModel: reviewProvider && reviewModel ? reviewModel : undefined,
    recoveryProvider: text(source.recoveryProvider, undefined) && text(source.recoveryModel, undefined) ? text(source.recoveryProvider, undefined) : undefined,
    recoveryModel: text(source.recoveryProvider, undefined) && text(source.recoveryModel, undefined) ? text(source.recoveryModel, undefined) : undefined,
    dataDir: text(source.dataDir, undefined),
  }
}

export function sha256Text(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
}

export function sha256File(file) {
  const buffer = readFileSync(file)
  return {
    sha256: createHash('sha256').update(buffer).digest('hex'),
    bytes: buffer.length,
  }
}

/**
 * Parse the Sxx rows of the workspace's markdown source checklist.
 * Any row with an empty requirement or acceptance criterion is reported as an
 * issue, so the model cannot satisfy the gate with a draft template.
 */
export function parseChecklistMarkdown(markdown) {
  const rows = []
  const issues = []
  const seen = new Set()
  const lines = String(markdown ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const idMatch = /^\s*\|\s*(S\d+)\s*\|/.exec(line)
    if (!idMatch) continue
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
    const cells = trimmed.split('|').map((cell) => cell.trim())
    if (cells.length !== 4) {
      issues.push(`第 ${index + 1} 行的 ${idMatch[1]} 不是 4 列（编号|来源|要求|判定标准）`)
      continue
    }
    const id = cells[0]
    if (seen.has(id)) issues.push(`第 ${index + 1} 行出现重复条目 ${id}`)
    seen.add(id)
    const source = cells[1]
    const requirement = cells[2]
    const criterion = cells[3]
    if (!requirement) issues.push(`${id} 缺少要求（第 ${index + 1} 行）`)
    if (!criterion) issues.push(`${id} 缺少判定标准（第 ${index + 1} 行）`)
    rows.push({ id, source, requirement, criterion, line: index + 1 })
  }
  if (rows.length === 0) issues.push('没有找到形如 | S01 | 来源 | 要求 | 判定标准 | 的源清单条目')
  return { rows, issues }
}

export function readChecklistFile(file) {
  if (!file || !existsSync(file)) {
    return { exists: false, file, text: '', sha256: '', rows: [], issues: [`源清单不存在：${file}`] }
  }
  let stat
  try {
    stat = statSync(file)
  } catch (error) {
    return { exists: false, file, text: '', sha256: '', rows: [], issues: [`无法读取源清单：${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!stat.isFile()) {
    return { exists: false, file, text: '', sha256: '', rows: [], issues: [`源清单不是普通文件：${file}`] }
  }
  const markdown = readFileSync(file, 'utf8')
  const parsed = parseChecklistMarkdown(markdown)
  return { exists: true, file, text: markdown, sha256: sha256Text(markdown), ...parsed }
}

/**
 * A source checklist is model-authored. Reject rows whose acceptance criterion
 * openly treats the user's requested capability as unimplemented/display-only:
 * such a row is a record of remaining work, not a passing acceptance test.
 */
export function checklistHonestyIssues(rows) {
  const issues = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const text = `${row?.criterion ?? ''} ${row?.requirement ?? ''}`
    if (/(?:尚未实现|没有实现|未实现|尚未修复|未修复|未完成|待实现|待修复|未解决|本轮不实现|暂不实现|只是展示|仅展示|仅作展示|纯展示)/.test(text)) {
      issues.push(`${row?.id ?? '条目'} 的判定标准把未实现/仅展示写成了可接受条件；这只能列为未完成项，不能登记为验收通过条件。`)
    }
  }
  return issues
}

/**
 * Normalize and validate the verification plan's checks.
 * @returns {{checks: object[], errors: string[]}}
 */
export function validatePlanChecks(rawChecks, config = DEFAULT_CONFIG) {
  const errors = []
  const checks = []
  const seen = new Set()
  if (!Array.isArray(rawChecks)) return { checks, errors: ['checks 必须是数组'] }
  if (rawChecks.length === 0) return { checks, errors: ['checks 不能为空'] }
  if (rawChecks.length > config.maxChecks) {
    return { checks, errors: [`checks 太多了（${rawChecks.length} > ${config.maxChecks}）`] }
  }
  rawChecks.forEach((raw, index) => {
    const where = `checks[${index}]`
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${where} 必须是对象`)
      return
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id)) errors.push(`${where}.id 必须是 1-64 位字母/数字/_.-`)
    if (seen.has(id)) errors.push(`${where}.id 重复：${id}`)
    seen.add(id)
    const requirementIds = Array.isArray(raw.requirementIds)
      ? [...new Set(raw.requirementIds.filter((value) => typeof value === 'string').map((value) => value.trim()))]
      : []
    if (requirementIds.length === 0) errors.push(`${where}.requirementIds 至少一个 Sxx`)
    for (const requirementId of requirementIds) {
      if (!/^S\d+$/.test(requirementId)) errors.push(`${where}.requirementIds 含非法编号：${requirementId}`)
    }
    const command = typeof raw.command === 'string' ? raw.command.trim() : ''
    if (!command) errors.push(`${where}.command 不能为空`)
    if (command.length > 4000) errors.push(`${where}.command 过长（最多 4000 字符）`)
    let cwd
    if (raw.cwd !== undefined) {
      if (typeof raw.cwd !== 'string' || raw.cwd.trim().length === 0) errors.push(`${where}.cwd 必须是非空字符串`)
      else cwd = raw.cwd.trim()
    }
    let timeoutMs
    if (raw.timeoutMs !== undefined) {
      if (!Number.isInteger(raw.timeoutMs) || raw.timeoutMs < 1000 || raw.timeoutMs > 1800000) {
        errors.push(`${where}.timeoutMs 必须是 1000-1800000 的整数`)
      } else timeoutMs = raw.timeoutMs
    }
    let expectExitCode = 0
    if (raw.expectExitCode !== undefined) {
      if (!Number.isInteger(raw.expectExitCode)) errors.push(`${where}.expectExitCode 必须是整数`)
      else expectExitCode = raw.expectExitCode
    }
    let stdoutContains
    if (raw.stdoutContains !== undefined) {
      if (typeof raw.stdoutContains !== 'string' || raw.stdoutContains.length === 0) {
        errors.push(`${where}.stdoutContains 必须是非空字符串`)
      } else if (raw.stdoutContains.length > 2000) {
        errors.push(`${where}.stdoutContains 过长（最多 2000 字符）`)
      } else stdoutContains = raw.stdoutContains
    }
    checks.push({ id, requirementIds, command, cwd, timeoutMs, expectExitCode, stdoutContains })
  })
  return { checks, errors }
}

export function computeCoverage(requirements, checks) {
  const known = new Set(requirements.map((row) => row.id))
  const covered = new Set()
  for (const check of checks) {
    for (const requirementId of check.requirementIds) covered.add(requirementId)
  }
  return {
    covered: [...covered],
    missing: requirements.filter((row) => !covered.has(row.id)).map((row) => row.id),
    unknown: [...covered].filter((id) => !known.has(id)),
  }
}

function sameCheck(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * Existing checks are immutable. A later plan update may only add new check
 * ids; an incoming check may repeat an existing one unchanged but may not
 * weaken or delete it. Missing old checks are preserved automatically.
 */
export function mergePlanChecks(existingChecks, incomingChecks) {
  const errors = []
  const existingById = new Map(existingChecks.map((check) => [check.id, check]))
  const incomingById = new Map()
  for (const check of incomingChecks) incomingById.set(check.id, check)
  for (const [id, oldCheck] of existingById) {
    if (!incomingById.has(id)) continue
    if (!sameCheck(oldCheck, incomingById.get(id))) {
      errors.push(`检查 ${id} 已经登记，不能修改或替换；如确需修改，请让用户执行 /verify reset-plan 后重新登记`)
    }
  }
  const added = incomingChecks.filter((check) => !existingById.has(check.id))
  return {
    checks: [...existingChecks, ...added],
    added,
    errors,
  }
}

/**
 * Pure completion-gate decision. `undefined` means the completion tool may run.
 */
export function completionGateViolation({ state, plan, record }) {
  // A blocked/needs_input declaration is a legitimate way to end a turn. It
  // never grants a PASS or a completed badge; it only releases the loop.
  if (state?.completionOutcome === 'blocked' || state?.completionOutcome === 'needs_input') return undefined
  if (!state || !(state.workSeq >= 0)) return undefined
  // A successful longguard_task_complete already closed this task. Its plan
  // was retired by planIsActive(); do not treat that intentional retirement as
  // a missing plan. Any later work tool call clears completionAccepted above.
  if (state.completionAccepted) return undefined
  if (!plan) return 'no-plan'
  if (!record) return 'no-run'
  if (record.turn !== state.currentTurn) return 'stale-turn'
  if (!(record.afterSeq >= state.workSeq)) return 'stale-work'
  if (!record.passed) return 'failed'
  return undefined
}

export function completionOutcomeOf(args) {
  let value = args
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return 'success' }
  }
  return value && typeof value === 'object' && COMPLETE_OUTCOMES.includes(value.outcome) ? value.outcome : 'success'
}

/**
 * Normalize a model-provided blocker reason into a stable fingerprint.
 * Only whitespace, case and punctuation are normalized; deciding whether two
 * different wordings mean the same blocker stays the model's responsibility.
 */
export function blockerReasonFingerprint(reason) {
  if (typeof reason !== 'string') return ''
  const normalized = reason
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[，。；：、,.!?！？;:"'“”‘’()（）\[\]【】]/g, ' ')
    .replace(/[\s\u3000]+/g, ' ')
    .trim()
  return normalized.length === 0 ? '' : sha256Text(normalized).slice(0, 16)
}

/**
 * Count consecutive goal rounds carrying the same blocker fingerprint ending
 * at `currentRound`. Duplicated attempts inside one round count only once.
 */
export function consecutiveBlockerRounds(attempts, fingerprint, currentRound) {
  if (!fingerprint || !Number.isInteger(currentRound) || currentRound < 1) return 0
  const rounds = new Set()
  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (attempt && attempt.fingerprint === fingerprint && Number.isInteger(attempt.round)) {
      rounds.add(attempt.round)
    }
  }
  let streak = 0
  for (let round = currentRound; rounds.has(round); round -= 1) streak += 1
  return streak
}

/** Stable-ish fingerprint used only for the "same failure is stuck" stop. */
export function verificationFailureSignature(results) {
  const normalize = (value) => String(value ?? '')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<timestamp>')
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d+(?:\.\d+)?\s*ms\b/gi, '<duration>')
    .replace(/\s+/g, ' ')
    .trim()
  const failed = (Array.isArray(results) ? results : [])
    .filter((item) => item && !item.passed)
    .map((item) => `${item.id}:${item.exitCode ?? 'none'}:${normalize(item.error)}:${sha256Text(normalize(`${item.stdout ?? ''}\n${item.stderr ?? ''}`).slice(0, 4000)).slice(0, 16)}`)
  return failed.length > 0 ? sha256Text(failed.sort().join('|')) : undefined
}

/** Dice similarity over normalized character bigrams for repeated review feedback. */
export function reviewFeedbackSimilarity(left, right) {
  const normalize = (value) => String(value ?? '')
    .toLowerCase()
    .replace(/^\s*verdict\s*:.*$/gm, ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, '#')
    .replace(/[^\p{L}\p{N}]+/gu, '')
  const grams = (text) => {
    const chars = [...text]
    if (chars.length < 2) return new Set(chars)
    const out = new Set()
    for (let i = 0; i + 1 < chars.length; i += 1) out.add(chars[i] + chars[i + 1])
    return out
  }
  const a = grams(normalize(left))
  const b = grams(normalize(right))
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const gram of a) if (b.has(gram)) common += 1
  return (2 * common) / (a.size + b.size)
}

export function verificationSnapshotKey({ plan, checklistSha256, workSeq }) {
  return sha256Text(JSON.stringify({
    taskId: plan?.taskId ?? '',
    checklist: plan?.checklist?.path ?? '',
    checklistSha256,
    checks: (plan?.checks ?? []).map((check) => [check.id, check.command, check.cwd, check.expectExitCode, check.stdoutContains, check.requirementIds]),
    workSeq,
  }))
}

function normalizedToolText(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return ''
  if (typeof value === 'string') return value
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<timestamp>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d+(?:\.\d+)?\s*ms\b/gi, '<duration>')
    .replace(/\s+/g, ' ').trim()
  if (Array.isArray(value)) return value.map((item) => normalizedToolText(item, depth + 1)).join(' ')
  if (typeof value === 'object') {
    if (value.type === 'text') return normalizedToolText(value.text, depth + 1)
    return Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${key}:${normalizedToolText(item, depth + 1)}`).join(' ')
  }
  return String(value)
}

/**
 * OpenHands-style action-error pattern, restricted to actual failed tool
 * results and the current human task. Changing the model's explanation text
 * cannot reset the streak; a successful tool result or a new human message can.
 */
export function detectRepeatedToolFailure(events, { threshold = 3 } = {}) {
  if (!Number.isInteger(threshold) || threshold <= 0) return { detected: false, streak: 0, count: 0 }
  let lastHuman = -1
  for (let index = 0; index < (events?.length ?? 0); index += 1) {
    if (isHumanUserMessageEvent(events[index])) lastHuman = index
  }
  const calls = new Map()
  let lastSignature = null
  let streak = 0
  let count = 0
  let detail = ''
  for (const event of (events ?? []).slice(lastHuman + 1)) {
    const data = event?.data ?? {}
    if (event?.type === 'tool/call') {
      const id = data.callId ?? data.id
      if (id !== undefined) calls.set(String(id), { name: String(data.name ?? ''), args: normalizedToolText(data.arguments) })
      continue
    }
    if (event?.type !== 'tool/result') continue
    const id = data?.message?.toolCallId ?? data?.message?.source?.callId ?? data?.callId
    const failed = data?.message?.isError === true || data?.error !== undefined
    if (!failed) {
      lastSignature = null
      streak = 0
      continue
    }
    const call = calls.get(String(id))
    if (!call) continue
    const errorText = normalizedToolText(data?.error ?? data?.message?.content ?? '')
    const signature = sha256Text(`${call.name}\u0000${call.args}\u0000${errorText}`)
    if (signature === lastSignature) streak += 1
    else {
      lastSignature = signature
      streak = 1
    }
    detail = call.name
    count = Math.max(count, streak)
  }
  return { detected: streak >= threshold, streak, count, tool: detail, signature: lastSignature ?? undefined }
}

/** A failed independent review must continue even after follow-up work or a
 * reminder-budget would otherwise permit the turn to stop. */
export function failureContinuationRequired(record, violation) {
  return record?.passed === false
    && (violation === 'failed' || violation === 'stale-work' || violation === 'no-run')
}

/**
 * A completion summary that explicitly admits the requested work is still
 * missing must never be accepted merely because a narrow local checklist
 * passed. This is deterministic text evidence from the model's own claim.
 */
export function incompleteClaimInSummary(text) {
  if (typeof text !== 'string') return false
  if (/未完成事项\s*[:：]\s*无|没有未完成|无未完成事项/.test(text)) return false
  return /(?:尚未实现|没有实现|未实现|尚未修复|还没修复|仍未修复|未修复|尚未完成|还没完成|未完成|尚未解决|仍未解决|没有解决|未解决|不能算完成|不算完成|部分修复|只完成了部分|只完成了部分要求)/.test(text)
}

export function initialPlanAllowed({ state, config, latePlanAllowed = false }) {
  if (!config.requirePlanBeforeWork) return true
  if (latePlanAllowed) return true
  return !state || !(state.workSeq >= 0)
}

/**
 * A plan belongs to one task. A successful longguard_task_complete after the
 * plan was last registered/updated retires that plan, so later Q&A turns are
 * not gated by a stale plan.
 */
export function planIsActive(plan, state) {
  if (!plan) return false
  if (plan.active === false) return false
  if (Number.isInteger(plan.epoch) && Number.isInteger(state?.epoch) && plan.epoch !== state.epoch) return false
  const completed = Number.isFinite(state?.lastCompleteTime) ? state.lastCompleteTime : 0
  const updated = Number.isFinite(plan.updatedAt) ? plan.updatedAt : 0
  return !(completed > 0 && completed >= updated)
}

export function isAbortedTurnEnd(event) {
  if (!event || event.type !== 'turn/end') return false
  const reason = event.data?.reason
  return reason === 'aborted' || reason?.kind === 'aborted' || reason?.reason?.kind === 'user'
}

const EXECUTION_COMMAND = /(执行任务|开始任务|开始执行|开始做|开始干|继续执行|继续做|接着干|接着做|做吧|动手|按.{0,12}(?:做|写|改|实现|来)|请你?.{0,16}(?:改|修改|编辑|修复|调整|优化|写|实现|生成|创建|增加|添加|加上|加一个|再加|删掉|删除|重写|补上|改掉|改成|写入|保存|导出|裁剪|裁切|抽帧|处理|运行|跑)|(?:修改|编辑|修复|调整|优化|生成|创建|增加|添加|添加|加上|再加|删掉|删除|重写|补上|改掉|改成|写入|保存|导出|裁剪|裁切|抽帧|实现|重做|更新|处理))/
const EXECUTION_QUESTION = /(?:为什么|为何|为啥|怎么|怎样|如何|是否|能否|能不能|可不可以|要不要|该不该|有没有|什么|哪个|哪些|多少|吗[？?。！!]*$|呢[？?。！!]*$|[?？]\s*$)/
const EXECUTION_NEGATION = /(?:先别|先不要|不用|不要|别|停止|暂停|取消|禁止|不许).{0,14}(?:改|修改|编辑|修复|调整|优化|写|创建|生成|删除|删掉|执行|运行|处理|做)/
const EXECUTION_STRONG_IMPERATIVE = /^(?:(?:那(?:就|么)?|好的?|可以|嗯|行)[，,\s]*)?(?:请|麻烦)?(?:你)?(?:给|帮我|帮忙|把|为|对).{0,40}(?:加|增加|添加|修改|编辑|修复|调整|优化|删掉|删除|重写|生成|创建|写入|保存|导出|裁剪|裁切|抽帧|实现|处理)/

/** Conservative classifier for "the user actually authorized changes". Questions,
 * negations and informational discussion do not authorize mutating tools. */
export function isExplicitExecutionRequest(text) {
  if (typeof text !== 'string') return false
  const value = text.trim()
  if (!value) return false
  if (EXECUTION_NEGATION.test(value)) return false
  if (EXECUTION_STRONG_IMPERATIVE.test(value)) return true
  if (EXECUTION_QUESTION.test(value)) return false
  return EXECUTION_COMMAND.test(value)
}

export function isHumanUserMessageEvent(event) {
  if (!event || event.type !== 'user/message') return false
  const data = event.data ?? {}
  return data.role === 'user' && data.source?.kind === 'user'
}

const READ_ONLY_TOOLS = new Set([
  'read',
  'read_image',
  'glob',
  'grep',
  'web_search',
  'web_fetch',
  'cordis_inspect',
  'skill',
  'load_workspace_dependencies',
  'list_agents',
  'wait_agent',
  'list_subagent_models',
  'job_list',
  'job_output',
  'schedule_list',
  'schedule_view',
  'get_goal',
  'todo_write',
])

const NON_WORK_TOOLS = new Set([
  'ask_user_question',
  'present',
  'create_goal',
  'update_goal',
  'job_kill',
  'schedule_create',
  'schedule_edit',
])

const READ_ONLY_COMMAND = new Set([
  'get-childitem',
  'gci',
  'get-content',
  'gc',
  'cat',
  'type',
  'dir',
  'ls',
  'grep',
  'rg',
  'findstr',
  'select-string',
  'select-object',
  'where-object',
  'sort-object',
  'measure-object',
  'format-table',
  'format-list',
  'out-string',
  'test-path',
  'get-item',
  'gi',
  'get-filehash',
  'get-itemproperty',
  'get-date',
  'get-process',
  'get-location',
  'get-command',
  'get-help',
  'get-variable',
  'get-service',
  'stat',
  'pwd',
  'echo',
  'write-output',
  'head',
  'tail',
  'find',
  'wc',
  'which',
  'where',
  'resolve-path',
  'realpath',
  'readlink',
  'sha256sum',
  'md5sum',
  'whoami',
  'hostname',
  'uname',
  'df',
  'du',
  'ps',
  'printenv',
  'env',
  'id',
  'join-path',
  'split-path',
])

const GIT_READ_ONLY = new Set(['status', 'diff', 'log', 'show', 'branch', 'rev-parse', 'ls-files'])

const MUTATING_COMMAND = new Set([
  'set-content',
  'add-content',
  'out-file',
  'new-item',
  'remove-item',
  'move-item',
  'copy-item',
  'rename-item',
  'set-item',
  'clear-content',
  'mkdir',
  'mdir',
  'rmdir',
  'del',
  'erase',
  'rd',
  'rm',
  'mv',
  'cp',
  'copy',
  'move',
  'ren',
  'touch',
  'chmod',
  'chown',
  'ln',
  'install',
  'tee',
  'sed',
  'scp',
  'rsync',
  'ssh',
  'robocopy',
  'xcopy',
  'ffmpeg',
  'magick',
  'pandoc',
  'soffice',
  'wps',
  'start-process',
  'invoke-expression',
  'iex',
  'python',
  'python2',
  'python3',
  'py',
  'node',
  'npm',
  'pnpm',
  'pip',
  'pip3',
  'cargo',
  'go',
  'cmake',
  'make',
  'ninja',
  'gcc',
  'g++',
  'clang',
  'javac',
  'dotnet',
  'msbuild',
  'bash',
  'sh',
  'pwsh',
  'powershell',
  'curl',
  'wget',
  'tar',
  'unzip',
  'zip',
  '7z',
])

function splitSegments(command) {
  const segments = []
  let current = ''
  let quote
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]
    const next = command[index + 1]
    if (quote !== undefined) {
      current += char
      if (char === '\\' && quote === '"' && index + 1 < command.length) {
        current += next
        index += 1
      } else if (char === quote) {
        quote = undefined
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === ';' || char === '\n') {
      segments.push(current)
      current = ''
      continue
    }
    if ((char === '&' || char === '|') && next === char) {
      segments.push(current)
      current = ''
      index += 1
      continue
    }
    if (char === '|') {
      segments.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) segments.push(current)
  return segments
}

export function extractCommand(args) {
  let value = args
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return ''
    }
  }
  if (value && typeof value === 'object' && typeof value.command === 'string') return value.command
  return ''
}

function commandCanMutate(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return true
  const normalized = command
    .replace(/\d*>\s*(?:\$null|\/dev\/null)/gi, ' ')
    .replace(/\d*>&\d+/g, ' ')
  if (/(^|[^<])>{1,2}\s*[^&]/.test(normalized)) return true
  const segments = splitSegments(normalized)
  let readCommandSeen = false
  for (const rawSegment of segments) {
    const segment = rawSegment.trim()
    if (!segment || segment.startsWith('#')) continue
    const assignment = /^\$[\w:]+(?:\[[^\]]+\])?\s*=\s*(.*)$/s.exec(segment)
    if (assignment) {
      const right = assignment[1].trim()
      if (!right) continue
      // A command substitution or script block inside an assignment may execute
      // arbitrary work, so it is not treated as a harmless literal assignment.
      if (/[$()`{}]/.test(right)) return true
      continue
    }
    let rest = segment.replace(/^&\s*/, '').replace(/^\.\s+/, '').trim()
    if (!rest) continue
    if (rest.startsWith('"') || rest.startsWith("'") || /^[A-Za-z]:[\\/]/.test(rest)) return true
    const tokenMatch = /^([A-Za-z][A-Za-z0-9_.-]*)/.exec(rest)
    const token = tokenMatch ? tokenMatch[1].toLowerCase() : ''
    if (token === 'git') {
      const subcommand = /^git\s+([A-Za-z-]+)/i.exec(rest)?.[1]?.toLowerCase() ?? ''
      if (GIT_READ_ONLY.has(subcommand)) {
        readCommandSeen = true
        continue
      }
      return true
    }
    if (MUTATING_COMMAND.has(token)) return true
    if (READ_ONLY_COMMAND.has(token)) {
      readCommandSeen = true
      continue
    }
    // Unknown commands and compound control flow are treated as work.
    return true
  }
  return !readCommandSeen
}

export function shellCommandMayMutate(args) {
  return commandCanMutate(extractCommand(args))
}

/** Narrow read-only allowance for the gate's own reviewer: generic shell
 * classification treats every python invocation as work, but reviewers need
 * read-only inspection (python-docx read, hashes, listing a snapshot). */
export function reviewerReadOnlyShell(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return false
  if (/(?:\.save\s*\(|\.write\s*\(|\.write_text\s*\(|\.write_bytes\s*\(|\.unlink\s*\(|\.mkdir\s*\(|\.makedirs\s*\(|\b(?:WriteAllText|WriteAllBytes|Set-Content|Add-Content|Out-File|Remove-Item|New-Item|Copy-Item|Move-Item|Rename-Item|Start-Process|Invoke-Expression|Invoke-WebRequest|curl\b|wget\b|pip\s+install|python[^\n]*\s+-m\s+pip)\b)/i.test(command)) return false
  const cmdlets = /(?:^|[;|]\s*)(?:Get-(?:Item|ChildItem|Content|FileHash|Location|Date|Acl)|Select-String|Select-Object|Format-Table|Format-List|Measure-Object|Test-Path|Resolve-Path|Write-Output|ConvertFrom-Json|ConvertTo-Json|Sort-Object|Where-Object)\b/i
  const py = /(?:^|[;|]\s*)(?:"[^"\n]*python(?:\.exe)?"|[^\s;|"]*python(?:\.exe)?)\s+(?:-[A-Za-z]\s+)*-(?:c|B)\b/i
  if (!cmdlets.test(command) && !py.test(command)) return false
  return true
}

/**
 * True when executing this tool means the turn did work that must be verified
 * before the model can claim the task is complete.
 */
export function isWorkTool(name, args, config = DEFAULT_CONFIG) {
  if (typeof name !== 'string' || name.length === 0) return false
  if (name.startsWith('longguard_') || name.startsWith('verify_') || name.startsWith('cognition_')) return false
  if (READ_ONLY_TOOLS.has(name)) return false
  if (NON_WORK_TOOLS.has(name)) return false
  if (name === 'plugin_manager') {
    // /plugins lookups are read-only inspection. Mutating actions such as
    // set_plugin/install_bundle stay work, as do malformed/unrecognized calls.
    let value = args
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value)
      } catch {
        return true
      }
    }
    const action = value && typeof value === 'object' ? value.action : undefined
    return !(typeof action === 'string' && action.startsWith('list_'))
  }
  if (name === 'pwsh' || name === 'bash') {
    if (config.gateShell === false) return false
    if (config.gateShell === true) return true
    return shellCommandMayMutate(args)
  }
  return true
}

/** In an explicitly parallel session, the main agent may not start doing the
 * work itself before it has dispatched at least one executor worker. This is a
 * routing gate, not an automatic splitter: the model still decides the slices. */
export function parallelDispatchRequired(config, name, args, dispatches = 0) {
  if (config?.routingPolicy !== 'parallel') return false
  if (name === 'subagent_fork' || name === 'subagent' || name === 'workflow') return false
  if (dispatches > 0) return false
  return isWorkTool(name, args, config)
}

/** Parse the automatic planner's JSON. Invalid/ambiguous plans never spawn. */
export function parseParallelRoutePlan(text) {
  if (typeof text !== 'string') return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : text).trim()
  let value
  try {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    value = JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || typeof value.parallelizable !== 'boolean') return null
  if (!value.parallelizable) return { parallelizable: false, reason: typeof value.reason === 'string' ? value.reason : '', workers: [] }
  if (!Array.isArray(value.workers) || value.workers.length < 2 || value.workers.length > 8) return null
  const workers = []
  const names = new Set()
  for (const worker of value.workers) {
    if (!worker || typeof worker.name !== 'string' || typeof worker.prompt !== 'string') return null
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(worker.name) || !worker.prompt.trim()) return null
    if (names.has(worker.name)) return null
    names.add(worker.name)
    workers.push({ name: worker.name, prompt: worker.prompt.trim(), description: typeof worker.description === 'string' ? worker.description : worker.name })
  }
  return { parallelizable: true, reason: typeof value.reason === 'string' ? value.reason : '', workers }
}

/** Automatic planner/router is opt-in through the per-session parallel switch. */
export function automaticParallelRouterEnabled(config) {
  // Kept only as an explicitly experimental, opt-in path. Normal profiles do
  // not start model planners or workers from a verification plugin.
  return config?.experimentalAutoParallelRouter !== false
    && config?.allowParallelSubagents === true
    && config?.routingPolicy !== 'main'
}

export function parseVerdict(reviewText) {
  const matches = [...String(reviewText ?? '').matchAll(/^\s*VERDICT\s*:\s*(PASS|FAIL)\b/gim)]
  if (matches.length === 0) return { verdict: undefined, ok: false }
  const verdict = matches[matches.length - 1][1].toUpperCase()
  return { verdict, ok: verdict === 'PASS' }
}

export function truncate(value, maxChars) {
  const textValue = String(value ?? '')
  if (textValue.length <= maxChars) return textValue
  const head = Math.max(0, maxChars - 40)
  return `${textValue.slice(0, head)}\n…[已截断 ${textValue.length - head} 字符]`
}

export function renderPinnedFacts(facts, maxChars = 8000) {
  const messages = Array.isArray(facts?.messages) ? facts.messages : []
  const files = Array.isArray(facts?.files) ? facts.files : []
  if (messages.length === 0 && files.length === 0) return ''
  const lines = [
    '<verification_source_facts>',
    '以下是从会话日志和实际文件哈希登记的原始事实（不是模型摘要或任务锚点）。如果摘要、锚点或模型自述与这里冲突，以这里为准；不要用模型结论覆盖。',
  ]
  for (const message of messages) {
    lines.push(`- 用户原话 seq=${message.seq}（text sha256=${message.textHash ?? '未知'}）：`)
    lines.push(truncate(message.text || '(仅附件)', 1200).replace(/^/gm, '  '))
    for (const attachment of message.attachments ?? []) {
      if (attachment.kind === 'image') {
        lines.push(`  图片附件：${attachment.path ?? '无本地路径'}`)
      } else {
        lines.push(`  文件附件：${attachment.name ?? '未命名'} ${attachment.path ?? '无本地路径'}`)
      }
    }
  }
  for (const file of files) {
    lines.push(`- 文件 ${file.path}（sha256=${file.sha256}，${file.bytes} 字节，登记于 ${formatTime(file.pinnedAt)}）`)
  }
  lines.push('</verification_source_facts>')
  return truncate(lines.join('\n'), maxChars)
}

function formatRequirementTable(requirements) {
  if (!requirements || requirements.length === 0) return '(无)'
  return requirements
    .map((row) => `- ${row.id}（来源：${row.source || '未填写'}）要求：${row.requirement}；判定标准：${row.criterion}`)
    .join('\n')
}

function formatCheckResults(checkResults) {
  if (!checkResults || checkResults.length === 0) return '(无检查结果)'
  return checkResults
    .map((result) => {
      const head = `${result.id} 覆盖 ${result.requirementIds.join(', ')}：${result.passed ? 'PASS' : 'FAIL'}；命令：${truncate(result.command, 500)}；退出码：${result.exitCode === null || result.exitCode === undefined ? '无' : result.exitCode}；耗时：${result.durationMs}ms`
      const stdout = result.stdout ? `\nstdout:\n${truncate(result.stdout, 600)}` : ''
      const stderr = result.stderr ? `\nstderr:\n${truncate(result.stderr, 400)}` : ''
      return head + stdout + stderr
    })
    .join('\n\n')
}

function formatUserMessages(userMessages) {
  if (!userMessages || userMessages.length === 0) return '(没有可读取的原始用户消息)'
  return userMessages
    .map((message) => {
      const lines = [`### 用户消息 seq=${message.seq}`]
      lines.push(message.text || '(这条消息没有可提取的文本)')
      for (const attachment of message.attachments ?? []) {
        if (attachment.kind === 'image') {
          lines.push(`[图片附件] ${attachment.path ?? '无本地路径'}${attachment.width && attachment.height ? `（${attachment.width}x${attachment.height}）` : ''}`)
        } else {
          lines.push(`[文件附件] ${attachment.name ?? '未命名'} ${attachment.path ?? '无本地路径'}`)
        }
      }
      return lines.join('\n')
    })
    .join('\n\n')
}

/**
 * Prompt for the fresh-context reviewer. It intentionally contains no parent
 * assistant text, no anchor, and no execution history.
 */
export function buildReviewPrompt({
  cwd,
  checklistPath,
  checklistText,
  requirements,
  checks,
  checkResults,
  userMessages,
  pinnedFactsText,
  config,
}) {
  return [
    '你是独立验收者。你的唯一任务是核对实际产物是否满足原始用户要求，不要修改任何东西。',
    '你没有执行者的对话历史，也没有执行者的结论；下面只有原始用户消息、源清单、执行者登记的检查、真实命令结果和工作区路径。执行者登记的检查是待核验材料，不是结论。',
    '',
    `工作区：${cwd}`,
    `源清单文件：${checklistPath}`,
    '',
    '## 原始用户消息（来自会话日志，按时间顺序）',
    formatUserMessages(userMessages),
    '',
    ...(pinnedFactsText
      ? ['## 已锁定的原始事实（不可变记录；请优先对照它）', pinnedFactsText, '']
      : []),
    '## 源清单（模型整理，请对照上面的原始用户消息检查是否漏项或曲解要求）',
    truncate(checklistText, 12000),
    '',
    '## 源清单条目摘要',
    truncate(formatRequirementTable(requirements), 8000),
    '',
    '## 执行者登记的检查计划',
    checks.map((check) => `- ${check.id} 覆盖 ${check.requirementIds.join(', ')}：${truncate(check.command, 500)}`).join('\n') || '(无)',
    '',
    '## 已运行的真实检查结果（仍需你独立核验，不能只信 exit 0）',
    formatCheckResults(checkResults),
    '',
    '## 你的核验要求',
    '1. 逐条检查源清单中的 Sxx 是否被实际产物满足；特别注意原始用户消息里的数字、方向、禁止项、例外项和被纠正过的内容。',
    '2. 必须读取实际文件/图片或运行只读命令核验；引用证据时给绝对路径+行号、命令原始输出或图片观察结果。',
    '3. 如果源清单本身漏掉或曲解了原始用户要求，也要判 FAIL 并指出具体条目。',
    '4. 只读：不要修改、创建、删除任何文件；不要运行会写文件的命令；不要调用 write/edit/apply_patch/verify_*/longguard_*/subagent/workflow/present/ask_user_question，不要向用户提问。',
    '5. 不要因为命令 exit 0 就判 PASS；要确认断言确实对应用户要求，且检查结果覆盖了全部条目。',
    '6. 内容真实性是独立阻断项：若交付物是申请书、报告、总结、技术方案等事实性文本，不得仅因格式、关键词或执行者自写清单满足就判 PASS。必须区分原始权威材料与旧稿/交付物自述；旧稿和交付物不能自证事实。',
    '7. 逐项核对事实性断言（尤其数字、百分比、误差限、比较级和“实时/准确/已验证/多工况”等状态词）的来源、处理链、工况和适用范围。严禁把计划写成已实现、把目标写成已达成、把受控仿真写成外场实测、把离线结果写成实时结果、把有条件结论写成普适结论。缺证据、条件错配或过度声称必须 FAIL。',
    '8. 文档类交付要检查全文一致性（段落、表格、文本框、图注及嵌入图文字），不能只核对被点名的一段或逐字 diff；源清单没列、但原始用户明确关心的同类过度声称仍属阻断项。发现时引用原句，说明正确口径和证据位置。',
    '9. 最后一行必须单独写 `VERDICT: PASS` 或 `VERDICT: FAIL`。任何一项无法验证或 FAIL，整体必须 FAIL。',
    '',
    '输出格式：',
    '逐条列出 Sxx 的 PASS/FAIL/无法验证 与证据；最后一行写 VERDICT。',
    '',
    `（配置说明：盲审子智能体是全新上下文；最多可读取最近 ${config.sourceMessageLimit} 条用户消息。若信息不足，不要猜，判 FAIL 或无法验证。）`,
  ].join('\n')
}

export function formatCoverage(coverage) {
  const missing = coverage.missing.length > 0 ? coverage.missing.join(', ') : '无'
  const unknown = coverage.unknown.length > 0 ? coverage.unknown.join(', ') : '无'
  return `已覆盖 ${coverage.covered.length} 条；未覆盖：${missing}；未知编号：${unknown}`
}

export function formatTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '未记录'
  try {
    return new Date(ms).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return new Date(ms).toISOString()
  }
}

/**
 * Explicit file targets for file-writing tools only. Shell mutation cannot be
 * enumerated safely and is handled separately while parallel work is enabled.
 */
export function explicitWriteTargets(name, args, cwd = process.cwd(), platform = process.platform) {
  if (!['write', 'edit', 'apply_patch'].includes(name)) return []
  let input = args
  if (typeof input === 'string') {
    if (name === 'apply_patch') input = { patch: input }
    else { try { input = JSON.parse(input) } catch { return [] } }
  }
  if (!input || typeof input !== 'object') return []
  const raw = name === 'apply_patch'
    ? [...String(input.patch ?? input.input ?? (typeof args === 'string' ? args : '')).matchAll(/^\p{White_Space}*\*\*\* (?:(?:Add|Update|Delete) File|Move to):\s*(.+?)\s*$/gmu)].map((match) => match[1].trim())
    : [input.file_path, input.path].filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim())
  const unique = new Map()
  for (const item of raw) {
    const resolved = path.resolve(cwd, item)
    // Resolve junctions/symlinks and Windows 8.3 short names for existing
    // paths. For a not-yet-existing file canonicalize its nearest existing
    // parent directory, then append the basename.
    let absolute = resolved
    try { absolute = realpathSync.native(resolved) } catch {
      try { absolute = path.join(realpathSync.native(path.dirname(resolved)), path.basename(resolved)) } catch {}
    }
    const key = platform === 'win32' ? absolute.toLowerCase() : absolute
    unique.set(key, absolute)
  }
  return [...unique.entries()].map(([key, absolute]) => ({ key, path: absolute }))
}

/** In-process single-writer leases shared by every agent in this Host. */
export class WriteLeaseTable {
  constructor({ ttlMs = 300000 } = {}) { this.ttlMs = ttlMs; this.leases = new Map(); this.owners = new Map() }
  acquire(owner, targets, now = Date.now()) {
    for (const [key, lease] of this.leases) if (lease.expiresAt <= now) this.releaseKey(key)
    const barrier = this.leases.get('*')
    if (barrier && barrier.owner !== owner) {
      return { ok: false, conflicts: [{ path: barrier.path, owner: barrier.owner }] }
    }
    const conflicts = targets.filter((target) => {
      const lease = this.leases.get(target.key)
      return lease !== undefined && lease.owner !== owner
    })
    if (conflicts.length > 0) return { ok: false, conflicts: conflicts.map((target) => ({ path: target.path, owner: this.leases.get(target.key).owner })) }
    for (const target of targets) {
      this.leases.set(target.key, { owner, path: target.path, expiresAt: now + this.ttlMs })
      if (!this.owners.has(owner)) this.owners.set(owner, new Set())
      this.owners.get(owner).add(target.key)
    }
    return { ok: true }
  }
  /** Acquire the session-wide write barrier for an opaque/mutating shell. */
  acquireExclusive(owner, now = Date.now()) {
    for (const [key, lease] of this.leases) if (lease.expiresAt <= now) this.releaseKey(key)
    const other = [...this.leases.values()].find((lease) => lease.owner !== owner)
    if (other) return { ok: false, conflicts: [{ path: other.path, owner: other.owner }] }
    this.leases.set('*', { owner, path: '<all workspace writes during opaque shell>', expiresAt: now + this.ttlMs })
    if (!this.owners.has(owner)) this.owners.set(owner, new Set())
    this.owners.get(owner).add('*')
    return { ok: true }
  }
  releaseKey(key) {
    const lease = this.leases.get(key)
    if (lease) this.owners.get(lease.owner)?.delete(key)
    this.leases.delete(key)
  }
  releaseOwner(owner) {
    for (const key of this.owners.get(owner) ?? []) this.leases.delete(key)
    this.owners.delete(owner)
  }
}

/**
 * Narrow read-only shell whitelist for parallel mode. No pipelines,
 * parentheses, script blocks, redirection, variable expansion or chaining.
 * Everything outside this intentionally tiny grammar is refused.
 */
export function safeParallelReadOnlyShell(command) {
  if (typeof command !== 'string') return false
  const value = command.trim()
  if (!value || value.length > 2000) return false
  // No command substitution, variables, redirection, chaining, script blocks,
  // grouping, double-quoted expansions or backticks. Read-only pipelines are
  // allowed only when every stage is a known read-only command.
  if (/[\r\n`$;&<>(){}]/.test(value) || value.includes('"')) return false
  if (!/^[A-Za-z0-9_.\-\\/:*?=~,\s'|]+$/.test(value)) return false
  const stages = value.split('|').map((part) => part.trim()).filter(Boolean)
  if (stages.length === 0) return false
  for (const stage of stages) {
    const tokens = stage.match(/'[^']*'|\S+/g) ?? []
    if (tokens.length === 0) return false
    const cmd = tokens[0].toLowerCase()
    const sub = (tokens[1] ?? '').toLowerCase()
    const simpleReadOnly = /^(?:get-(?:childitem|content|item|filehash|location|process|date|acl)|select-(?:string|object)|measure-object|test-path|rg)$/.test(cmd)
    const gitReadOnly = cmd === 'git' && (/^(?:status|diff|log|show|rev-parse|ls-files)$/.test(sub) || (sub === 'branch' && tokens.length === 3 && tokens[2].toLowerCase() === '--show-current'))
    if (!simpleReadOnly && !gitReadOnly) return false
    if (gitReadOnly && tokens.slice(2).some((token) => /^(?:--output(?:=.*)?|--ext-diff|--exec-path(?:=.*)?|--upload-pack(?:=.*)?)$/i.test(token))) return false
    if (cmd === 'rg' && tokens.slice(1).some((token) => /^--pre(?:=.*|-glob(?:=.*)?)?$/i.test(token))) return false
  }
  return true
}
