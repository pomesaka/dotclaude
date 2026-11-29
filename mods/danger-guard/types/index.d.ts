declare module 'claude-code' {
  interface PluginState {
    'danger-guard': {
      // このセッションが起こした tmux のサーバー。ソケットの指定（-L mine）から、サーバーの PID
      tmuxServers: TmuxServers
    }
  }
}
export type TmuxServers = Record<string, string>
