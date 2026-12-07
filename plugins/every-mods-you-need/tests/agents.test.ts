import { expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, On, ToolCallInput, ToolCallResult } from 'claude-code'

import { registerAgents, splitAgents } from '../hooks/agents'
import { agentSvg, codexBarPosition, costOf, costumeOf, fmtCost, modelName, runModel, tierOf, windowOf } from '../hooks/agentsart'
import type { AgentRun } from '../types'

// Ported from savvy-progress's cost tests: list prices per million tokens, cache writes at the 1-hour rate.
const TURN = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 2e6, cache_creation_input_tokens: 1e6 }
for (const [model, shown] of [
  ['claude-fable-5-1', '$80.5'], ['claude-fable-5', '$82.0'], ['claude-opus-5-5', '$32.4'], ['claude-opus-5', '$41.0'],
  ['claude-sonnet-5-5', '$16.2'], ['claude-sonnet-4-6', '$24.6'], ['claude-haiku-5-5', '$0.82'], ['claude-haiku-4-5', '$8.20'],
] as const) {
  test(`agents cost: a turn on ${model} shows ≈${shown}`, () => {
    expect(fmtCost(costOf(model, TURN, false))).toBe(shown)
  })
}

test('agents cost: a Haiku 5.5 request over 100K prompt tokens pays the long-prompt prices', () => {
  const long = { input_tokens: 20_000, output_tokens: 10_000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 50_000 }
  expect(fmtCost(costOf('claude-haiku-5-5', long, true))).toBe('$0.09')
  expect(fmtCost(costOf('claude-haiku-5-5', long, false))).toBe('$0.02')
})

test('agents: model names and context windows read the model id', () => {
  expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(windowOf('claude-haiku-4-5')).toBe(200_000)
  expect(windowOf('claude-opus-5-5')).toBe(1_000_000)
})

test('agents: Claude subagent SVG keeps its crab, motion and context bar', async () => {
  expect(costumeOf('Explore')).toBe('explore')
  expect(costumeOf('savvy-heavy')).toBe('heavy')
  expect(costumeOf('general-purpose')).toBe('other')
  const run: AgentRun = {
    id: 'a1', agentId: 'a1', type: 'Explore', description: 'Scout the code', model: 'claude-opus-5-5', status: 'running',
    startedAt: 0, contextTokens: 100_000, contextMax: 1_000_000, tokens: 100_000, costUsd: 0.25, steps: 1, round: 1,
  }
  const live = agentSvg(400, run, 65_000)
  expect(live).toContain('class="c-explore run"')
  expect(live).toContain('@keyframes fence')
  expect(live).toContain('Scout the code')
  expect(live).toContain('1:05')
  expect(agentSvg(400, { ...run, status: 'done', endedAt: 5_000 }, 65_000)).not.toContain(' run"')
  // SHA-256 of the complete SVG drawn for this input before the Codex bar was added.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(live))
  expect([...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')).toBe('827111bdf97656aabdb7f8f90de3840a2223f272c37354f9f027b567b46ce256')
})

const CODEX: AgentRun = {
  id: 'codex:t1', kind: 'codex', type: 'codex', description: 'Codex · proj · round 1', model: 'codex', effort: 'xhigh', status: 'running',
  startedAt: 0, contextTokens: 0, contextMax: 0, tokens: 0, costUsd: 0, steps: 0, round: 1,
}

test('agents: a running Codex crab shows a clipped gray marquee without context or cost', () => {
  expect(costumeOf('codex')).toBe('codex')
  expect(tierOf('codex')).toBe('codex')
  const live = agentSvg(400, CODEX, 65_000)
  expect(live.includes('class="c-codex run"')).toBe(true)
  expect(live.includes('Codex · proj · round 1')).toBe(true)
  expect(live.includes('1:05')).toBe(true)
  expect(live.includes('ctx')).toBe(false)
  expect(live.includes('≈$')).toBe(false)
  expect(live.includes('<rect class="k" x="42" y="55" width="336" height="4" rx="2"/>')).toBe(true)
  expect(live.includes('class="cx-bar"')).toBe(true)
  expect(live.includes('animation:cx-slide 3s linear infinite')).toBe(true)
  expect(live.includes('@keyframes cx-slide{from{transform:translateX(-100%)}to{transform:translateX(400%)}}')).toBe(true)
  expect(live.includes('<clipPath id="cx-track"><rect x="42" y="55" width="336" height="4" rx="2"/></clipPath>')).toBe(true)
  expect(live.includes('clip-path="url(#cx-track)"')).toBe(true)
  expect(live.includes('x="42" y="55" width="84" height="4" rx="2" fill="#888780"')).toBe(true)
})

test('agents: Codex metadata shows the repo and only includes a known model', () => {
  const run = { ...CODEX, place: 'proj' }
  const meta = (a: AgentRun) => />codex<\/tspan><tspan class="s">([^<]*)<\/tspan>/.exec(agentSvg(400, a, 65_000))?.[1]?.trim()
  expect(meta(run)).toBe('proj · xhigh')
  expect(meta({ ...run, status: 'done', model: 'gpt-6.2-sol' })).toBe('proj · gpt-6.2-sol · xhigh')
  expect(meta(CODEX)).toBe('codex · xhigh')
})

test('agents: the desktop marquee stays in phase across one-second redraws', () => {
  const run = { ...CODEX, startedAt: 1_000 }
  const delay = (at: number) => /class="cx-bar" style="animation-delay:\s*(-[\d.]+)s"/.exec(agentSvg(400, run, at))?.[1]
  expect([2_250, 3_250, 4_250].map(delay)).toEqual(['-1.25', '-2.25', '-0.25'])
})

test('agents: a finished Codex bar fills the track in gray on success and red on failure', () => {
  const done = agentSvg(400, { ...CODEX, status: 'done', endedAt: 5_000 }, 65_000)
  expect(done.includes('<rect x="42" y="55" width="336" height="4" rx="2" fill="#888780"/>')).toBe(true)
  expect(done.includes('fill="#3B9C5F"')).toBe(false)
  expect(done.includes('stroke="#3B9C5F"')).toBe(true)
  expect(done.includes('class="cx-bar"')).toBe(false)
  const failed = agentSvg(400, { ...CODEX, status: 'failed', endedAt: 5_000, stepNote: 'model mismatch' }, 65_000)
  expect(failed.includes('<rect x="42" y="55" width="336" height="4" rx="2" fill="#D0453F"/>')).toBe(true)
  expect(failed.includes('stroke="#D0453F"')).toBe(true)
  expect(failed.includes('class="cx-bar"')).toBe(false)
  expect(failed.includes('model mismatch')).toBe(true)
  expect(failed.includes('error')).toBe(true)
  expect(failed.includes(' run"')).toBe(false)
})

test('agents: the terminal Codex marquee enters left, exits right, and wraps', () => {
  const positions = [0, 1, 2, 3, 11, 12, 13, 14, 15].map(second => {
    const { start, length } = codexBarPosition(12, second)
    return [start, length]
  })
  expect(positions).toEqual([[0, 1], [0, 2], [0, 3], [1, 3], [9, 3], [10, 2], [11, 1], [0, 1], [0, 2]])
  for (const width of [1, 6, 20]) {
    for (let second = 0; second < 40; second++) {
      const { start, length } = codexBarPosition(width, second)
      expect(start >= 0 && length > 0 && start + length <= width).toBe(true)
    }
  }
})

const SHELL: AgentRun = {
  id: 'shell:t2', kind: 'shell', type: 'shell', description: 'Run the unit tests', model: 'background', status: 'running',
  startedAt: 0, contextTokens: 0, contextMax: 0, tokens: 0, costUsd: 0, steps: 0, round: 0,
}

test('agents: a running shell crab has turning gears, a moving bar and elapsed time only', () => {
  expect(tierOf('shell')).toBe('shell')
  expect(costumeOf('shell')).toBe('shell')
  expect(runModel(SHELL)).toBe('background')
  const live = agentSvg(400, SHELL, SHELL.startedAt + 65_000)
  for (const part of [
    'class="c-shell run"', '.c-shell.run .g1', '@keyframes spin45', '@keyframes spinb',
    'class="cx-bar"', 'animation:cx-slide 3s linear infinite',
    'Run the unit tests', '<tspan fill="#C56C4F">bash</tspan>', 'background', '1:05',
  ]) expect(live).toContain(part)
  for (const part of ['ctx', '≈$', 'c-codex']) expect(live).not.toContain(part)
})

test('agents: an ended shell crab fills its bar gray on success and red on failure', () => {
  const done = agentSvg(400, { ...SHELL, status: 'done', endedAt: 5_000 }, 65_000)
  expect(done).toContain('<rect x="42" y="55" width="336" height="4" rx="2" fill="#888780"/>')
  expect(done).not.toContain('class="cx-bar"')
  const failed = agentSvg(400, { ...SHELL, status: 'failed', endedAt: 5_000, stepNote: 'exit 2' }, 65_000)
  expect(failed).toContain('<rect x="42" y="55" width="336" height="4" rx="2" fill="#D0453F"/>')
  expect(failed).toContain('exit 2')
  expect(failed).toContain('error')
})

test('agents: shell gear CSS stays out of Codex and Explore SVGs', () => {
  expect(agentSvg(400, CODEX, 65_000)).not.toContain('c-shell')
  const explore: AgentRun = { ...SHELL, id: 'a1', kind: undefined, type: 'Explore', model: 'claude-opus-5-5' }
  expect(agentSvg(400, explore, 65_000)).not.toContain('c-shell')
})

test('agents: a Claude subagent named shell keeps the generic crab and context bar', () => {
  for (const type of ['shell', 'plugin:shell', 'savvy-shell']) {
    const subagent: AgentRun = { ...SHELL, id: 'a1', agentId: 'a1', kind: undefined, type, model: 'claude-opus-5-5', contextTokens: 10_000, contextMax: 100_000 }
    const live = agentSvg(400, subagent, 65_000)
    expect(live).toContain('class="c-other run"')
    expect(live).toContain(`<tspan fill="#888780">${type}</tspan>`)
    expect(live).toContain('ctx 10%')
  }
})

function mockCodexBash(on: On, stderr = '') {
  const clock = mock.clock(on, { now: 1_800_000_000_000 })
  mock.env(on, {})
  mock.store(on)
  on('session.cwd', () => ({ value: '/work/session' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr, interrupted: false } }))
  let rows: readonly AgentRun[] = []
  on('state.set', { plugin: 'every-mods-you-need', key: 'agents' }, async (_$, e, next) => {
    const result = await next(e)
    if (result.value?.isSet) rows = e.value.value
    return result
  })
  return async () => {
    await clock.settle()
    return rows
  }
}

test('agents: a handoff uses the Bash description before reading the prompt', async ($, on) => {
  const rows = mockCodexBash(on)
  let reads = 0
  on('fs.read', () => { reads++; return { value: '# Different task' } })
  await $.tool.call({ tool: 'Bash', command: 'handoff.sh run /work/proj 1 /work/prompt.md', description: ' Codex：實作 SIT  抓取 CLI ' })
  expect(await rows()).toMatchObject([{ description: 'Codex · 實作 SIT 抓取 CLI · round 1', place: 'proj' }])
  expect(reads).toBe(0)
})

test('agents: a handoff reads its prompt from the session cwd without holding up Bash', async ($, on) => {
  const rows = mockCodexBash(on)
  let release: (text: string) => void = () => undefined
  const prompt = new Promise<string>(resolve => { release = resolve })
  on('fs.read', async (_$, e, next) => e.path === '/work/session/my prompt.md'
    ? { value: await prompt }
    : next(e))
  const call = $.tool.call({ tool: 'Bash', command: 'handoff.sh run /work/proj 1 "my prompt.md"' })
  try {
    expect(await rows()).toMatchObject([{ description: 'Codex · proj · round 1', status: 'done' }])
  } finally {
    release('# Task: build the SIT fetch CLI')
    await call
  }
  expect(await rows()).toMatchObject([{ description: 'Codex · Task: build the SIT fetch CLI · round 1', place: 'proj', status: 'done' }])
})

test('agents: missing prompts fall back and shell expansions are never read', async ($, on) => {
  const rows = mockCodexBash(on)
  const reads: string[] = []
  on('fs.read', (_$, e) => { reads.push(e.path); throw new Error('ENOENT') })
  for (const prompt of ['/work/missing.md', '"$PROMPT"', '"`prompt-path`"']) {
    const result = await $.tool.call({ tool: 'Bash', command: `handoff.sh run /work/proj 2 ${prompt}` })
    expect(result.isError).toBeFalsy()
  }
  const shown = await rows()
  expect(reads).toEqual(['/work/missing.md'])
  expect(shown).toMatchObject(Array.from({ length: 3 }, () => ({ description: 'Codex · proj · round 2', status: 'done' })))
})

test('agents: a named codex exec shows the session folder and keeps its reported model', async ($, on) => {
  const rows = mockCodexBash(on, 'model: gpt-6.2-sol')
  await $.tool.call({ tool: 'Bash', command: 'codex exec "do it"', description: 'Codex - Explain the CLI' })
  expect(await rows()).toMatchObject([{ description: 'Codex · Explain the CLI', place: 'session', model: 'gpt-6.2-sol' }])
})

test('agents: a subagent’s background Bash call passes through without tracking a shell row', async () => {
  // $.tool.call always runs in the main loop, so deliver a real loop envelope to the registered hook.
  type BashCall = Extract<ToolCallInput, { tool: 'Bash' }>
  type ClockHost = { clock: Pick<EngineInterface['clock'], 'now'> }
  type BashHook = ($: ClockHost, e: BashCall, next: (e: BashCall) => Promise<ToolCallResult>) => Promise<ToolCallResult>
  const hooks: unknown[][] = []
  registerAgents(((...args: unknown[]) => { hooks.push(args); return { catch: () => undefined } }) as unknown as On)
  const bash = hooks.find(([event, filter]) => event === 'tool.call' && JSON.stringify(filter) === '{"tool":"Bash"}')?.[2] as BashHook
  const input: BashCall = { tool: 'Bash', tool_use_id: 't2', command: 'npm test', run_in_background: true, agentId: 'a1' }
  let tracked = false
  const $: ClockHost = { clock: { now: () => { tracked = true; return Promise.resolve(0) } } }
  const result = { result: { backgroundTaskId: 's1' } }
  expect(await bash($, input, e => {
    expect(e).toBe(input)
    return Promise.resolve(result)
  })).toBe(result)
  expect(tracked).toBe(false)
})

test('agents: running and recently ended agents share Running until the 90-second cutoff', () => {
  const list: AgentRun[] = [
    { ...CODEX, id: 'older', status: 'done', endedAt: 10_000 },
    { ...CODEX, id: 'boundary', status: 'failed', endedAt: 40_000 },
    { ...CODEX, id: 'recent', status: 'done', endedAt: 100_000 },
    { ...CODEX, id: 'recent-failure', kind: undefined, status: 'failed', endedAt: 110_000 },
    { ...CODEX, id: 'running' },
  ]
  const { running, finished } = splitAgents(list, 130_000)
  expect(running.map(a => a.id)).toEqual(['running', 'recent-failure', 'recent'])
  expect(finished.map(a => a.id)).toEqual(['boundary', 'older'])
})
