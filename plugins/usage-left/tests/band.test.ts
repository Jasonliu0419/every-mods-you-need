import type {
  On,
  SessionMeasureInput,
  SessionRateLimit,
  SessionUsage,
} from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'

const T0 = Date.parse('2026-10-10T00:00:00Z')

const BAND = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
}

const usage = (rateLimits: SessionRateLimit[]): SessionUsage => ({
  startedAt: T0,
  context: { window: 200_000 },
  rateLimits,
})

const measure = (rateLimits: SessionRateLimit[]): SessionMeasureInput => ({
  context: { window: 200_000 },
  rateLimits,
  changed: ['rateLimits'],
})

const registerSessionBottoms = (on: On) => {
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
}

const assertRows = async (
  ui: Mounted<'terminal' | 'desktop', 'AbovePrompt'>,
): Promise<void> => {
  expect((await ui.find({ type: 'Text', text: /^5h$/ }))?.text).toBe('5h')
  expect((await ui.find({ type: 'Text', text: /^▓▓▓░░░░░░░$/ }))?.text).toBe(
    '▓▓▓░░░░░░░',
  )
  expect((await ui.find({ type: 'Text', text: /^剩 71%$/ }))?.props.color).toBe(
    'success',
  )
  expect(
    (await ui.find({ type: 'Text', text: /^· 4h10m 後重置$/ }))?.props.dimColor,
  ).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^週$/ }))?.text).toBe('週')
  expect((await ui.find({ type: 'Text', text: /^▓▓▓▓▓▓▓▓▓░$/ }))?.text).toBe(
    '▓▓▓▓▓▓▓▓▓░',
  )
  expect((await ui.find({ type: 'Text', text: /^剩 14%$/ }))?.props.color).toBe(
    'warning',
  )
  expect(
    (await ui.find({ type: 'Text', text: /^· 3d19h 後重置$/ }))?.props.dimColor,
  ).toBe(true)
  const boxes = await ui.findAll({ type: 'Box' })
  expect(
    boxes
      .map(box => box.key)
      .filter((key): key is string => key !== undefined),
  ).toEqual(['row-five_hour', 'row-seven_day'])
  expect(boxes[0]?.props.flexDirection).toBe('row')
  expect(await ui.findAll({ type: 'Text', text: /^│$/ })).toHaveLength(1)
}

describe('usage-left AbovePrompt band', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`shows a waiting line before data arrives (${surface})`, async ($, on) => {
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })

      expect(
        (await ui.find({ type: 'Text', text: /^用量：等待第一次回應後顯示$/ }))?.props
          .dimColor,
      ).toBe(true)
      expect(await ui.find({ type: 'Text', text: /剩/ })).toBeUndefined()
    })

    test(`shows ordered plan rows after session start (${surface})`, async ($, on) => {
      const clock = mock.clock(on, { now: T0 })
      const rateLimits: SessionRateLimit[] = [
        {
          kind: 'five_hour',
          percentUsed: 29,
          resetsAt: new Date(T0 + 250 * 60_000).toISOString(),
        },
        {
          kind: 'seven_day',
          percentUsed: 86,
          resetsAt: new Date(T0 + (3 * 24 * 60 + 19 * 60) * 60_000).toISOString(),
        },
      ]
      registerSessionBottoms(on)
      on('session.usage', () => ({ value: usage(rateLimits) }))

      await $.session.start({ cwd: '/tmp', surface, isInteractive: true })
      await clock.settle()
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })

      await assertRows(ui)
    })

    test(`updates live measurements and returns to waiting (${surface})`, async ($, on) => {
      mock.clock(on, { now: T0 })
      registerSessionBottoms(on)
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })

      await $.session.measure(
        measure([
          {
            kind: 'five_hour',
            percentUsed: 29,
            resetsAt: new Date(T0 + 250 * 60_000).toISOString(),
          },
          {
            kind: 'seven_day',
            percentUsed: 86,
            resetsAt: new Date(T0 + (3 * 24 * 60 + 19 * 60) * 60_000).toISOString(),
          },
        ]),
      )
      await assertRows(ui)

      await $.session.measure(measure([]))
      expect(
        (await ui.find({ type: 'Text', text: /^用量：等待第一次回應後顯示$/ }))?.props
          .dimColor,
      ).toBe(true)
    })

    test(`redraws its countdown after a tick (${surface})`, async ($, on) => {
      const clock = mock.clock(on, { now: T0 })
      const rateLimits: SessionRateLimit[] = [
        {
          kind: 'five_hour',
          percentUsed: 29,
          resetsAt: new Date(T0 + 250 * 60_000).toISOString(),
        },
      ]
      registerSessionBottoms(on)
      on('session.usage', () => ({ value: usage(rateLimits) }))

      await $.session.start({ cwd: '/tmp', surface, isInteractive: true })
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })
      expect(await ui.find({ type: 'Text', text: /^· 4h10m 後重置$/ })).toBeDefined()

      await clock.advance(60_000)
      await clock.settle()
      expect(await ui.find({ type: 'Text', text: /^· 4h9m 後重置$/ })).toBeDefined()
      expect(
        await ui.find({ type: 'Text', text: /^· 4h10m 後重置$/ }),
      ).toBeUndefined()
    })

    test(`shows reset windows and their transition (${surface})`, async ($, on) => {
      const clock = mock.clock(on, { now: T0 })
      let rateLimits: SessionRateLimit[] = [
        {
          kind: 'five_hour',
          percentUsed: 95,
          resetsAt: new Date(T0 - 60_000).toISOString(),
        },
      ]
      registerSessionBottoms(on)
      on('session.usage', () => ({ value: usage(rateLimits) }))

      await $.session.start({ cwd: '/tmp', surface, isInteractive: true })
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })
      expect((await ui.find({ type: 'Text', text: /^剩 100%$/ }))?.props.color).toBe(
        'success',
      )
      expect(await ui.find({ type: 'Text', text: /^░░░░░░░░░░$/ })).toBeDefined()
      expect(
        (await ui.find({ type: 'Text', text: /^· 已重置$/ }))?.props.dimColor,
      ).toBe(true)

      rateLimits = [
        {
          kind: 'five_hour',
          percentUsed: 95,
          resetsAt: new Date(T0 + 30_000).toISOString(),
        },
      ]
      await $.session.measure(measure(rateLimits))
      expect(await ui.find({ type: 'Text', text: /^· <1m 後重置$/ })).toBeDefined()

      await clock.advance(60_000)
      await clock.settle()
      expect(await ui.find({ type: 'Text', text: /^· 已重置$/ })).toBeDefined()
    })

    test(`orders an edge mix and omits its missing tail (${surface})`, async ($, on) => {
      mock.clock(on, { now: T0 })
      registerSessionBottoms(on)
      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: BAND,
      })

      await $.session.measure(
        measure([
          { kind: 'spend_limit', percentUsed: 120 },
          { kind: 'seven_day', percentUsed: 86 },
          { kind: 'five_hour', percentUsed: 29 },
        ]),
      )

      const boxes = await ui.findAll({ type: 'Box' })
      expect(
        boxes
          .map(box => box.key)
          .filter((key): key is string => key !== undefined),
      ).toEqual(['row-five_hour', 'row-seven_day', 'row-spend_limit'])
      expect((await ui.find({ type: 'Text', text: /^spend_limit$/ }))?.text).toBe(
        'spend_limit',
      )
      expect((await ui.find({ type: 'Text', text: /^剩 0%$/ }))?.props.color).toBe(
        'error',
      )
      expect(await ui.find({ type: 'Text', text: /^▓▓▓▓▓▓▓▓▓▓$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^·/ })).toBeUndefined()
    })

    test(`yields to a survey (${surface})`, async ($, on) => {
      on('ui.render', { component: 'AbovePrompt' }, () => ({
        type: 'Text',
        children: ['ENGINE'],
      }))

      const ui = await $.ui.mount({
        plugin: 'usage-left',
        surface,
        component: 'AbovePrompt',
        props: { ...BAND, hasSurvey: true },
      })

      expect(await ui.find({ type: 'Text', text: /^ENGINE$/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /剩|用量/ })).toBeUndefined()
    })
  }
})
