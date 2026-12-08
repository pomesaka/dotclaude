// エージェントの定義の tools に書いた Bash(...) のパターンで、そのエージェントの Bash の呼び出しを照らす判定。
// WHY: エンジンは tools をツールの名前でしか読まず、Bash(jj diff *) と書いても Bash のどのコマンドも通す
//   （公式の文書の tools の欄は名前だけを説明し、code-review を立てて pwd を打たせると通った。2026-12-08、v2.1.339）。
//   定義が絞ったように見えて絞れていない形を、書いたとおりに効く形に変える。

// 定義の tools が Bash をどう許すか。unrestricted は、裸の Bash があるか tools の行が無い（エンジンの既定で全部のツール）。
// none は、Bash を書いていない（エンジンが Bash を渡さないので、照らす物が無い）。
export type BashRule = { kind: 'unrestricted' } | { kind: 'none' } | { kind: 'patterns'; patterns: string[] }

// frontmatter の tools の値を、括弧の中のカンマで切らずに分ける。YAML の一覧（- Bash(x *)）も受ける
const entriesOf = (value: string): string[] => {
  const entries: string[] = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') depth += 1
    if (char === ')') depth = Math.max(0, depth - 1)
    if (char === ',' && depth === 0) {
      entries.push(current)
      current = ''
      continue
    }
    current += char
  }
  entries.push(current)
  return entries.map(entry => entry.trim().replace(/^["']|["']$/g, '')).filter(entry => entry !== '')
}

// 定義のファイルの全文から、tools の値を取り出す。frontmatter が無いか tools の行が無ければ null
export const toolsOf = (definition: string): string[] | null => {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(definition)?.[1]
  if (front === undefined) return null
  const lines = front.split(/\r?\n/)
  const at = lines.findIndex(line => /^tools:/.test(line))
  const head = lines[at]
  if (head === undefined) return null
  const inline = head.replace(/^tools:/, '').trim()
  if (inline !== '') return entriesOf(inline.replace(/^\[|\]$/g, ''))
  const listed: string[] = []
  for (const line of lines.slice(at + 1)) {
    const item = /^\s+-\s+(.*)$/.exec(line)?.[1]
    if (item === undefined) break
    listed.push(...entriesOf(item))
  }
  return listed
}

export const bashRuleOf = (tools: string[] | null): BashRule => {
  if (tools === null || tools.includes('Bash')) return { kind: 'unrestricted' }
  const patterns = tools.flatMap(tool => {
    const found = /^Bash\((.*)\)$/.exec(tool)?.[1]
    return found === undefined ? [] : [found.trim()]
  })
  return patterns.length === 0 ? { kind: 'none' } : { kind: 'patterns', patterns }
}

// コマンドが、つなぎ（| & ; 改行）、リダイレクト（< >）、展開（$ と `）、注釈（語の頭の #）を、引用符の外か " の中に持てば、その文字を返す。
// WHY 1つのコマンドに限る: パターンは頭のコマンドしか照らせない。jj diff | sh や jj diff; moon test を通さない
// WHY $ はどれも止める: $(…) だけでなく、$'…'（ANSI-C の引用）は \' で閉じず、引用の読みがずれて ; を見逃す。
//   $HOME のような変数も、パターンを書いた人が見ていない値を引数に入れる
// WHY # を止める: 語の頭の # から行の終わりは注釈で、# の後ろの ' を引用と読むと、改行の後のコマンドを見逃す
export const compoundMark = (command: string): string | null => {
  let quote: '' | "'" | '"' = ''
  for (let i = 0; i < command.length; i++) {
    const char = command.charAt(i)
    if (quote === "'") {
      if (char === "'") quote = ''
      continue
    }
    if (char === '\\') {
      i += 1
      continue
    }
    if (char === '`' || char === '$') return char
    if (quote === '"') {
      if (char === '"') quote = ''
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      continue
    }
    if (char === '#' && (i === 0 || /\s/.test(command.charAt(i - 1)))) return '#'
    if ('|&;<>\n'.includes(char)) return char === '\n' ? 'a newline' : char
  }
  return null
}

const escaped = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')

// 権限のルールと同じ読み方で照らす。* はどの文字列にも当たる。末尾の「 *」と「:*」は、頭の語だけのコマンドにも当たる。
// 語の頭の ~ は、パターンとコマンドの両方で HOME に開く（定義は ~ で書き、エージェントは開いたパスで打つことがある）
export const matches = (pattern: string, command: string, home: string | undefined): boolean => {
  const open = (text: string) => (home === undefined ? text : text.replace(/(^|\s)~(?=\/|\s|$)/g, (_all, before: string) => before + home))
  const normal = pattern.endsWith(':*') ? `${pattern.slice(0, -2)} *` : pattern
  const body = escaped(open(normal))
  const source = body.endsWith(' *') ? `${body.slice(0, -2).replace(/\*/g, '[\\s\\S]*')}( [\\s\\S]*)?` : body.replace(/\*/g, '[\\s\\S]*')
  return new RegExp(`^${source}$`).test(open(command.trim()))
}

// 止める理由。通すなら null
export const denialOf = (agentType: string, rule: BashRule, command: string, home: string | undefined): string | null => {
  if (rule.kind !== 'patterns') return null
  const allowed = rule.patterns.map(pattern => `  Bash(${pattern})`).join('\n')
  const mark = compoundMark(command)
  if (mark !== null) {
    return [
      `agent-tools-guard: the ${agentType} agent may run only single commands that match its tools, and this one contains ${mark}.`,
      'Run one command per call, without pipes, redirection, cd, variables ($) or comments (#); write values out in full. Filter output with Grep or Read instead of a pipe.',
      `Allowed by its definition:\n${allowed}`,
    ].join('\n')
  }
  if (rule.patterns.some(pattern => matches(pattern, command, home))) return null
  return [
    `agent-tools-guard: the ${agentType} agent's definition allows Bash only for these patterns, and this command matches none:`,
    allowed,
    'Use one of them, or report that the task needs a command the definition does not allow. Do not try another form of the same command.',
  ].join('\n')
}
