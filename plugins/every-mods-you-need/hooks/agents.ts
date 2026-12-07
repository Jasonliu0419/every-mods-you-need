import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, StateDollar, ToolCallResult, TurnCompleteInput } from 'claude-code'

import type { AgentRun } from '../types'
import { costOf, isBashRun, norm, windowOf } from './agentsart'
import { type CodexCall, codexCallOf, codexLabel, codexNameOf, codexOutcome, codexPlace, exitCodeOf, parseCodexOutput, promptHeading, taskNotifications } from './codex'
import { bashOutputOf } from './gitstate'
import { isServiceCommand, shellLabel, shellOutcome } from './shell'
import { join } from './tree'
import { has } from './util'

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

async function addRun($: Host, run: AgentRun): Promise<void> {
  await update($, agents, list => [...list.filter(a => a.id !== run.id), run].slice(-MAX_RUNS))
  await update($, agentsNow, () => run.startedAt)
}

function promptPath(prompt: string, cwd: string, home?: string): string {
  const atHome = prompt.startsWith('~/')
  const path = atHome ? prompt.slice(2) : prompt
  if (!path || /[$`~]/.test(path)) return ''
  if (atHome) return home ? join(home, path) : ''
  return /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) ? path : join(cwd, path)
}

async function startCodex($: Host & Pick<EngineInterface, 'session' | 'fs' | 'env'>, id: string, call: CodexCall, given: unknown): Promise<void> {
  const at = await $.clock.now()
  const cwd = await $.session.cwd()
  const name = codexNameOf(given)
  await addRun($, {
    id,
    kind: 'codex',
    type: 'codex',
    description: codexLabel(call, cwd, name),
    place: codexPlace(call, cwd),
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
  })
  if (name || call.kind !== 'handoff') return
  // Track the run before Bash starts; reading its prompt must not hold up the command.
  void (async () => {
    const home = call.prompt.startsWith('~/') ? await $.env.get('HOME') : undefined
    const path = promptPath(call.prompt, cwd, home)
    if (!path) return
    const heading = promptHeading(await $.fs.read(path))
    if (!heading) return
    const description = codexLabel(call, cwd, heading)
    await update($, agents, list => list.map(a => a.id === id ? { ...a, description } : a))
  })().catch(() => undefined)
}

async function startShell($: Host, id: string, description: string): Promise<void> {
  const at = await $.clock.now()
  await addRun($, {
    id, kind: 'shell', type: 'shell', description, model: 'background', status: 'running', startedAt: at,
    contextTokens: 0, contextMax: 0, tokens: 0, costUsd: 0, steps: 0, round: 0,
  })
}

async function settleRun($: Host, id: string, outcome: Outcome, report: { model?: string }): Promise<void> {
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

/** Whether a Bash call was denied or handed to the background rather than finishing now. */
async function heldInBackground($: Host, id: string, result: ToolCallResult): Promise<boolean> {
  if (result.deny !== undefined) {
    await update($, agents, list => list.filter(a => a.id !== id))
    return true
  }
  const { backgroundTaskId } = bashOutputOf(result.isError ? undefined : result.result)
  if (!backgroundTaskId) return false
  await update($, agents, list => list.map((a): AgentRun => (a.id === id ? { ...a, taskId: backgroundTaskId } : a)))
  return true
}

const toolTextOf = (result: ToolCallResult): string => typeof result.result === 'string' ? result.result : result.text ?? ''

async function finishCodexCall($: Host, id: string, kind: CodexCall['kind'], result: ToolCallResult): Promise<void> {
  if (await heldInBackground($, id, result)) return
  const out = bashOutputOf(result.isError ? undefined : result.result)
  const toolText = toolTextOf(result)
  // `codex exec` writes its model header to stderr; handoff.sh prints its summary to stdout.
  const report = parseCodexOutput(out.stderr || out.stdout ? `${out.stderr}\n${out.stdout}` : toolText, kind)
  const exit = report.exit ?? (result.isError ? exitCodeOf(toolText) ?? 1 : 0)
  await settleRun($, id, codexOutcome('completed', exit), report)
}

async function finishShellCall($: Host, id: string, result: ToolCallResult): Promise<void> {
  if (await heldInBackground($, id, result)) return
  const outcome = result.isError ? shellOutcome('failed', exitCodeOf(toolTextOf(result)) || undefined) : shellOutcome('completed', undefined)
  await settleRun($, id, outcome, {})
}

async function tracked($: Host, id: string, run: () => Promise<ToolCallResult>, finish: (result: ToolCallResult) => Promise<void>): Promise<ToolCallResult> {
  let result: ToolCallResult
  try {
    result = await run()
  } catch (error) {
    await settleRun($, id, { status: 'failed' }, {}).catch(() => undefined)
    throw error
  }
  // Store a background task id before returning, so its notification can find the row.
  await finish(result).catch(() => undefined)
  return result
}

function registerBashRuns(on: On): void {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const command = typeof e.command === 'string' ? e.command : ''
    const call = codexCallOf(command)
    if (call) {
      const id = `codex:${e.tool_use_id}`
      await startCodex($, id, call, e.description).catch(() => undefined)
      return tracked($, id, () => next(e), result => finishCodexCall($, id, call.kind, result))
    }
    if (e.run_in_background !== true || e.agentId || isServiceCommand(command)) return next(e)
    const id = `shell:${e.tool_use_id}`
    await startShell($, id, shellLabel(command, e.description)).catch(() => undefined)
    return tracked($, id, () => next(e), result => finishShellCall($, id, result))
  }).catch((_, e, next) => next(e))
}

function registerTaskStop(on: On): void {
  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const result = await next(e)
    try {
      if (result.deny !== undefined || result.isError) return result
      const stopped: unknown = result.result
      const id = has(stopped, 'task_id') && typeof stopped.task_id === 'string' ? stopped.task_id : e.task_id ?? e.shell_id
      if (id === undefined) return result
      const row = (await read($, agents)).find(a => isBashRun(a) && a.status === 'running' && a.taskId === id)
      if (row) await settleRun($, row.id, { status: 'failed', note: 'killed' }, {})
    } catch {
      // Tracking is advisory: a failed state update must not affect TaskStop.
    }
    return result
  }).catch((_, e, next) => next(e))
}

function registerAgentSpawn(on: On): void {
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
}

export function registerAgents(on: On): void {
  registerBashRuns(on)
  registerTaskStop(on)
  registerAgentSpawn(on)

  // A notification delivered into a running turn arrives as an attachment.
  on('prompt.attachment', { type: 'queued_command' }, ($, e, next) => {
    if (!e.agentId && e.text.includes('<task-notification>')) void codexNotified($, e.text).catch(() => undefined)
    return next(e)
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

/** A background Bash run's task notification ends its row. */
export async function codexNotified($: Host & Pick<EngineInterface, 'fs'>, text: string): Promise<void> {
  if (!text.includes('<task-notification>')) return
  const ends = taskNotifications(text)
  if (!ends.length) return
  const list = await read($, agents)
  for (const end of ends) {
    const run = list.find(a => isBashRun(a) && a.status === 'running' && a.taskId === end.taskId)
    if (!run) continue
    if (run.kind === 'shell') {
      await settleRun($, run.id, shellOutcome(end.status, end.exitCode), {})
      continue
    }
    const output = end.outputFile ? String(await $.fs.read(end.outputFile).catch(() => '')) : ''
    const report = parseCodexOutput(output, run.round === 0 ? 'exec' : 'handoff')
    await settleRun($, run.id, codexOutcome(end.status, report.exit ?? end.exitCode), report)
  }
}

/** Mark running Bash rows lost on clear or resume, when their notifications can no longer arrive. */
export async function codexLost($: Host): Promise<void> {
  const at = await $.clock.now()
  await update($, agents, list =>
    list.map((a): AgentRun => (isBashRun(a) && a.status === 'running' ? { ...a, status: 'failed', endedAt: at, stepNote: LOST } : a)),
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
