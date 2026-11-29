import type { SessionRateLimit } from 'claude-code'

import type { UsageLeftWindow } from '../types'

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

export const toWindow = (r: SessionRateLimit): UsageLeftWindow => {
  const parsedReset = r.resetsAt === undefined ? Number.NaN : Date.parse(r.resetsAt)

  return {
    kind: r.kind,
    percentUsed: Number.isFinite(r.percentUsed) ? r.percentUsed : 0,
    resetsAtMs: Number.isFinite(parsedReset) ? parsedReset : null,
  }
}

export const sortWindows = (
  windows: readonly UsageLeftWindow[],
): UsageLeftWindow[] => {
  const priority = (kind: string): number => {
    if (kind === 'five_hour') return 0
    if (kind === 'seven_day') return 1
    return 2
  }

  return windows
    .map((window, index) => ({ window, index }))
    .sort((a, b) => priority(a.window.kind) - priority(b.window.kind) || a.index - b.index)
    .map(({ window }) => window)
}

export const labelFor = (kind: string): string => {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return '週'
  return kind
}

export const remainingPercent = (percentUsed: number): number =>
  clamp(Math.round(100 - percentUsed), 0, 100)

export const filledCells = (percentUsed: number): number =>
  clamp(Math.round(percentUsed / 10), 0, 10)

export const barText = (percentUsed: number): string => {
  const filled = filledCells(percentUsed)
  return '▓'.repeat(filled) + '░'.repeat(10 - filled)
}

export const colorFor = (remaining: number): 'success' | 'warning' | 'error' => {
  if (remaining <= 10) return 'error'
  if (remaining <= 30) return 'warning'
  return 'success'
}

export const formatCountdown = (ms: number): string => {
  const totalMin = Math.floor(ms / 60_000)
  const days = Math.floor(totalMin / (24 * 60))
  const hours = Math.floor((totalMin % (24 * 60)) / 60)
  const minutes = totalMin % 60

  if (days > 0) return `${days}d${hours}h`
  if (hours > 0) return `${hours}h${minutes}m`
  if (minutes > 0) return `${minutes}m`
  return '<1m'
}

export type UsageLeftRow = {
  kind: string
  label: string
  bar: string
  pct: string
  color: 'success' | 'warning' | 'error'
  tail: string | null
}

export const rowModel = (window: UsageLeftWindow, nowMs: number): UsageLeftRow => {
  const isReset = window.resetsAtMs !== null && nowMs >= window.resetsAtMs
  const percentUsed = isReset ? 0 : window.percentUsed
  const remaining = remainingPercent(percentUsed)

  return {
    kind: window.kind,
    label: labelFor(window.kind),
    bar: barText(percentUsed),
    pct: `剩 ${remaining}%`,
    color: colorFor(remaining),
    tail: isReset
      ? '· 已重置'
      : window.resetsAtMs === null
        ? null
        : `· ${formatCountdown(window.resetsAtMs - nowMs)} 後重置`,
  }
}

export const buildRows = (
  windows: readonly UsageLeftWindow[],
  nowMs: number,
): UsageLeftRow[] => sortWindows(windows).map(window => rowModel(window, nowMs))
