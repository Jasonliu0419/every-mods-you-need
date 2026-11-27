import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, StateDollar, TurnCompleteInput } from 'claude-code'

import type { AgentRun } from '../types'
import { costOf, norm, windowOf } from './agentsart'

/**
 * Every subagent of the session, tracked as savvy-progress tracks it in its "any" mode:
 * spawned, its usage per model request, and how its turn ended.
 */

export const agents = atom({ plugin: 'every-mods-you-need', key: 'agents' } as const, [], { shape: 'agents-1' })
export const agentsNow = atom({ plugin: 'every-mods-you-need', key: 'agentsNow' } as const, 0, { shape: 'agents-now-1' })
export const agentsDoneCollapsed = atom({ plugin: 'every-mods-you-need', key: 'agentsDoneCollapsed' } as const, false, { shape: 'agents-done-1' })

const MAX_RUNS = 200
const TICK_MS = 1000

export function registerAgents(on: On): void {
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

/** Ticks the running agents' clocks once a second; quiet when nothing runs. Called from filetree's session.start. */
export function startAgentsClock($: StateDollar & Pick<EngineInterface, 'clock'>): void {
  $.clock.every(TICK_MS, () => {
    void (async () => {
      const list = await read($, agents)
      if (!list.some(a => a.status === 'running')) return
      const at = await $.clock.now()
      await update($, agentsNow, () => at)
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
