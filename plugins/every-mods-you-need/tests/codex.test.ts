import { expect, test } from 'claude-code/testing'

import { codexCallOf, codexLabel, codexNameOf, codexOutcome, exitCodeOf, parseCodexOutput, promptHeading, taskNotifications } from '../hooks/codex'
import { chainOf, gitActions } from '../hooks/git'

const HANDOFF = '/Users/k/.claude/skills/codex-handoff/scripts/handoff.sh'

test('codex: a handoff run with every argument is a Codex call', () => {
  expect(codexCallOf(`${HANDOFF} run /a/proj 2 '/s/my prompt.md' high`)).toEqual({ kind: 'handoff', repo: '/a/proj', round: 2, prompt: '/s/my prompt.md', effort: 'high' })
})

test('codex: a handoff run with no effort defaults to xhigh', () => {
  expect(codexCallOf(`~/.claude/skills/codex-handoff/scripts/handoff.sh run /a/proj 1 /s/p.md`)).toEqual({ kind: 'handoff', repo: '/a/proj', round: 1, prompt: '/s/p.md', effort: 'xhigh' })
})

test('codex: a handoff run after cd, through a shell, piped, keeps the default effort and a quoted repo', () => {
  expect(codexCallOf(`cd x && zsh ${HANDOFF} run "/a/my proj/" 1 p.md 2>&1 | tail -5`)).toEqual({ kind: 'handoff', repo: '/a/my proj/', round: 1, prompt: 'p.md', effort: 'xhigh' })
  expect(codexCallOf(`cat <<-'EOF'\n\tcodex exec not-a-run\n\tEOF\nsh -ex ${HANDOFF} run /a/proj 2 p.md`)).toEqual({ kind: 'handoff', repo: '/a/proj', round: 2, prompt: 'p.md', effort: 'xhigh' })
})

test('codex: a handoff run with a variable repo and env prefixes is a Codex call', () => {
  expect(codexCallOf(`FOO=1 nohup ${HANDOFF} run $REPO 3 p.md max`)).toEqual({ kind: 'handoff', repo: '$REPO', round: 3, prompt: 'p.md', effort: 'max' })
})

test('codex: codex exec picks up its effort and model', () => {
  expect(codexCallOf(`codex exec -c model_reasoning_effort="high" -m gpt-x "do it"`)).toEqual({ kind: 'exec', effort: 'high', model: 'gpt-x' })
  expect(codexCallOf(`time timeout 30 codex exec --config=model_reasoning_effort="high" --model=gpt-x -- --help`)).toEqual({ kind: 'exec', effort: 'high', model: 'gpt-x' })
  expect(codexCallOf(`/usr/local/bin/codex e "do it"`)).toEqual({ kind: 'exec' })
})

test('codex: sh -c can wrap a handoff run', () => {
  expect(codexCallOf(`sh -c "~/.claude/skills/codex-handoff/scripts/handoff.sh run /a/proj 2 p.md high"`)).toEqual({ kind: 'handoff', repo: '/a/proj', round: 2, prompt: 'p.md', effort: 'high' })
})

test('codex: bash -lc can wrap a codex exec with a quoted prompt', () => {
  expect(codexCallOf(`bash -lc 'codex exec -m gpt-x "hi"'`)).toEqual({ kind: 'exec', model: 'gpt-x' })
})

test('codex: text in an echo inside bash -c is not a run', () => {
  expect(codexCallOf('bash -c "echo codex exec"')).toBe(null)
})

test('codex: nested shell scripts are detected up to the recursion limit', () => {
  const wrap = (script: string) => `/bin/zsh -xc ${JSON.stringify(script)}`
  const nested = wrap(wrap(wrap('codex exec hi')))
  expect(codexCallOf(nested)).toEqual({ kind: 'exec' })
  expect(codexCallOf(wrap(nested))).toBe(null)
})

test('codex: a Bash arithmetic shift does not hide the next command as a heredoc', () => {
  expect(codexCallOf('n=$((1 << 2))\ncodex exec "do it"')).toEqual({ kind: 'exec' })
})

for (const [name, command, verbs, chain] of [
  ['ignores a push written inside a heredoc', "cat > notes.md <<'EOF'\ngit push\nEOF\ngit status", [], { size: 2, and: false }],
  ['ignores a heredoc body with an adjacent redirect and detects the next command', 'cat <<EOF>/dev/null\ngit push\nEOF\ngit fetch', ['fetch'], { size: 2, and: false }],
  ['detects a commit with a heredoc message and the following push', 'git commit -F - <<EOF\nmsg\nEOF\ngit push', ['commit', 'push'], { size: 2, and: false }],
  ['detects a push after a bare shift', 'let n=1<<2\ngit push', ['push'], { size: 2, and: false }],
  ['detects a push after a shift in bracket arithmetic', 'echo $[1<<2]\ngit push', ['push'], { size: 2, and: false }],
  ['detects a push after a shift with a named operand', 'let n=1<<bits\ngit push', ['push'], { size: 2, and: false }],
  ['detects a push after arithmetic expansion', 'echo $((1<<2)) && git push', ['push'], { size: 2, and: true }],
  ['detects a commit with a quoted substitution and the following push', `git commit -m "$(cat <<'EOF'\nmsg\nEOF\n)" && git push`, ['commit', 'push'], { size: 2, and: true }],
] as const) {
  test(`git: ${name}`, () => {
    expect(gitActions(command).map(a => a.verb)).toEqual(verbs)
    expect(chainOf(command)).toEqual(chain)
  })
}

for (const command of [
  `${HANDOFF} run /a/proj 1`,
  `${HANDOFF} run /a/proj bad-round p.md`,
  `${HANDOFF} diff /a/proj 1`,
  `${HANDOFF} review /a/proj 1 p.md`,
  `${HANDOFF} init /a/proj`,
  `cat ${HANDOFF}`,
  'grep run handoff.sh',
  'echo codex exec',
  `cat <<'EOF'\ncodex exec hello\nEOF`,
  'codex --help',
  'codex exec --help',
  'git status',
  '',
]) {
  test(`codex: "${command}" is not a Codex call`, () => {
    expect(codexCallOf(command)).toBe(null)
  })
}

const CALL = { kind: 'handoff', repo: '/a/proj', round: 2, prompt: 'p.md', effort: 'high' } as const

test('codex: the label falls back to the repo folder and the round, or exec', () => {
  expect(codexLabel(CALL, '/x')).toBe('Codex · proj · round 2')
  expect(codexLabel({ ...CALL, repo: '/a/my proj/', round: 1 }, '/x')).toBe('Codex · my proj · round 1')
  expect(codexLabel({ ...CALL, repo: '/a/$GROUP/proj', round: 1 }, '/x')).toBe('Codex · proj · round 1')
  expect(codexLabel({ ...CALL, repo: './', round: 1 }, '/work/site/')).toBe('Codex · site · round 1')
  expect(codexLabel({ ...CALL, repo: '$REPO', round: 1 }, '/x')).toBe('Codex · $REPO · round 1')
  expect(codexLabel({ kind: 'exec' }, '/x')).toBe('Codex · exec')
})

test('codex: a description is cleaned of whitespace and redundant Codex prefixes', () => {
  for (const prefix of ['', 'Codex：', 'Codex: ', 'Codex - ', 'codex · ']) {
    expect(codexNameOf(` \t${prefix}實作\n SIT  抓取 CLI `)).toBe('實作 SIT 抓取 CLI')
  }
  expect(codexNameOf('Codex CLI fixes')).toBe('Codex CLI fixes')
  expect(codexNameOf('Codex：  ')).toBe('')
  expect(codexNameOf(undefined)).toBe('')
})

test('codex: a prompt uses its first ATX heading within the first 20 non-empty lines', () => {
  expect(promptHeading('\n\n####### Too deep\n#no space\r\n  ###### Task: build the SIT fetch CLI ### \r\n# Later')).toBe('Task: build the SIT fetch CLI')
  expect(promptHeading(`${'intro\n\n'.repeat(19)}# Last in range`)).toBe('Last in range')
  expect(promptHeading(`${'intro\n\n'.repeat(20)}# Too late`)).toBe('')
  expect(promptHeading('Plain text\n##   \n')).toBe('')
})

test('codex: named labels keep the handoff round and limit names to 60 code points', () => {
  expect(codexLabel({ ...CALL, round: 1 }, '/x', '實作 SIT 抓取 CLI')).toBe('Codex · 實作 SIT 抓取 CLI · round 1')
  expect(codexLabel(CALL, '/x', '')).toBe('Codex · proj · round 2')
  expect(codexLabel({ kind: 'exec' }, '/x', '🐙'.repeat(60))).toBe(`Codex · ${'🐙'.repeat(60)}`)
  expect(codexLabel(CALL, '/x', '🐙'.repeat(61))).toBe(`Codex · ${'🐙'.repeat(59)}… · round 2`)
})

const HANDOFF_OK = [
  'round:      1 (effort=xhigh) 開始執行',
  'log:        /s/attempts/round-1.ab/log',
  'report:     /s/attempts/round-1.ab/report.md',
  'round:      1 (effort=xhigh, exit=0)',
  'model:      gpt-6.2-sol / provider: ibm-ica',
  'session:    01a2-xyz',
].join('\n')

test('codex: the handoff output gives the exit from the second round line, the model and the session', () => {
  expect(parseCodexOutput(HANDOFF_OK)).toEqual({ exit: 0, effort: 'xhigh', model: 'gpt-6.2-sol', session: '01a2-xyz' })
})

test('codex: unknown placeholders and a mismatch exit are read as such', () => {
  const text = 'round:      2 (effort=high, exit=3)\nmodel:      ? / provider: ?\nsession:    ?\n'
  expect(parseCodexOutput(text)).toEqual({ exit: 3, effort: 'high', model: undefined, session: undefined })
})

test('codex: codex exec output gives its model and session id', () => {
  expect(parseCodexOutput('OpenAI Codex\nmodel: gpt-x\nsession id: s-1\nround: 1 (effort=high, exit=3)\n', 'exec')).toEqual({ model: 'gpt-x', session: 's-1' })
  expect(parseCodexOutput('')).toEqual({})
})

test('codex: an exit code is read from error text and notification summaries', () => {
  expect(exitCodeOf('Exit code 3\nboom')).toBe(3)
  expect(exitCodeOf('Background command "x" failed with exit code 3')).toBe(3)
  expect(exitCodeOf('Background command "x" completed (exit code 0)')).toBe(0)
  expect(exitCodeOf('Background command "codex exec \'Explain exit code 3\'" completed (exit code 0)')).toBe(0)
  expect(exitCodeOf('nothing here')).toBe(undefined)
})

test('codex: every notification in a text is parsed, with or without an output file', () => {
  const text = [
    '<task-notification>\n<task-id>c1</task-id>\n<output-file>/tmp/c1.output</output-file>\n<status>completed</status>\n<summary>Background command "a" completed (exit code 0)</summary>\n</task-notification>',
    'between',
    '<task-notification>\n<task-id>c2</task-id>\n<status>failed</status>\n<summary>Background command "codex exec - < prompt.md" failed with exit code 3</summary>\n</task-notification>',
  ].join('\n')
  expect(taskNotifications(text)).toEqual([
    { taskId: 'c1', status: 'completed', outputFile: '/tmp/c1.output', exitCode: 0 },
    { taskId: 'c2', status: 'failed', outputFile: undefined, exitCode: 3 },
  ])
  expect(taskNotifications('no notification')).toEqual([])
})

test('codex: the outcome of a run', () => {
  expect(codexOutcome('completed', 0)).toEqual({ status: 'done' })
  expect(codexOutcome('completed', undefined)).toEqual({ status: 'done' })
  expect(codexOutcome('completed', 3)).toEqual({ status: 'failed', note: 'model mismatch' })
  expect(codexOutcome('failed', 3)).toEqual({ status: 'failed', note: 'model mismatch' })
  expect(codexOutcome('completed', 1)).toEqual({ status: 'failed' })
  expect(codexOutcome('failed', undefined)).toEqual({ status: 'failed' })
  expect(codexOutcome('killed', undefined)).toEqual({ status: 'failed', note: 'killed' })
})
