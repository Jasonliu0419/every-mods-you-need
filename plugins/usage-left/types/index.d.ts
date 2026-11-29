export type UsageLeftWindow = {
  kind: string
  percentUsed: number
  resetsAtMs: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'usage-left': { limits: UsageLeftWindow[]; nowMs: number }
  }
}
