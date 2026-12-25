/**
 * Deterministic long-session context benchmark (no model calls).
 * It measures context load and retention, not model task-success rate.
 */
import assert from 'node:assert/strict'
import { createGraph, upsertGoal, recordNote, buildContext, analyzeProgress, graphStats } from '../src/core.js'

const g = createGraph('benchmark-session', 1000)
upsertGoal(g, { id: 'root', title: '长期任务：交付可靠系统', constraints: ['CRITICAL_CONSTRAINT_KEEP_BACKUP', '不得修改原始验收标准'], acceptance: ['实际测试通过而不是口头总结'], focus: true }, 1001)
for (let i = 0; i < 15; i += 1) upsertGoal(g, { id: `done-${i}`, parentId: 'root', title: `已完成旧目标-${i}`, status: 'cancelled', tags: ['stale'] }, 1002 + i)
upsertGoal(g, { id: 'active', parentId: 'root', title: '当前关键子目标：修复登录失败', status: 'active', acceptance: ['最小复现不再失败'], tags: ['auth'], focus: true }, 1100)
recordNote(g, { kind: 'question', text: 'OPEN_KEY_WHY_LOGIN_FAILS', goalId: 'active' }, 1101)
recordNote(g, { kind: 'decision', text: 'DECISION_KEEP_SINGLE_WRITER', goalId: 'active' }, 1102)
recordNote(g, { kind: 'evidence', text: 'EVIDENCE_REPRO_FAILS_401', source: 'log:401', goalId: 'active', importance: 10 }, 1103)
for (let i = 0; i < 150; i += 1) recordNote(g, { kind: 'evidence', text: `长历史干扰资料 ${i} ${'x'.repeat(220)}`, source: `noise:${i}`, goalId: 'active' }, 1200 + i)
recordNote(g, { kind: 'hypothesis', text: 'STALE_CLOSED_HYPOTHESIS_USE_CACHE', goalId: 'active' }, 1500)
const stale = g.notes.at(-1); stale.status = 'invalidated'
for (let i = 0; i < 2; i += 1) recordNote(g, { kind: 'attempt', text: '相同实验', hypothesis: '缓存陈旧', experiment: '清空缓存后重试', result: '仍然401', goalId: 'active' }, 1600 + i)
const allHistory = g.notes.map((n) => `${n.text} ${'y'.repeat(150)}`).join('\n')
const projected = buildContext(g, { budgetChars: 3600, maxGoals: 12, maxNotes: 18 })
const progress = analyzeProgress(g)
assert.ok(allHistory.length > 50000)
assert.ok(projected.text.length <= 3600)
assert.ok(projected.text.includes('CRITICAL_CONSTRAINT_KEEP_BACKUP'))
assert.ok(projected.text.includes('OPEN_KEY_WHY_LOGIN_FAILS'))
assert.ok(projected.text.includes('EVIDENCE_REPRO_FAILS_401'))
assert.ok(!projected.text.includes('STALE_CLOSED_HYPOTHESIS_USE_CACHE'))
assert.ok(!projected.text.includes('已完成旧目标-0'))
assert.equal(progress.stagnated, true)
const result = {
  benchmark: 'long-session-context-v1', modelCalls: 0,
  baselineFullHistoryChars: allHistory.length,
  pluginProjectedChars: projected.text.length,
  reductionRatio: Number((1 - projected.text.length / allHistory.length).toFixed(4)),
  keyConstraintRetained: true, openQuestionRetained: true, evidenceRetained: true,
  closedHypothesisLeaked: false, cancelledBranchLeaked: false,
  repeatedAttemptsDetected: progress.repeatedAttempts.length > 0,
  graph: graphStats(g),
  realModelSuccessRate: 'NOT_MEASURED',
}
console.log(JSON.stringify(result, null, 2))
