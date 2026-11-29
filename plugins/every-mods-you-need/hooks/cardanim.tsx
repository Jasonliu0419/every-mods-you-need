import type { ClientModule } from 'claude-code'

/** The card's headline in the terminal: a spinning glyph and a light that sweeps across the words while Claude works. */

export type CardAnimProps = {
  text: string
  color: string
  bright: string
  glyph: string
  live: boolean
  spin: boolean
}

type Local = { phase: number; ref: { stop?: () => void } }

const TICK_MS = 90
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

const CardAnim: ClientModule<CardAnimProps, Local> = (props, surface) => {
  const { Box, Text } = surface.elements
  let state = surface.state
  if (state === undefined) {
    state = { phase: 0, ref: {} }
    surface.setState(state)
  }
  if (props.live && !state.ref.stop) {
    state.ref.stop = surface.every(TICK_MS, () => {
      const cur = surface.state
      if (cur) surface.setState({ ...cur, phase: cur.phase + 1 })
    })
  } else if (!props.live && state.ref.stop) {
    state.ref.stop()
    state.ref.stop = undefined
  }
  const chars = [...props.text]
  const band = props.live ? ((state.phase * 1.4) % (chars.length + 10)) - 5 : -99
  const glyph = props.spin && props.live ? (SPIN[state.phase % SPIN.length] ?? props.glyph) : props.glyph
  return (
    <Box flexDirection="row">
      <Text color={props.color} bold>{`${glyph} `}</Text>
      <Text bold wrap="truncate-end">
        {chars.map((ch, i) => {
          const d = Math.abs(i - band)
          return <Text key={`c${i}`} color={d < 1.5 ? props.bright : d < 3 ? props.color : undefined}>{ch}</Text>
        })}
      </Text>
    </Box>
  )
}

export default CardAnim
