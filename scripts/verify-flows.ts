// verifier の操作のスクリプト（流れ）を扱う。3つの使い方がある。
//
//   bun ~/github.com/pomesaka/dotclaude/scripts/verify-flows.ts <流れのフォルダ> --from <前に確かめた版> [--to <版>]
//     前に確かめた版から今の版までに変わったファイルに触れる流れだけを選ぶ。版を変えた後の確かめ直しで、
//     依頼した側と verifier が、流す流れをこれで決める。
//   bun ~/github.com/pomesaka/dotclaude/scripts/verify-flows.ts check <流れのフォルダ>
//     流れが要素を DOM の入れ子で取っていないかを見る。流れを書いた後に走らせる。
//   bun ~/github.com/pomesaka/dotclaude/scripts/verify-flows.ts guard -- <流れを流すコマンド...>
//     コマンドの前後で作業コピーの版（@ の commit id）を比べ、変わっていたらその流れの結果を捨てるよう知らせる。
//
// 流れは、フォルダの直下の *.mjs、*.ts、*.js。頭の行に、確かめるファイルを、リポジトリの直下からの glob で書く。
//   // covers: app/src/web/components/tray.tsx, app/src/web/styles.css
// 何行に分けてもよい。流れでない補助のファイル（共通の関数）には `// covers: none` と書く。
//
// 選ぶとき、変わったファイルは `jj interdiff --from --to`（親の違い、つまり載せ替えで入った main の変更を除く）で取る。
// 選ぶときの出力は「run <流れ>」「skip <流れ>」「undeclared <流れ>」の行。check の出力は「nested <流れ>:<行> <取り方>」の行。
// 終了コード: 0 選べた（check は入れ子が無い）、1 covers の無い流れがある（流すかを決められない。covers を書くか、流す）
//   （check は入れ子の取り方がある）、2 引数の誤りかコマンドが見つからない、3 jj が失敗、
//   4 guard で流している間に版が変わった（コマンドの終了コードより優先する。版が変わらなければコマンドの終了コードを返す）
//
// WHY 2026-12-03: 版を変えるたびに verifier が PR 全体を範囲に取り、明暗で26回の流れを全部流し直していた。
//   変えたのは右の列の面と格子の幅だけで、要るのは2本だった（pomesaka の指摘）
// WHY 2026-12-05 guard: verifier と本体のセッションが同じ作業コピーを使い、確かめている途中で本体が直して版が
//   3回変わり、流れを流し直した。どの版の結果かを流れごとに決められるよう、前後の版を比べる
// WHY 2026-12-05 check: 流れが、たたむボタンを `:scope > .fold` で取っていて、ボタンを別の層へ移しただけで
//   流し直す前に使えなくなった。役割（getByRole）と data 属性（getByTestId）で取れば、層を動かしても残る
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Flow = { name: string; covers: readonly string[] | 'none' | null }
export type Pick = { run: readonly string[]; skip: readonly string[]; undeclared: readonly string[] }
/** 流れの中で、要素を DOM の入れ子か並びの位置に頼って取っている所。 */
export type Nested = { line: number; selector: string }

const COVERS = /^\s*\/\/\s*covers:\s*(.+)$/

/** スクリプトの頭（最初のコードの行まで）にある covers の行を読む。無ければ null。 */
export function parseCovers(source: string): Flow['covers'] {
  const globs: string[] = []
  for (const line of source.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    if (!trimmed.startsWith('//')) break
    const match = COVERS.exec(line)
    if (match === null) continue
    const value = (match[1] ?? '').trim()
    if (value === 'none') return 'none'
    globs.push(...value.split(',').map(glob => glob.trim()).filter(glob => glob !== ''))
  }
  return globs.length === 0 ? null : globs
}

export function pickFlows(flows: readonly Flow[], changed: readonly string[]): Pick {
  const run: string[] = []
  const skip: string[] = []
  const undeclared: string[] = []
  for (const flow of flows) {
    if (flow.covers === 'none') continue
    if (flow.covers === null) {
      undeclared.push(flow.name)
      continue
    }
    const globs = flow.covers.map(pattern => new Bun.Glob(pattern))
    const touched = changed.some(path => globs.some(glob => glob.match(path)))
    ;(touched ? run : skip).push(flow.name)
  }
  return { run, skip, undeclared }
}

// セレクタを第1引数に取る呼び出し（Playwright と DOM）の、その文字列
const SELECTOR_ARG =
  /(?<![\w$])(?:locator|\$\$?|\$\$?eval|querySelector(?:All)?|waitForSelector|click|dblclick|fill|hover|check|uncheck|selectOption|textContent|innerText|getAttribute|isVisible)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g
// 親子の結合子（`.a > .b`、`> .b`）、兄弟の中の位置で取る擬似クラス、XPath の道
const NESTED_SELECTOR =
  /(?:^|[\w\])*\s])\s*>\s*[\w.#[:*]|:(?:nth|first|last|only)-(?:last-)?(?:child|of-type)\b|^(?:xpath=|\/\/|\.\.)/
// Playwright で並びの位置を指定するメソッド
const POSITION_CALL = /\.(?:nth\(\s*\d+\s*\)|first\(\)|last\(\))/g

/**
 * 流れのうち、DOM の入れ子か並びの位置に頼って要素を取る所を探す。
 * 行ごとに見るので、複数行にまたがる呼び出しは見ない。`//` で始まる行はコメントとして見ない。
 * WHY NOT 文字列を全部見る: 判定の文（'width > 300'）や evaluate の式の比較まで拾い、知らせが信じられなくなる
 */
export function findNested(source: string): Nested[] {
  const found: Nested[] = []
  source.split('\n').forEach((text, index) => {
    if (text.trim().startsWith('//')) return
    for (const match of text.matchAll(SELECTOR_ARG)) {
      const selector = match[2] ?? ''
      if (NESTED_SELECTOR.test(selector)) found.push({ line: index + 1, selector })
    }
    for (const match of text.matchAll(POSITION_CALL)) found.push({ line: index + 1, selector: match[0] })
  })
  return found
}

function readFlows(dir: string): { name: string; source: string }[] {
  return readdirSync(dir)
    .filter(name => /\.(mjs|ts|js)$/.test(name))
    .sort()
    .map(name => ({ name, source: readFileSync(join(dir, name), 'utf8') }))
}

function check(dir: string | undefined): number {
  if (dir === undefined) {
    console.error('使い方: verify-flows.ts check <流れのフォルダ>')
    return 2
  }
  let count = 0
  for (const flow of readFlows(dir)) {
    for (const nested of findNested(flow.source)) {
      console.log(`nested ${flow.name}:${nested.line} ${nested.selector}`)
      count++
    }
  }
  if (count > 0) {
    console.error('要素は、役割（getByRole）、ラベル、data 属性（getByTestId）で取る。入れ子や位置で取ると、層や並びを変えただけで流れが使えなくなる')
  }
  return count === 0 ? 0 : 1
}

function currentVersion(): string | null {
  // --ignore-working-copy を付けない。jj が作業コピーを snapshot し、未コミットの書き換えも版の違いになる
  const jj = Bun.spawnSync(['jj', 'log', '-r', '@', '--no-graph', '-T', 'commit_id'])
  if (jj.exitCode !== 0) {
    console.error(jj.stderr.toString())
    return null
  }
  return jj.stdout.toString().trim()
}

function guard(command: readonly string[]): number {
  if (command.length === 0) {
    console.error('使い方: verify-flows.ts guard -- <流れを流すコマンド...>')
    return 2
  }
  const before = currentVersion()
  if (before === null) return 3
  let exitCode: number | null
  try {
    exitCode = Bun.spawnSync([...command], { stdio: ['inherit', 'inherit', 'inherit'] }).exitCode
  } catch (error) {
    console.error(`コマンドを起動できない: ${command[0]}`, error)
    return 2
  }
  // WHY NOT 流している間ずっと見張る: 前後だけを比べるので、A→B→A と戻った書き換えは見逃す。
  //   直しが元に戻るのはまれで、見張りには jj を流れと並べて繰り返し呼ぶ手間がかかる
  const after = currentVersion()
  if (after === null) return 3
  if (before !== after) {
    console.error(`version-changed ${before} ${after}`)
    console.error('流している間に作業コピーの版が変わった。この流れの結果は捨て、報告に書く')
    console.error('流れが画像やログをリポジトリの中に書いていないかも見る。書いていれば、それだけで版が変わる')
    return 4
  }
  console.error(`version ${before}`)
  return exitCode ?? 1
}

function select(argv: string[]): number {
  const [dir, ...rest] = argv
  const option = (name: string) => {
    const at = rest.indexOf(name)
    return at === -1 ? undefined : rest[at + 1]
  }
  const from = option('--from')
  const to = option('--to') ?? '@'
  if (dir === undefined || from === undefined) {
    console.error('使い方: verify-flows.ts <流れのフォルダ> --from <前に確かめた版> [--to <版>]')
    return 2
  }
  const jj = Bun.spawnSync(['jj', 'interdiff', '--from', from, '--to', to, '--name-only'])
  if (jj.exitCode !== 0) {
    console.error(jj.stderr.toString())
    return 3
  }
  const changed = jj.stdout.toString().split('\n').filter(line => line !== '')
  const pick = pickFlows(
    readFlows(dir).map(({ name, source }) => ({ name, covers: parseCovers(source) })),
    changed,
  )
  for (const name of pick.run) console.log(`run ${name}`)
  for (const name of pick.skip) console.log(`skip ${name}`)
  for (const name of pick.undeclared) console.log(`undeclared ${name}`)
  return pick.undeclared.length === 0 ? 0 : 1
}

function main(argv: string[]): number {
  const [first, ...rest] = argv
  if (first === 'guard') return guard(rest[0] === '--' ? rest.slice(1) : rest)
  if (first === 'check') return check(rest[0])
  return select(argv)
}

if (import.meta.main) process.exit(main(Bun.argv.slice(2)))
