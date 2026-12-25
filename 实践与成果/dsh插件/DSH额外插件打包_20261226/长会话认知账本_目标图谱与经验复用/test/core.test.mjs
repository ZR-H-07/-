import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createGraph, upsertGoal, setFocus, recordNote, resolveNote, searchNotes, inheritedContext, buildContext, graphStats,
  createCaseBase, addCase, searchCases,
  analyzeProgress,
  bindWorker, buildWorkerBrief, reportWorker,
} from '../src/core.js'
import { apply } from '../index.js'

test('goal DAG enforces parent existence/cycle safety and inherits parent constraints', () => {
  const g = createGraph('s1', 100)
  upsertGoal(g, { id: 'root', title: '总目标', constraints: ['不能改原文件'], acceptance: ['测试通过'] }, 101)
  const child = upsertGoal(g, { id: 'child', parentId: 'root', title: '子目标', constraints: ['只改插件'], focus: true }, 102)
  assert.deepEqual(child.constraints, ['不能改原文件', '只改插件'])
  assert.deepEqual(child.acceptance, ['测试通过'])
  assert.equal(g.focusGoalId, 'child')
  assert.throws(() => upsertGoal(g, { id: 'root', parentId: 'child' }), /形成环/)
  assert.throws(() => upsertGoal(g, { id: 'orphan', parentId: 'missing' }), /父目标不存在/)
  assert.equal(inheritedContext(g, 'child').goals.map((x) => x.id).join(','), 'root,child')
})

test('notes are typed, evidence needs source, attempts require structured fields, open questions stay visible', () => {
  const g = createGraph('s2', 100); upsertGoal(g, { id: 'g1', title: '修复问题' }, 101)
  assert.throws(() => recordNote(g, { kind: 'evidence', text: '无出处结论' }), /必须提供 source/)
  const e = recordNote(g, { kind: 'evidence', text: '源文第8段说必须备份', source: 'file:///doc#L8', tags: ['来源'] }, 102)
  const q = recordNote(g, { kind: 'question', text: '是否兼容旧版本？' }, 103)
  const a = recordNote(g, { kind: 'attempt', text: '调用旧接口失败', hypothesis: '接口已重命名', experiment: '运行最小复现', result: '得到404', source: 'log:7' }, 104)
  assert.equal(e.id, 'n1'); assert.equal(q.status, 'open'); assert.equal(a.kind, 'attempt'); assert.equal(a.result, '得到404')
  resolveNote(g, q.id, 'resolved', 105); assert.equal(g.notes.find((n) => n.id === q.id).status, 'resolved')
  assert.equal(searchNotes(g, '备份', { limit: 5 })[0].id, e.id)
  assert.equal(searchNotes(g, '接口').some((n) => n.id === a.id), true)
  assert.equal(searchNotes(g, '旧版本', { kinds: ['fact'] }).length, 0)
  assert.equal(graphStats(g).openNotes, 0)
})

test('context projection is bounded, prioritizes focus/open issues/failures and preserves citations', () => {
  const g = createGraph('s3', 100); upsertGoal(g, { id: 'root', title: '长期主线', acceptance: ['必须实证'] }, 101)
  upsertGoal(g, { id: 'side', parentId: 'root', title: '已废弃分支', status: 'cancelled' }, 102)
  upsertGoal(g, { id: 'active', parentId: 'root', title: '当前关键问题', status: 'active', focus: true }, 103)
  const q = recordNote(g, { kind: 'question', text: '核心卡点未解决', goalId: 'active' }, 104)
  recordNote(g, { kind: 'failure', text: '旧方案效果差', source: 'run:1', goalId: 'active' }, 105)
  for (let i = 0; i < 40; i += 1) recordNote(g, { kind: 'evidence', text: `资料条目 ${i} ${'x'.repeat(120)}`, source: `file:${i}`, goalId: 'active' }, 106 + i)
  const large = buildContext(g, { budgetChars: 20000, maxGoals: 12, maxNotes: 18 })
  assert.equal(large.truncated, false)
  assert.ok(large.text.includes('核心卡点未解决'))
  assert.ok(large.text.includes('旧方案效果差'))
  assert.ok(large.text.includes('必须实证'))
  assert.ok(large.text.includes(`[${q.id}]`))
  assert.ok(large.text.split('\n').length < 80)
  const tiny = buildContext(g, { budgetChars: 600 })
  assert.equal(tiny.truncated, true)
  assert.ok(tiny.text.length <= 600)
})

test('DSH integration registers tools, persists state, serves context without model calls', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'session-cognition-'))
  const tools = new Map(); const contexts = []; const listeners = new Map(); const activationRequests = []; const provided = {}
  const subagents = { async startActivation(request) { activationRequests.push(request); return { childId: 'takeover-child', result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '已复现故障，修复了 X，运行原始检查通过；未改验收标准。' }] }), dispose: async () => {} } } }
  const session = { id: 'session-test', header: {}, snapshotEvents: () => [] }
  const agent = { session, steer() {} }
  const ctx = {
    agents: { get: (id) => id === session.id ? agent : undefined },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    systemPrompt: { context(entry) { contexts.push(entry); return () => {} } },
    on(name, fn) { listeners.set(name, fn); return () => {} },
    get(name) { return name === 'subagents' ? subagents : undefined },
    provide(name, api) { provided[name] = api },
    logger: { info() {}, warn() {} },
  }
  try {
    apply(ctx, { dataDir, rootOnly: true })
    for (const name of ['longguard_cognition_goal', 'longguard_cognition_focus', 'longguard_cognition_record', 'longguard_cognition_resolve', 'longguard_cognition_search', 'longguard_cognition_status']) assert.ok(tools.has(name), name)
    const exec = { agent }
    await tools.get('longguard_cognition_goal').execute({ id: 'root', title: '长期任务', constraints: ['保留备份'], focus: true }, exec)
    await tools.get('longguard_cognition_goal').execute({ id: 'child', parentId: 'root', title: '当前修复', focus: true }, exec)
    await tools.get('longguard_cognition_record').execute({ kind: 'question', text: '为什么反复失败？', goalId: 'child' }, exec)
    await tools.get('longguard_cognition_record').execute({ kind: 'failure', text: '改措辞后仍失败', source: 'run:42', goalId: 'child' }, exec)
    listeners.get('session/event')(session, { seq: 9, time: 100, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请保留原始需求原文XYZ' }] } })
    const status = await tools.get('longguard_cognition_status').execute({}, exec)
    assert.match(status, /目标 2/); assert.match(status, /未解决 1/)
    const found = await tools.get('longguard_cognition_search').execute({ query: '原文XYZ' }, exec)
    assert.match(found, /source=message:9/); assert.match(found, /保留原始需求原文XYZ/)
    const projection = contexts[0].text({ agent, session })
    assert.match(projection, /当前修复/); assert.match(projection, /保留备份/); assert.match(projection, /为什么反复失败/)
    const svc = provided.sessionCognition
    assert.ok(svc, 'auto-router can obtain sessionCognition service')
    const run = svc.bindRouterRun(session.id, 'child', [{ name: 'a', description: '切片A' }, { name: 'b', description: '切片B' }])
    assert.equal(run.bindings.length, 2)
    assert.equal(svc.reportRouterWorker(session.id, run.bindings[0].workerId, 'completed', 'A写 out/shared.md', ['D:\\out\\shared.md']).mergeState, 'ready')
    const conflict = svc.reportRouterWorker(session.id, run.bindings[1].workerId, 'completed', 'B也写 shared', ['D:/out/SHARED.md'])
    assert.equal(conflict.mergeState, 'conflict')
    assert.equal(svc.routerMergeSummary(session.id, run.runId).workers.length, 2)
    const saved = JSON.parse(readFileSync(path.join(dataDir, 'sessions', 'session-test.json'), 'utf8'))
    assert.equal(saved.goals.child.parentId, 'root')
    assert.equal(saved.notes.some((n) => n.tags.includes('user-turn')), true)
    await tools.get('longguard_cognition_record').execute({ kind: 'attempt', text: '试A', hypothesis: '依赖旧缓存', experiment: '清理后重新运行', result: '仍失败', goalId: 'child' }, exec)
    await tools.get('longguard_cognition_record').execute({ kind: 'attempt', text: '再试A', hypothesis: '依赖旧缓存', experiment: '清理后重新运行', result: '仍失败', goalId: 'child' }, exec)
    const takeover = await tools.get('longguard_cognition_takeover').execute({ question: '请查根因' }, exec)
    assert.match(takeover, /可写接管执行完成/); assert.match(takeover, /不是任务通过/)
    assert.equal(activationRequests.length, 1); assert.equal(activationRequests[0].provider, 'spawn')
    assert.match(activationRequests[0].prompt[0].text, /保留备份/); assert.match(activationRequests[0].prompt[0].text, /不是让审查文字通过/)
    await assert.rejects(() => tools.get('longguard_cognition_takeover').execute({}, exec), /已有一轮完成接管/)
    assert.equal(await contexts[0].text({ agent: { session: { id: 'sub', header: { origin: 'subagent' } } }, session: { id: 'sub', header: { origin: 'subagent' } } }), '')
  } finally { rmSync(dataDir, { recursive: true, force: true }) }
})

test('cross-session case library requires evidence and retrieves reusable successes/failures by problem terms', () => {
  const base = createCaseBase()
  assert.throws(() => addCase(base, { title: '无证据', symptom: 'x', solution: 'y', outcome: 'success' }), /evidence/)
  const ok = addCase(base, { title: 'Windows 路径锁冲突', symptom: '两个会话并发修改同名文件', rootCause: '未加单写者租约', solution: 'Path normalize + lease', evidence: 'integration test 13 passed', outcome: 'success', tags: ['windows', 'lock'] }, 100)
  const bad = addCase(base, { title: '只改空白后重试', symptom: '测试仍失败却重新提交', rootCause: '没有比较实质变化', solution: '加入失败余额和查证恢复', evidence: 'seq:42', outcome: 'failure', tags: ['review'] }, 101)
  const hits = searchCases(base, '两个会话 并发修改 同名文件 锁冲突', { tags: ['windows'] })
  assert.equal(hits[0].id, ok.id); assert.ok(hits[0].score > 0.2)
  assert.equal(searchCases(base, '测试失败 重新提交 审核').some((x) => x.id === bad.id), true)
  assert.equal(searchCases(base, '完全无关量子色动力学').length, 0)
})

test('stagnation guard flags repeated structured attempts and forbids incomplete attempt records', () => {
  const g = createGraph('stagnation', 100); upsertGoal(g, { id: 'g1', title: '解决反复失败' }, 101)
  assert.throws(() => recordNote(g, { kind: 'attempt', text: '又试了一次', goalId: 'g1' }), /必须同时提供/)
  const t1 = recordNote(g, { kind: 'attempt', text: '试验A', hypothesis: '缓存不一致', experiment: '清缓存后重跑', result: '仍然失败', goalId: 'g1' }, 102)
  const t2 = recordNote(g, { kind: 'attempt', text: '试验A再试', hypothesis: '缓存不一致', experiment: '清缓存后重跑', result: '仍然失败', goalId: 'g1' }, 103)
  const a = analyzeProgress(g)
  assert.equal(a.stagnated, true); assert.equal(a.repeatedAttempts.length, 1); assert.equal(a.repeatedAttempts[0].count, 2)
  assert.ok(a.strategies.some((x) => x.includes('停止原样重试')))
  assert.equal(t1.id !== t2.id, true)
})

test('worker binding builds isolated brief with inherited obligations and detects artifact conflicts', () => {
  const g = createGraph('workers', 100); upsertGoal(g, { id: 'root', title: '总任务', constraints: ['只改独立文件'], acceptance: ['两份报告可核对'] }, 101)
  upsertGoal(g, { id: 'a', parentId: 'root', title: '检查文档A', status: 'active' }, 102)
  upsertGoal(g, { id: 'b', parentId: 'root', title: '检查文档B', status: 'active' }, 103)
  recordNote(g, { kind: 'failure', text: 'A的旧解析器失败', source: 'run:1', goalId: 'a' }, 104)
  bindWorker(g, { goalId: 'a', workerId: 'wa' }, 105); bindWorker(g, { goalId: 'b', workerId: 'wb' }, 106)
  const brief = buildWorkerBrief(g, 'a', { workerId: 'wa' })
  assert.match(brief, /检查文档A/); assert.match(brief, /只改独立文件/); assert.match(brief, /A的旧解析器失败/)
  assert.doesNotMatch(brief, /检查文档B/)
  assert.throws(() => bindWorker(g, { goalId: 'a', workerId: 'wc' }), /已有运行中的 worker/)
  let wa = reportWorker(g, { workerId: 'wa', status: 'completed', summary: 'A完成', artifacts: ['D:/out/a.md', 'D:/out/shared.md'] }, 110)
  let wb = reportWorker(g, { workerId: 'wb', status: 'completed', summary: 'B完成', artifacts: ['D:/out/b.md', 'd:\\OUT\\SHARED.MD'] }, 111)
  assert.equal(wa.mergeState, 'ready'); assert.equal(wb.mergeState, 'conflict'); assert.equal(wb.conflicts[0].otherWorker, 'wa')
  assert.equal(g.notes.filter((n) => n.tags.includes('worker-report')).length, 2)
  assert.equal(g.goals.a.status, 'active', 'worker completion evidence does not auto-pass goal acceptance')
})
