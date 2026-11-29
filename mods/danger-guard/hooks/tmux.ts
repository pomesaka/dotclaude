// tmux の指定（-L、-S）から、どのサーバー（ソケット）を相手にするかを読む

import { resolve, type Place } from './paths'

type Flag = '-L' | '-S'

// default は指定が無い。unreadable は、指定はあるが値を読めない（変数、値の欠け、分からない作業ディレクトリからの道筋）
export type TmuxSocket = { kind: 'default' } | { kind: 'named'; flag: Flag; value: string } | { kind: 'unreadable'; flag: Flag }

// サーバーの指定のほかに、次の語を値として取る指定
const VALUE_FLAGS = new Set(['-c', '-f', '-T'])

// args は、tmux の後ろの語
export const tmuxSocketOf = (args: string[], place: Place): TmuxSocket => {
  const given: { '-L'?: string; '-S'?: string } = {}
  for (let at = 0; at < args.length; at++) {
    const word = args[at] ?? ''
    if (!word.startsWith('-')) break
    const flag = word.slice(0, 2)
    // -Lname のように、値は続けて書ける
    if (flag === '-L' || flag === '-S') given[flag] = word.slice(2) || (args[++at] ?? '')
    else if (VALUE_FLAGS.has(word)) at++
  }
  // -S があれば、-L は使われない
  const flag = given['-S'] !== undefined ? '-S' : given['-L'] !== undefined ? '-L' : null
  if (flag === null) return { kind: 'default' }
  const word = given[flag] ?? ''
  const value = flag === '-S' ? resolve(word, place) : word.includes('$') ? null : word
  return word === '' || value === null ? { kind: 'unreadable', flag } : { kind: 'named', flag, value }
}

// 問い合わせに足す、同じサーバーを指す引数。
// WHY 読めないソケットは指定なしと同じ: どのサーバーか分からないので、指定が無いときと同じに既定に聞く
export const socketArgsOf = (socket: TmuxSocket): string[] => (socket.kind === 'named' ? [socket.flag, socket.value] : [])

// 同じサーバーを指す tmux の打ち方
export const tmuxPrefixOf = (socket: TmuxSocket): string =>
  ['tmux', ...(socket.kind === 'unreadable' ? [socket.flag, '<name>'] : socketArgsOf(socket))].join(' ')

// 拒否の文に出す、見分けた指定
export const seenSocketOf = (socket: TmuxSocket): string => {
  switch (socket.kind) {
    case 'default':
      return 'no -L or -S (the default server)'
    case 'named':
      return `${socket.flag} ${socket.value}`
    case 'unreadable':
      return `${socket.flag} with a value it cannot read`
  }
}
