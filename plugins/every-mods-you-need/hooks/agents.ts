import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, StateDollar, ToolCallResult, TurnCompleteInput } from 'claude-code'

import type { AgentRun } from '../types'
import { costOf, norm, windowOf } from './agentsart'
import { type CodexCall, type CodexReport, codexCallOf, codexLabel, codexOutcome, exitCodeOf, parseCodexOutput, taskNotifications } from './codex'
import { bashOutputOf } from './gitstate'

/**
 * Every subagent of the session, tracked as savvy-progress tracks it in its "any" mode:
 * spawned, its usage per model request, and how its turn ended.
 */

export const agents = atom({ plugin: 'every-mods-you-need', key: 'agents' } as const, [], { shape: 'agents-1' })
export const agentsNow = atom({ plugin: 'every-mods-you-need', key: 'agentsNow' } as const, 0, { shape: 'agents-now-1' })
export const agentsDoneCollapsed = atom({ plugin: 'every-mods-you-need', key: 'agentsDoneCollapsed' } as const, false, { shape: 'agents-done-1' })

const MAX_RUNS = 200
const TICK_MS = 1000
const RECENT_MS = 90_000

type Host = StateDollar & Pick<EngineInterface, 'clock'>
type Outcome = { status: 'done' | 'failed'; note?: string }

const LOST = 'lost (session ended)'

async function startCodex($: Host & Pick<EngineInterface, 'session'>, id: string, call: CodexCall): Promise<void> {
  const at = await $.clock.now()
  const description = codexLabel(call, await $.session.cwd())
  const run: AgentRun = {
    id,
    kind: 'codex',
    type: 'codex',
    description,
    model: call.kind === 'exec' && call.model ? call.model : 'codex',
    ...(call.effort ? { effort: call.effort } : {}),
    status: 'running',
    startedAt: at,
    contextTokens: 0,
    contextMax: 0,
    tokens: 0,
    costUsd: 0,
    steps: 0,
    // Handoffs show their round in the description; direct execs have no round.
    round: call.kind === 'handoff' ? 1 : 0,
  }
  await update($, agents, list => [...list.filter(a => a.id !== id), run].slice(-MAX_RUNS))
  await update($, agentsNow, () => at)
}

async function settleCodex($: Host, id: string, outcome: Outcome, report: CodexReport): Promise<void> {
  const at = await $.clock.now()
  await update($, agents, list =>
    list.map((a): AgentRun =>
      a.id !== id || a.status !== 'running'
        ? a
        : {
            ...a,
            status: outcome.status,
            endedAt: at,
            model: report.model ?? a.model,
            ...(outcome.note ? { stepNote: outcome.note } : {}),
          },
    ),
  )
  await update($, agentsNow, () => at)
}

/** A Codex call's own result: denied (no run), handed to the background (await its notification), or finished. */
async function finishCodexCall($: Host, id: string, kind: CodexCall['kind'], result: ToolCallResult): Promise<void> {
  if (result.deny !== undefined) {
    await update($, agents, list => list.filter(a => a.id !== id))
    return
  }
  const out = bashOutputOf(result.isError ? undefined : result.result)
  if (out.backgroundTaskId) {
    await update($, agents, list => list.map((a): AgentRun => (a.id === id ? { ...a, taskId: out.backgroundTaskId } : a)))
    return
  }
  const toolText = typeof result.result === 'string' ? result.result : result.text ?? ''
  // `codex exec` writes its model header to stderr; handoff.sh prints its summary to stdout.
  const report = parseCodexOutput(out.stderr || out.stdout ? `${out.stderr}\n${out.stdout}` : toolText, kind)
  const exit = report.exit ?? (result.isError ? exitCodeOf(toolText) ?? 1 : 0)
  await settleCodex($, id, codexOutcome('completed', exit), report)
}

export function registerAgents(on: On): void {
  // A Codex run started from Bash joins the section as its own crab; every other command passes untouched.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const call = typeof e.command === 'string' ? codexCallOf(e.command) : null
    if (!call) return next(e)
    const id = `codex:${e.tool_use_id}`
    await startCodex($, id, call).catch(() => undefined)
    let result: ToolCallResult
    try {
      result = await next(e)
    } catch (error) {
      await settleCodex($, id, { status: 'failed' }, {}).catch(() => undefined)
      throw error
    }
    // Before returning, so a background run's task id is stored before its notification can arrive.
    await finishCodexCall($, id, call.kind, result).catch(() => undefined)
    return result
  }).catch((_, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    // Without an agent id no later event names this run (a remote agent, a spawn answered above us): it would
    // stay "running" forever and keep the clock redrawing the whole tree, so it is not tracked.
    if (started.deny !== undefined || !started.agentId) return started
    try {
      const at = await $.clock.now()
      await update($, agents, list => {
        const round = 1 + list.filter(a => norm(a.description) === norm(e.description) && e.description).length
        const run: AgentRun = {
          id: started.agentId ?? e.tool_use_id,
          agentId: started.agentId,
          type: e.subagentType,
          description: e.description,
          model: started.model,
          status: 'running',
          startedAt: at,
          contextTokens: 0,
          contextMax: windowOf(started.model),
          tokens: 0,
          costUsd: 0,
          steps: 0,
          round,
        }
        return [...list.filter(a => a.id !== run.id), run].slice(-MAX_RUNS)
      })
      await update($, agentsNow, () => at)
    } catch {
      // The section is advisory: a failed write never stops the subagent.
    }
    return started
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const agentId = e.agentId
    const usage = result.usage
    if (!agentId || !usage) return result
    const model = usage.model || e.model
    const tokens = (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.output_tokens || 0)
    await update($, agents, list =>
      list.map((a): AgentRun =>
        a.agentId !== agentId
          ? a
          : {
              ...a,
              model,
              effort: typeof e.effort === 'string' ? e.effort : a.effort,
              status: 'running',
              endedAt: undefined,
              contextTokens: tokens,
              contextMax: windowOf(model),
              tokens: a.tokens + tokens,
              costUsd: a.costUsd + costOf(model, usage, true),
              steps: a.steps + 1,
            },
      ),
    ).catch(() => undefined)
    return result
  })
}

/** Called from filetree's own turn.complete hook: a subagent's turn ends its row. */
export async function agentTurnComplete($: StateDollar & Pick<EngineInterface, 'clock'>, e: TurnCompleteInput): Promise<void> {
  const agentId = e.agentId
  if (!agentId) return
  try {
    const at = await $.clock.now()
    await update($, agents, list =>
      list.map((a): AgentRun => {
        if (a.agentId !== agentId) return a
        const usage = a.steps === 0 ? e.usage : undefined
        return {
          ...a,
          status: e.reason === 'answer' ? 'done' : 'failed',
          endedAt: at,
          ...(usage
            ? {
                model: usage.model || a.model,
                tokens: usage.input_tokens + usage.output_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens,
                costUsd: costOf(usage.model || a.model, usage, false),
              }
            : {}),
        }
      }),
    )
    await update($, agentsNow, () => at)
  } catch {
    // Advisory only.
  }
}

/** Called from filetree's own prompt.submit hook: a background Codex run's notification ends its row. */
export async function codexNotified($: Host & Pick<EngineInterface, 'fs'>, text: string): Promise<void> {
  if (!text.includes('<task-notification>')) return
  const ends = taskNotifications(text)
  if (!ends.length) return
  const list = await read($, agents)
  for (const end of ends) {
    const run = list.find(a => a.kind === 'codex' && a.status === 'running' && a.taskId === end.taskId)
    if (!run) continue
    const output = end.outputFile ? String(await $.fs.read(end.outputFile).catch(() => '')) : ''
    const report = parseCodexOutput(output, run.round === 0 ? 'exec' : 'handoff')
    await settleCodex($, run.id, codexOutcome(end.status, report.exit ?? end.exitCode), report)
  }
}

/** Called from filetree's own session.end hook on /clear or resume: no notification will end these runs. */
export async function codexLost($: Host): Promise<void> {
  const at = await $.clock.now()
  await update($, agents, list =>
    list.map((a): AgentRun => (a.kind === 'codex' && a.status === 'running' ? { ...a, status: 'failed', endedAt: at, stepNote: LOST } : a)),
  )
  await update($, agentsNow, () => at)
}

const inRunningSection = (a: AgentRun, at: number): boolean =>
  a.status === 'running' || (a.endedAt !== undefined && at - a.endedAt < RECENT_MS)

export function splitAgents(list: readonly AgentRun[], at: number): { running: AgentRun[]; finished: AgentRun[] } {
  const running: AgentRun[] = []
  const finished: AgentRun[] = []
  for (const a of list.toReversed()) (inRunningSection(a, at) ? running : finished).push(a)
  return { running, finished }
}

/** Redraw every second while Running has rows, including the tick that moves the last one to Finished. */
export function startAgentsClock($: StateDollar & Pick<EngineInterface, 'clock'>): void {
  $.clock.every(TICK_MS, () => {
    void (async () => {
      const list = await read($, agents)
      if (!list.length) return
      // Use the last published time so a row can cross the cutoff on the next redraw.
      const previous = await read($, agentsNow)
      if (!list.some(a => inRunningSection(a, previous))) return
      const at = await $.clock.now()
      await update($, agentsNow, now => Math.max(now, at))
    })().catch(() => undefined)
  })
}

export async function toggleDone($: StateDollar): Promise<void> {
  await update($, agentsDoneCollapsed, v => !v)
}

/** What the section draws; read here, beside the atoms, so a drawing that calls it subscribes to them. */
export async function readAgents($: StateDollar): Promise<{ list: AgentRun[]; at: number; isDoneCollapsed: boolean }> {
  const [list, now, isDoneCollapsed] = await Promise.all([read($, agents), read($, agentsNow), read($, agentsDoneCollapsed)])
  return { list, at: Math.max(now, ...list.map(a => a.startedAt), 0), isDoneCollapsed }
}
