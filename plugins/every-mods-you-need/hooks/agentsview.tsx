import type { EngineInterface, RenderElement } from 'claude-code'

import type { AgentRun } from '../types'
import type { Look } from './look'
import { readAgents, splitAgents, toggleDone } from './agents'
import {
  LINE_H, STATUS_GLYPH, agentSvg, codexBarPosition, codexDetails, colorOf, ctxBar, ctxOf, elapsed, fmtCost, fmtTime, fmtTokens, gridSvg, gridTiles,
  headerHeight, headerSvg, isBashRun, modelName, progressOf, runModel, runTier, tierWord, totals, tr,
} from './agentsart'

/** The agents section under the activity card: every subagent with its crab, model, context, cost and time. */

const ROW_H = 66
/** CSS pixels per body column in the desktop app's pane: the cells are counted in the code font, the pane is wider. */
const DESK_PX_PER_COL = 8.45
/** The terminal shows at most this many agent rows; the rest are counted. */
const TERM_ROWS = 4

/** Rows the section takes in the terminal, so the tree can give them room. */
export const agentsRoom = { rows: 0 }

export async function agentsOf($: EngineInterface, v: Look): Promise<RenderElement | null> {
  const { list, at, isDoneCollapsed } = await readAgents($)
  agentsRoom.rows = 0
  if (!list.length) return null
  const { running, finished } = splitAgents(list, at)
  const t = totals(list, at)
  return v.desk && v.Svg ? deskAgents($, v, running, finished, t, at, isDoneCollapsed) : termAgents($, v, running, finished, t, at, isDoneCollapsed)
}

type Totals = ReturnType<typeof totals>

function deskAgents($: EngineInterface, v: Look, running: AgentRun[], finished: AgentRun[], t: Totals, at: number, isDoneCollapsed: boolean): RenderElement {
  const { Box, Text, Button, e } = v
  const Svg = v.Svg
  if (!Svg) return <Box />
  const s = tr()
  const W = Math.max(240, Math.min(1400, Math.floor((e.props.bodyColumns || 40) * DESK_PX_PER_COL) - 2))
  const summary = `≈${fmtCost(t.cost)}, ${fmtTokens(t.tokens)} ${s.tokensWord}, ${fmtTime(t.time)}`
  const shownDone = isDoneCollapsed ? 0 : finished.length
  const lines = (running.length > 0 ? 1 : 0) + (finished.length > 0 ? 1 : 0)
  const gridH = headerHeight('') + lines * LINE_H + (running.length + shownDone) * ROW_H
  const row = (a: AgentRun) => {
    const codex = codexDetails(a)
    const meta = codex ? `${tierWord('codex')} ${codex}` : isBashRun(a) ? runModel(a) : modelName(a.model)
    return <Svg key={`agent:${a.id}`} source={agentSvg(W, a, at)} alt={`${a.description}: ${meta}, ${a.status === 'running' ? s.isRunning : s.isFinished}`} width={W} height={ROW_H} />
  }
  return (
    <Box key="agents" flexDirection="column" marginBottom={1}>
      <Text key="agents-title" size="caption" weight="bold" dimColor>{`AGENTS · ${running.length + finished.length}`}</Text>
      <Box key="agents-body" flexDirection="column">
        {gridTiles(gridH).map((tileH, i) => (
          <Svg key={`agents-grid-${i}`} source={gridSvg(W, tileH)} alt="dotted grid" width={W} height={tileH} />
        ))}
        <Box flexDirection="column" position="absolute" top={0} left={0} right={0}>
          <Svg key="agents-head" source={headerSvg(W, '', t)} alt={summary} width={W} height={headerHeight('')} />
          {running.length > 0 ? <Text key="agents-run" dimColor>{`${s.running} · ${running.length}`}</Text> : null}
          {running.map(row)}
          {finished.length > 0 ? (
            <Button key="agents-done" label={`${isDoneCollapsed ? '▸' : '▾'} ${s.finished} · ${finished.length}`} plain onPress={() => toggleDone($)} />
          ) : null}
          {isDoneCollapsed ? null : finished.map(row)}
        </Box>
      </Box>
    </Box>
  )
}

function termAgents($: EngineInterface, v: Look, running: AgentRun[], finished: AgentRun[], t: Totals, at: number, isDoneCollapsed: boolean): RenderElement {
  const { Box, Text, Button, e } = v
  const s = tr()
  const cols = Math.max(24, e.props.bodyColumns || 40)
  const barW = Math.max(6, Math.min(20, cols - 34))
  const shownRunning = running.slice(0, TERM_ROWS)
  const shownFinished = isDoneCollapsed ? [] : finished.slice(0, TERM_ROWS - shownRunning.length)
  const shown = shownRunning.length + shownFinished.length
  const hidden = running.length + (isDoneCollapsed ? 0 : finished.length) - shown
  const codexBar = (a: AgentRun, time: number) => {
    if (a.status !== 'running') return ctxBar(100, barW)
    const { start, length } = codexBarPosition(barW, time / 1000)
    return '░'.repeat(start) + '█'.repeat(length) + '░'.repeat(barW - start - length)
  }
  const row = (a: AgentRun) => {
    const tier = runTier(a)
    const color = colorOf(tier)
    const statusColor = a.status === 'failed' ? 'red' : a.status === 'done' ? 'green' : color
    const ctx = ctxOf(a)
    const progress = progressOf(a)
    const time = elapsed(a, at)
    const codex = codexDetails(a)
    const meta = `${tier === 'other' ? a.type : tierWord(tier)}${codex ? ` ${codex}` : ` · ${runModel(a)}`}`
    return (
      <Box key={`agent:${a.id}`} flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text color={color}>▣</Text>
          <Box flexShrink={1} overflow="hidden"><Text bold wrap="truncate-end">{a.description || a.type}</Text></Box>
          <Text color={statusColor}>{STATUS_GLYPH[a.status] ?? ''}</Text>
        </Box>
        <Text dimColor wrap="truncate-end">{`  ${meta}${a.round > 1 ? ` · ${s.round} ${a.round}` : ''}${!a.stepTotal && a.stepNote ? ` · ${a.stepNote}` : ''}`}</Text>
        {isBashRun(a) ? (
          <Text wrap="truncate-end">
            {'  '}
            <Text color={a.status === 'failed' ? 'red' : undefined} dimColor={a.status !== 'failed' || undefined}>{codexBar(a, time)}</Text>
            <Text dimColor>{` ${fmtTime(time)}`}</Text>
          </Text>
        ) : (
          <Text wrap="truncate-end">
            {'  '}
            {progress === null ? <Text dimColor>{ctxBar(ctx, barW)}</Text> : <Text color={color}>{ctxBar(progress * 100, barW)}</Text>}
            <Text dimColor>{` ${s.ctx} ${ctx}% · ${fmtTokens(a.contextTokens)} ≈${fmtCost(a.costUsd)} ${fmtTime(time)}`}</Text>
          </Text>
        )}
      </Box>
    )
  }
  agentsRoom.rows = 2 + shown * 3 + Number(running.length > 0) + Number(finished.length > 0) + Number(hidden > 0)
  return (
    <Box key="agents" flexDirection="column" width={cols}>
      <Text bold dimColor>{`AGENTS · ${running.length + finished.length}`}</Text>
      <Text dimColor wrap="truncate-end">{`≈${fmtCost(t.cost)} · ${fmtTokens(t.tokens)} ${s.tokensWord} · ${fmtTime(t.time)}`}</Text>
      {running.length > 0 ? <Text key="agents-run" dimColor>{`${s.running} · ${running.length}`}</Text> : null}
      {shownRunning.map(row)}
      {finished.length > 0 ? (
        <Button key="agents-done" label={`${isDoneCollapsed ? '▸' : '▾'} ${s.finished} · ${finished.length}`} plain onPress={() => toggleDone($)} />
      ) : null}
      {shownFinished.map(row)}
      {hidden > 0 ? <Text dimColor>{`+${hidden} more`}</Text> : null}
    </Box>
  )
}
