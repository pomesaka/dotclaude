// verify-flows.ts を入口から走らせる。guard の版の比べ（jj の snapshot）と終了コードは、関数のテストが届かない
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dir, 'verify-flows.ts')
const dirs: string[] = []

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function makeRepo(): string {
  const dir = makeDir('verify-flows-repo-')
  const init = Bun.spawnSync(['jj', 'git', 'init', '--quiet'], { cwd: dir, stderr: 'pipe' })
  expect(init.exitCode).toBe(0)
  writeFileSync(join(dir, 'app.ts'), 'export const a = 1\n')
  return dir
}

function run(cwd: string, args: readonly string[]): { stdout: string; stderr: string; exitCode: number | null } {
  const proc = Bun.spawnSync(['bun', SCRIPT, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  return { stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), exitCode: proc.exitCode }
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

describe('guard', () => {
  test.each([
    {
      name: '流している間に作業コピーが書き換わったら、4で終わり結果を捨てるよう知らせる',
      command: ['sh', '-c', 'echo "export const a = 2" > app.ts'],
      want: { exitCode: 4, stderr: 'version-changed ' },
    },
    { name: '版が変わらなければ、コマンドの終了コードを返す', command: ['true'], want: { exitCode: 0, stderr: 'version ' } },
    { name: '流れの失敗はそのまま返す', command: ['sh', '-c', 'exit 7'], want: { exitCode: 7, stderr: 'version ' } },
    {
      name: '流れが失敗し、版も変わったら、版の変わりを優先して4で終わる',
      command: ['sh', '-c', 'echo "export const a = 3" > app.ts; exit 7'],
      want: { exitCode: 4, stderr: 'version-changed ' },
    },
    { name: '見つからないコマンドは2で終わる', command: ['no-such-command-xyz'], want: { exitCode: 2, stderr: 'コマンドを起動できない' } },
  ])('$name', ({ command, want }) => {
    const { stderr, exitCode } = run(makeRepo(), ['guard', '--', ...command])
    expect(exitCode).toBe(want.exitCode)
    expect(stderr).toContain(want.stderr)
  })

  test('コマンドが無ければ2で終わる', () => {
    expect(run(makeRepo(), ['guard', '--']).exitCode).toBe(2)
  })
})

describe('選ぶ', () => {
  test('入れ子の取り方があっても、選ぶときの終了コードには混ぜない', () => {
    const repo = makeRepo()
    const flows = makeDir('verify-flows-flows-')
    writeFileSync(join(flows, 'fold.mjs'), "// covers: app.ts\nconst b = await root.$(':scope > .fold')\n")
    const { stdout, exitCode } = run(repo, [flows, '--from', '@'])
    expect(stdout).toBe('skip fold.mjs\n')
    expect(exitCode).toBe(0)
  })
})

describe('check', () => {
  test.each([
    {
      name: '入れ子で取る流れを行の番号つきで知らせ、1で終わる',
      files: { 'fold.mjs': "// covers: app.ts\nconst b = await root.$(':scope > .fold')\n" },
      want: { exitCode: 1, stdout: 'nested fold.mjs:2 :scope > .fold\n' },
    },
    {
      name: '役割と data 属性だけなら0で終わる',
      files: { 'fold.mjs': "// covers: app.ts\nawait page.getByRole('button', { name: 'たたむ' }).click()\n" },
      want: { exitCode: 0, stdout: '' },
    },
  ])('$name', ({ files, want }) => {
    const dir = makeDir('verify-flows-flows-')
    mkdirSync(dir, { recursive: true })
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source)
    const { stdout, exitCode } = run(dir, ['check', dir])
    expect(stdout).toBe(want.stdout)
    expect(exitCode).toBe(want.exitCode)
  })
})
