import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, StateDollar, StreamHook, TurnStepChunk } from 'claude-code'

import type { CardActivity, CardCommit, CardFile, CardNow } from '../types'
import { argScanner, describeCall, keyArg, mergeTouched, plural } from './cardlogic'
import { gitActions } from './git'

/**
 * The "right now" card at the top of the file tree: what Claude is doing and the files it touched.
 * Git (branch, changed files, commits) comes from the tree's own git state, so the card runs no git of its own.
 */

const MAX_TOUCHED = 30
const WAITING: CardNow = { phase: 'waiting', kind: 'think', title: 'Waiting for Claude…', sub: '', id: '', at: 0 }

export const cardNow = atom({ plugin: 'every-mods-you-need', key: 'cardNow' } as const, WAITING, { shape: 'card-now-2' })
export const cardTouched = atom({ plugin: 'every-mods-you-need', key: 'cardTouched' } as const, [], { shape: 'card-touched-2' })
const cardCommit = atom({ plugin: 'every-mods-you-need', key: 'cardCommit' } as const, { settled: null, commitAt: 0 }, { shape: 'card-commit-1' })

type Host = StateDollar & { clock: { now(): Promise<number> } }

let lastDone = ''
const inFlight = new Map<string, CardNow>()
const streamed = new Set<string>()

function isFileKind(kind: CardNow['kind']): boolean {
  return kind === 'read' || kind === 'edit' || kind === 'fail'
}

export function openedLine(files: readonly CardFile[]): string {
  const edited = files.filter(f => f.edited).length
  const opened = files.length - edited
  return [opened ? `opened ${plural(opened, 'file')}` : '', edited ? `edited ${plural(edited, 'file')}` : ''].filter(Boolean).join(', ')
}

async function showRunning($: Host, id: string, activity: CardActivity, at: number, refine = false): Promise<void> {
  const directory = activity.file?.directory
  const running: CardNow = {
    phase: 'active', kind: activity.kind, title: activity.running, id, at,
    sub: directory ? `in ${directory === '.' ? 'the project root' : directory}` : '',
  }
  inFlight.set(id, running)
  await update($, cardNow, (state): CardNow => {
    if (refine && state.phase === 'active' && state.id !== id) return state
    if (activity.kind === 'tool' && (state.phase === 'active' || state.phase === 'thinking') && isFileKind(state.kind)) return state
    return running
  })
}

async function startCall($: Host, id: string, activity: CardActivity): Promise<number> {
  const at = await $.clock.now()
  // A streamed entry now takes its place in the order the tools actually start.
  if (streamed.delete(id)) inFlight.delete(id)
  await showRunning($, id, activity, at)
  const file = activity.file
  if (!file) return at
  const live = file.edited ? { reading: [], editing: [id] } : { reading: [id], editing: [] }
  await update($, cardTouched, list => mergeTouched(list, { ...file, edited: false, hasRead: false, at: 0, ...live }, MAX_TOUCHED))
  return at
}

async function endCall($: Host, id: string, activity: CardActivity, succeeded: boolean, commitFrom: number) {
  inFlight.delete(id)
  const at = await $.clock.now()
  lastDone = !succeeded && 'failed' in activity ? activity.failed : activity.done
  const file = activity.file
  if (file) {
    await update($, cardTouched, list => list.flatMap(entry => {
      if (entry.path !== file.path) return [entry]
      const reading = entry.reading.filter(call => call !== id)
      const editing = entry.editing.filter(call => call !== id)
      const wrote = file.edited && succeeded
      const edited = entry.edited || wrote
      const hasRead = entry.hasRead || (!file.edited && succeeded)
      return hasRead || edited || reading.length || editing.length
        ? [{ ...entry, reading, editing, edited, hasRead, at: wrote ? at : entry.at }]
        : []
    }))
  }
  const files = await read($, cardTouched)
  // The tree certifies the commit; the view reads that outcome.
  if (commitFrom) {
    await update($, cardNow, (): CardNow => ({ phase: 'done', kind: 'commit', title: 'Claude committed', sub: '', id, at: commitFrom }))
    return
  }
  await update($, cardNow, (state): CardNow => {
    if (state.phase === 'done' || state.kind === 'commit') return state
    const sub = openedLine(files)
    if (activity.kind === 'read' || activity.kind === 'edit') {
      return { phase: 'thinking', kind: succeeded ? activity.kind : 'fail', title: succeeded ? activity.done : activity.failed, sub, id, at }
    }
    if (state.phase === 'thinking' && isFileKind(state.kind)) return state
    const latest = [...inFlight.values()].at(-1)
    if (latest) return state.phase === 'active' && state.id === latest.id ? state : latest
    if (state.phase !== 'active' || state.id !== id) return state
    return { phase: 'thinking', kind: 'think', title: 'Claude is thinking', sub: sub || activity.done, id, at }
  })
}

async function dropStreamed($: Host, ids: Iterable<string>): Promise<void> {
  const dropped = new Set<string>()
  for (const id of ids) {
    if (!streamed.delete(id)) continue
    inFlight.delete(id)
    dropped.add(id)
  }
  if (!dropped.size) return
  const [files, at] = await Promise.all([read($, cardTouched), $.clock.now()])
  await update($, cardNow, (state): CardNow => {
    if (state.phase !== 'active' || !dropped.has(state.id) || inFlight.has(state.id)) return state
    return [...inFlight.values()].at(-1) ?? { phase: 'thinking', kind: 'think', title: 'Claude is thinking', sub: openedLine(files), id: '', at }
  })
}

type ToolBlock = {
  id: string
  name: string
  key: string | undefined
  scan: ReturnType<typeof argScanner> | undefined
  settled: boolean
}

function observeTools($: EngineInterface, ids: Set<string>): (chunk: TurnStepChunk) => Promise<void> {
  const blocks = new Map<number, ToolBlock>()
  let cwd: string | undefined
  return async chunk => {
    if (chunk.kind === 'tool') {
      cwd ??= await $.session.cwd()
      const { id, name, index } = chunk
      const key = keyArg(name)
      const scan = key === undefined ? undefined : argScanner(key)
      blocks.set(index, { id, name, key, scan, settled: !scan })
      const at = await $.clock.now()
      ids.add(id)
      streamed.add(id)
      await showRunning($, id, describeCall(name, {}, cwd), at)
    } else if (chunk.kind === 'input') {
      const block = blocks.get(chunk.index)
      if (!block || block.settled || !block.scan || block.key === undefined || cwd === undefined) return
      const value = block.scan(chunk.json)
      if (value === undefined) return
      block.settled = true
      const running = inFlight.get(block.id)
      if (running && streamed.has(block.id)) {
        await showRunning($, block.id, describeCall(block.name, { [block.key]: value }, cwd), running.at, true)
      }
    }
  }
}

const watchTurnStep: StreamHook<'turn.step'> = async function* ($, e, next) {
  if (e.agentId) return yield* next(e)
  await dropStreamed($, streamed).catch(() => {})
  const ids = new Set<string>()
  const observe = observeTools($, ids)
  let keep = false
  try {
    const stream = next(e)
    // Early closure rejects result even if the loop never reaches the await below.
    void stream.result.catch(() => {})
    for await (const chunk of stream) {
      await observe(chunk).catch(() => {})
      yield chunk
    }
    const result = await stream.result
    keep = !next.signal.aborted && result.stopReason === 'tool_use' && result.toolUses.length > 0
    return result
  } finally {
    if (!keep) await dropStreamed($, ids).catch(() => {})
  }
}

export function registerCard(on: On): void {
  // Every tool: the card shows what each call is doing (filetree's own tool.call hook has no matcher).
  on('tool.call', { tool: /^.+$/ }, async ($, e, next) => {
    let activity: CardActivity | undefined
    let startedAt = 0
    try {
      activity = describeCall(e.tool, e, await $.session.cwd())
      startedAt = await startCall($, e.tool_use_id, activity)
    } catch {
      // Missing activity data must never prevent the tool from running.
    }
    let succeeded = false
    try {
      const result = await next(e)
      succeeded = result.deny === undefined && result.isError !== true
      return result
    } finally {
      const command = e.tool === 'Bash' && typeof e.command === 'string' ? e.command : ''
      const commit = succeeded && command !== '' && gitActions(command).some(a => a.verb === 'commit')
      if (activity) await endCall($, e.tool_use_id, activity, succeeded, commit ? startedAt || 1 : 0).catch(() => {})
    }
  }).catch((_, e, next) => next(e))

  // A matcher lets this observer coexist with the agents' unmatched turn.step hook.
  on('turn.step', { turnId: /^/ }, watchTurnStep)
}

/** Called from filetree's own turn.start hook (one unmatched hook per event): a new turn starts thinking. */
export async function cardTurnStart($: Host): Promise<void> {
  lastDone = ''
  inFlight.clear()
  streamed.clear()
  const at = await $.clock.now()
  await update($, cardNow, (): CardNow => ({ phase: 'thinking', kind: 'think', title: 'Claude is thinking', sub: '', id: '', at })).catch(() => {})
}

/** Called from filetree's own turn.complete hook: the card settles on what the turn did. */
export async function cardTurnComplete($: Host): Promise<void> {
  for (const id of streamed) inFlight.delete(id)
  streamed.clear()
  try {
    const at = await $.clock.now()
    const files = await read($, cardTouched)
    const done = lastDone
    await update($, cardNow, (state): CardNow => state.kind === 'commit' ? state : ({ phase: 'done', kind: 'done', id: '', at, title: done || 'Claude is done', sub: openedLine(files) }))
  } catch {
    // Advisory only.
  }
}

/** Keep the outcome even after the git log drops it and across plugin reloads. */
export async function recordCardCommit($: StateDollar, commit: NonNullable<CardCommit['settled']>): Promise<void> {
  await update($, cardCommit, cur => ({
    settled: commit.at >= (cur.settled?.at ?? 0) ? commit : cur.settled,
    commitAt: commit.state === 'done' ? Math.max(cur.commitAt, commit.at) : cur.commitAt,
  }))
}

/** What the card draws; read here, beside the atoms, so a drawing that calls it subscribes to them. */
export async function readCard($: StateDollar): Promise<{ now: CardNow; files: CardFile[]; commit: CardCommit }> {
  const [now, files, commit] = await Promise.all([read($, cardNow), read($, cardTouched), read($, cardCommit)])
  return { now, files, commit }
}
