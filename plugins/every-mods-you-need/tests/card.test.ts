import { expect, test } from 'claude-code/testing'

import { argScanner, describeCall, fileTag, gitSummary, isCommitted, keyArg, mergeTouched, parsePorcelain, relDir, repoRootFromPrefix } from '../hooks/cardlogic'

const CWD = '/work/project'

test('keyArg selects the argument used in the activity title', () => {
  const tools = ['Read', 'Edit', 'Write', 'NotebookEdit', 'Bash', 'Grep', 'Glob', 'TodoWrite', 'mcp__server__tool']
  expect(tools.map(keyArg)).toEqual([
    'file_path', 'file_path', 'file_path', 'notebook_path', 'command', 'pattern', 'pattern', undefined, undefined,
  ])
})

test('argScanner returns the first complete title value and caches it', () => {
  const scan = argScanner('file_path')
  expect(scan('{"file_path": "src/')).toBeUndefined()
  expect(scan('a.ts')).toBeUndefined()
  expect(scan('"')).toBe('src/a.ts')
  expect(scan(',"file_path":"other.ts"}')).toBe('src/a.ts')
})

test('argScanner ignores a quoted path inside a long content string', () => {
  const scan = argScanner('file_path')
  expect(scan('{"content":"fake \\"file_path\\": \\"x\\"')).toBeUndefined()
  const content = 'a'.repeat(4096)
  for (let i = 0; i < 128; i++) expect(scan(content)).toBeUndefined()
  expect(scan('","file_path":"/real.txt"}')).toBe('/real.txt')
})

test('argScanner decodes escapes split between pieces and preserves Unicode', () => {
  const scan = argScanner('file_path')
  expect(scan('{"file_path":"dir\\')).toBeUndefined()
  expect(scan('\\name\\')).toBeUndefined()
  expect(scan('"\\u00')).toBeUndefined()
  expect(scan('e9-\ud83d')).toBeUndefined()
  expect(scan('\ude00.txt"}')).toBe('dir\\name"é-😀.txt')
})

test('argScanner only reads the top-level object property', () => {
  const scan = argScanner('file_path')
  expect(scan('{"object":{"file_path":"wrong.txt"},"array":[{"file_path":"also-wrong.txt"}]}')).toBeUndefined()
  expect(argScanner('file_path')('[{"file_path":"not-an-argument.txt"}]')).toBeUndefined()
})

test('argScanner never returns a non-string title value', () => {
  const scan = argScanner('file_path')
  expect(scan('{"file_path":null, "other":"not-a-path"}')).toBeUndefined()
})

for (const { tool, args, running, done } of [
  { tool: 'Read', args: { file_path: 'src/a.ts' }, running: 'reading', done: 'read' },
  { tool: 'Edit', args: { file_path: 'src/a.ts' }, running: 'editing', done: 'edited' },
  { tool: 'Write', args: { file_path: 'src/a.ts' }, running: 'editing', done: 'edited' },
  { tool: 'NotebookEdit', args: { notebook_path: 'src/a.ts' }, running: 'editing', done: 'edited' },
]) {
  test(`${tool} describes the file in flight and after completion`, () => {
    expect(describeCall(tool, args, CWD)).toMatchObject({
      kind: tool === 'Read' ? 'read' : 'edit',
      running: `Claude is ${running} a.ts`, done: `Claude ${done} a.ts`,
      failed: `Claude failed to ${tool === 'Read' ? 'read' : 'edit'} a.ts`,
      file: { path: '/work/project/src/a.ts', name: 'a.ts', directory: 'src', edited: tool !== 'Read' },
    })
  })
}

for (const tool of ['Read', 'Edit']) {
  test(`${tool} without a file name has a generic failure title`, () => {
    expect(describeCall(tool, {}, CWD)).toMatchObject({ failed: 'Claude failed' })
  })
}

for (const tool of ['Grep', 'Glob']) {
  test(`${tool} describes the pattern without touching a file`, () => {
    expect(describeCall(tool, { pattern: '*.ts', file_path: 'a.ts' }, CWD)).toEqual({
      kind: 'search', running: 'Claude is searching *.ts', done: 'Claude searched *.ts',
    })
  })
}

test('Bash shows at most 40 characters on one line', () => {
  expect(describeCall('Bash', { command: 'echo\r\n1234567890123456789012345678901234567890' }, CWD)).toEqual({
    kind: 'run',
    running: 'Claude is running echo 12345678901234567890123456789012345',
    done: 'Claude ran echo 12345678901234567890123456789012345',
  })
})

for (const [command, kind, name, directory = '.'] of [
  ['sed -n 1,14p src/a.ts', 'read', 'a.ts', 'src'],
  ['cat "src/a b.ts"', 'read', 'a b.ts', 'src'],
  ['head -n 20 x.ts', 'read', 'x.ts'],
  ['tail -n 5 x.ts | grep y', 'read', 'x.ts'],
  ["sed -e '1p;2p' -f script.sed x.ts", 'read', 'x.ts'],
  ["sed -i 's/a/b/' x.ts", 'edit', 'x.ts'],
  ["sed --in-place=.bak -e 's/a/b/' x.ts", 'edit', 'x.ts'],
  ['echo hi > out.txt', 'edit', 'out.txt'],
  ['cat <<EOF > out.txt', 'edit', 'out.txt'],
  ['tee out.txt', 'edit', 'out.txt'],
  ["cat x.ts | grep y >> 'src/out log.txt'", 'edit', 'out log.txt', 'src'],
  ['echo hi | tee -a out.txt', 'edit', 'out.txt'],
] as const) {
  test(`Bash describes the file for ${command}`, () => {
    const edited = kind === 'edit'
    expect(describeCall('Bash', { command }, CWD)).toEqual({
      kind,
      running: `Claude is ${edited ? 'editing' : 'reading'} ${name}`,
      done: `Claude ${edited ? 'edited' : 'read'} ${name}`,
      failed: `Claude failed to ${edited ? 'edit' : 'read'} ${name}`,
      file: { path: directory === '.' ? `${CWD}/${name}` : `${CWD}/${directory}/${name}`, name, directory, edited },
    })
  })
}

for (const command of [
  'ls -la', 'echo hi 2>/dev/null', 'npm test', 'echo hi 2>err.txt', 'echo hi >&2',
  'echo hi >/dev/null', 'echo "hi > out.txt"', 'head -n 20', 'cat "$FILE"', 'cat *.ts',
]) {
  test(`Bash keeps ${command} as a run without a file`, () => {
    expect(describeCall('Bash', { command }, CWD)).toEqual({
      kind: 'run', running: `Claude is running ${command}`, done: `Claude ran ${command}`,
    })
  })
}

const HOME_CWD = '/Users/me/work'

for (const [command, kind, path, directory] of [
  ['cd ~/Desktop/proj && sed -n 1,3p notes.txt && sleep 4', 'read', '/Users/me/Desktop/proj/notes.txt', '/Users/me/Desktop/proj'],
  ['cd ~/Desktop/proj && echo "x" >> notes.txt && sleep 4', 'edit', '/Users/me/Desktop/proj/notes.txt', '/Users/me/Desktop/proj'],
  ['cd /abs/dir && cat a.txt', 'read', '/abs/dir/a.txt', '/abs/dir'],
  ['cd sub && cat a.txt', 'read', '/Users/me/work/sub/a.txt', 'sub'],
  ['cd "sub dir"; cd nested && cat a.txt', 'read', '/Users/me/work/sub dir/nested/a.txt', 'sub dir/nested'],
  ['cd /abs/dir && cd ~ && cat a.txt', 'read', '/Users/me/a.txt', '/Users/me'],
] as const) {
  test(`Bash resolves the file after ${command}`, () => {
    expect(describeCall('Bash', { command }, HOME_CWD)).toMatchObject({
      kind, file: { path, directory, edited: kind === 'edit' },
    })
  })
}

for (const [command, cwd] of [
  ['cd - && cat a.txt', HOME_CWD],
  ['cd && cat a.txt', HOME_CWD],
  ['cd "$DEST" && cat a.txt', HOME_CWD],
  ['cd ~/sub && cat a.txt', CWD],
  ['cd sub && echo hi && cat a.txt', HOME_CWD],
] as const) {
  test(`Bash keeps ${command} as a run in ${cwd}`, () => {
    const activity = describeCall('Bash', { command }, cwd)
    expect(activity.kind).toBe('run')
    expect(activity.file).toBeUndefined()
  })
}

test('an unknown tool is described by name', () => {
  expect(describeCall('Task', { file_path: 'a.ts' }, CWD)).toEqual({
    kind: 'tool',
    running: 'Claude is using Task', done: 'Claude used Task',
  })
})

test('file directories are relative only inside the cwd', () => {
  expect(relDir('/work/project/a.ts', CWD)).toBe('.')
  expect(relDir('src/../lib/a.ts', `${CWD}/`)).toBe('lib')
  expect(relDir('../outside/a.ts', CWD)).toBe('/work/outside')
  expect(relDir('/work/project-other/a.ts', CWD)).toBe('/work/project-other')
  expect(relDir('/a.ts', '/')).toBe('.')
})

test('git prefix locates the repository without resolving the session cwd', () => {
  expect(repoRootFromPrefix('/tmp/r/src/app', 'src/app/\n')).toBe('/tmp/r')
  expect(repoRootFromPrefix('/tmp/r', '')).toBe('/tmp/r')
  expect(repoRootFromPrefix('/src', 'src/')).toBe('/')
})

test('porcelain paths are rooted at the repository and preserve filename text', () => {
  const stdout = [
    ' M src/changed.ts', '?? new file.ts', ' D padded.ts ',
    'R  old.ts -> "dir/new -> file.ts"', 'R  "from -> here.ts" -> to.ts',
    '?? "unicode-\\303\\251.ts"', '?? "back\\\\slash\\tname.ts"',
  ].join('\n')
  expect(parsePorcelain(`${stdout}\n`, '/work')).toEqual([
    '/work/src/changed.ts', '/work/new file.ts', '/work/padded.ts ',
    '/work/dir/new -> file.ts', '/work/to.ts', '/work/unicode-é.ts', '/work/back\\slash\tname.ts',
  ])
  expect(parsePorcelain('', '/work')).toEqual([])
})

test('touched files are unique, newest first, capped, and edits outlast reads', () => {
  const other = { path: '/other/a.ts', name: 'a.ts', directory: '/other', edited: false, hasRead: true, reading: [], editing: [], at: 0 }
  const file = { ...other, path: '/work/project/a.ts', directory: '.', edited: true, at: 50 }
  const older = { ...other, path: '/other/b.ts', name: 'b.ts' }
  const original = [other, file, older]
  const reread = { ...file, edited: false, hasRead: false, reading: ['read-id'], at: 0 }

  expect(mergeTouched(original, reread, 2)).toEqual([{ ...reread, edited: true, hasRead: true, at: 50 }, other])
  expect(original).toEqual([other, file, older])
})

test('git summaries distinguish clean, dirty, detached, and unavailable', () => {
  expect(gitSummary('main\n', 0, true)).toEqual({ branch: 'main', detail: 'clean, nothing changed' })
  expect(gitSummary('topic', 2, true)).toEqual({ branch: 'topic', detail: '2 files changed' })
  expect(gitSummary('', 1, true)).toEqual({ branch: 'detached', detail: '1 file changed' })
  expect(gitSummary('main', 2, false)).toEqual({ branch: '', detail: 'not a git repo' })
})

test('a touched file shows what is in flight first, then committed, edited or opened', () => {
  const base = { path: '/w/a.ts', name: 'a.ts', directory: '.', edited: false, hasRead: true, reading: [], editing: [], at: 0 }
  expect(fileTag({ ...base, reading: ['r'] }, false, 0)).toBe('Reading')
  expect(fileTag({ ...base, edited: true, editing: ['e'], reading: ['r'] }, true, 0)).toBe('Editing')
  expect(fileTag(base, false, 0)).toBe('Opened')
  const edited = { ...base, edited: true, at: 100 }
  expect(fileTag(edited, true, 0)).toBe('Edited')
  expect(fileTag(edited, false, 150)).toBe('Committed')
  // A commit before the last write, or one git still lists as changed, did not take it.
  expect(isCommitted(edited, false, 90)).toBe(false)
  expect(isCommitted(edited, true, 150)).toBe(false)
  expect(isCommitted(base, false, 150)).toBe(false)
  // Git status covers only the tree's root, so a file outside it is never called committed.
  expect(isCommitted(edited, false, 150, '/elsewhere')).toBe(false)
  expect(isCommitted(edited, false, 150, '/w')).toBe(true)
})
