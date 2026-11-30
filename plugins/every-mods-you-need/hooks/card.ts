import { atom, read, update } from 'claude-code'
import type { On, StateDollar } from 'claude-code'

import type { CardActivity, CardFile, CardNow } from '../types'
import { describeCall, mergeTouched, plural } from './cardlogic'
import { gitActions } from './git'

/**
 * The "right now" card at the top of the file tree: what Claude is doing and the files it touched.
 * Git (branch, changed files, commits) comes from the tree's own git state, so the card runs no git of its own.
 */

const MAX_TOUCHED = 30
const WAITING: CardNow = { phase: 'waiting', kind: 'think', title: 'Waiting for Claude…', sub: '', id: '', at: 0 }

export const cardNow = atom({ plugin: 'every-mods-you-need', key: 'cardNow' } as const, WAITING, { shape: 'card-now-2' })
export const cardTouched = atom({ plugin: 'every-mods-you-need', key: 'cardTouched' } as const, [], { shape: 'card-touched-2' })

type Host = StateDollar & { clock: { now(): Promise<number> } }

let lastDone = ''
const inFlight = new Map<string, CardNow>()

function isFileKind(kind: CardNow['kind']): boolean {
  return kind === 'read' || kind === 'edit' || kind === 'fail'
}

export function openedLine(files: readonly CardFile[]): string {
  const edited = files.filter(f => f.edited).length
  const opened = files.length - edited
  return [opened ? `opened ${plural(opened, 'file')}` : '', edited ? `edited ${plural(edited, 'file')}` : ''].filter(Boolean).join(', ')
}

async function startCall($: Host, id: string, activity: CardActivity): Promise<number> {
  const at = await $.clock.now()
  const directory = activity.file?.directory
  const running: CardNow = {
    phase: 'active', kind: activity.kind, title: activity.running, id, at,
    sub: directory ? `in ${directory === '.' ? 'the project root' : directory}` : '',
  }
  inFlight.set(id, running)
  await update($, cardNow, (state): CardNow => {
    if (activity.kind === 'tool' && (state.phase === 'active' || state.phase === 'thinking') && isFileKind(state.kind)) return state
    return running
  })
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
  // A commit: the tree certifies it (HEAD moved) in its activity log; the view reads the outcome from there.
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
}

/** Called from filetree's own turn.start hook (one unmatched hook per event): a new turn starts thinking. */
export async function cardTurnStart($: Host): Promise<void> {
  lastDone = ''
  inFlight.clear()
  const at = await $.clock.now()
  await update($, cardNow, (): CardNow => ({ phase: 'thinking', kind: 'think', title: 'Claude is thinking', sub: '', id: '', at })).catch(() => {})
}

/** Called from filetree's own turn.complete hook: the card settles on what the turn did. */
export async function cardTurnComplete($: Host): Promise<void> {
  try {
    const at = await $.clock.now()
    const files = await read($, cardTouched)
    const done = lastDone
    await update($, cardNow, (state): CardNow => state.kind === 'commit' ? state : ({ phase: 'done', kind: 'done', id: '', at, title: done || 'Claude is done', sub: openedLine(files) }))
  } catch {
    // Advisory only.
  }
}

/** What the card draws; read here, beside the atoms, so a drawing that calls it subscribes to them. */
export async function readCard($: StateDollar): Promise<{ now: CardNow; files: CardFile[] }> {
  const [now, files] = await Promise.all([read($, cardNow), read($, cardTouched)])
  return { now, files }
}
