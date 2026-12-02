import type { EngineInterface, RenderElement } from 'claude-code'

import type { CardFile, CardGit, CardNow } from '../types'
import type { Look } from './look'
import { readCard } from './card'
import { fileTag, gitSummary, isCommitted, plural, singleLine } from './cardlogic'
import { activities } from './store'
import { vcs } from './state'
import { CARD_TONES, ICON_PX, PILL_H, TAG_TONES, cardIconSvg, dotSvg, pillSvg, pillWidth, toneOf } from './cardsvg'
import type { CardAnimProps } from './cardanim'
import { iconSvg, nodeIcon } from './svg'

/** Draws the activity card above the tree and the "Claude touched" list under the search bar. */

const SHOWN_FILES = 3
const DIRTY = '#d99a1e'
const oneLine = { wrap: 'truncate-end' } as const

/** Rows the card and the touched list take in the terminal, so the tree can give them room. */
export const cardRoom = { rows: 0 }

type CommitEntry = { state: string; detail: string; at: number }

/** The newest commit the tree certified, and its settled entry; kept, since its activity log drops entries after a while. */
const seen: { commitAt: number; settled: CommitEntry | undefined } = { commitAt: 0, settled: undefined }

type Card = { card: RenderElement | null; touched: RenderElement | null }

function label(now: CardNow): string {
  return now.kind === 'fail' ? 'FAILED' : now.phase === 'done' ? 'DONE' : 'RIGHT NOW'
}

function termGlyph(now: CardNow): string {
  if (now.kind === 'fail') return '✕'
  if (now.phase === 'done') return '✓'
  if (now.phase === 'waiting') return '◷'
  return now.kind === 'read' ? '◉' : now.kind === 'edit' ? '✎' : now.kind === 'search' ? '⌕' : now.kind === 'run' ? '❯' : '…'
}

function fakeNode(file: CardFile) {
  return { id: file.path, parent: '', name: file.name, kind: 'file' as const, hidden: file.name.startsWith('.'), mtime: 0, size: 0, loaded: true }
}

function touchedLabel(v: Look, file: CardFile): RenderElement {
  const { Box, Text } = v
  // Reserve space for the row's decorations first. The directory grows from zero,
  // so the filename only needs to truncate if it cannot fit by itself.
  return (
    <Box flexDirection="row" flexGrow={1} flexShrink={1} width={0} overflow="hidden" columnGap={1}>
      <Box flexDirection="column" flexShrink={1} overflow="hidden">
        <Box flexDirection="column" flexShrink={0}><Text weight="semibold" {...oneLine}>{singleLine(file.name)}</Text></Box>
      </Box>
      <Box flexShrink={1} flexGrow={1} width={0} overflow="hidden"><Text size="footnote" dimColor {...oneLine}>{singleLine(file.directory)}</Text></Box>
    </Box>
  )
}

/** The tree's own git state, as the card shows it. */
function gitOf(v: Look): CardGit {
  const t = v.t
  const changed = vcs.dirty.root === t.root ? Object.keys(vcs.dirty.files) : []
  return { ok: Boolean(t.top), branch: t.branch?.head ?? '', changed }
}

/** A commit call's outcome, as the tree certified it: running, the commit's hash, or failed. */
function withCommit(now: CardNow, files: readonly CardFile[], dirty: Set<string>, commit: CommitEntry | undefined, root: string): CardNow {
  if (now.kind !== 'commit') return now
  if (!commit || commit.at < now.at || commit.state === 'running') return { ...now, phase: 'active', kind: 'run', title: 'Claude is committing' }
  if (commit.state === 'failed') return { ...now, phase: 'done', kind: 'fail', title: 'The commit failed', sub: '' }
  const n = files.filter(f => isCommitted(f, dirty.has(f.path), commit.at, root)).length
  return { ...now, phase: 'done', title: n ? `Claude committed ${plural(n, 'file')}` : 'Claude made a commit', sub: commit.detail.split(' ')[0] ?? '' }
}

export async function cardOf($: EngineInterface, v: Look): Promise<Card> {
  const [{ now: stored, files }, log] = await Promise.all([readCard($), activities($)])
  const git = gitOf(v)
  const dirty = new Set(git.changed)
  const logged = [...log].reverse().find(a => a.kind === 'git commit')
  if (logged?.state === 'done') seen.commitAt = Math.max(seen.commitAt, logged.at)
  if (logged && logged.state !== 'running' && logged.at >= (seen.settled?.at ?? 0)) seen.settled = { state: logged.state, detail: logged.detail, at: logged.at }
  // Once the log drops a settled commit, keep showing its outcome instead of falling back to "committing".
  const commit = logged ?? seen.settled
  const commitAt = seen.commitAt
  const now = withCommit(stored, files, dirty, commit, v.t.root)
  return v.desk && v.Svg ? deskCard(v, now, files, git, dirty, commitAt) : termCard(v, now, files, git, dirty, commitAt)
}

function deskCard(v: Look, now: CardNow, files: readonly CardFile[], git: CardGit, dirty: Set<string>, commitAt: number): Card {
  const { Box, Text } = v
  const Svg = v.Svg
  if (!Svg) return { card: null, touched: null }
  cardRoom.rows = 0
  const tone = toneOf(now)
  const { branch, detail } = gitSummary(git.branch, git.changed.length, git.ok)
  const legend = (color: string, text: string, key: string) => (
    <Box key={key} flexDirection="row" alignItems="center" gap={1}>
      <Text size="footnote" color={color}>●</Text>
      <Text size="footnote" dimColor>{text}</Text>
    </Box>
  )
  const card = (
    <Box key="card" flexDirection="column" borderStyle="round" borderColor={tone.edge} backgroundColor={tone.soft} paddingX={1} paddingY={1} gap={1} marginBottom={1}>
      <Box key="card-head" flexDirection="row" alignItems="center" gap={1}>
        <Svg key={`card-icon-${now.phase}-${now.kind}`} source={cardIconSvg(now, tone)} alt={now.title} width={ICON_PX} height={ICON_PX} isInteractive />
        <Box flexDirection="column" flexShrink={1} overflow="hidden">
          <Text size="caption" weight="bold" color={tone.solid}>{label(now)}</Text>
          <Text size="heading" weight="bold" {...oneLine}>{singleLine(now.title)}</Text>
          {now.sub ? <Text size="footnote" dimColor {...oneLine}>{singleLine(now.sub)}</Text> : null}
        </Box>
      </Box>
      <Box key="card-git" flexDirection="row" alignItems="center" gap={1}>
        <Svg key="card-branch" source={iconSvg('git-branch', branch ? CARD_TONES.run.solid : CARD_TONES.wait.solid, 14)} alt="git branch" width={14} height={14} />
        {branch ? <Text weight="semibold" {...oneLine}>{singleLine(branch)}</Text> : null}
        {branch ? <Box flexGrow={1} /> : null}
        <Text size="footnote" dimColor {...oneLine}>{detail}</Text>
      </Box>
      <Box key="card-legend" flexDirection="row" flexWrap="wrap" columnGap={2}>
        {legend(CARD_TONES.read.solid, 'Claude read', 'lg-read')}
        {legend(CARD_TONES.edit.solid, 'Claude edited', 'lg-edit')}
        {legend(DIRTY, 'Not committed', 'lg-dirty')}
        {legend(CARD_TONES.fail.solid, 'Claude failed', 'lg-fail')}
      </Box>
    </Box>
  )
  if (!files.length) return { card, touched: null }
  const shown = files.slice(0, SHOWN_FILES)
  const touched = (
    <Box key="touched" flexDirection="column" borderStyle="round" borderColor="#80808040" paddingX={1} marginTop={1} marginBottom={1}>
      <Box key="touched-head" flexDirection="row" alignItems="center" paddingY={1}>
        <Text size="caption" weight="bold" dimColor>CLAUDE TOUCHED</Text>
        <Box flexGrow={1} />
        <Text size="caption" weight="bold" dimColor>{plural(files.length, 'FILE').replace('FILEs', 'FILES')}</Text>
      </Box>
      {shown.map(file => {
        const isDirty = dirty.has(file.path)
        const tag = fileTag(file, isDirty, commitAt, v.t.root)
        const live = tag === 'Reading' || tag === 'Editing'
        const tagTone = TAG_TONES[tag] ?? CARD_TONES.read
        return (
          <Box key={`touched:${file.path}`} flexDirection="row" alignItems="center" gap={1} paddingBottom={1}>
            <Svg key={`touched-icon:${file.path}`} source={iconSvg(nodeIcon(fakeNode(file), false), tagTone.solid, 14)} alt="file" width={14} height={14} />
            {touchedLabel(v, file)}
            {isDirty && tag !== 'Editing' ? <Svg key={`touched-dirty:${file.path}`} source={dotSvg(DIRTY)} alt="not committed" width={8} height={8} /> : null}
            <Svg key={`touched-tag:${file.path}:${tag}`} source={pillSvg(tag, tagTone, live)} alt={tag} width={pillWidth(tag)} height={PILL_H} isInteractive={live || undefined} />
          </Box>
        )
      })}
      {files.length > shown.length ? <Text key="touched-more" size="footnote" dimColor>{`+${files.length - shown.length} more`}</Text> : null}
    </Box>
  )
  return { card, touched }
}

function termCard(v: Look, now: CardNow, files: readonly CardFile[], git: CardGit, dirty: Set<string>, commitAt: number): Card {
  const { Box, Text, Client, e } = v
  const tone = toneOf(now)
  const width = Math.max(24, e.props.bodyColumns)
  const { branch, detail } = gitSummary(git.branch, git.changed.length, git.ok)
  const live = now.phase === 'active' || now.phase === 'thinking'
  const anim: CardAnimProps = { text: singleLine(now.title), color: tone.solid, bright: '#ffffff', glyph: termGlyph(now), live, spin: now.phase === 'thinking' && now.kind === 'think' }
  const card = (
    <Box key="card" flexDirection="column" borderStyle="round" borderColor={tone.solid} paddingX={1} width={width}>
      <Text bold color={tone.solid}>{label(now)}</Text>
      <Client key="card-anim" module="./cardanim.tsx" props={anim} />
      {now.sub ? <Text dimColor {...oneLine}>{`  ${singleLine(now.sub)}`}</Text> : null}
      <Box flexDirection="row">
        {branch ? <Box flexShrink={1} overflow="hidden"><Text color={CARD_TONES.run.solid} {...oneLine}>{`⑂ ${singleLine(branch)}`}</Text></Box> : null}
        <Box flexGrow={1} />
        <Text dimColor {...oneLine}>{detail}</Text>
      </Box>
      <Text {...oneLine}>
        <Text color={CARD_TONES.read.solid}>● read </Text>
        <Text color={CARD_TONES.edit.solid}>● edited </Text>
        <Text color={DIRTY}>● not committed </Text>
        <Text color={CARD_TONES.fail.solid}>● failed</Text>
      </Text>
    </Box>
  )
  const cardRows = 2 + 2 + (now.sub ? 1 : 0) + 2
  if (!files.length) {
    cardRoom.rows = cardRows
    return { card, touched: null }
  }
  const shown = files.slice(0, SHOWN_FILES)
  const more = files.length - shown.length
  const touched = (
    <Box key="touched" flexDirection="column" width={width}>
      <Box flexDirection="row">
        <Text bold dimColor>CLAUDE TOUCHED</Text>
        <Box flexGrow={1} />
        <Text bold dimColor>{plural(files.length, 'FILE').replace('FILEs', 'FILES')}</Text>
      </Box>
      {shown.map(file => {
        const isDirty = dirty.has(file.path)
        const tag = fileTag(file, isDirty, commitAt, v.t.root)
        const tagTone = TAG_TONES[tag] ?? CARD_TONES.read
        return (
          <Box key={`touched:${file.path}`} flexDirection="row" columnGap={1}>
            {touchedLabel(v, file)}
            {isDirty && tag !== 'Editing' ? <Text color={DIRTY}>●</Text> : null}
            <Text color={tagTone.solid} bold={tag === 'Reading' || tag === 'Editing'}>{tag}</Text>
          </Box>
        )
      })}
      {more > 0 ? <Text dimColor>{`+${more} more`}</Text> : null}
    </Box>
  )
  const touchedRows = 1 + shown.length + Number(more > 0)
  cardRoom.rows = cardRows + touchedRows
  return { card, touched }
}
