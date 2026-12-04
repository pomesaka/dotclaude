// TypeScript と Bun のプロジェクトで、lint、型検査、テストを順に走らせ、落ちた所だけを短く出す。
// 検査を直すたびに、エージェントがこれ1本を打つ。
//
//   bun ~/github.com/pomesaka/dotclaude/scripts/quiet-check.ts [--only lint,typecheck,test] [--fix] [--timeout <秒>] [テストのファイル...]
//
// 今いるディレクトリから上へ、最初の package.json のあるディレクトリで走らせる。段の決め方は planSteps にある。
// 1段が落ちても残りの段を走らせ、落ちた所をまとめて出す。
// 終了コード: 0 全部 ok か skip、1 FAIL か TIMEOUT がある、2 引数の誤りか package.json が見つからない
//
// WHY 2026-12-04: エージェントが毎回 `bunx biome check --write src 2>&1 | rg "×|lint/" | head; bun run typecheck 2>&1 | rg error | head`
//   のように絞り方を考えて打っていた（会話の記録で35セッション）。絞りすぎて読み直す手も出ていた
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type StepName = 'lint' | 'typecheck' | 'test'
export type ProjectFacts = { scripts: Readonly<Record<string, string>>; hasBiomeConfig: boolean; hasTsconfig: boolean }
export type Options = { only: readonly StepName[]; fix: boolean; testFiles: readonly string[]; timeoutSec: number }
export type Step =
  | { kind: 'run'; name: StepName; argv: readonly string[] }
  | { kind: 'skip'; name: StepName; reason: string }
export type StepResult =
  | { status: 'ok'; name: StepName }
  | { status: 'skip'; name: StepName; reason: string }
  // reported は道具が自分で数えた失敗の件数（bun test の ` N fail`、`Found N errors`）。数えた行が無ければ null。
  // findings より多ければ、取り出せなかった失敗がある
  | { status: 'fail'; name: StepName; findings: readonly string[]; reported: number | null; tail: readonly string[] }
  | { status: 'timeout'; name: StepName; tail: readonly string[] }

const STEP_NAMES: readonly StepName[] = ['lint', 'typecheck', 'test']
// WHY 100秒: Claude Code の Bash の既定の時間切れ（120秒）より先に自分で切り、途中までの結果を残す
const DEFAULT_TIMEOUT_SEC = 100
const FINDINGS_PER_STEP = 20
const TAIL_LINES = 20
const TIMEOUT_TAIL_LINES = 5

function isStepName(value: string): value is StepName {
  return STEP_NAMES.some((name) => name === value)
}

export function parseArgs(argv: readonly string[]): { ok: true; options: Options } | { ok: false; error: string } {
  let only: readonly StepName[] = STEP_NAMES
  let fix = false
  let timeoutSec = DEFAULT_TIMEOUT_SEC
  const testFiles: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--fix') {
      fix = true
    } else if (arg === '--only') {
      const value = argv[++i]
      if (value === undefined || value === '') return { ok: false, error: '--only に段の名前（lint,typecheck,test）を渡す' }
      const names = value.split(',').map((s) => s.trim())
      const unknown = names.filter((name) => !isStepName(name))
      if (unknown.length > 0) return { ok: false, error: `--only に知らない段がある: ${unknown.join(', ')}（lint、typecheck、test から選ぶ）` }
      only = STEP_NAMES.filter((name) => names.includes(name))
    } else if (arg === '--timeout') {
      const value = Number(argv[++i])
      if (!Number.isFinite(value) || value <= 0) return { ok: false, error: '--timeout に正の秒数を渡す' }
      timeoutSec = value
    } else if (arg.startsWith('-')) {
      return { ok: false, error: `知らない引数 ${arg}（--only、--fix、--timeout とテストのファイルを受け取る）` }
    } else {
      testFiles.push(arg)
    }
  }
  return { ok: true, options: { only, fix, testFiles, timeoutSec } }
}

function planStep(name: StepName, facts: ProjectFacts, opts: Options): Step {
  switch (name) {
    case 'lint':
      if (facts.hasBiomeConfig) return { kind: 'run', name, argv: ['bunx', 'biome', 'check', ...(opts.fix ? ['--write'] : []), '.'] }
      if (facts.scripts.lint !== undefined) return { kind: 'run', name, argv: ['bun', 'run', 'lint'] }
      return { kind: 'skip', name, reason: 'biome の設定も scripts.lint も無い' }
    case 'typecheck':
      if (facts.scripts.typecheck !== undefined) return { kind: 'run', name, argv: ['bun', 'run', 'typecheck'] }
      if (facts.hasTsconfig) return { kind: 'run', name, argv: ['bunx', 'tsc', '--noEmit', '-p', '.'] }
      return { kind: 'skip', name, reason: 'scripts.typecheck も tsconfig.json も無い' }
    case 'test':
      // WHY ファイルを渡したら bun test を直に呼ぶ: scripts.test がファイルの引数を受け取る形とは限らない
      if (opts.testFiles.length > 0) return { kind: 'run', name, argv: ['bun', 'test', ...opts.testFiles] }
      if (facts.scripts.test !== undefined) return { kind: 'run', name, argv: ['bun', 'run', 'test'] }
      return { kind: 'run', name, argv: ['bun', 'test'] }
    default:
      name satisfies never
      throw new Error(`知らない段: ${String(name)}`)
  }
}

/** 走らせる段を lint、typecheck、test の順に決める。--only で外した段は返さない。 */
export function planSteps(facts: ProjectFacts, opts: Options): Step[] {
  return STEP_NAMES.filter((name) => opts.only.includes(name)).map((name) => planStep(name, facts, opts))
}

// WHY パスに空白を許さない: bun run が stderr に出す `$ tsc ...` の行と、bun test が落ちたテストに添えるソースの抜粋
//   （`184 |  output: 'src/a.ts(1,1): error ...'`）を拾っていた。最短一致にして、Next.js の route group（`app/(auth)/page.tsx`）の括弧は許す
// tsc の --pretty の形（`src/a.ts:3:1 - error TS2322`）は拾わず、出力の最後に回る
const TSC = /^(\S+?)\((\d+),\d+\): error (TS\d+): (.*)$/
// biome の見出し。行のあるもの（src/a.ts:1:1 lint/style/useConst ━━）と、ファイルだけのもの（package.json format ━━）
const BIOME_HEADER = /^(\S+?)(?::(\d+):\d+)?\s+((?:lint|format|assist|parse|organizeImports)\S*)\b.*━/
const BIOME_MESSAGE = /^\s*[×!]\s+(.*)$/
const BUN_TEST_FILE = /^(\S+[._](?:test|spec)\.[cm]?[jt]sx?):$/
const REPORTED_COUNTS = [/^\s*(\d+) fail$/, /^Found (\d+) errors?\b/]

/** 道具が自分で出した失敗の件数（bun test の ` N fail`、tsc と biome の `Found N errors`）を足す。数えた行が無ければ null。 */
export function countReported(output: string): number | null {
  let total: number | null = null
  for (const line of output.split('\n')) {
    for (const pattern of REPORTED_COUNTS) {
      const match = pattern.exec(line.trimEnd())
      if (match) total = (total ?? 0) + Number(match[1])
    }
  }
  return total
}
const BUN_TEST_FAIL = /^\(fail\)\s+(.*?)(?:\s+\[[\d.]+m?s\])?$/

/** lint、tsc、bun test の出力から、落ちた所を「ファイル:行 要約」の行にして取り出す。どの段の出力にも同じものをかける。 */
export function extractFindings(output: string): string[] {
  const findings: string[] = []
  let biomeHeader: string | null = null
  let testFile: string | null = null
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd()
    const tsc = TSC.exec(line)
    if (tsc) {
      findings.push(`${tsc[1]}:${tsc[2]} ${tsc[3]} ${tsc[4]}`)
      continue
    }
    const header = BIOME_HEADER.exec(line)
    if (header) {
      // WHY × の無い見出しは出さない: 拾う形を狭くし、迷う形は見逃す（docs/agent-environment.md の「スクリプトの書き方」）
      biomeHeader = `${header[1]}${header[2] === undefined ? '' : `:${header[2]}`} ${header[3]}`
      continue
    }
    if (biomeHeader !== null) {
      const message = BIOME_MESSAGE.exec(line)
      if (message) {
        findings.push(`${biomeHeader} ${message[1]}`)
        biomeHeader = null
        continue
      }
    }
    const file = BUN_TEST_FILE.exec(line)
    if (file) {
      testFile = file[1] ?? null
      continue
    }
    const fail = BUN_TEST_FAIL.exec(line)
    if (fail) findings.push(`${testFile === null ? '' : `${testFile} `}(fail) ${fail[1]}`)
  }
  return findings
}

function formatResult(result: StepResult): string[] {
  switch (result.status) {
    case 'ok':
      return []
    case 'skip':
      return [`skip ${result.name}（${result.reason}）`]
    case 'fail': {
      if (result.findings.length === 0) return [`FAIL ${result.name}（落ちた行を取り出せないので、出力の最後を出す）`, ...result.tail]
      const shown = result.findings.slice(0, FINDINGS_PER_STEP)
      const rest = result.findings.length - shown.length
      const missing = (result.reported ?? 0) - result.findings.length
      return [
        `FAIL ${result.name} ${Math.max(result.findings.length, result.reported ?? 0)}件`,
        ...shown,
        ...(rest > 0 ? [`…ほか ${rest} 件`] : []),
        ...(missing > 0 ? [`取り出せなかった失敗が ${missing} 件ある。出力の最後:`, ...result.tail] : []),
      ]
    }
    case 'timeout':
      return [
        result.name === 'test'
          ? 'TIMEOUT test（時間切れ。テストのファイルを渡して絞り、--only test で打ち直す）'
          : `TIMEOUT ${result.name}（時間切れ。--only ${result.name} --timeout <秒> で打ち直す）`,
        ...result.tail,
      ]
    default:
      result satisfies never
      throw new Error('知らない結果')
  }
}

/** 段ごとの結果を、エージェントが次の一手を決められる短い文にする。 */
export function summarize(results: readonly StepResult[], elapsedMs: number): { text: string; exitCode: 0 | 1 } {
  const seconds = `${(elapsedMs / 1000).toFixed(1)}秒`
  const passed = results.filter((r) => r.status === 'ok').map((r) => r.name)
  const failed = results.some((r) => r.status === 'fail' || r.status === 'timeout')
  const body = results.flatMap(formatResult)
  const ran = results.some((r) => r.status !== 'skip')
  const lines =
    passed.length > 0
      ? [`ok ${passed.join(', ')}（${seconds}）`, ...body]
      : [...body, ...(ran ? [] : ['何も検査していない。設定を足すか、--only を見直す']), `（${seconds}）`]
  return { text: lines.join('\n'), exitCode: failed ? 1 : 0 }
}

function findProjectRoot(start: string): string | null {
  let dir = start
  while (true) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function readFacts(root: string): ProjectFacts | { error: string } {
  let pkg: unknown
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch (error) {
    return { error: `${join(root, 'package.json')} を JSON として読めない: ${String(error)}` }
  }
  const scripts: Record<string, string> = {}
  if (typeof pkg === 'object' && pkg !== null && 'scripts' in pkg && typeof pkg.scripts === 'object' && pkg.scripts !== null) {
    for (const [key, value] of Object.entries(pkg.scripts)) {
      if (typeof value === 'string') scripts[key] = value
    }
  }
  return {
    scripts,
    hasBiomeConfig: existsSync(join(root, 'biome.json')) || existsSync(join(root, 'biome.jsonc')),
    hasTsconfig: existsSync(join(root, 'tsconfig.json')),
  }
}

function lastLines(text: string, n: number): string[] {
  return text.trimEnd().split('\n').slice(-n)
}

function runStep(step: Step, root: string, remainingMs: number): StepResult {
  if (step.kind === 'skip') return { status: 'skip', name: step.name, reason: step.reason }
  if (remainingMs <= 0) return { status: 'skip', name: step.name, reason: '前の段で時間を使い切り、走らせていない' }
  const proc = Bun.spawnSync([...step.argv], { cwd: root, stdout: 'pipe', stderr: 'pipe', timeout: remainingMs })
  const stdout = proc.stdout.toString()
  const stderr = proc.stderr.toString()
  const output = `${stdout}\n${stderr}`
  if (proc.exitedDueToTimeout === true) return { status: 'timeout', name: step.name, tail: lastLines(output, TIMEOUT_TAIL_LINES) }
  if (proc.exitCode === 0) return { status: 'ok', name: step.name }
  // WHY 流れごとに取り出す: spawnSync は2つの流れを出た順に混ぜられない。bun test はファイル名と (fail) をどちらも stderr に出すので、
  //   流れの中の順が保たれていれば、(fail) に付けるファイル名を取り違えない
  //   tail は2つの流れをつないだもので、出た順の並びではない
  const findings = [...extractFindings(stdout), ...extractFindings(stderr)]
  return { status: 'fail', name: step.name, findings, reported: countReported(output), tail: lastLines(output, TAIL_LINES) }
}

function main(): number {
  const parsed = parseArgs(process.argv.slice(2))
  if (!parsed.ok) {
    console.error(parsed.error)
    return 2
  }
  const root = findProjectRoot(process.cwd())
  if (root === null) {
    console.error(`package.json が ${process.cwd()} から上に無い。プロジェクトのディレクトリで打ち直す`)
    return 2
  }
  const facts = readFacts(root)
  if ('error' in facts) {
    console.error(facts.error)
    return 2
  }
  // WHY 段ごとに stderr へ経過を出す: 呼び出し側の時間切れで殺されても、どこまで走ったかが残る
  console.error(`quiet-check: ${root}`)
  const started = Date.now()
  const deadline = started + parsed.options.timeoutSec * 1000
  const results = planSteps(facts, parsed.options).map((step) => {
    const result = runStep(step, root, deadline - Date.now())
    console.error(`  ${result.status} ${result.name}（${((Date.now() - started) / 1000).toFixed(1)}秒）`)
    return result
  })
  const { text, exitCode } = summarize(results, Date.now() - started)
  console.log(text)
  return exitCode
}

if (import.meta.main) process.exit(main())
