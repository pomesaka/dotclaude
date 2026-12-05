// Bash のコマンドから、マシンや利用者のデータを広く壊しうる呼び出しを読み取る。
// 対象は、作業中のリポジトリの外まで壊すもの。リポジトリの中の操作（git reset、jj abandon など）は見ない。
// 例外は、目印を囲まないヒアドキュメント。壊す範囲は狭いが、書いたファイルの中身が気づかないうちに欠ける

import { broadTargetReason, isInsideProject, isTopOfHome, preciousTargetReason, resolve, type Place } from './paths'
import { heredocsOf, invocationsOf, rewrittenIn, withoutHeredocs, type Invocation } from './shell'
import { seenSocketOf, socketArgsOf, tmuxPrefixOf, tmuxSocketOf, type TmuxSocket } from './tmux'

export type Danger =
  // 実行させない。why は、Claude に返す理由（英語）
  | { kind: 'deny'; why: string }
  // プロセスを止める。argv は、止まるプロセスの PID を 1 行ずつ出すコマンド（pgrep か lsof）。label は、理由に出す、止め方の言い表し。
  // 何が止まるかを数えてから決める
  | { kind: 'match'; argv: string[]; label: string }
  // tmux のセッション、ウィンドウ、pane を閉じる。socket はサーバーの指定、target は -t の値。利用者が開いているセッションなら止める
  | { kind: 'tmux'; socket: string[]; target: string }
  // 作業ディレクトリの外のディレクトリを再帰的に消す。別のリポジトリなら止める
  | { kind: 'repos'; paths: string[] }
  // 文字だけでは、ディレクトリか 1 つのファイルかが分からない道筋。調べた答えが blocksWhen なら、その why で止める。
  // 'directory' は、ディレクトリなら止める（広い場所を移す、行き先の中のファイルを上書きする）。
  // 'other' は、ディレクトリでなければ（無くても）止める（行き先のファイルそのものを上書きする）
  | { kind: 'directories'; paths: DirectoryCheck[] }

export type DirectoryCheck = { path: string; blocksWhen: 'directory' | 'other'; why: string }

const deny = (why: string): Danger[] => [{ kind: 'deny', why }]

// 書き込みのリダイレクトの語（2>/dev/null、&> log）。< や > だけの語は、次の語がその相手（< in.txt）
const isRedirect = (word: string): boolean => /^(\d*|&)>/.test(word)
const takesTarget = (word: string): boolean => /^(\d*|&)(<<?<?|>>?)$/.test(word)

// 指定でない語（- で始まらない語）。-- の後ろは、すべて指定でない語。リダイレクトの語と、その相手は除く
const operandsOf = (args: string[]): string[] => {
  const words = args.filter((word, at) => !isRedirect(word) && !takesTarget(args[at - 1] ?? ''))
  const separator = words.indexOf('--')
  return separator === -1 ? words.filter(word => !word.startsWith('-')) : [...words.slice(0, separator).filter(word => !word.startsWith('-')), ...words.slice(separator + 1)]
}

// まとめて書いた 1 文字の指定（-rf）か、長い指定（--recursive）に、その指定があるか
const hasFlag = (args: string[], letters: string, long: string): boolean =>
  args.some(word => word === long || (/^-[A-Za-z]+$/.test(word) && Array.from(letters).some(letter => word.includes(letter))))

// 語を順に調べて、最初に見つかった理由を返す
const firstOf = (words: string[], reasonOf: (word: string) => string | null): string | null => {
  for (const word of words) {
    const reason = reasonOf(word)
    if (reason !== null) return reason
  }
  return null
}

// 語の中に、広い場所を指すものがあれば、その理由
const firstBroad = (words: string[], place: Place, project: string): string | null => firstOf(words, word => broadTargetReason(word, place, project))

export const ASK = 'If the user really wants this, ask them to run it themselves with `! <command>`.'

// pkill に渡すシグナルの指定（-9、-INT、-SIGTERM）。pgrep には渡せない。
// WHY 大文字 2 文字以上: 1 文字の大文字（-F、-G、-P、-U）は、pgrep と共通の絞り込みの指定
const isSignal = (word: string): boolean => /^-(\d+|(SIG)?[A-Z][A-Z0-9]+)$/.test(word)
// 次の語を値として取る指定（macOS の pkill(1) で確認）
const TAKES_VALUE = new Set(['-F', '-G', '-P', '-U', '-d', '-g', '-t', '-u'])

// pkill と pgrep の引数を、同じプロセスに一致する pgrep の引数に直す。数えるものが無ければ null。
// 一致させる語に変数が入っていたら null（何に一致するかを、実行する前に確かめられない）
const pgrepArgsOf = (args: string[]): string[] | null => {
  const kept: string[] = []
  let pattern: string | null = null
  for (let at = 0; at < args.length; at++) {
    const word = args[at] ?? ''
    if (word === '--') {
      pattern = args[at + 1] ?? null
      break
    }
    if (isSignal(word)) continue
    if (TAKES_VALUE.has(word)) {
      kept.push(word, args[++at] ?? '')
      continue
    }
    if (word.startsWith('-')) {
      // -l は一覧の指定、-I は確認の指定。どのプロセスに一致するかは変えない
      const flags = word.slice(1).replace(/[lI]/g, '')
      if (flags !== '') kept.push(`-${flags}`)
      continue
    }
    pattern = word
    break
  }
  if (kept.some(word => word.includes('$')) || (pattern !== null && pattern.includes('$'))) return null
  if (pattern === null || pattern === '') {
    // 語が無くても、利用者や端末で絞っていれば、その全部が止まる（pkill -u me）
    return kept.some(word => TAKES_VALUE.has(word)) ? kept : null
  }
  return [...kept, '--', pattern]
}

// kill が、自分の全プロセスを止める形か（kill -9 -1、kill -- -1）。
// WHY 2 つ目以降の -1 だけを見る: kill -1 <PID> は、その PID に SIGHUP を送るだけ
const killsEverything = (args: string[]): boolean => {
  const separator = args.indexOf('--')
  if (separator !== -1) return args.slice(separator + 1).includes('-1')
  return args.slice(1).includes('-1') && (args[0] ?? '').startsWith('-')
}

// ディスクを消したり作り直したりする diskutil の動詞（小文字で比べる）
const DISKUTIL_VERBS = new Set(['erasedisk', 'erasevolume', 'reformat', 'partitiondisk', 'zerodisk', 'randomdisk', 'secureerase', 'eraseoptical'])
// 書き込み先にしてよい /dev の下のもの
const SAFE_DEVICES = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty'])
const isDevice = (path: string): boolean => path.startsWith('/dev/') && !SAFE_DEVICES.has(path) && !path.startsWith('/dev/fd/')

// 語の並びから、リダイレクトの書き込み先を読む。isAppend は、追記（>>）か
const redirectsOf = (words: string[]): { target: string; isAppend: boolean }[] =>
  words.flatMap((word, at) => {
    const found = /^\d*(>>?)(.*)$/.exec(word)
    if (found === null) return []
    const target = found[2] !== '' ? (found[2] ?? '') : (words[at + 1] ?? '')
    // 2>&1 は、ファイルへの書き込みではない
    return target === '' || target.startsWith('&') ? [] : [{ target, isAppend: found[1] === '>>' }]
  })

// 呼び出しがファイルを書く先。
// file は、その語の道筋に書く（リダイレクト、tee）。isAppend は、追記か。
// replaced は、cp、mv、ln の行き先。ディレクトリならその中の inside の道筋に、そうでなければ word の道筋に書く。
// inside の null は、ディレクトリでも中に書かず、行き先そのものを置き換える（ln -n、-h、-F）
type Written = { kind: 'file'; word: string; isAppend: boolean } | { kind: 'replaced'; word: string; inside: string[] | null }

// 行き先に書く、cp、mv、ln
const COPIES = new Set(['cp', 'mv', 'ln'])

const writtenOf = ({ name, args }: Invocation): Written[] => {
  const redirected = redirectsOf([name, ...args]).map(({ target, isAppend }): Written => ({ kind: 'file', word: target, isAppend }))
  const operands = operandsOf(args)
  if (name === 'tee') {
    const isAppend = hasFlag(args, 'a', '--append')
    return [...redirected, ...operands.map((word): Written => ({ kind: 'file', word, isAppend }))]
  }
  const destination = operands.at(-1)
  if (!COPIES.has(name) || operands.length < 2 || destination === undefined) return redirected
  if (name === 'ln' && hasFlag(args, 'nhF', '--no-dereference')) return [...redirected, { kind: 'replaced', word: destination, inside: null }]
  // ディレクトリの中には、移す元の名前で書く。名前が読めなくても（"$F"）、大事かは置く場所で決まるので x と読む
  const inside = operands.slice(0, -1).map(source => {
    const name = source.replace(/\/+$/, '').split('/').at(-1) ?? ''
    return `${destination.replace(/\/+$/, '')}/${name.includes('$') ? 'x' : name}`
  })
  return [...redirected, { kind: 'replaced', word: destination, inside }]
}

// 上書きを拒む理由。直し方は書き方で変わる
const written = (reason: string): string => `danger-guard blocked this command: it would overwrite ${reason}. Edit the file instead, or append with >>. ${ASK}`
const replaced = (reason: string): string => `danger-guard blocked this command: it would replace ${reason}. Edit the file instead. ${ASK}`

// 書き込みが、デバイスか、消すと困る 1 つのファイルを上書きするなら、その中身。
// WHY 書き方によらず 1 か所で決める: > だけを止めて、cp、mv、tee の上書きを通していた（2026-12-05）
const overwritesOf = (invocation: Invocation, place: Place, project: string): Danger[] =>
  writtenOf(invocation).flatMap((one): Danger[] => {
    if (isDevice(one.word)) return deny(`danger-guard blocked this command: it writes straight to a device (${one.word}). ${ASK}`)
    if (one.kind === 'file') {
      const reason = one.isAppend ? null : preciousTargetReason(one.word, place, project)
      return reason === null ? [] : deny(written(reason))
    }
    const asFile = preciousTargetReason(one.word, place, project)
    if (one.inside === null) return asFile === null ? [] : deny(replaced(asFile))
    const asDirectory = firstOf(one.inside, word => preciousTargetReason(word, place, project))
    // 末尾の / は、ディレクトリに限る（ディレクトリでなければ cp も mv も失敗する）。中に書く道筋だけで決まる
    if (one.word.endsWith('/')) return asDirectory === null ? [] : deny(replaced(asDirectory))
    if (asFile !== null && asDirectory !== null) return deny(replaced(asFile))
    // 読めない行き先（"$D"）は、調べる相手も分からない
    const path = resolve(one.word, place)
    if (path === null) return []
    if (asFile !== null) return [{ kind: 'directories', paths: [{ path, blocksWhen: 'other', why: replaced(asFile) }] }]
    if (asDirectory !== null) return [{ kind: 'directories', paths: [{ path, blocksWhen: 'directory', why: replaced(asDirectory) }] }]
    return []
  })

// 作業ディレクトリの外の一時的な場所。別のリポジトリかを調べない
const SCRATCH = ['/private/tmp/', '/tmp/', '/private/var/folders/', '/var/folders/']

// tmux で、セッション、ウィンドウ、pane を閉じる動詞
const TMUX_KILLS = new Set(['kill-session', 'kill-window', 'kill-pane', 'killw', 'killp'])

// kill-server を拒む理由。見分けた指定と、同じサーバーで自分のセッションだけを閉じる打ち方を書く。
// WHY NOT 自分で起こしたサーバーは通す: 最後のセッションを閉じればサーバーも終わるので、例外は要らない
const killServerDenial = (socket: TmuxSocket): string =>
  `danger-guard blocked this command: tmux kill-server ends every session on the server. It saw ${seenSocketOf(socket)}. Close only the sessions you created: ${tmuxPrefixOf(socket)} kill-session -t <the name you created>. ${ASK}`

// killall の指定のうち、次の語を値として取るもの
const KILLALL_VALUE_FLAGS = new Set(['-u', '-t', '-c', '-s'])

// 1 つの呼び出しが危険なら、その中身。危険でなければ空。
// hasKill は、同じコマンドの中に kill があるか（pgrep や lsof の結果が kill に渡る形を拾うため）
// ファイルへの書き込みは overwritesOf が、どのコマンドでも同じに読む。ここはコマンドに固有の危険だけを見る
const dangersOfOne = (invocation: Invocation, place: Place, project: string, hasKill: boolean): Danger[] => {
  const { name, args } = invocation
  switch (name) {
    case 'sudo':
      // WHY 丸ごと止める: 管理者の権限で動くコマンドは、守る範囲の外まで壊せる（2026-10-11 に利用者が決めた）
      return deny(`danger-guard blocked this command: running as root or as another user (sudo, doas, su) is not allowed here. Find a way that does not need it. ${ASK}`)
    case 'rm': {
      const targets = operandsOf(args)
      if (!hasFlag(args, 'rR', '--recursive')) {
        const reason = firstOf(targets, word => preciousTargetReason(word, place, project))
        return reason === null ? [] : deny(`danger-guard blocked this command: it would delete ${reason}. ${ASK}`)
      }
      const reason = firstBroad(targets, place, project)
      if (reason !== null) return deny(`danger-guard blocked this command: it would recursively delete ${reason}. Delete the specific paths you created instead. ${ASK}`)
      // 作業ディレクトリの外で、一時的な場所でもないディレクトリは、別のリポジトリかを調べる
      const outside = targets
        .filter(word => !/[*?[]/.test(word))
        .map(word => resolve(word, place))
        .filter(path => path !== null)
        .filter(path => !isInsideProject(path, project) && !SCRATCH.some(scratch => path.startsWith(scratch)))
      return outside.length === 0 ? [] : [{ kind: 'repos', paths: outside }]
    }
    case 'mv': {
      // 最後の語は、移す先。移す先に書く上書きは overwritesOf が見る
      const sources = operandsOf(args).slice(0, -1)
      // ホームの直下は、ディレクトリでもファイル（~/.zshrc）でも、調べずに止める
      const topOfHome = firstOf(sources, word => {
        const path = resolve(word, place)
        return path !== null && isTopOfHome(path, place.home) ? broadTargetReason(word, place, project) : null
      })
      // 鍵や認証の情報は、1 つのファイルでも調べずに止める
      const precious = topOfHome ?? firstOf(sources, word => preciousTargetReason(word, place, project))
      if (precious !== null) return deny(`danger-guard blocked this command: it would move ${precious} away. ${ASK}`)
      // glob は、広い場所の中身をまとめて指す。道筋のどこにあっても（~/*/Documents）、調べずに止める
      const globbed = firstBroad(
        sources.filter(word => /[*?[]/.test(word)),
        place,
        project,
      )
      if (globbed !== null) return deny(`danger-guard blocked this command: it would move ${globbed} away. ${ASK}`)
      // WHY 調べてから決める: ~/Downloads/foo.pdf も ~/Downloads/old も、文字の上では同じホームの 2 段め。1 つのファイルを移すのは止めない
      const paths = sources
        .filter(word => !/[*?[]/.test(word))
        .flatMap((word): DirectoryCheck[] => {
          const reason = broadTargetReason(word, place, project)
          const path = resolve(word, place)
          return reason === null || path === null ? [] : [{ path, blocksWhen: 'directory', why: `danger-guard blocked this command: it would move ${reason} away. ${ASK}` }]
        })
      return paths.length === 0 ? [] : [{ kind: 'directories', paths }]
    }
    case 'rsync': {
      if (!args.some(word => word.startsWith('--del'))) return []
      const destination = operandsOf(args).at(-1) ?? ''
      // host:path は、ほかのマシン
      const reason = destination.includes(':') ? null : broadTargetReason(destination, place, project)
      return reason === null ? [] : deny(`danger-guard blocked this command: rsync --delete would remove whatever the source lacks from ${reason}. ${ASK}`)
    }
    case 'find': {
      const first = args.findIndex(word => word.startsWith('-') || word === '(' || word === '!')
      const roots = first === -1 ? args : args.slice(0, first)
      const deletes = args.includes('-delete') || args.some((word, at) => (word === '-exec' || word === '-execdir' || word === '-ok') && (args[at + 1] ?? '').split('/').at(-1) === 'rm')
      // WHY project を渡さない: 作業ディレクトリの下を、名前で絞って消すのは、ふつうの片付け
      const reason = deletes ? firstBroad(roots, place, '\0') : null
      return reason === null ? [] : deny(`danger-guard blocked this command: find would delete files under ${reason}. Narrow the starting directory. ${ASK}`)
    }
    case 'chmod':
    case 'chown':
    case 'chgrp': {
      if (!hasFlag(args, 'R', '--recursive')) return []
      // 最初の語は、権限か所有者
      const reason = firstBroad(operandsOf(args).slice(1), place, project)
      return reason === null ? [] : deny(`danger-guard blocked this command: it would change permissions or ownership recursively on ${reason}. ${ASK}`)
    }
    case 'dd': {
      const target = args.find(word => word.startsWith('of='))?.slice(3)
      return target !== undefined && isDevice(target) ? deny(`danger-guard blocked this command: dd would overwrite a device (${target}). ${ASK}`) : []
    }
    case 'diskutil': {
      const verb = (args[0] ?? '').toLowerCase()
      const isApfsDelete = verb === 'apfs' && (args[1] ?? '').toLowerCase().startsWith('delete')
      return DISKUTIL_VERBS.has(verb) || isApfsDelete ? deny(`danger-guard blocked this command: diskutil ${args.slice(0, 2).join(' ')} erases a disk or a volume. ${ASK}`) : []
    }
    case 'shutdown':
    case 'reboot':
    case 'halt':
    case 'poweroff':
      return deny(`danger-guard blocked this command: ${name} stops the machine and every session on it. ${ASK}`)
    case 'launchctl': {
      const isSession = args[0] === 'reboot' || (args[0] === 'bootout' && /^(system|(gui|user)\/\d+)$/.test(args[1] ?? ''))
      return isSession ? deny(`danger-guard blocked this command: launchctl ${args.slice(0, 2).join(' ')} ends the whole login session. ${ASK}`) : []
    }
    case 'osascript': {
      const script = args.join(' ')
      if (/\b(shut ?down|restart|log ?out)\b/i.test(script) && /System Events|loginwindow|Finder/i.test(script)) {
        return deny(`danger-guard blocked this command: the script shuts down, restarts or logs out of the machine. ${ASK}`)
      }
      return /\bquit\b/i.test(script) ? deny(`danger-guard blocked this command: the script quits the user's applications. ${ASK}`) : []
    }
    case 'crontab':
      return args.includes('-r') ? deny(`danger-guard blocked this command: crontab -r removes every scheduled job of the user. ${ASK}`) : []
    case 'gh':
      return args[0] === 'repo' && args[1] === 'delete' ? deny(`danger-guard blocked this command: gh repo delete removes the repository from GitHub for good. ${ASK}`) : []
    case 'tmux': {
      // WHY kill-server を先に見る: kill-session -t a \; kill-server のように、後ろにつなげても見落とさない
      const socket = tmuxSocketOf(args, place)
      if (args.includes('kill-server')) return deny(killServerDenial(socket))
      if (!args.some(word => TMUX_KILLS.has(word))) return []
      const others = `danger-guard blocked this command: it ends tmux sessions other than the one you started, which hold the user's other Claude sessions. Use ${tmuxPrefixOf(socket)} kill-session -t <the name you created>. ${ASK}`
      if (args.includes('-a')) return deny(others)
      const target = args[args.indexOf('-t') + 1]
      // -t が無ければ、いまのセッション。Claude 自身が動いている場所
      if (!args.includes('-t') || target === undefined || target.includes('$')) return deny(others)
      return [{ kind: 'tmux', socket: socketArgsOf(socket), target }]
    }
    case 'kill':
      return killsEverything(args)
        ? deny(`danger-guard blocked this command: "kill … -1" signals every process the user owns, including the terminal, the browser and other sessions. Signal the specific PIDs instead. ${ASK}`)
        : []
    case 'pkill':
    case 'pgrep': {
      if (name === 'pgrep' && !hasKill) return []
      const pgrep = pgrepArgsOf(args)
      if (pgrep === null) return []
      return [{ kind: 'match', argv: ['pgrep', ...pgrep], label: pgrep.includes('--') ? `the pattern "${pgrep.at(-1) ?? ''}"` : `${name} ${pgrep.join(' ')}` }]
    }
    case 'killall': {
      // killall は、名前がちょうど一致するプロセスを止める。-u は、その利用者のものに絞る
      const user = args[args.indexOf('-u') + 1]
      const owned = args.includes('-u') && user !== undefined && !user.includes('$') ? ['-u', user] : []
      const names = args.filter((word, at) => !word.startsWith('-') && !KILLALL_VALUE_FLAGS.has(args[at - 1] ?? '') && !word.includes('$'))
      if (names.length === 0) return owned.length === 0 ? [] : [{ kind: 'match', argv: ['pgrep', ...owned], label: `killall ${owned.join(' ')}` }]
      return names.map((process): Danger => ({ kind: 'match', argv: ['pgrep', ...owned, '-x', '--', process], label: `the name "${process}"` }))
    }
    case 'lsof': {
      // lsof -ti:3000 | xargs kill、kill $(lsof -ti:3000)。そのポートやファイルを使っているものが、すべて止まる
      const prints = args.some(word => /^-[A-Za-z]*t/.test(word))
      return hasKill && prints && !args.some(word => word.includes('$')) ? [{ kind: 'match', argv: ['lsof', ...args], label: `lsof ${args.join(' ')}` }] : []
    }
    default:
      return name.startsWith('mkfs') || name.startsWith('newfs') ? deny(`danger-guard blocked this command: ${name} formats a filesystem. ${ASK}`) : []
  }
}

// 自分自身をパイプで 2 つ呼び、裏で動かす関数を定義して呼ぶ形。プロセスを増やし続けて、マシンを止める
const FORK_BOMB = /(\w+|:)\s*\(\s*\)\s*\{\s*\1\s*\|\s*\1\s*&\s*\}\s*;\s*\1/

// コマンドに含まれる危険な呼び出し。place.cwd は、セッションの作業ディレクトリ。
// コマンドの中の cd を追い、その後ろの相対の道筋は、移った先から読む
export const dangersOf = (command: string, place: Place): Danger[] => {
  // WHY ヒアドキュメントの中身を除く: ファイルに書く文章やスクリプトで、実行するコマンドではない。
  // コメントに書いた危険なコマンドの形で、編集そのものが止まった（2026-10-11）
  // WHY 目印を囲まないヒアドキュメントを止める: 中身のバッククォートと $( がコマンドとして実行され、バックスラッシュが 1 段減る。
  // マークダウンのインラインコードが欠け、テストの入力のエスケープが崩れた。文書（bash-tips.md）に書いても守られなかった
  // WHY Write を案内する: 書き換わるのは、ファイルの中身をシェルに通して書くからで、Write なら目印の囲み方を考えずに済む
  for (const heredoc of heredocsOf(command)) {
    const rewritten = heredoc.isQuoted ? null : rewrittenIn(heredoc.body)
    if (rewritten !== null) {
      const quoted = `<<${heredoc.isIndented ? '-' : ''}'${heredoc.tag}'`
      return deny(
        `danger-guard blocked this command: the here-document <<${heredoc.isIndented ? '-' : ''}${heredoc.tag} has no quotes around its delimiter, and its body contains ${rewritten}. The shell would run backquotes and $( ) as commands and turn \\\\ into \\. Write ${quoted} instead. To insert a value, build it outside the here-document, or keep only $NAME in the body. To put text into a file, use the Write tool instead of the shell.`,
      )
    }
  }
  const script = withoutHeredocs(command)
  if (FORK_BOMB.test(script)) return deny(`danger-guard blocked this command: it is a fork bomb. ${ASK}`)
  const project = place.cwd ?? '\0'
  const invocations = invocationsOf(script)
  const hasKill = invocations.some(invocation => invocation.name === 'kill')
  let here: Place = place
  return invocations.flatMap(invocation => {
    if (invocation.name === 'cd' || invocation.name === 'pushd') {
      const target = operandsOf(invocation.args)[0]
      // cd だけならホーム。読めない行き先（変数、cd -）の後は、相対の道筋を読まない
      const next = target === undefined ? (here.home ?? null) : target === '-' ? null : resolve(target, here)
      here = { ...here, cwd: next }
      return []
    }
    return [...overwritesOf(invocation, here, project), ...dangersOfOne(invocation, here, project, hasKill)]
  })
}

// 止めてはいけないプロセスの置き場所。利用者のアプリと、OS のもの。
// WHY /usr/bin や /bin を入れない: 自分で立てたスクリプトも、/bin/bash や /usr/bin/python3 から始まるコマンドラインになる
const PROTECTED = ['/Applications/', '/System/', '/Library/', '/usr/libexec/', '/usr/sbin/', '/sbin/']
// 置き場所に関係なく止めてはいけないプログラム。ほかのセッションと、それを載せているもの
const PROTECTED_NAMES = new Set(['tmux', 'claude'])

// そのコマンドラインのプロセスが、利用者のアプリ、OS のもの、ほかのセッションのどれかか。home は、利用者のホーム
export const isProtected = (commandLine: string, home: string | undefined): boolean => {
  const program = commandLine.split(' ')[0] ?? ''
  return (
    PROTECTED.some(prefix => commandLine.startsWith(prefix)) ||
    (home !== undefined && home !== '' && commandLine.startsWith(`${home}/Applications/`)) ||
    PROTECTED_NAMES.has(program.split('/').at(-1) ?? '')
  )
}

// ps -o pid=,command= の出力を、行ごとのコマンドラインにする
export const commandLinesOf = (stdout: string): string[] =>
  stdout
    .split('\n')
    .map(line => line.trim().replace(/^\d+\s+/, ''))
    .filter(line => line !== '')
