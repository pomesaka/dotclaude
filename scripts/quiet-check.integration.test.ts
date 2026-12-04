// quiet-check.ts を入口から走らせる。上へ探す、stderr を拾う、時間切れで止める、終了コードは関数のテストが届かない
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, 'quiet-check.ts')
const dirs: string[] = []

function makeProject(scripts: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'quiet-check-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'p', private: true, scripts }))
  return dir
}

function run(cwd: string, args: readonly string[]): { stdout: string; stderr: string; exitCode: number | null } {
  const proc = Bun.spawnSync(['bun', SCRIPT, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  return { stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), exitCode: proc.exitCode }
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

describe('quiet-check を入口から', () => {
  test('サブディレクトリから、stdout と stderr の両方の失敗を拾い、1で終わる', () => {
    const dir = makeProject({ typecheck: `echo "src/a.ts(2,14): error TS2322: bad type" && exit 1` })
    mkdirSync(join(dir, 'test'))
    writeFileSync(join(dir, 'test', 'a.test.ts'), 'import { test, expect } from "bun:test"\ntest("bad one", () => expect(1).toBe(2))\n')
    // テストのファイルは、起動した場所でなくプロジェクトの直下からのパスで渡す（bun test はそこで走る）
    const { stdout, exitCode } = run(join(dir, 'test'), ['test/a.test.ts'])
    expect(stdout).toContain('skip lint')
    expect(stdout).toContain('FAIL typecheck 1件\nsrc/a.ts:2 TS2322 bad type')
    expect(stdout).toContain('FAIL test 1件\ntest/a.test.ts (fail) bad one')
    expect(exitCode).toBe(1)
  })

  test('時間切れの段を止め、残りの段は走らせない', () => {
    const dir = makeProject({ typecheck: 'sleep 5', test: 'echo should-not-run' })
    const started = Date.now()
    const { stdout, exitCode } = run(dir, ['--timeout', '1'])
    expect(Date.now() - started).toBeLessThan(4000)
    expect(stdout).toContain('TIMEOUT typecheck')
    expect(stdout).toContain('skip test（前の段で時間を使い切り、走らせていない）')
    expect(exitCode).toBe(1)
  })

  test('読み込みに失敗したテストのファイルも件数に入り、出力の最後を添える', () => {
    const dir = makeProject({})
    writeFileSync(join(dir, 'a.test.ts'), 'import { test, expect } from "bun:test"\ntest("bad", () => expect(1).toBe(2))\n')
    writeFileSync(join(dir, 'b.test.ts'), 'import x from "./nope"\nimport { test } from "bun:test"\ntest("x", () => x)\n')
    const { stdout, exitCode } = run(dir, ['--only', 'test'])
    expect(stdout).toContain('FAIL test 2件')
    expect(stdout).toContain('取り出せなかった失敗が 1 件ある')
    expect(stdout).toContain('nope')
    expect(exitCode).toBe(1)
  })

  test('package.json が JSON として読めなければ2で終わる', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quiet-check-broken-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'package.json'), '{ broken')
    const { stderr, exitCode } = run(dir, [])
    expect(stderr).toContain('JSON として読めない')
    expect(exitCode).toBe(2)
  })

  test('package.json が無ければ2で終わる', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quiet-check-none-'))
    dirs.push(dir)
    const { stderr, exitCode } = run(dir, [])
    expect(stderr).toContain('package.json')
    expect(exitCode).toBe(2)
  })
})
