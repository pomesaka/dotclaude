// tmux の呼び出しから、どのサーバー（ソケット）を相手にするかと、何をするかを読む

import { resolve, type Place } from './paths'

// 既定でないソケット。1 つのサーバーを指す。-S の値は、絶対の道筋
export type Socket = { flag: '-L' | '-S'; value: string }

// seen は、拒否の文に出す、見分けた指定
export type SocketArg = { kind: 'named'; socket: Socket } | { kind: 'default'; seen: string } | { kind: 'unreadable'; seen: string }

export const socketKeyOf = (socket: Socket): string => `${socket.flag} ${socket.value}`

export const ASK = 'If the user really wants this, ask them to run it themselves with `! <command>`.'

// そのソケットのサーバー。unknown は、問い合わせに失敗した
export type Server = { kind: 'running'; pid: string } | { kind: 'none' } | { kind: 'unknown' }

// サーバーが無いときに tmux が出す誤り（3.6a で確認）。ほかの失敗（権限など）は、無いと読まない
const NO_SERVER = /no server running on|\(No such file or directory\)/

export const serverOfOutput = (output: { exitCode: number; stdout: string; stderr: string }): Server => {
  if (output.exitCode === 0) return { kind: 'running', pid: output.stdout.trim() }
  return NO_SERVER.test(output.stderr) ? { kind: 'none' } : { kind: 'unknown' }
}

// kill-server を通してよい、このセッションが起こしたサーバーか。
// recorded は覚えている PID、isStartedHere は同じコマンドの中で先に new-session しているか
export const isOwnServer = (server: Server, recorded: string | undefined, isStartedHere: boolean): boolean => {
  switch (server.kind) {
    case 'none':
      return isStartedHere || recorded !== undefined
    case 'running':
      return server.pid === recorded
    case 'unknown':
      return false
  }
}

// サーバーの指定（-L、-S）のほかに、次の語を値として取る指定
const VALUE_FLAGS = new Set(['-c', '-f', '-T'])
// 既定のサーバーのソケットの道筋（/private/tmp/tmux-<uid>/default）
const DEFAULT_PATH = /\/tmux-\d+\/default$/

const socketArgOf = (given: Partial<Record<Socket['flag'], string>>, place: Place): SocketArg => {
  // -S があれば、-L は使われない
  const flag = given['-S'] !== undefined ? '-S' : given['-L'] !== undefined ? '-L' : null
  if (flag === null) return { kind: 'default', seen: 'no -L or -S (the default server)' }
  const word = given[flag] ?? ''
  const value = flag === '-S' ? resolve(word, place) : word.includes('$') ? null : word
  if (word === '' || value === null) return { kind: 'unreadable', seen: `${flag} with a value it cannot read (a variable)` }
  if (flag === '-L' && value === 'default') return { kind: 'default', seen: '-L default (the default server)' }
  if (flag === '-S' && DEFAULT_PATH.test(value)) return { kind: 'default', seen: `-S ${value} (the default server's socket)` }
  return { kind: 'named', socket: { flag, value } }
}

// tmux の後ろの語を読む。verbs は、実行する tmux のコマンドの名前（; でつないだもの全部）
export const tmuxCallOf = (args: string[], place: Place): { socket: SocketArg; verbs: string[] } => {
  const given: Partial<Record<Socket['flag'], string>> = {}
  let at = 0
  for (; at < args.length; at++) {
    const word = args[at] ?? ''
    if (!word.startsWith('-')) break
    const flag = word.slice(0, 2)
    // -Lname のように、値は続けて書ける
    if (flag === '-L' || flag === '-S') given[flag] = word.slice(2) || (args[++at] ?? '')
    else if (VALUE_FLAGS.has(word)) at++
  }
  const rest = args.slice(at)
  const verbs = rest.filter((_, index) => index === 0 || rest[index - 1] === ';')
  return { socket: socketArgOf(given, place), verbs }
}

// kill-server を拒む理由。socket は、名前の付いたソケットを見分けたとき
export const killServerDenial = (seen: string, socket?: Socket): string => {
  const prefix = socket === undefined ? 'tmux' : `tmux ${socketKeyOf(socket)}`
  const why =
    socket === undefined
      ? `It saw ${seen}. kill-server passes only for a server you started on your own -L or -S socket, never for the default server, which holds the user's other Claude sessions.`
      : `It saw ${seen}, but this session did not start the server now on that socket (it passes only after \`${prefix} new-session\` created the server).`
  return `danger-guard blocked this command: tmux kill-server ends every session on the server. ${why} Close only the sessions you created: ${prefix} kill-session -t <the name you created>. ${ASK}`
}
