import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, parseApplyPatchTargets, targetPathsOf } from '../index.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workspace = fileURLToPath(new URL('../../..', import.meta.url))
let count = 0
let failed = 0
let cleanups = []

async function test(name, fn) {
  try {
    await fn()
    count += 1
    console.log(`ok ${count} - ${name}`)
  } catch (error) {
    failed += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  } finally {
    for (const dir of cleanups.reverse()) rmSync(dir, { recursive: true, force: true })
    cleanups = []
  }
}

function fixture({ checklist = false, label = 'case' } = {}) {
  const base = mkdtempSync(path.join(root, `test-tmp-${label}-`))
  cleanups.push(base)
  const ws = path.join(base, 'workspace')
  const outside = path.join(base, 'outside')
  mkdirSync(ws, { recursive: true })
  mkdirSync(outside, { recursive: true })
  if (checklist) {
    writeFileSync(
      path.join(ws, checklist === true ? '_source-checklist.md' : checklist),
      '# 源清单\n\n| 编号 | 来源位置 | 要求 | 判定标准 |\n|---|---|---|---|\n| S01 | user | x | y |\n',
      'utf8',
    )
  }
  return { base, ws, outside }
}

function fakeContext(cwd) {
  const guards = []
  const commands = []
  const ctx = {
    tools: {
      guard(fn) {
        guards.push(fn)
        return () => {}
      },
    },
    get(name) {
      if (name === 'workingDirectory') return { get: () => cwd }
      return undefined
    },
    inject(dependencies, callback) {
      if (dependencies.includes('commands')) {
        callback({
          commands: {
            register(definition) {
              commands.push(definition)
              return () => {}
            },
          },
        })
      }
      // Do not inject subagents: auto-review is exercised separately in review.mjs.
    },
  }
  apply(ctx, { enforce: true, autoReview: false, maxAutoReviews: 0 })
  return { guard: guards[0], commands, agent: { session: { id: 'test-session' } } }
}

await test('parseApplyPatchTargets covers Add/Update/Delete/Move and targetPathsOf resolves write/edit', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: a.txt',
    '+x',
    '*** Update File: dir/b.txt',
    '@@',
    '*** Move to: dir/c.txt',
    '*** Delete File: d.txt',
    '*** End Patch',
  ].join('\n')
  assert.deepEqual(parseApplyPatchTargets({ input: patch }), [
    { op: 'Add File', path: 'a.txt' },
    { op: 'Update File', path: 'dir/b.txt' },
    { op: 'Move to', path: 'dir/c.txt' },
    { op: 'Delete File', path: 'd.txt' },
  ])
  assert.deepEqual(parseApplyPatchTargets({ patch }), parseApplyPatchTargets({ input: patch }))
  assert.deepEqual(targetPathsOf('write', { file_path: 'x.txt' }), [{ op: 'Write', path: 'x.txt' }])
  assert.deepEqual(targetPathsOf('edit', { path: 'x.txt' }), [{ op: 'Edit', path: 'x.txt' }])
  assert.deepEqual(targetPathsOf('apply_patch', { input: patch }), parseApplyPatchTargets({ input: patch }))
})

await test('source-checklist wildcard and task-specific checklists are accepted', () => {
  const f = fixture()
  const fx = fakeContext(f.ws)
  const denied = fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: 'a.txt' } })
  assert.equal(typeof denied, 'string')
  assert.ok(denied.includes('还没有源清单'))
  // Creating the task-specific checklist itself must be allowed even without a base file.
  assert.equal(
    fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: '_source-checklist-任务.md' } }),
    undefined,
  )
  writeFileSync(path.join(f.ws, '_source-checklist-任务.md'), '| S01 | u | r | c |\n', 'utf8')
  assert.equal(fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: 'a.txt' } }), undefined)
  assert.equal(fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: path.join(f.ws, 'sub', 'b.txt') } }), undefined)
})

await test('relative paths use the calling session cwd, not the DSH process cwd', () => {
  const f = fixture({ label: 'cwd' })
  const previous = process.cwd()
  process.chdir(workspace) // has _source-checklist.md, so the old process.cwd bug would allow this
  try {
    const fx = fakeContext(f.ws)
    const denial = fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: 'relative.txt' } })
    assert.equal(typeof denial, 'string')
    assert.ok(denial.includes(f.ws))
  } finally {
    process.chdir(previous)
  }
})

await test('deliverables must stay in the session workspace', () => {
  const f = fixture({ checklist: true, label: 'deliverable' })
  const fx = fakeContext(f.ws)
  const outsideDoc = path.join(f.outside, 'report.docx')
  const denial = fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: outsideDoc } })
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('必须保存在当前工作区'))
  assert.equal(
    fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: path.join(f.ws, 'report.docx') } }),
    undefined,
  )
})

await test('apply_patch is gated for checklist, deliverable location and unparsable input', () => {
  const f = fixture({ label: 'patch' })
  const fx = fakeContext(f.ws)
  const allowed = path.join(f.ws, 'ok.txt')
  const patch = `*** Begin Patch\n*** Add File: ${allowed}\n+x\n*** End Patch`
  let denial = fx.guard({ name: 'apply_patch', agent: fx.agent, arguments: { input: patch } })
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('还没有源清单'))

  writeFileSync(path.join(f.ws, '_source-checklist.md'), '| S01 | u | r | c |\n', 'utf8')
  assert.equal(fx.guard({ name: 'apply_patch', agent: fx.agent, arguments: { input: patch } }), undefined)

  denial = fx.guard({ name: 'apply_patch', agent: fx.agent, arguments: { input: '*** Begin Patch\n*** End Patch' } })
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('无法从 apply_patch 参数解析'))

  const outsideDoc = path.join(f.outside, 'report.xlsx')
  const multi = [
    '*** Begin Patch',
    `*** Update File: ${allowed}`,
    '@@',
    '-a',
    '+b',
    `*** Add File: ${outsideDoc}`,
    '+x',
    '*** Delete File: delete-me.txt',
    '*** End Patch',
  ].join('\n')
  denial = fx.guard({ name: 'apply_patch', agent: fx.agent, arguments: { input: multi } })
  assert.equal(typeof denial, 'string')
  assert.ok(denial.includes('必须保存在当前工作区'))
})

await test('drive-root writes are rejected for write and apply_patch', () => {
  const f = fixture({ checklist: true, label: 'root' })
  const fx = fakeContext(f.ws)
  const driveRoot = path.parse(f.ws).root
  const target = path.join(driveRoot, '__dsh_global_commands_must_not_exist__.txt')
  const viaWrite = fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: target } })
  assert.equal(typeof viaWrite, 'string')
  assert.ok(viaWrite.includes('盘符根目录'))
  const patch = `*** Begin Patch\n*** Add File: ${target}\n+x\n*** End Patch`
  const viaPatch = fx.guard({ name: 'apply_patch', agent: fx.agent, arguments: { input: patch } })
  assert.equal(typeof viaPatch, 'string')
  assert.ok(viaPatch.includes('盘符根目录'))
})

await test('/gate off remains the explicit per-session escape hatch', () => {
  const f = fixture({ label: 'off' })
  const fx = fakeContext(f.ws)
  const gate = fx.commands.find((command) => command.name === 'gate')
  assert.ok(gate)
  assert.equal(gate.handler({ agent: fx.agent, rawInput: 'off' }).kind, 'success')
  assert.equal(fx.guard({ name: 'write', agent: fx.agent, arguments: { file_path: 'allowed-after-off.txt' } }), undefined)
})

if (failed > 0) {
  console.error(`\n${failed} test(s) failed, ${count} passed`)
  process.exitCode = 1
} else {
  console.log(`\n${count} tests passed`)
}
