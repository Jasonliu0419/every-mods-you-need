import { segments } from './git'
import { truncateLabel } from './shell'

/**
 * Codex runs Claude starts in Bash (`handoff.sh run` from codex-handoff, or `codex exec`), read from the
 * command, its output and the background task's notification, so the agents section can show them.
 */

export type CodexCall =
  | { kind: 'handoff'; repo: string; round: number; prompt: string; effort: string }
  | { kind: 'exec'; effort?: string; model?: string }

export type CodexReport = { exit?: number; model?: string; session?: string; effort?: string }

export type TaskEnd = { taskId: string; status: string; outputFile?: string; exitCode?: number }

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const DEFAULT_EFFORT = 'xhigh'
const MISMATCH_EXIT = 3
const MAX_SHELL_DEPTH = 3
const SHELLS = new Set(['sh', 'bash', 'zsh'])
const WRAPPERS = new Set(['command', 'exec', 'nohup', 'time'])

function baseName(token: string): string {
  return token.split(/[\\/]/).pop() ?? ''
}

/** The command's arguments without wrappers, or the script string passed to a shell with `-c`. */
function unwrapped(tokens: readonly string[]): string[] | string {
  let i = 0
  for (;;) {
    const token = tokens[i] ?? ''
    if (token === 'env' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || WRAPPERS.has(token)) i++
    else if (token === 'timeout') i += 2
    else if (SHELLS.has(baseName(token))) {
      i++
      while (/^-[ex]+$/.test(tokens[i] ?? '')) i++
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(tokens[i] ?? '')) return tokens[i + 1] ?? ''
    } else return tokens.slice(i)
  }
}

function handoffCall(args: readonly string[]): CodexCall | null {
  const [, verb, repo, round, prompt, effort = DEFAULT_EFFORT] = args
  if (verb !== 'run' || !repo || !round || !/^\d+$/.test(round) || !prompt) return null
  return { kind: 'handoff', repo, round: Number(round), prompt, effort: EFFORTS.has(effort) ? effort : DEFAULT_EFFORT }
}

function execCall(args: readonly string[]): CodexCall | null {
  if (args[1] !== 'exec' && args[1] !== 'e') return null
  const call: { kind: 'exec'; effort?: string; model?: string } = { kind: 'exec' }
  for (let i = 2; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') break
    if (arg === '--help' || arg === '-h') return null
    const equals = arg.indexOf('=')
    const flag = equals === -1 ? arg : arg.slice(0, equals)
    if (flag !== '-c' && flag !== '--config' && flag !== '-m' && flag !== '--model') continue
    const value = equals === -1 ? args[++i] ?? '' : arg.slice(equals + 1)
    if (flag === '-c' || flag === '--config') {
      const effort = /^model_reasoning_effort=["']?(\w+)["']?$/.exec(value)?.[1]
      if (effort) call.effort = effort
    } else if (value) call.model = value
  }
  return call
}

/** The Codex run a Bash command starts, or null when it starts none. Only a segment's own command counts. */
export function codexCallOf(command: string, depth = 0): CodexCall | null {
  for (const segment of segments(command)) {
    const args = unwrapped(segment)
    if (typeof args === 'string') {
      const call = depth < MAX_SHELL_DEPTH ? codexCallOf(args, depth + 1) : null
      if (call) return call
      continue
    }
    const head = args[0] ?? ''
    if (/(^|[\\/])handoff\.sh$/.test(head)) {
      const call = handoffCall(args)
      if (call) return call
    } else if (baseName(head) === 'codex') {
      const call = execCall(args)
      if (call) return call
    }
  }
  return null
}

function repoName(repo: string, cwd: string): string {
  const trimmed = repo.replace(/[\\/]+$/, '')
  if (trimmed === '' || trimmed === '.') return baseName(cwd.replace(/[\\/]+$/, '')) || cwd
  return baseName(trimmed) || trimmed
}

export function codexPlace(call: CodexCall, cwd: string): string {
  return repoName(call.kind === 'handoff' ? call.repo : '.', cwd)
}

export function codexNameOf(description: unknown): string {
  if (typeof description !== 'string') return ''
  return description.replace(/\s+/g, ' ').trim().replace(/^codex\s*[:：·–—-]\s*/i, '')
}

/** The first named ATX heading among the prompt's first 20 nonblank lines. */
export function promptHeading(text: string): string {
  let nonblank = 0
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue
    if (++nonblank > 20) break
    const heading = /^ {0,3}#{1,6}[ \t]+(.+)$/.exec(line)?.[1]?.trim().replace(/#+$/, '').trimEnd()
    if (heading) return heading
  }
  return ''
}

/** The row's title: `Codex · <name>`, with a round for handoffs. */
export function codexLabel(call: CodexCall, cwd: string, name?: string): string {
  const fallback = call.kind === 'handoff' ? codexPlace(call, cwd) : 'exec'
  const label = truncateLabel(name?.trim() || fallback)
  return call.kind === 'handoff' ? `Codex · ${label} · round ${call.round}` : `Codex · ${label}`
}

const known = (value: string | undefined): string | undefined => (value && value !== '?' ? value : undefined)

/** What a run printed: handoff.sh's final round line, model and session, or codex exec's header. */
export function parseCodexOutput(text: string, kind?: CodexCall['kind']): CodexReport {
  const report: CodexReport = {}
  const round = kind === 'exec' ? null : /^round:\s+\d+ \(effort=([^,)]+), exit=(\d+)\)/m.exec(text)
  if (round) {
    report.exit = Number(round[2])
    report.effort = round[1]
  }
  const handoffModel = kind === 'exec' ? null : /^model:\s+(\S+) \/ provider:/m.exec(text)
  const handoffSession = kind === 'exec' ? null : /^session:\s+(\S+)/m.exec(text)
  if (handoffModel) report.model = known(handoffModel[1])
  else {
    const model = /^model: (.+)$/m.exec(text)?.[1]?.trim()
    if (model) report.model = known(model)
  }
  if (handoffSession) report.session = known(handoffSession[1])
  else {
    const session = /^session id: (\S+)/m.exec(text)?.[1]
    if (session) report.session = known(session)
  }
  return report
}

/** An exit code named in error text (`Exit code 3`) or a notification summary (`… (exit code 0)`). */
export function exitCodeOf(text: string): number | undefined {
  const code = /^\s*exit code (\d+)\b/i.exec(text)?.[1] ?? /\bexit code (\d+)\)?\s*$/i.exec(text)?.[1]
  return code === undefined ? undefined : Number(code)
}

const tag = (body: string, name: string): string | undefined =>
  new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1]?.trim()

/** Every background task notification in a prompt's text. */
export function taskNotifications(text: string): TaskEnd[] {
  return [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].flatMap(m => {
    const body = m[1] ?? ''
    const taskId = tag(body, 'task-id')
    const status = tag(body, 'status')
    if (!taskId || !status) return []
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(body)?.[1]
    return [{ taskId, status, outputFile: tag(body, 'output-file') || undefined, exitCode: summary === undefined ? undefined : exitCodeOf(summary) }]
  })
}

/** How a run ended: killed, a model mismatch (handoff.sh exit 3), any other failure, or done. */
export function codexOutcome(status: string, exit: number | undefined): { status: 'done' | 'failed'; note?: string } {
  if (status === 'killed') return { status: 'failed', note: 'killed' }
  if (exit === MISMATCH_EXIT) return { status: 'failed', note: 'model mismatch' }
  if ((exit !== undefined && exit > 0) || status === 'failed') return { status: 'failed' }
  return { status: 'done' }
}
