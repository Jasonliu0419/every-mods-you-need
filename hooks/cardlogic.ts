import type { CardActivity, CardFile, CardKind } from '../types'

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

export function isEditTool(tool: string): boolean {
  return EDIT_TOOLS.has(tool)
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
  return { kind, running: `Claude is ${running}${suffix}`, done: `Claude ${done}${suffix}` }
}

export function describeCall(tool: string, args: Record<string, unknown>, cwd: string): CardActivity {
  const edited = isEditTool(tool)
  if (edited || tool === 'Read') {
    const value = args[tool === 'NotebookEdit' ? 'notebook_path' : 'file_path']
    const path = typeof value === 'string' && value ? absolutePath(value, cwd) : ''
    const name = path.slice(path.lastIndexOf('/') + 1)
    const description = activity(edited ? 'edit' : 'read', edited ? 'editing' : 'reading', edited ? 'edited' : 'read', singleLine(name))
    return path ? { ...description, file: { path, name, directory: relDir(path, cwd), edited } } : description
  }

  switch (tool) {
    case 'Grep':
    case 'Glob':
      return activity('search', 'searching', 'searched', typeof args.pattern === 'string' ? singleLine(args.pattern) : '')
    case 'Bash': {
      const command = typeof args.command === 'string' ? singleLine(args.command) : ''
      return activity('run', 'running', 'ran', Array.from(command).slice(0, 40).join(''))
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
