export type FinalMessageId = string;

declare module 'claude-code' {
  interface PluginState {
    'kasukabe-buddy': { finals: Shaped<FinalMessageId[]> };
  }
}
