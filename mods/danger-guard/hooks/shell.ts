// Bash のコマンドを、実行されるコマンドの並びに分ける。
// シェルの文法の全部は読まない。変数の展開はせず、語のまま残す

// ヒアドキュメント（<<EOF … EOF）。tag は終わりの目印、body は中身。
// isQuoted は、目印を引用符かバックスラッシュで囲んだか（<<'EOF'、<<"EOF"、<<\EOF）。囲まなければ、シェルが中身の $ やバッククォートを展開する。
// isIndented は、字下げを許す形（<<-EOF）か。isForShell は、中身をシェルに渡すか（bash <<EOF）
export type Heredoc = { tag: string; isQuoted: boolean; isIndented: boolean; isForShell: boolean; body: string }

// ヒアドキュメントの始まり。<< の位置から読む
const OPENER = /<<(-?)[ \t]*(\\?)(['"]?)([A-Za-z_][A-Za-z0-9_]*)\3/y
// 中身をシェルに渡すコマンド（bash <<EOF）。始まりより前の文字の、末尾で見る
const FOR_SHELL = /(^|[\s;|&(])(ba|z)?sh(\s+-\w+)*\s*$/

// 1 行から、ヒアドキュメントの始まりを書いた順に読む。
// WHY 引用符の中と $(( )) の中を飛ばす: rg '<<EOF' の語や、$((1<<x)) の桁送りは、ヒアドキュメントではない
const openersOf = (line: string): Heredoc[] => {
  const found: Heredoc[] = []
  let quote: '"' | "'" | null = null
  // $(( の入れ子の深さ
  let arithmetic = 0
  for (let at = 0; at < line.length; at++) {
    const char = line[at] ?? ''
    if (quote !== null) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"') at++
      continue
    }
    if (char === '\\') at++
    else if (char === '"' || char === "'") quote = char
    else if (line.startsWith('$((', at)) {
      arithmetic++
      at += 2
    } else if (arithmetic > 0 && line.startsWith('))', at)) {
      arithmetic--
      at++
    } else if (arithmetic === 0 && line.startsWith('<<', at)) {
      // <<< は here-string で、ヒアドキュメントではない
      if (line[at + 2] === '<') {
        at += 2
        continue
      }
      OPENER.lastIndex = at
      const opener = OPENER.exec(line)
      const tag = opener?.[4]
      if (opener === null || tag === undefined) continue
      found.push({ tag, isQuoted: opener[2] === '\\' || opener[3] !== '', isIndented: opener[1] === '-', isForShell: FOR_SHELL.test(line.slice(0, at)), body: '' })
      at += opener[0].length - 1
    }
  }
  return found
}

// コマンドを、ヒアドキュメントの中身を除いた行と、ヒアドキュメントに分ける。
// 1 行に 2 つ書いたヒアドキュメント（cat <<A <<B）は、中身が書いた順に続く。
// シェルに渡す中身（bash <<EOF）は、実行されるコマンドなので行に残し、その中のヒアドキュメントも同じに読む
const splitHeredocs = (command: string): { kept: string[]; heredocs: Heredoc[] } => {
  const kept: string[] = []
  const heredocs: Heredoc[] = []
  // 中身を読む順に並べた、始まりを読んだヒアドキュメント。先頭が、いま中身を読んでいるもの
  const pending: Heredoc[] = []
  let lines: string[] = []
  const close = (heredoc: Heredoc): void => {
    const body = lines.join('\n')
    heredocs.push({ ...heredoc, body })
    if (heredoc.isForShell) {
      const inner = splitHeredocs(body)
      if (lines.length > 0) kept.push(...inner.kept)
      heredocs.push(...inner.heredocs)
    }
    lines = []
  }
  for (const line of command.split('\n')) {
    const reading = pending[0]
    if (reading === undefined) {
      kept.push(line)
      pending.push(...openersOf(line))
    } else if ((reading.isIndented ? line.trim() : line) === reading.tag) {
      close(reading)
      if (reading.isForShell) kept.push(line)
      pending.shift()
    } else lines.push(line)
  }
  // 終わりの目印が無ければ、最後の行までが中身
  const unfinished = pending[0]
  if (unfinished !== undefined) close(unfinished)
  return { kept, heredocs }
}

// ヒアドキュメントの中身を取り除く。中身は、ファイルに書く文章や、ほかの言語のスクリプトで、シェルのコマンドではない。
// シェルに渡すヒアドキュメント（bash <<EOF）の中身は、実行されるコマンドなので残す
export const withoutHeredocs = (command: string): string => splitHeredocs(command).kept.join('\n')

export const heredocsOf = (command: string): Heredoc[] => splitHeredocs(command).heredocs

// 目印を囲まないヒアドキュメントで、シェルが書き換えてしまう中身の字。無ければ null。
// WHY $NAME と ${NAME} を含めない: 値を差し込むために、目印を囲まずに書くことがある
export const rewrittenIn = (body: string): string | null => {
  if (body.includes('`')) return 'a backquote'
  if (body.includes('$(')) return '$('
  // 位置の引数と特別な変数（$5、$$、$?）。マークダウンの "costs $5" が "costs " になる
  const special = /\$[0-9$?!#*@-]/.exec(body)
  if (special !== null) return special[0]
  // 囲まないヒアドキュメントで、バックスラッシュが働くのは \\、\`、\$、行末の \ だけ
  if (/\\([\\`$]|$)/m.test(body)) return 'a backslash'
  return null
}

// 引用符の外の区切り（; | & 改行、括弧、バッククォート）でコマンドを分け、それぞれを語に分ける
export const segmentsOf = (command: string): string[][] => {
  const segments: string[][] = []
  let words: string[] = []
  let word = ''
  let hasWord = false
  let quote: '"' | "'" | null = null
  const endWord = (): void => {
    if (hasWord) words.push(word)
    word = ''
    hasWord = false
  }
  const endSegment = (): void => {
    endWord()
    if (words.length > 0) segments.push(words)
    words = []
  }
  for (let at = 0; at < command.length; at++) {
    const char = command[at] ?? ''
    if (quote !== null) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && at + 1 < command.length) word += command[++at] ?? ''
      else word += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      hasWord = true
    } else if (char === '\\' && at + 1 < command.length) {
      word += command[++at] ?? ''
      hasWord = true
    } else if (';|&\n()`'.includes(char)) endSegment()
    else if (char === ' ' || char === '\t') endWord()
    else {
      // $( は、中のコマンドの始まり。$ を語に残さない
      if (char === '$' && command[at + 1] === '(') continue
      word += char
      hasWord = true
    }
  }
  endSegment()
  return segments
}

// 実行するコマンドの名前（道筋を除いたもの）と、その後ろの語
export type Invocation = { name: string; args: string[] }

// ほかのコマンドを包んで実行するコマンド。これと、その指定を飛ばした次の語が、実行するコマンド
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'xargs', 'env', 'timeout', 'gtimeout', 'nice', 'ionice', 'caffeinate', 'stdbuf'])
// 包むコマンドの指定のうち、次の語を値として取るもの（xargs -I {}、nice -n 10 など）
const WRAPPER_VALUE_FLAGS = new Set(['-I', '-J', '-L', '-n', '-P', '-R', '-s', '-E', '-k', '-S', '-u', '-w'])
// 管理者や別の利用者として実行するコマンド。後ろに何が続いても、名前を sudo に揃えて返す
const ELEVATING = new Set(['sudo', 'doas', 'su'])
const isAssignment = (word: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)
// 文字列をコマンドとして実行するシェル
const SHELLS = new Set(['sh', 'bash', 'zsh'])
// 入れ子を読む深さの上限
const DEPTH_MAX = 3

const invocationOf = (words: string[]): Invocation | null => {
  for (let at = 0; at < words.length; at++) {
    const word = words[at] ?? ''
    if (isAssignment(word)) continue
    const name = word.split('/').at(-1) ?? word
    if (ELEVATING.has(name)) return { name: 'sudo', args: words.slice(at + 1) }
    if (!WRAPPERS.has(name)) return { name, args: words.slice(at + 1) }
    // 包むコマンドの指定、待ち時間（timeout 5）、環境変数（env A=1）を飛ばす
    while (at + 1 < words.length) {
      const next = words[at + 1] ?? ''
      if (next.startsWith('-')) at += WRAPPER_VALUE_FLAGS.has(next) ? 2 : 1
      else if (/^\d+(\.\d+)?[smhd]?$/.test(next) || isAssignment(next)) at += 1
      else break
    }
  }
  return null
}

// コマンドに含まれる呼び出しを、書かれた順に返す。sh -c "…" と eval "…" は、中のコマンドも読む
export const invocationsOf = (command: string, depth = 0): Invocation[] =>
  segmentsOf(command)
    .map(invocationOf)
    .filter(invocation => invocation !== null)
    .flatMap(invocation => {
      const inner = SHELLS.has(invocation.name)
        ? invocation.args[invocation.args.indexOf('-c') + 1]
        : invocation.name === 'eval'
          ? invocation.args.join(' ')
          : undefined
      const isNested = inner !== undefined && depth < DEPTH_MAX && (invocation.name === 'eval' || invocation.args.includes('-c'))
      return isNested ? [invocation, ...invocationsOf(inner, depth + 1)] : [invocation]
    })
