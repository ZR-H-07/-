window.__ModuleLoader__.load({
  id: '@local/running-tasks',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useId, useRef, useState } = React

    const CHANNEL = '/running-tasks'
    const METHOD = 'snapshot'
    const POLL_MS = 500
    const IDLE_POLL_MS = 1000

    const en = {
      title: 'Running tasks',
      loading: 'Checking live work…',
      idle: 'Nothing is running in this session',
      parallelWithRoot: '{agents} agents in parallel (including this session) · tool calls: {tools}',
      parallelSubagents: '{agents} subagents in parallel · tool calls: {tools}',
      subagentActive: '1 subagent running · tool calls: {tools}',
      sessionActive: 'This session is running · tool calls: {tools}',
      error: 'Live status unavailable',
      stale: 'Refresh failed; showing the last update.',
      partial: 'Some subagent information is unavailable.',
      mainSession: 'This session',
      subagentRun: 'Subagent running',
      externalRun: 'External subagent running',
      toolCalls: 'tool calls: {count}',
      running: 'Running',
      external: 'External subagent',
      noAgents: 'No agents are running.',
      expand: 'Show running tasks',
      collapse: 'Hide running tasks',
      agentsList: 'Running agents',
    }

    const zh = {
      title: '运行中任务',
      loading: '正在读取实时状态…',
      idle: '当前会话没有正在执行的任务',
      parallelWithRoot: '并行运行 {agents} 个智能体（含本会话）· 工具调用：{tools}',
      parallelSubagents: '并行运行 {agents} 个子智能体 · 工具调用：{tools}',
      subagentActive: '1 个子智能体运行中 · 工具调用：{tools}',
      sessionActive: '本会话运行中 · 工具调用：{tools}',
      error: '无法读取实时状态',
      stale: '实时刷新失败，正在显示上一次结果。',
      partial: '部分子智能体信息不可用。',
      mainSession: '本会话',
      subagentRun: '子智能体运行中',
      externalRun: '外部子智能体运行中',
      toolCalls: '工具调用：{count}',
      running: '运行中',
      external: '外部子智能体',
      noAgents: '没有正在运行的智能体。',
      expand: '显示运行中任务',
      collapse: '收起运行中任务',
      agentsList: '运行中的智能体',
    }

    const CSS = `
.dsh-rt-root{position:relative;box-sizing:border-box;flex:none;overflow:hidden;margin:0 auto;width:calc(100% - var(--dsh-composer-side-clearance, 0px) - var(--dsh-composer-side-clearance, 0px) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px));max-width:calc(var(--dsh-composer-card-max-width, 100%) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px) - var(--dsh-composer-dock-inset, 0px));border:0;--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg, 12px);background:var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));backdrop-filter:var(--dsw-menu-backdrop-filter);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.dsh-rt-root *{box-sizing:border-box}
.dsh-rt-frame{display:flex;flex-direction:column;gap:8px;padding:6px 12px}
.dsh-rt-head{display:flex;align-items:center;gap:10px;width:100%;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:start;cursor:pointer}
.dsh-rt-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-rt-lead{display:grid;flex:none;place-items:center;width:16px;height:16px}
.dsh-rt-dot{width:8px;height:8px;border-radius:999px;background:var(--dsw-alias-state-idle-primary)}
.dsh-rt-dot[data-active=true]{background:var(--dsw-alias-state-success-primary)}
.dsh-rt-dot[data-stale=true]{background:var(--dsw-alias-state-warn-primary)}
@media (prefers-reduced-motion:no-preference){.dsh-rt-dot[data-active=true]{animation:dsh-rt-pulse 1.8s ease-in-out infinite}}
@keyframes dsh-rt-pulse{0%,100%{opacity:1}50%{opacity:.4}}
.dsh-rt-title{flex:none;font-size:13px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dsh-rt-partial{flex:none;display:inline-grid;place-items:center;width:16px;height:16px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 18%,transparent);color:var(--dsw-alias-state-warn-primary);font-size:11px;font-weight:600;line-height:1}
.dsh-rt-summary{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dsh-rt-chevron{display:grid;flex:none;place-items:center;width:16px;height:16px;color:var(--dsw-alias-label-secondary);transition:transform 120ms ease}
.dsh-rt-chevron[data-open=true]{transform:rotate(90deg)}
.dsh-rt-panel{display:flex;flex-direction:column;gap:8px;min-width:0}
.dsh-rt-panel[hidden]{display:none}
.dsh-rt-list{display:flex;flex-direction:column;gap:8px;max-height:180px;margin:0;padding:0;overflow-y:auto;list-style:none}
.dsh-rt-list[data-stale=true]{opacity:.6}
.dsh-rt-agent{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsh-rt-agent-head{display:flex;align-items:baseline;gap:6px;min-width:0}
.dsh-rt-agent-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:20px;font-weight:500}
.dsh-rt-agent-sub{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-rt-agent-status{margin-inline-start:auto;flex:none;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-rt-tools{display:flex;flex-direction:column;gap:2px;margin:0;padding:0 0 0 10px;list-style:none;border-inline-start:1px solid var(--dsw-alias-border-l1)}
.dsh-rt-tool{display:flex;align-items:baseline;gap:6px;min-width:0;font-size:12px;line-height:18px}
.dsh-rt-tool-name{flex:none;color:var(--dsw-alias-label-secondary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.dsh-rt-tool-summary{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.dsh-rt-time{flex:none;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
.dsh-rt-note{margin:0;color:var(--dsw-alias-state-warn-primary);font-size:12px;line-height:18px}
.dsh-rt-empty{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.dsh-rt-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
@media (prefers-reduced-motion:reduce){.dsh-rt-chevron{transition:none}}
`

    function formatElapsed(ms) {
      const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000))
      if (totalSeconds < 60) return `${totalSeconds}s`
      const minutes = Math.floor(totalSeconds / 60)
      const seconds = totalSeconds % 60
      if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
      const hours = Math.floor(minutes / 60)
      return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
    }

    function shortId(id) {
      if (typeof id !== 'string') return '?'
      return id.length <= 8 ? id : id.slice(0, 8)
    }

    function agentLabels(agent, t) {
      const agentText = agent.path || agent.name || null
      let primary
      if (agent.label) primary = agent.label
      else if (agent.isRoot && (!agentText || agentText === 'lead')) primary = t('mainSession')
      else if (agentText) primary = agentText
      else if (agent.local === false) {
        primary = agent.provider ? `${t('external')} · ${agent.provider}` : t('external')
      } else primary = shortId(agent.id)

      let secondary = null
      if (agent.label) {
        if (agentText) secondary = agentText
        else if (agent.local === false && agent.provider) secondary = agent.provider
      }
      return { primary, secondary }
    }

    function agentStatus(agent, t) {
      let text
      if (agent.status === 'tools') text = t('toolCalls', { count: agent.tools.length })
      else if (agent.status === 'run') text = agent.local === false ? t('externalRun') : t('subagentRun')
      else text = t('running')

      const elapsed = agent.runElapsedMs ?? agent.turnElapsedMs
      return typeof elapsed === 'number' ? `${text} · ${formatElapsed(elapsed)}` : text
    }

    function AgentRow({ agent, t }) {
      const labels = agentLabels(agent, t)
      const indent = Math.min(Math.max(agent.depth ?? 0, 0), 8) * 14
      return h('li', {
        className: 'dsh-rt-agent',
        'data-status': agent.status,
        style: { paddingInlineStart: `${indent}px` },
      },
        h('div', { className: 'dsh-rt-agent-head' },
          h('span', {
            className: 'dsh-rt-agent-name',
            title: agent.label || labels.primary,
          }, labels.primary),
          labels.secondary
            ? h('span', { className: 'dsh-rt-agent-sub', title: labels.secondary }, labels.secondary)
            : null,
          h('span', { className: 'dsh-rt-agent-status' }, agentStatus(agent, t)),
        ),
        agent.tools.length > 0
          ? h('ul', { className: 'dsh-rt-tools' },
              agent.tools.map((tool, index) => h('li', {
                key: `${tool.callId}-${index}`,
                className: 'dsh-rt-tool',
              },
                h('span', { className: 'dsh-rt-tool-name' }, tool.name),
                tool.summary
                  ? h('span', {
                      className: 'dsh-rt-tool-summary',
                      title: tool.summary,
                    }, tool.summary)
                  : null,
                h('span', { className: 'dsh-rt-time' }, formatElapsed(tool.elapsedMs)),
              )))
            : null,
      )
    }

    function RunningTasks({ sessionId, t, load }) {
      const [rawSnapshot, setRawSnapshot] = useState(null)
      const [failure, setFailure] = useState(null)
      const [open, setOpen] = useState(false)
      const [manual, setManual] = useState(false)
      const loadRef = useRef(load)
      loadRef.current = load
      const bodyId = useId()

      const snapshot = rawSnapshot && rawSnapshot.sessionId === sessionId ? rawSnapshot : null
      const failed = failure === sessionId
      const counts = snapshot?.counts ?? { agents: 0, tools: 0 }
      const activeAgents = snapshot ? snapshot.agents.length : 0
      const activeSubagents = snapshot ? snapshot.agents.filter(agent => !agent.isRoot).length : 0
      const rootActive = snapshot ? snapshot.agents.some(agent => agent.isRoot) : false
      const active = activeAgents > 0
      const noteworthy = snapshot !== null && active && (activeSubagents > 0 || counts.tools > 0)
      const hasSnapshot = snapshot !== null

      useEffect(() => {
        let stopped = false
        let timer = 0
        let controller = null
        let inFlight = false
        let nextDelay = POLL_MS

        setRawSnapshot(null)
        setFailure(null)
        setOpen(false)
        setManual(false)

        function schedule() {
          if (!stopped) timer = setTimeout(tick, nextDelay)
        }

        async function tick() {
          if (stopped) return
          if (typeof document !== 'undefined' && document.hidden) {
            nextDelay = IDLE_POLL_MS
            schedule()
            return
          }
          if (inFlight) return
          inFlight = true
          controller = new AbortController()
          try {
            const result = await loadRef.current(sessionId, controller.signal)
            if (stopped) return
            if (!result || result.ok !== true) {
              throw new Error(result?.error?.message ?? 'running status unavailable')
            }
            const value = result.value
            if (!value || typeof value !== 'object' || !Array.isArray(value.agents)) {
              throw new Error('running status payload is invalid')
            }
            nextDelay = (value.counts?.agents ?? value.agents.length) > 0 ? POLL_MS : IDLE_POLL_MS
            setRawSnapshot(previous => {
              if (value.agents.length === 0 && previous
                && previous.sessionId === value.sessionId
                && previous.agents?.length === 0
                && previous.partial === value.partial) return previous
              return value
            })
            setFailure(null)
          } catch (error) {
            if (!stopped && error?.name !== 'AbortError') setFailure(sessionId)
          } finally {
            inFlight = false
            schedule()
          }
        }

        function onVisibility() {
          if (stopped || inFlight) return
          if (typeof document === 'undefined' || document.hidden) return
          clearTimeout(timer)
          tick()
        }

        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
        tick()
        return () => {
          stopped = true
          clearTimeout(timer)
          controller?.abort()
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [sessionId])

      useEffect(() => {
        if (noteworthy && !manual) setOpen(true)
      }, [noteworthy, manual])

      useEffect(() => {
        if (hasSnapshot && !active) {
          setOpen(false)
          setManual(false)
        }
      }, [hasSnapshot, active])

      let summary
      if (!snapshot) summary = failed ? t('error') : t('loading')
      else if (failed) summary = t('error')
      else if (!active) summary = t('idle')
      else if (activeAgents > 1) {
        summary = rootActive
          ? t('parallelWithRoot', { agents: activeAgents, tools: counts.tools })
          : t('parallelSubagents', { agents: activeAgents, tools: counts.tools })
      } else if (rootActive) summary = t('sessionActive', { tools: counts.tools })
      else summary = t('subagentActive', { tools: counts.tools })

      const notes = []
      if (snapshot?.partial) {
        notes.push(h('p', { key: 'partial', className: 'dsh-rt-note' }, t('partial')))
      }
      if (failed) {
        notes.push(h('p', { key: 'failure', className: 'dsh-rt-note' }, snapshot ? t('stale') : t('error')))
      }

      let content = null
      if (snapshot && snapshot.agents.length > 0) {
        content = h('ul', {
          className: 'dsh-rt-list',
          'aria-label': t('agentsList'),
          'data-stale': failed ? 'true' : 'false',
        }, snapshot.agents.map(agent => h(AgentRow, { key: agent.id, agent, t })))
      } else if (!failed) {
        content = h('p', { className: 'dsh-rt-empty' }, snapshot ? t('noAgents') : t('loading'))
      }

      return h('section', { className: 'dsh-rt-root', 'aria-label': t('title') },
        h('style', null, CSS),
        h('span', {
          className: 'dsh-rt-sr',
          role: 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
        }, summary),
        h('div', { className: 'dsh-rt-frame' },
          h('button', {
            type: 'button',
            className: 'dsh-rt-head',
            'aria-expanded': open,
            'aria-controls': bodyId,
            title: open ? t('collapse') : t('expand'),
            onClick: () => {
              if (active) setManual(true)
              setOpen(value => !value)
            },
          },
            h('span', { className: 'dsh-rt-lead', 'aria-hidden': 'true' },
              h('span', {
                className: 'dsh-rt-dot',
                'data-active': active && !failed ? 'true' : 'false',
                'data-stale': failed ? 'true' : 'false',
              }),
            ),
            h('span', { className: 'dsh-rt-title' }, t('title')),
            snapshot?.partial
              ? h('span', {
                  className: 'dsh-rt-partial',
                  role: 'img',
                  'aria-label': t('partial'),
                  title: t('partial'),
                }, '!')
              : null,
            h('span', { className: 'dsh-rt-summary' }, summary),
            h('svg', {
              className: 'dsh-rt-chevron',
              'data-open': open ? 'true' : 'false',
              width: 12,
              height: 12,
              viewBox: '0 0 12 12',
              fill: 'none',
              'aria-hidden': 'true',
            }, h('path', {
              d: 'M4 2.5 7.5 6 4 9.5',
              stroke: 'currentColor',
              strokeWidth: 1.5,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            })),
          ),
          h('div', {
            id: bodyId,
            className: 'dsh-rt-panel',
            hidden: !open,
          }, [...notes, content]),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register('runningTasks', { en, zh }),
          'running-tasks: labels',
        )
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'running-tasks',
          order: 30,
          locale: 'runningTasks',
          inject: () => ({
            load: (sessionId, signal) => ctx.connection.rpc.call(
              CHANNEL,
              METHOD,
              { sessionId },
              signal,
            ),
          }),
        }, RunningTasks))
      },
    }
  },
})
