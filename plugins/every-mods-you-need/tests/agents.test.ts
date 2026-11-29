import { expect, test } from 'claude-code/testing'

import { splitAgents } from '../hooks/agents'
import { agentSvg, codexBarPosition, costOf, costumeOf, fmtCost, modelName, tierOf, windowOf } from '../hooks/agentsart'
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
