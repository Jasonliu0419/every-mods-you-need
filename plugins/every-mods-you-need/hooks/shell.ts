import { segments } from './git'

function commandLabel(command: string): string {
  const first = segments(command, [], true)[0]?.join(' ').trim()
  if (first) return first
  const line = command.split('\n', 1)[0] ?? ''
  // A line with only a redirect or a separator has no command to name.
  return /^\s*(?:\d*[<>]|[|;&])/.test(line) ? '' : line
}

/** Describe the background command in a single short line. */
export function shellLabel(command: string, description: unknown): string {
  const given = typeof description === 'string' ? description.trim() : ''
  const label = (given || commandLabel(command)).replace(/\s+/g, ' ').trim()
  const chars = Array.from(label)
  return chars.length > 60 ? `${chars.slice(0, 59).join('')}…` : label || 'bash'
}

/** Ordinary Bash exits keep their number, including exit 3. */
export function shellOutcome(status: string, exit: number | undefined): { status: 'done' | 'failed'; note?: string } {
  if (status === 'killed') return { status: 'failed', note: 'killed' }
  if (exit !== undefined && exit > 0) return { status: 'failed', note: `exit ${exit}` }
  return { status: status === 'failed' && exit === undefined ? 'failed' : 'done' }
}
