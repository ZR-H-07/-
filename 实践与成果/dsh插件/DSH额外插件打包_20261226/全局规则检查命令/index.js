/**
 * 全局规则：把 AGENTS.md 里能机械检查的部分做成 Host 侧强制约束。
 *
 * 强制项：
 * 1. 写工作区内的文件前，工作区内必须已存在 _source-checklist.md（draft 即可，不需要确认）。
 * 2. 禁止在盘符根目录下直接新建文件或文件夹。
 * 3. docx / pdf / xlsx / pptx 等产物必须保存在当前工作区内。
 *
 * 另注册四个全局命令：/checklist /acceptance /violation /gate。
 * 命令名必须是 ASCII（DSH 命令语法限制），所以是英文名、中文描述。
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

/** 诊断日志；确认自动复核可用后可以删掉这个常量与所有 log 调用。 */
const DIAG_LOG = 'D:\\deepseek data\\_auto-review.log'

function log(line) {
  try {
    appendFileSync(DIAG_LOG, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    // 诊断日志失败不影响主流程
  }
}

/** 依赖 tools 服务；缺了就让插件保持不激活，而不是抛错。 */
export const inject = ['tools']

const CHECKLIST_NAME = '_source-checklist.md'
const VIOLATIONS_NAME = '_violations.log'
const GATED_TOOLS = new Set(['write', 'edit', 'apply_patch'])
const CHECKLIST_BASENAME = /^_?source-checklist(?:[._-].*)?\.md$/i
const DELIVERABLE = /\.(docx?|pdf|xlsx?|pptx?)$/i
const DRIVE_ROOT = /^[a-zA-Z]:[\\/]?$/

const TEMPLATE = `# 源清单：{{TITLE}}

STATUS: draft

> 由 /checklist 生成。清单只需要存在，不需要确认；写工作区文件时会自动检查它。
> 编号 S01、S02……；每条写清来源位置、要求、判定标准。

| 编号 | 来源位置 | 要求 | 判定标准 |
|---|---|---|---|
| S01 |  |  |  |
`

/** 路径统一小写并规范化，用于前缀比较。 */
function normalize(p) {
  return resolve(p).toLowerCase().replace(/[\\/]+$/, '')
}

/** target 是否位于 root 之内（含相等）。 */
function isInside(target, root) {
  const t = normalize(target)
  const r = normalize(root)
  return t === r || t.startsWith(r + sep) || t.startsWith(r + '/')
}

function isDriveRoot(p) {
  return DRIVE_ROOT.test(p)
}

/** 是否是可识别的源清单（默认名、任务专用 `_source-checklist-*.md`、`source-checklist.md`）。 */
function isChecklistFile(file) {
  return CHECKLIST_BASENAME.test(basename(file))
}

/** 从 startDir 向上找到 root 为止，找最近的清单文件。 */
function checklistIn(startDir, root) {
  let dir = resolve(startDir)
  const stop = resolve(root)
  for (;;) {
    try {
      const candidate = readdirSync(dir, { withFileTypes: true })
        .find(entry => entry.isFile() && CHECKLIST_BASENAME.test(entry.name))
      if (candidate !== undefined) return join(dir, candidate.name)
    } catch {
      // 目标上级目录可能还不存在；继续向父目录找。
    }
    if (normalize(dir) === normalize(stop)) return undefined
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/**
 * 从 apply_patch 文本里解析所有目标路径。
 * 支持 Add File / Update File / Delete File / Move to；一个补丁里可以改多个文件。
 */
export function parseApplyPatchTargets(args) {
  if (args === null || typeof args !== 'object') return []
  let text
  for (const key of ['input', 'patch']) {
    if (typeof args[key] === 'string' && args[key].length > 0) {
      text = args[key]
      break
    }
  }
  if (text === undefined) return []
  const targets = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\*\*\*\s+(Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line)
    if (!match) continue
    let raw = match[2]
    if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) raw = raw.slice(1, -1)
    if (raw.length > 0) targets.push({ op: match[1], path: raw })
  }
  return targets
}

/** 从工具参数里取所有目标路径；返回 [{op, path}]。 */
export function targetPathsOf(name, args) {
  if (args === null || typeof args !== 'object') return []
  if (name === 'apply_patch') return parseApplyPatchTargets(args)
  const targets = []
  for (const key of ['path', 'file_path']) {
    const value = args[key]
    if (typeof value === 'string' && value.length > 0) {
      targets.push({ op: name === 'edit' ? 'Edit' : 'Write', path: value })
      break
    }
  }
  return targets
}

/** 相对路径必须按调用工具的那个会话的 cwd 解析，而不是按 DSH 进程的 cwd。 */
function resolveTarget(raw, cwd) {
  if (isAbsolute(raw)) return resolve(raw)
  return resolve(cwd ?? process.cwd(), raw)
}

/** 数清单里的 Sxx 行。 */
function countEntries(file) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => /^\|\s*S\d+\s*\|/.test(line)).length
  } catch {
    return 0
  }
}

/**
 * 插件入口。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ enforce?: boolean }} [config]
 */
export function apply(ctx, config = {}) {
  const enforce = config.enforce !== false
  const gateOff = new WeakSet()
  const autoReview = config.autoReview !== false
  const maxAutoReviews = Number.isInteger(config.maxAutoReviews) ? config.maxAutoReviews : 2
  const reviewing = new WeakSet()
  const reviewCount = new WeakMap()
  const changedFiles = new WeakMap()

  const noteChange = (agent, abs) => {
    if (agent === undefined) {
      log('noteChange skipped: no agent, ' + abs)
      return
    }
    const session = agent.session
    const set = changedFiles.get(session) ?? new Set()
    set.add(abs)
    changedFiles.set(session, set)
    log('noteChange ' + abs)
  }

  const cwdOf = (agent) => {
    if (!agent) return undefined
    const workingDirectory = ctx.get('workingDirectory')
    if (workingDirectory === undefined) return undefined
    try {
      return workingDirectory.get(agent.session)
    } catch {
      return undefined
    }
  }

  ctx.inject(['commands'], (commandCtx) => {
    const commands = commandCtx.commands

    commands.register({
      name: 'checklist',
      description: '在当前工作区建立源清单模板（_source-checklist.md）',
      input: { hint: '[标题]' },
      handler: ({ agent, rawInput }) => {
        const cwd = cwdOf(agent)
        if (cwd === undefined) return { kind: 'error', text: '取不到当前会话的工作目录。' }
        const file = join(cwd, CHECKLIST_NAME)
        if (existsSync(file)) {
          return { kind: 'success', text: `已存在：${file}（${countEntries(file)} 条）` }
        }
        const title = rawInput.trim() || '本次任务'
        writeFileSync(file, TEMPLATE.replace('{{TITLE}}', title), 'utf8')
        return { kind: 'success', text: `已创建：${file}` }
      },
    })

    commands.register({
      name: 'acceptance',
      description: '读源清单，输出条目数与验收要求',
      input: { hint: '' },
      handler: ({ agent }) => {
        const cwd = cwdOf(agent)
        if (cwd === undefined) return { kind: 'error', text: '取不到当前会话的工作目录。' }
        const file = join(cwd, CHECKLIST_NAME)
        if (!existsSync(file)) return { kind: 'error', text: `未找到 ${file}。` }
        return {
          kind: 'success',
          text: [
            `清单：${file}`,
            `条目：${countEntries(file)} 条`,
            '',
            '验收要求：逐条按判定标准核对，输出未完成清单；每条都要能指到成品中的具体位置。',
            '未完成清单不为 0 不交付。',
          ].join('\n'),
        }
      },
    })

    commands.register({
      name: 'violation',
      description: '把一次违规记录到当前工作区的 _violations.log',
      input: { hint: '[说明]' },
      handler: ({ agent, rawInput }) => {
        const cwd = cwdOf(agent)
        if (cwd === undefined) return { kind: 'error', text: '取不到当前会话的工作目录。' }
        const note = rawInput.trim() || '(未说明)'
        const file = join(cwd, VIOLATIONS_NAME)
        writeFileSync(file, `${new Date().toISOString()} ${note}\n`, { encoding: 'utf8', flag: 'a' })
        return { kind: 'success', text: `已记录：${file}` }
      },
    })

    commands.register({
      name: 'gate',
      description: '开启或关闭本会话的强制检查',
      input: { hint: 'on|off' },
      handler: ({ agent, rawInput }) => {
        const arg = rawInput.trim().toLowerCase()
        if (arg !== 'on' && arg !== 'off') return { kind: 'error', text: '用法：/gate on 或 /gate off' }
        if (arg === 'off') {
          gateOff.add(agent.session)
          return { kind: 'success', text: '本会话已关闭强制检查。' }
        }
        gateOff.delete(agent.session)
        return { kind: 'success', text: '本会话已开启强制检查。' }
      },
    })
  })

  if (!enforce) return

  ctx.tools.guard((exec) => {
    if (!GATED_TOOLS.has(exec.name)) return undefined
    const agent = exec.agent
    if (agent !== undefined && gateOff.has(agent.session)) return undefined
    const targets = targetPathsOf(exec.name, exec.arguments)
    if (targets.length === 0) {
      if (exec.name === 'apply_patch') {
        return '全局规则：无法从 apply_patch 参数解析出任何目标路径，已拒绝，避免绕过源清单/盘符根目录/产物位置检查。'
      }
      return undefined
    }
    const cwd = cwdOf(agent)
    const resolvedTargets = []

    for (const target of targets) {
      const abs = resolveTarget(target.path, cwd)
      const parent = dirname(abs)
      let denial

      if (isDriveRoot(parent)) {
        denial = `全局规则：禁止在盘符根目录（${parent}）下直接新建文件或文件夹。请放进工作区、桌面或你指定的目录。`
      } else if (!existsSync(parent) && isDriveRoot(dirname(parent))) {
        denial = `全局规则：${parent} 不存在，且直接位于盘符根目录下。禁止在盘符根目录新建文件夹。`
      } else if (DELIVERABLE.test(abs) && cwd === undefined) {
        denial = '全局规则：拿不到当前会话的工作区，无法确认产物位置。请把产物保存到工作区。'
      } else if (DELIVERABLE.test(abs) && !isInside(abs, cwd)) {
        denial = `全局规则：docx / pdf / xlsx / pptx 等产物必须保存在当前工作区（${cwd}）内。`
      } else if (cwd !== undefined && isInside(abs, cwd) && !CHECKLIST_BASENAME.test(basename(abs))) {
        if (checklistIn(dirname(abs), cwd) === undefined) {
          denial = `全局规则：${cwd} 下还没有源清单。先建 ${CHECKLIST_NAME}（或任务专用 _source-checklist-*.md，draft 即可，不需要确认），再写文件。`
        }
      }
      if (denial !== undefined) return denial
      resolvedTargets.push(abs)
    }

    for (const abs of resolvedTargets) noteChange(agent, abs)
    return undefined
  })

  /** 复核子智能体的指令：只读、只核对相关清单条目、逐条要证据。 */
  const reviewPrompt = (files) => [
    '你是独立复核者，只读。不要修改、删除、创建任何文件。',
    '',
    '刚结束的一轮修改了以下文件：',
    ...files.map((file) => '- ' + file),
    '',
    '工作区里可能有 _source-checklist*.md（源清单）。只核对与本轮改动文件相关的条目：',
    '- 先找覆盖这些文件的清单；找不到就输出「无法验证：没有覆盖本轮改动的清单」，然后停止。',
    '- 清单里与本轮改动无关的条目不要核对，也不要评价无关的交付物。',
    '',
    '要求：',
    '1. 每条结论给证据：文件绝对路径+行号，或命令原始输出。',
    '2. 判 PASS 必须有可指出的位置；判不出写「无法验证」。',
    '3. 发现越权、残留文件、路径错误，一律算 FAIL。',
    '',
    '输出：',
    '- 全部通过时，只回一行「复核通过：无问题」。',
    '- 否则输出「未完成清单」，逐条写明问题与位置。',
  ].join('\n')

  ctx.inject(['subagents'], (sub) => {
    log('subagents injected, rootOf=' + typeof sub.subagents.rootOf)
    sub.on('agent/turn-stopping', ({ agent }) => {
      log('turn-stopping fired')
      if (!autoReview) {
        log('skip: autoReview off')
        return
      }
      const session = agent.session
      const files = changedFiles.get(session)
      log('changed files: ' + (files === undefined ? 'undefined' : files.size))
      if (gateOff.has(session) || reviewing.has(session)) {
        log('skip: gateOff or reviewing')
        return
      }
      if (files === undefined || files.size === 0) return
      const used = reviewCount.get(session) ?? 0
      if (used >= maxAutoReviews) {
        log('skip: max reviews reached ' + used)
        return
      }

      let root
      try {
        root = typeof sub.subagents.rootOf === 'function' ? sub.subagents.rootOf(agent) : agent
      } catch (error) {
        log('skip: rootOf threw ' + (error && error.message ? error.message : error))
        return
      }
      if (root !== agent) {
        log('skip: not root agent')
        return
      }

      const controller = new AbortController()
      reviewing.add(session)
      reviewCount.set(session, used + 1)
      changedFiles.delete(session)
      log('starting activation, files=' + files.size)
      Promise.resolve()
        .then(() => sub.subagents.startActivation({
          provider: 'spawn',
          label: '独立复核',
          prompt: [{ type: 'text', text: reviewPrompt([...files]) }],
          parent: agent,
          signal: controller.signal,
          delivery: 'parent',
        }))
        .then((result) => log('activation started: ' + (result && result.name ? result.name : '?')))
        .catch((error) => log('activation failed: ' + (error && error.message ? error.message : error)))
        .finally(() => { reviewing.delete(session) })
    })
  })
}
