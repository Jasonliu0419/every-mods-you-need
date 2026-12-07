import { segments } from './git'

const SERVICE_SUBCOMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['expo', ['start', 'run:ios', 'run:android']],
  ['react-native', ['start', 'run-ios', 'run-android']],
  ['metro', ['']],
  ['npm', ['start']],
  ['pnpm', ['dev', 'start']],
  ['yarn', ['dev', 'start']],
  ['bun', ['dev']],
  ['vite', ['', 'dev', 'serve', 'preview']],
  ['next', ['dev', 'start']],
  ['xcrun', ['simctl']],
  ['emulator', ['-avd']],
])
const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun']
const SERVICE_SCRIPTS = ['dev', 'start', 'serve', 'preview']

function baseName(token = ''): string {
  return token.slice(token.lastIndexOf('/') + 1)
}

/** Whether any segment launches a dev server or simulator. */
export function isServiceCommand(command: string): boolean {
  return segments(command, [], true).some(tokens => {
    let i = 0
    while (tokens[i] === 'env' || /^[A-Za-z_]\w*=/.test(tokens[i] ?? '')) i++
    const runner = baseName(tokens[i])
    const arg = tokens[i + 1]
    if (runner === 'npx' || runner === 'bunx') {
      i++
      while (tokens[i]?.startsWith('-')) i++
    } else if (runner === 'pnpm' && arg === 'exec') {
      i += 2
    } else if (runner === 'yarn' || runner === 'pnpm' || runner === 'bun') {
      const tool = baseName(arg)
      if (SERVICE_SUBCOMMANDS.has(tool) && !PACKAGE_MANAGERS.includes(tool)) i++
    }

    const [executable, sub = '', target = ''] = tokens.slice(i)
    const head = baseName(executable)
    if (head === 'open') return sub === '-a' && (target === 'Simulator' || target === 'Simulator.app')
    if (sub === 'run' && PACKAGE_MANAGERS.includes(head)) return SERVICE_SCRIPTS.includes(target)
    const verb = (head === 'vite' || head === 'metro') && sub.startsWith('-') ? '' : sub
    return SERVICE_SUBCOMMANDS.get(head)?.includes(verb) ?? false
  })
}

function commandLabel(command: string): string {
  const first = segments(command, [], true)[0]?.join(' ').trim()
  if (first) return first
  const line = command.split('\n', 1)[0] ?? ''
  // A line with only a redirect or a separator has no command to name.
  return /^\s*(?:\d*[<>]|[|;&])/.test(line) ? '' : line
}

export function truncateLabel(label: string): string {
  const chars = Array.from(label)
  return chars.length > 60 ? `${chars.slice(0, 59).join('')}…` : label
}

/** Describe the background command in a single short line. */
export function shellLabel(command: string, description: unknown): string {
  const given = typeof description === 'string' ? description.trim() : ''
  const label = (given || commandLabel(command)).replace(/\s+/g, ' ').trim()
  return truncateLabel(label || 'bash')
}

/** Ordinary Bash exits keep their number, including exit 3. */
export function shellOutcome(status: string, exit: number | undefined): { status: 'done' | 'failed'; note?: string } {
  if (status === 'killed') return { status: 'failed', note: 'killed' }
  if (exit !== undefined && exit > 0) return { status: 'failed', note: `exit ${exit}` }
  return { status: status === 'failed' && exit === undefined ? 'failed' : 'done' }
}
