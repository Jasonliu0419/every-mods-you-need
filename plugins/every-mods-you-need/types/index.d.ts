export type FileNode = {
  id: string
  parent: string
  name: string
  kind: 'dir' | 'file' | 'link'
  hidden: boolean
  mtime: number
  size: number
  loaded: boolean
}

export type Branch = {
  head: string
  upstream: string
  ahead: number
  behind: number
}

export type Activity = {
  id: number
  kind: string
  label: string
  state: 'running' | 'done' | 'failed'
  detail: string
  at: number
  tone: string
  nerd: string
  plain: string
}

export type FileTree = {
  root: string
  nodes: FileNode[]
  expanded: string[]
  cursor: string
  selected: string
  query: string
  searchCase: boolean
  searchRegex: boolean
  searchContent: boolean
  searchScope: string
  sortCol: '' | 'name' | 'git' | 'metric'
  sortDir: 'desc' | 'asc'
  showHidden: boolean
  column: 'date' | 'size' | 'loc' | 'files'
  dirSizes: Record<string, number>
  git: Record<string, string>
  diff: Record<string, [number, number]>
  ignored: string[]
  untrackedDirs: string[]
  top: string
  prefix: string
  branch: Branch | null
  counts: Record<string, [number, number, number]>
  flash: string[]
  flashDim: string[]
  flashOn: boolean
  flashTones: Record<string, string>
  scroll: number | null
  preview: string
  previewTop: number
  split: boolean
}

export type Theme = {
  fg: string
  accent: string
  muted: string
  urgent: string
  selection: string
  bg: string
}

export type CardKind = 'read' | 'edit' | 'search' | 'run' | 'tool'
export type CardFileActivity = { path: string; name: string; directory: string; edited: boolean }
export type CardActivity = { running: string; done: string; file?: CardFileActivity } & (
  | { kind: 'read' | 'edit'; failed: string }
  | { kind: Exclude<CardKind, 'read' | 'edit'> }
)
/** `at`: when Claude last wrote the file (0: never), to tell whether a later commit took it. */
export type CardFile = CardFileActivity & { hasRead: boolean; reading: string[]; editing: string[]; at: number }
export type CardPhase = 'waiting' | 'active' | 'thinking' | 'done'
export type CardNow = {
  phase: CardPhase
  kind: CardKind | 'think' | 'commit' | 'done' | 'fail'
  title: string
  sub: string
  id: string
  at: number
}
export type CardCommit = {
  settled: { state: 'done' | 'failed'; detail: string; at: number } | null
  commitAt: number
}
export type CardGit = { ok: boolean; branch: string; changed: string[] }

export type AgentStatus = 'running' | 'done' | 'failed'

/** One subagent or Bash run shown in the Agents section under the card. */
export type AgentRun = {
  id: string
  agentId?: string
  /** A Bash run's kind (Codex or shell); absent for a Claude subagent. */
  kind?: 'codex' | 'shell'
  /** A background Bash run's (Codex or shell) task id, matched against its task notification. */
  taskId?: string
  type: string
  description: string
  /** The repo or working directory folder for a Codex row. */
  place?: string
  model: string
  effort?: string
  status: AgentStatus
  startedAt: number
  endedAt?: number
  contextTokens: number
  contextMax: number
  tokens: number
  costUsd: number
  steps: number
  round: number
  stepDone?: number
  stepTotal?: number
  stepNote?: string
}

declare module 'claude-code' {
  interface PluginState {
    'every-mods-you-need': {
      cardNow: Shaped<CardNow>
      cardTouched: Shaped<CardFile[]>
      cardCommit: Shaped<CardCommit>
      agents: Shaped<AgentRun[]>
      agentsNow: Shaped<number>
      agentsDoneCollapsed: Shaped<boolean>
      tree: FileTree
      theme: Theme
      activity: Activity[]
      visits: Record<string, { n: number; at: number }>
    }
  }
}
