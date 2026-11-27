import { expect, test } from 'claude-code/testing'

import { describeCall, fileTag, gitSummary, isCommitted, mergeTouched, parsePorcelain, relDir, repoRootFromPrefix } from '../hooks/cardlogic'

const CWD = '/work/project'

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
      file: { path: '/work/project/src/a.ts', name: 'a.ts', directory: 'src', edited: tool !== 'Read' },
    })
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
