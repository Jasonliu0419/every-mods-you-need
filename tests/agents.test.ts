import { expect, test } from 'claude-code/testing'

import { agentSvg, costOf, costumeOf, fmtCost, modelName, tierOf, windowOf } from '../hooks/agentsart'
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

test('agents: each agent type wears its crab costume, and a running crab walks', () => {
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
})

test('agents: a Codex run wears the codex costume and shows only its time, no context or cost', () => {
  expect(costumeOf('codex')).toBe('codex')
  expect(tierOf('codex')).toBe('codex')
  const run: AgentRun = {
    id: 'codex:t1', kind: 'codex', type: 'codex', description: 'Codex · proj · round 1', model: 'codex', effort: 'xhigh', status: 'running',
    startedAt: 0, contextTokens: 0, contextMax: 0, tokens: 0, costUsd: 0, steps: 0, round: 1,
  }
  const live = agentSvg(400, run, 65_000)
  expect(live).toContain('class="c-codex run"')
  expect(live).toContain('Codex · proj · round 1')
  expect(live).toContain('1:05')
  expect(live).not.toContain('ctx')
  expect(live).not.toContain('≈$')
  expect(live).not.toContain('<rect class="k"')
  const failed = agentSvg(400, { ...run, status: 'failed', endedAt: 5_000, stepNote: 'model mismatch' }, 65_000)
  expect(failed).toContain('model mismatch')
  expect(failed).toContain('error')
  expect(failed).not.toContain(' run"')
})
