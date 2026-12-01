import type { CardActivity, CardFile, CardKind } from '../types'

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

export function isEditTool(tool: string): boolean {
  return EDIT_TOOLS.has(tool)
}

export function keyArg(tool: string): string | undefined {
  if (isEditTool(tool) || tool === 'Read') return tool === 'NotebookEdit' ? 'notebook_path' : 'file_path'
  if (tool === 'Bash') return 'command'
  if (tool === 'Grep' || tool === 'Glob') return 'pattern'
  return undefined
}

function decodeString(raw: string[]): string | undefined {
  try {
    return JSON.parse('"' + raw.join('') + '"') as string
  } catch {
    return undefined
  }
}

// Buffer only top-level property names and the requested string, never the other values.
export function argScanner(key: string): (piece: string) => string | undefined {
  let depth = 0
  let rootObject = false
  let inString = false
  let escaped = false
  let property: 'key' | 'colon' | 'value' | 'comma' = 'key'
  let lastKey: string | undefined
  let capture: 'key' | 'value' | undefined
  let found: string | undefined
  const raw: string[] = []
  return piece => {
    if (found !== undefined) return found
    for (const char of piece) {
      if (inString) {
        if (char === '"' && !escaped) {
          inString = false
          if (capture) {
            const decoded = decodeString(raw)
            raw.length = 0
            if (capture === 'key') lastKey = decoded
            else if (decoded !== undefined) return (found = decoded)
          }
        } else {
          if (capture) raw.push(char)
          escaped = !escaped && char === '\\'
        }
        continue
      }
      capture = undefined
      if (rootObject && depth === 1) {
        if (char === ',') property = 'key'
        else if (property === 'key' && char === '"') {
          capture = 'key'
          property = 'colon'
        } else if (property === 'colon' && char === ':') property = 'value'
        else if (property === 'value' && /[^ \t\r\n]/.test(char)) {
          if (char === '"' && lastKey === key) capture = 'value'
          property = 'comma'
        }
      }
      if (char === '"') inString = true
      else if (char === '{' || char === '[') {
        if (depth === 0) rootObject = char === '{'
        depth++
      } else if (char === '}' || char === ']') depth--
    }
    return undefined
  }
}

function pathRoot(path: string): string {
  return /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/)/i.exec(path)?.[0] ?? (path.startsWith('/') ? '/' : '')
}

function absolutePath(path: string, cwd: string): string {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i
  const posixPath = windows.test(path) || windows.test(cwd) ? path.replaceAll('\\', '/') : path
  const base = windows.test(cwd) ? cwd.replaceAll('\\', '/') : cwd
  const full = pathRoot(posixPath) ? posixPath : `${base}/${posixPath}`
  const root = pathRoot(full) || '/'
  const parts: string[] = []
  for (const part of full.slice(root.length).split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return root + parts.join('/')
}

export function repoRootFromPrefix(cwd: string, prefix: string): string {
  const depth = prefix.replace(/\r?\n$/, '').split('/').filter(Boolean).length
  return absolutePath(Array<string>(depth).fill('..').join('/'), cwd)
}

export function relDir(path: string, cwd: string): string {
  const base = absolutePath(cwd, '/')
  const full = absolutePath(path, base)
  const directory = full.slice(0, Math.max(pathRoot(full).length, full.lastIndexOf('/')))
  const prefix = base.endsWith('/') ? base : `${base}/`
  if (directory === base) return '.'
  return directory.startsWith(prefix) ? directory.slice(prefix.length) : directory
}

export function singleLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
}

function activity(kind: CardKind, running: string, done: string, subject: string): CardActivity {
  const suffix = subject ? ` ${subject}` : ''
  const text = { running: `Claude is ${running}${suffix}`, done: `Claude ${done}${suffix}` }
  return kind === 'read' || kind === 'edit'
    ? { kind, ...text, failed: subject ? `Claude failed to ${kind}${suffix}` : 'Claude failed' }
    : { kind, ...text }
}

function fileActivity(value: unknown, edited: boolean, cwd: string): CardActivity {
  const path = typeof value === 'string' && value ? absolutePath(value, cwd) : ''
  const name = path.slice(path.lastIndexOf('/') + 1)
  const description = activity(edited ? 'edit' : 'read', edited ? 'editing' : 'reading', edited ? 'edited' : 'read', singleLine(name))
  return path ? { ...description, file: { path, name, directory: relDir(path, cwd), edited } } : description
}

type BashFile = { path: string; edited: boolean }
type FileOptions = { flags: string; values?: string; longFlags?: string; longValues?: string }

// Unknown options may take an argument, so leave those commands as "run".
const FILE_OPTIONS = new Map<string, FileOptions>([
  ['cat', { flags: 'AbEnsTtuv', longFlags: 'show-all number-nonblank show-ends number squeeze-blank show-tabs show-nonprinting' }],
  ['head', { flags: 'qvz', values: 'nc', longFlags: 'quiet silent verbose zero-terminated', longValues: 'lines bytes' }],
  ['tail', { flags: 'fqFvz', values: 'ncs', longFlags: 'quiet silent verbose retry zero-terminated', longValues: 'lines bytes sleep-interval pid max-unchanged-stats' }],
  ['less', { flags: 'EFGIMNQRSXimnsw', values: 'bDjkPpxy' }],
  ['more', { flags: 'cdflpsu', values: 'n', longValues: 'lines' }],
  ['nl', { flags: 'p', values: 'bdfhilnsvw', longFlags: 'no-renumber', longValues: 'body-numbering section-delimiter footer-numbering header-numbering page-increment join-blank-lines number-format number-separator starting-line-number number-width' }],
  ['bat', { flags: 'AnpP', values: 'lHr', longFlags: 'show-all number plain no-paging', longValues: 'language highlight-line line-range style theme color paging file-name tab-width' }],
  ['sed', { flags: 'abEnrsuz', values: 'efl', longFlags: 'quiet silent regexp-extended unbuffered separate null-data posix sandbox debug follow-symlinks binary', longValues: 'expression file line-length' }],
  ['tee', { flags: 'ai', longFlags: 'append ignore-interrupts' }],
])

function literalWord(word: string): string | undefined {
  if (/^'[^']*'$|^"[^"\\$\x60]*"$/.test(word)) return word.slice(1, -1)
  if (/^[^'"\\$\x60*?[\]{}~]+$/.test(word)) return word
  return undefined
}

function fileOperand([head, ...args]: string[]): BashFile | undefined {
  const tool = literalWord(head ?? '') ?? ''
  const options = FILE_OPTIONS.get(tool)
  if (!options) return undefined
  const takesPosition = /^(?:head|tail|less|more)$/.test(tool)
  const operands: string[] = []
  let optionsEnded = false
  let hasScript = false
  let edited = tool === 'tee'
  for (let i = 0; i < args.length; i++) {
    const raw = args[i] ?? ''
    const arg = literalWord(raw) ?? raw
    if (optionsEnded || !arg.startsWith('-') || arg === '-') {
      // more and less also accept a starting position of the form +N.
      if (!optionsEnded && takesPosition && arg.startsWith('+')) return undefined
      operands.push(raw)
      continue
    }
    if (arg === '--') {
      optionsEnded = true
      continue
    }
    if (arg.startsWith('--')) {
      const option = arg.slice(2).split('=', 1)[0] ?? ''
      const attached = arg.includes('=')
      if (tool === 'sed' && option === 'in-place') edited = true
      else if (options.longValues?.split(' ').includes(option)) {
        if (!attached && args[++i] === undefined) return undefined
        if (tool === 'sed' && (option === 'expression' || option === 'file')) hasScript = true
      } else if (attached || !options.longFlags?.split(' ').includes(option)) return undefined
      continue
    }
    if (takesPosition && /^-\d+$/.test(arg)) continue
    for (let j = 1; j < arg.length; j++) {
      const flag = arg[j] ?? ''
      if (tool === 'sed' && flag === 'i') {
        edited = true
        // GNU attaches the optional backup suffix; BSD commonly uses -i '' or -i .bak.
        const suffix = literalWord(args[i + 1] ?? '')
        if (j === arg.length - 1 && args.length > i + 3 && (suffix === '' || (suffix && /^\.[\w.-]+$/.test(suffix)))) i++
        break
      }
      if (options.values?.includes(flag)) {
        if (j === arg.length - 1 && args[++i] === undefined) return undefined
        if (tool === 'sed' && (flag === 'e' || flag === 'f')) hasScript = true
        break
      }
      if (!options.flags.includes(flag)) return undefined
    }
  }
  const raw = operands.slice(tool === 'sed' && !hasScript ? 1 : 0).find(word => literalWord(word) !== '-')
  const path = literalWord(raw ?? '')
  return path && path !== '/dev/null' ? { path, edited } : undefined
}

// Keep quoted words intact and consume redirection operands separately from file
// arguments. Later shell lists can change the cwd or run conditionally.
const BASH_TOKEN = /([ \t]+)|((?:\d+)?(?:<<<|<<-?|<[>&]?|>>|>[&|]?)|&>>?)|(\|\||&&?|;|\r?\n|#[^\r\n]*)|(\|&?)|((?:'[^'\r\n]*'|"(?:\\[^\r\n]|[^"\r\n\\$\x60]|\$(?![({]))*"|\\[^\r\n]|[^\s'"\\\x60|;&<>(){}])+)|./gs

function bashFile(command: string, sessionCwd: string): BashFile | undefined {
  let cwd = sessionCwd
  const home = /^\/(?:Users|home)\/[^/]+(?=\/|$)/.exec(sessionCwd)?.[0]
  let args: string[] = []
  const pipeline = [args]
  let redirect = ''
  let hasRedirect = false
  let output: string | undefined
  for (const [, space, op, stop, pipe, word] of command.matchAll(BASH_TOKEN)) {
    if (space) continue
    if (redirect) {
      if (word === undefined) return undefined
      if (/^1?>>?$/.test(redirect)) {
        const path = literalWord(word)
        if (!path) return undefined
        if (path !== '/dev/null') output ??= path
      }
      redirect = ''
    } else if (op) {
      redirect = op
      hasRedirect = true
    } else if (word !== undefined) args.push(word)
    else if (stop) {
      if (stop !== '&&' && stop !== ';') break
      if (pipeline.length !== 1 || hasRedirect || literalWord(args[0] ?? '') !== 'cd') break
      if (args.length !== 2) return undefined
      const raw = args[1] ?? ''
      let directory = literalWord(raw)
      if (raw === '~' || raw.startsWith('~/')) {
        const suffix = raw.slice(1)
        if (!home || (suffix && !literalWord(suffix))) return undefined
        directory = home + suffix
      }
      if (!directory || directory.startsWith('-')) return undefined
      cwd = absolutePath(directory, cwd)
      args.length = 0
    } else if (pipe && args.length) {
      args = []
      pipeline.push(args)
    } else return undefined
  }
  if (redirect || (pipeline.length > 1 && !args.length)) return undefined
  if (output) return { path: absolutePath(output, cwd), edited: true }
  const files = pipeline.map(fileOperand)
  const file = files.find(file => file?.edited) ?? files[0]
  return file && { ...file, path: absolutePath(file.path, cwd) }
}

export function describeCall(tool: string, args: Record<string, unknown>, cwd: string): CardActivity {
  const key = keyArg(tool)
  const value = key === undefined ? undefined : args[key]
  switch (key) {
    case 'file_path':
    case 'notebook_path':
      return fileActivity(value, isEditTool(tool), cwd)
    case 'pattern':
      return activity('search', 'searching', 'searched', typeof value === 'string' ? singleLine(value) : '')
    case 'command': {
      const command = typeof value === 'string' ? value : ''
      const file = bashFile(command, cwd)
      if (file) return fileActivity(file.path, file.edited, cwd)
      return activity('run', 'running', 'ran', Array.from(singleLine(command)).slice(0, 40).join(''))
    }
    default:
      return activity('tool', 'using', 'used', singleLine(tool))
  }
}

const gitEscapes: Record<string, string> = {
  a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', '"': '"', '\\': '\\',
}

function unquoteGitPath(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path
  // Git uses octal escapes for individual UTF-8 bytes, not Unicode code points.
  return path.slice(1, -1).replace(/(?:\\[0-7]{3})+|\\(.)/g, (escaped: string, named?: string) => {
    if (named !== undefined) return gitEscapes[named] ?? named
    const bytes = escaped.match(/[0-7]{3}/g) ?? []
    return new TextDecoder().decode(Uint8Array.from(bytes, byte => parseInt(byte, 8)))
  })
}

function renameDestination(path: string): string {
  const separator = /"(?:\\.|[^"\\])*"|( -> )/g
  for (const match of path.matchAll(separator)) {
    if (match[1]) return path.slice(match.index + match[0].length)
  }
  return path
}

export function parsePorcelain(stdout: string, repoRoot: string): string[] {
  const changed = new Set<string>()
  for (const line of stdout.split('\n')) {
    if (!/^[ MADRCUT?]{2} ./.test(line)) continue
    const status = line.slice(0, 2)
    const path = line.slice(3)
    const destination = /[RC]/.test(status) ? renameDestination(path) : path
    changed.add(absolutePath(unquoteGitPath(destination), repoRoot))
  }
  return [...changed]
}

export function mergeTouched(list: readonly CardFile[], entry: CardFile, max: number): CardFile[] {
  const previous = list.find(file => file.path === entry.path)
  const merged: CardFile = {
    ...entry,
    edited: entry.edited || previous?.edited === true,
    hasRead: entry.hasRead || previous?.hasRead === true,
    reading: [...new Set([...(previous?.reading ?? []), ...entry.reading])],
    editing: [...new Set([...(previous?.editing ?? []), ...entry.editing])],
    at: Math.max(entry.at, previous?.at ?? 0),
  }
  return [merged, ...list.filter(file => file.path !== entry.path)].slice(0, max)
}

export function gitSummary(branch: string, porcelainCount: number, ok: boolean): { branch: string; detail: string } {
  if (!ok) return { branch: '', detail: 'not a git repo' }
  return {
    branch: branch.trim() || 'detached',
    detail: porcelainCount === 0
      ? 'clean, nothing changed'
      : `${porcelainCount} ${porcelainCount === 1 ? 'file' : 'files'} changed`,
  }
}

/** The live tag a touched file shows: a call in flight wins, then what it was last. */
export function fileTag(file: CardFile, dirty: boolean, commitAt: number, root = ''): 'Reading' | 'Editing' | 'Committed' | 'Edited' | 'Opened' {
  if (file.editing.length) return 'Editing'
  if (file.reading.length) return 'Reading'
  if (isCommitted(file, dirty, commitAt, root)) return 'Committed'
  return file.edited ? 'Edited' : 'Opened'
}

/** A file Claude wrote is committed once a commit landed after its last write and git no longer lists it as changed. */
export function isCommitted(file: CardFile, dirty: boolean, commitAt: number, root = ''): boolean {
  // Git status only covers the tree's root: a file outside it is never "clean", so it is never committed here.
  if (root && !file.path.startsWith(root.endsWith('/') ? root : `${root}/`)) return false
  return file.edited && !dirty && commitAt > 0 && commitAt >= file.at
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}
