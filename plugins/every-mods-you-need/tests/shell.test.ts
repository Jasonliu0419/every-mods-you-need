import { expect, test } from 'claude-code/testing'

import { shellLabel, shellOutcome } from '../hooks/shell'

test('shell: a nonempty description names the command', () => {
  expect(shellLabel('npm run build', '  Run the\n unit tests  ')).toBe('Run the unit tests')
})

test('shell: empty or missing descriptions use the first command without shell plumbing', () => {
  expect(shellLabel('npm run build', ' \t ')).toBe('npm run build')
  expect(shellLabel('npm run build 2>&1 | tail -5', undefined)).toBe('npm run build')
  expect(shellLabel('cd /a && make', undefined)).toBe('cd /a')
  expect(shellLabel('echo hello>log.txt', undefined)).toBe('echo hello')
  expect(shellLabel('echo >log.txt hello', undefined)).toBe('echo hello')
  expect(shellLabel('npm test > >(tee build.log)', undefined)).toBe('npm test')
  expect(shellLabel('echo hi > /tmp/$(printf "%s" test)', undefined)).toBe('echo hi')
})

test('shell: a heredoc delimiter and body do not appear in the label', () => {
  expect(shellLabel("cat <<-'EOF'\n\tsecret body\n\tEOF\nls", undefined)).toBe('cat')
})

test('shell: long labels are shortened and empty commands are named bash', () => {
  expect(shellLabel(`echo ${'x'.repeat(70)} | head`, undefined)).toBe(`echo ${'x'.repeat(54)}…`)
  expect(shellLabel('', undefined)).toBe('bash')
})

test('shell: a completed run with zero or no exit code is done', () => {
  expect(shellOutcome('completed', 0)).toEqual({ status: 'done' })
  expect(shellOutcome('completed', undefined)).toEqual({ status: 'done' })
})

test('shell: every nonzero exit gives its number and a failure without one has no note', () => {
  expect(shellOutcome('failed', 2)).toEqual({ status: 'failed', note: 'exit 2' })
  expect(shellOutcome('completed', 3)).toEqual({ status: 'failed', note: 'exit 3' })
  expect(shellOutcome('failed', undefined)).toEqual({ status: 'failed' })
})

test('shell: a killed run is failed even with a zero exit code', () => {
  expect(shellOutcome('killed', undefined)).toEqual({ status: 'failed', note: 'killed' })
  expect(shellOutcome('killed', 0)).toEqual({ status: 'failed', note: 'killed' })
})
