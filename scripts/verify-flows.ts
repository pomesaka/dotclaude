// verifier の操作のスクリプト（流れ）のうち、前に確かめた版から今の版までに変わったファイルに触れるものだけを選ぶ。
// 版を変えた後の確かめ直しで、依頼した側と verifier が、流す流れをこれで決める。
//
//   bun ~/github.com/pomesaka/dotclaude/scripts/verify-flows.ts <流れのフォルダ> --from <前に確かめた版> [--to <版>]
//
// 流れは、フォルダの直下の *.mjs、*.ts、*.js。頭の行に、確かめるファイルを、リポジトリの直下からの glob で書く。
//   // covers: app/src/web/components/tray.tsx, app/src/web/styles.css
// 何行に分けてもよい。流れでない補助のファイル（共通の関数）には `// covers: none` と書く。
//
// 変わったファイルは `jj interdiff --from --to`（親の違い、つまり載せ替えで入った main の変更を除く）で取る。
// 出力は「run <流れ>」「skip <流れ>」「undeclared <流れ>」の行。
// 終了コード: 0 選べた、1 covers の無い流れがある（流すかを決められない。covers を書くか、流す）、2 引数の誤り、3 jj が失敗
//
// WHY 2026-12-03: 版を変えるたびに verifier が PR 全体を範囲に取り、明暗で26回の流れを全部流し直していた。
//   変えたのは右の列の面と格子の幅だけで、要るのは2本だった（pomesaka の指摘）
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Flow = { name: string; covers: readonly string[] | 'none' | null }
export type Pick = { run: readonly string[]; skip: readonly string[]; undeclared: readonly string[] }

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

function main(argv: string[]): number {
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
  const flows = readdirSync(dir)
    .filter(name => /\.(mjs|ts|js)$/.test(name))
    .sort()
    .map(name => ({ name, covers: parseCovers(readFileSync(join(dir, name), 'utf8')) }))
  const pick = pickFlows(flows, changed)
  for (const name of pick.run) console.log(`run ${name}`)
  for (const name of pick.skip) console.log(`skip ${name}`)
  for (const name of pick.undeclared) console.log(`undeclared ${name}`)
  return pick.undeclared.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(main(Bun.argv.slice(2)))
