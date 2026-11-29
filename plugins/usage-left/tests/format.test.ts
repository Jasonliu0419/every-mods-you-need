import type { SessionRateLimit } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import {
  barText,
  buildRows,
  colorFor,
  filledCells,
  formatCountdown,
  labelFor,
  remainingPercent,
  rowModel,
  sortWindows,
  toWindow,
} from '../hooks/format'
import type { UsageLeftWindow } from '../types'

const T0 = Date.parse('2026-10-10T00:00:00Z')

const window = (
  kind: string,
  percentUsed: number,
  resetsAtMs: number | null,
): UsageLeftWindow => ({ kind, percentUsed, resetsAtMs })

describe('format helpers', () => {
  test('labels known and unknown windows', () => {
    expect(labelFor('five_hour')).toBe('5h')
    expect(labelFor('seven_day')).toBe('週')
    expect(labelFor('spend_limit')).toBe('spend_limit')
  })

  test('calculates clamped rounded remaining percentages', () => {
    expect(remainingPercent(29)).toBe(71)
    expect(remainingPercent(86)).toBe(14)
    expect(remainingPercent(120)).toBe(0)
    expect(remainingPercent(-5)).toBe(100)
    expect(remainingPercent(70.5)).toBe(30)
  })

  test('calculates clamped rounded bar cells', () => {
    expect(filledCells(29)).toBe(3)
    expect(filledCells(86)).toBe(9)
    expect(filledCells(0)).toBe(0)
    expect(filledCells(120)).toBe(10)
    expect(filledCells(4)).toBe(0)
    expect(barText(29)).toBe('▓▓▓░░░░░░░')
  })

  test('maps remaining percentages to semantic colors', () => {
    expect(colorFor(31)).toBe('success')
    expect(colorFor(30)).toBe('warning')
    expect(colorFor(11)).toBe('warning')
    expect(colorFor(10)).toBe('error')
    expect(colorFor(0)).toBe('error')
  })

  test('formats reset countdowns', () => {
    expect(formatCountdown(250 * 60_000)).toBe('4h10m')
    expect(formatCountdown((3 * 24 * 60 + 19 * 60) * 60_000)).toBe('3d19h')
    expect(formatCountdown(25 * 60_000)).toBe('25m')
    expect(formatCountdown(30_000)).toBe('<1m')
    expect(formatCountdown(24 * 60 * 60_000)).toBe('1d0h')
  })

  test('normalizes malformed rate-limit readings', () => {
    expect(toWindow({ kind: 'five_hour', percentUsed: Number.NaN })).toEqual(
      window('five_hour', 0, null),
    )
    expect(
      toWindow({ kind: 'seven_day', percentUsed: 86, resetsAt: 'not-a-date' }),
    ).toEqual(window('seven_day', 86, null))
    expect(
      toWindow({
        kind: 'seven_day',
        percentUsed: 86,
        resetsAt: '2026-10-10T00:00:00Z',
      } as SessionRateLimit),
    ).toEqual(window('seven_day', 86, T0))
  })

  test('sorts priority windows stably without mutating input', () => {
    const input = [
      window('spend_limit', 1, null),
      window('other', 2, null),
      window('five_hour', 3, null),
      window('seven_day', 4, null),
    ]

    expect(sortWindows(input).map(item => item.kind)).toEqual([
      'five_hour',
      'seven_day',
      'spend_limit',
      'other',
    ])
    expect(input.map(item => item.kind)).toEqual([
      'spend_limit',
      'other',
      'five_hour',
      'seven_day',
    ])
  })

  test('builds future, missing, and reset row models', () => {
    expect(rowModel(window('five_hour', 29, T0 + 250 * 60_000), T0)).toEqual({
      kind: 'five_hour',
      label: '5h',
      bar: '▓▓▓░░░░░░░',
      pct: '剩 71%',
      color: 'success',
      tail: '· 4h10m 後重置',
    })
    expect(rowModel(window('seven_day', 86, null), T0)).toEqual({
      kind: 'seven_day',
      label: '週',
      bar: '▓▓▓▓▓▓▓▓▓░',
      pct: '剩 14%',
      color: 'warning',
      tail: null,
    })
    expect(rowModel(window('five_hour', 95, T0 - 1), T0)).toEqual({
      kind: 'five_hour',
      label: '5h',
      bar: '░░░░░░░░░░',
      pct: '剩 100%',
      color: 'success',
      tail: '· 已重置',
    })
    expect(rowModel(window('five_hour', 95, T0), T0).tail).toBe('· 已重置')
  })

  test('builds ordered models', () => {
    expect(
      buildRows(
        [
          window('spend_limit', 120, null),
          window('seven_day', 86, null),
          window('five_hour', 29, null),
        ],
        T0,
      ).map(row => row.kind),
    ).toEqual(['five_hour', 'seven_day', 'spend_limit'])
  })
})
