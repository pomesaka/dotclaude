import { describe, expect, test } from 'bun:test'
import {
  countReported,
  extractFindings,
  type Options,
  type ProjectFacts,
  parseArgs,
  planSteps,
  type Step,
  type StepName,
  type StepResult,
  summarize,
} from './quiet-check'

const noFacts: ProjectFacts = { scripts: {}, hasBiomeConfig: false, hasTsconfig: false }
const allSteps: Options = { only: ['lint', 'typecheck', 'test'], fix: false, testFiles: [], timeoutSec: 100 }

const run = (name: StepName, ...argv: string[]): Step => ({ kind: 'run', name, argv })
const skip = (name: StepName, reason: string): Step => ({ kind: 'skip', name, reason })

describe('planSteps', () => {
  test.each<{ name: string; facts: ProjectFacts; opts: Partial<Options>; want: Step }>([
    { name: 'lint: biome がある', facts: { ...noFacts, hasBiomeConfig: true }, opts: { only: ['lint'] }, want: run('lint', 'bunx', 'biome', 'check', '.') },
    {
      name: 'lint: biome と --fix',
      facts: { ...noFacts, hasBiomeConfig: true },
      opts: { only: ['lint'], fix: true },
      want: run('lint', 'bunx', 'biome', 'check', '--write', '.'),
    },
    { name: 'lint: scripts.lint だけ', facts: { ...noFacts, scripts: { lint: 'eslint .' } }, opts: { only: ['lint'] }, want: run('lint', 'bun', 'run', 'lint') },
    {
      name: 'lint: --fix でも scripts.lint は書き足さない',
      facts: { ...noFacts, scripts: { lint: 'eslint .' } },
      opts: { only: ['lint'], fix: true },
      want: run('lint', 'bun', 'run', 'lint'),
    },
    {
      name: 'lint: biome と scripts.lint の両方なら biome',
      facts: { ...noFacts, hasBiomeConfig: true, scripts: { lint: 'eslint .' } },
      opts: { only: ['lint'] },
      want: run('lint', 'bunx', 'biome', 'check', '.'),
    },
    { name: 'lint: どちらも無い', facts: noFacts, opts: { only: ['lint'] }, want: skip('lint', 'biome の設定も scripts.lint も無い') },
    {
      name: 'typecheck: scripts.typecheck',
      facts: { ...noFacts, scripts: { typecheck: 'tsc' } },
      opts: { only: ['typecheck'] },
      want: run('typecheck', 'bun', 'run', 'typecheck'),
    },
    {
      name: 'typecheck: tsconfig だけ',
      facts: { ...noFacts, hasTsconfig: true },
      opts: { only: ['typecheck'] },
      want: run('typecheck', 'bunx', 'tsc', '--noEmit', '-p', '.'),
    },
    {
      name: 'typecheck: 両方なら scripts',
      facts: { ...noFacts, hasTsconfig: true, scripts: { typecheck: 'tsc' } },
      opts: { only: ['typecheck'] },
      want: run('typecheck', 'bun', 'run', 'typecheck'),
    },
    {
      name: 'typecheck: どちらも無い',
      facts: noFacts,
      opts: { only: ['typecheck'] },
      want: skip('typecheck', 'scripts.typecheck も tsconfig.json も無い'),
    },
    {
      name: 'test: ファイルを渡したら scripts.test があっても bun test',
      facts: { ...noFacts, scripts: { test: 'vitest' } },
      opts: { only: ['test'], testFiles: ['a.test.ts', 'b.test.ts'] },
      want: run('test', 'bun', 'test', 'a.test.ts', 'b.test.ts'),
    },
    { name: 'test: scripts.test', facts: { ...noFacts, scripts: { test: 'vitest' } }, opts: { only: ['test'] }, want: run('test', 'bun', 'run', 'test') },
    { name: 'test: どちらも無い', facts: noFacts, opts: { only: ['test'] }, want: run('test', 'bun', 'test') },
  ])('$name', ({ facts, opts, want }) => {
    expect(planSteps(facts, { ...allSteps, ...opts })).toEqual([want])
  })

  test.each([
    { name: '既定は3段を順に', only: allSteps.only, want: ['lint', 'typecheck', 'test'] },
    { name: '--only の並びによらず lint、test の順', only: ['test', 'lint'] as const, want: ['lint', 'test'] },
  ])('--only: $name', ({ only, want }) => {
    expect(planSteps(noFacts, { ...allSteps, only }).map((step) => step.name)).toEqual([...want])
  })
})

describe('parseArgs', () => {
  test.each([
    { name: '引数なし', argv: [], want: allSteps },
    {
      name: '全部のオプション',
      argv: ['--only', 'lint,typecheck', '--fix', '--timeout', '30', 'a.test.ts', 'b.test.ts'],
      want: { only: ['lint', 'typecheck'], fix: true, timeoutSec: 30, testFiles: ['a.test.ts', 'b.test.ts'] },
    },
  ])('$name', ({ argv, want }) => {
    expect(parseArgs(argv)).toEqual({ ok: true, options: want })
  })

  test.each([
    { name: '--only に知らない段', argv: ['--only', 'foo'] },
    { name: '--only が空', argv: ['--only', ''] },
    { name: '--timeout に値が無い', argv: ['--timeout'] },
    { name: '--timeout が数でない', argv: ['--timeout', 'abc'] },
    { name: '--timeout が0', argv: ['--timeout', '0'] },
    { name: '知らないオプション', argv: ['--bogus'] },
  ])('誤り: $name', ({ argv }) => {
    const parsed = parseArgs(argv)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).not.toBe('')
  })
})

const BIOME_LINT = [
  'src/a.ts:3:1 lint/style/useConst  FIXABLE  ━━━━━━━━━━',
  '',
  '  × This let declares a variable that is only assigned once.',
  '  > 3 │ let a = 1',
].join('\n')

describe('extractFindings', () => {
  test.each([
    {
      name: 'tsc',
      output: "src/a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      want: ["src/a.ts:12 TS2322 Type 'string' is not assignable to type 'number'."],
    },
    {
      name: 'tsc: パスに括弧がある（Next.js の route group）',
      output: 'app/(auth)/page.tsx(3,1): error TS2322: bad',
      want: ['app/(auth)/page.tsx:3 TS2322 bad'],
    },
    {
      name: 'bun test: _test のファイル名',
      output: 'src/a_test.ts:\n(fail) bad',
      want: ['src/a_test.ts (fail) bad'],
    },
    { name: 'biome の lint', output: BIOME_LINT, want: ['src/a.ts:3 lint/style/useConst This let declares a variable that is only assigned once.'] },
    {
      name: 'biome の行の無い見出しと、警告の !',
      output: 'package.json format ━━━━━━\n\n  ! Formatter would have printed the following content:',
      want: ['package.json format Formatter would have printed the following content:'],
    },
    {
      name: 'bun test は (fail) ごとに直前のファイル名を付ける',
      output: ['test/a.test.ts:', '(pass) ok [0.1ms]', '(fail) bad one [0.34ms]', '', 'test/b.test.ts:', '(fail) other'].join('\n'),
      want: ['test/a.test.ts (fail) bad one', 'test/b.test.ts (fail) other'],
    },
    {
      name: '3つの形が混ざると出た順に全部',
      output: [BIOME_LINT, 'src/b.ts(1,1): error TS2304: Cannot find name x.', 'test/a.test.ts:', '(fail) bad'].join('\n'),
      want: [
        'src/a.ts:3 lint/style/useConst This let declares a variable that is only assigned once.',
        'src/b.ts:1 TS2304 Cannot find name x.',
        'test/a.test.ts (fail) bad',
      ],
    },
  ])('$name', ({ output, want }) => {
    expect(extractFindings(output)).toEqual([...want])
  })

  test.each([
    { name: '(pass)', output: 'test/a.test.ts:\n(pass) ok [0.1ms]' },
    { name: 'tsc の件数の行', output: 'Found 3 errors in 2 files.' },
    { name: 'bun run が出すコマンドの行', output: '$ echo "src/a.ts(2,14): error TS2322: bad type" && exit 1' },
    { name: 'bun test が添えるソースの抜粋', output: "184 |     { output: 'src/a.ts(1,1): error TS1: x' }," },
    { name: '見出しの無い ×', output: '  × Formatter would have printed the following content:' },
    { name: '× の無いまま終わる見出し', output: 'src/a.ts:3:1 lint/style/useConst ━━━━\n  > 3 │ let a = 1' },
    { name: '空', output: '' },
  ])('拾わない: $name', ({ output }) => {
    expect(extractFindings(output)).toEqual([])
  })

  test('× の無い見出しの後に次の見出しが来たら、後のものだけ出す', () => {
    const output = `src/x.ts:1:1 lint/a ━━━━\n  i note\n${BIOME_LINT}`
    expect(extractFindings(output)).toEqual(['src/a.ts:3 lint/style/useConst This let declares a variable that is only assigned once.'])
  })
})

describe('countReported', () => {
  test.each([
    { name: 'bun test の fail（読み込みの失敗も含む）', output: ' 1 pass\n 2 fail\n 1 error\n', want: 2 },
    { name: 'tsc と biome の Found', output: 'Found 3 errors in 2 files.\n', want: 3 },
    { name: '1件の error', output: 'Found 1 error.', want: 1 },
    { name: '数えた行が無い', output: 'src/a.ts(1,1): error TS1: x', want: null },
    { name: '0 fail', output: ' 3 pass\n 0 fail\n', want: 0 },
  ])('$name', ({ output, want }) => {
    expect(countReported(output)).toBe(want)
  })
})

const lines = (n: number) => Array.from({ length: n }, (_, i) => `src/a.ts:${i + 1} TS1 x`)

describe('summarize', () => {
  test.each<{ name: string; results: StepResult[]; elapsedMs: number; want: string; exitCode: 0 | 1 }>([
    {
      name: '全部通る',
      results: [
        { status: 'ok', name: 'lint' },
        { status: 'ok', name: 'typecheck' },
        { status: 'ok', name: 'test' },
      ],
      elapsedMs: 12345,
      want: 'ok lint, typecheck, test（12.3秒）',
      exitCode: 0,
    },
    {
      name: 'skip が混ざる',
      results: [
        { status: 'skip', name: 'lint', reason: '設定が無い' },
        { status: 'ok', name: 'typecheck' },
        { status: 'ok', name: 'test' },
      ],
      elapsedMs: 1000,
      want: 'ok typecheck, test（1.0秒）\nskip lint（設定が無い）',
      exitCode: 0,
    },
    {
      name: '全部 skip なら、何も検査していないと書き、経過時間を最後に',
      results: [
        { status: 'skip', name: 'lint', reason: 'r1' },
        { status: 'skip', name: 'typecheck', reason: 'r2' },
      ],
      elapsedMs: 50,
      want: 'skip lint（r1）\nskip typecheck（r2）\n何も検査していない。設定を足すか、--only を見直す\n（0.1秒）',
      exitCode: 0,
    },
    {
      name: '道具の数えた件数が多ければ、取り出せなかった件数と出力の最後',
      results: [{ status: 'fail', name: 'test', findings: ['test/a.test.ts (fail) bad'], reported: 2, tail: ['error: Cannot find module'] }],
      elapsedMs: 0,
      want: [
        'FAIL test 2件',
        'test/a.test.ts (fail) bad',
        '取り出せなかった失敗が 1 件ある。出力の最後:',
        'error: Cannot find module',
        '（0.0秒）',
      ].join('\n'),
      exitCode: 1,
    },
    {
      name: '道具の数えた件数が少なければ、取り出した件数',
      results: [{ status: 'fail', name: 'lint', findings: lines(2), reported: 1, tail: ['t'] }],
      elapsedMs: 0,
      want: ['FAIL lint 2件', ...lines(2), '（0.0秒）'].join('\n'),
      exitCode: 1,
    },
    {
      name: 'test でない段の時間切れは --timeout の案内',
      results: [{ status: 'timeout', name: 'typecheck', tail: [] }],
      elapsedMs: 0,
      want: 'TIMEOUT typecheck（時間切れ。--only typecheck --timeout <秒> で打ち直す）\n（0.0秒）',
      exitCode: 1,
    },
    {
      name: 'FAIL 3件',
      results: [{ status: 'fail', name: 'typecheck', findings: lines(3), reported: null, tail: ['t'] }],
      elapsedMs: 0,
      want: ['FAIL typecheck 3件', ...lines(3), '（0.0秒）'].join('\n'),
      exitCode: 1,
    },
    {
      name: 'ちょうど20件なら「ほか」を出さない',
      results: [{ status: 'fail', name: 'typecheck', findings: lines(20), reported: null, tail: [] }],
      elapsedMs: 0,
      want: ['FAIL typecheck 20件', ...lines(20), '（0.0秒）'].join('\n'),
      exitCode: 1,
    },
    {
      name: '21件なら20行と残りの件数',
      results: [{ status: 'fail', name: 'typecheck', findings: lines(21), reported: null, tail: [] }],
      elapsedMs: 0,
      want: ['FAIL typecheck 21件', ...lines(20), '…ほか 1 件', '（0.0秒）'].join('\n'),
      exitCode: 1,
    },
    {
      name: '取り出せないときは出力の最後',
      results: [{ status: 'fail', name: 'test', findings: [], reported: null, tail: ['last 1', 'last 2'] }],
      elapsedMs: 0,
      want: 'FAIL test（落ちた行を取り出せないので、出力の最後を出す）\nlast 1\nlast 2\n（0.0秒）',
      exitCode: 1,
    },
    {
      name: 'test の時間切れはファイルを絞る案内',
      results: [{ status: 'timeout', name: 'test', tail: ['running…'] }],
      elapsedMs: 0,
      want: 'TIMEOUT test（時間切れ。テストのファイルを渡して絞り、--only test で打ち直す）\nrunning…\n（0.0秒）',
      exitCode: 1,
    },
    {
      name: 'ok、fail、timeout が混ざると段の順',
      results: [
        { status: 'ok', name: 'lint' },
        { status: 'fail', name: 'typecheck', findings: lines(1), reported: null, tail: [] },
        { status: 'timeout', name: 'test', tail: [] },
      ],
      elapsedMs: 2000,
      want: [
        'ok lint（2.0秒）',
        'FAIL typecheck 1件',
        ...lines(1),
        'TIMEOUT test（時間切れ。テストのファイルを渡して絞り、--only test で打ち直す）',
      ].join('\n'),
      exitCode: 1,
    },
  ])('$name', ({ results, elapsedMs, want, exitCode }) => {
    expect(summarize(results, elapsedMs)).toEqual({ text: want, exitCode })
  })
})
