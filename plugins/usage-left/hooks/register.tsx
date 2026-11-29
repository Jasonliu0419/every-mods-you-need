import { atom, read, update } from 'claude-code'
import type {
  EngineInterface,
  Register,
  SessionRateLimit,
  Timer,
} from 'claude-code'

import { buildRows, toWindow } from './format'

const limits = atom({ plugin: 'usage-left', key: 'limits' } as const, [])
const nowMs = atom({ plugin: 'usage-left', key: 'nowMs' } as const, 0)

let tick: Timer | undefined

async function stamp($: EngineInterface, raw?: SessionRateLimit[]): Promise<void> {
  const rateLimits = raw === undefined ? (await $.session.usage()).rateLimits : raw
  const normalized = rateLimits.map(toWindow)
  const now = await $.clock.now()

  await update($, nowMs, () => now)
  await update($, limits, () => normalized)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    tick?.cancel()
    tick = $.clock.every(60_000, () => {
      void stamp($).catch(() => {})
    })

    try {
      await stamp($, (await $.session.usage()).rateLimits)
    } catch {
      await stamp($)
    }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await stamp($, e.rateLimits)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const currentLimits = await read($, limits)
    const currentNow = await read($, nowMs)
    const { Box, Text } = $.ui.resolve(e)

    if (currentLimits.length === 0) {
      return <Text dimColor>用量：等待第一次回應後顯示</Text>
    }

    return (
      <Box flexDirection="row" gap={2}>
        {buildRows(currentLimits, currentNow).map((row, index) => (
          <Box key={'row-' + row.kind} flexDirection="row" gap={1}>
            {index === 0 ? null : <Text dimColor>│</Text>}
            <Text>{row.label}</Text>
            <Text color={row.color}>{row.bar}</Text>
            <Text color={row.color}>{row.pct}</Text>
            {row.tail === null ? null : <Text dimColor>{row.tail}</Text>}
          </Box>
        ))}
      </Box>
    )
  })
}
