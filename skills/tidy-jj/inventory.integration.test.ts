// 一時の jj リポジトリ（bare の git をリモートにする）で collect を通す。jj と git の実体を使う
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { classify, collect, type Facts, type Ran, type Runner, spawnRunner } from './inventory'

const sh = (cwd: string, ...argv: string[]): string => {
  const ran = Bun.spawnSync(argv, { cwd, env: process.env })
  if (ran.exitCode !== 0) throw new Error(`${argv.join(' ')}: ${ran.stderr.toString()}`)
  return ran.stdout.toString()
}

type Fixture = { dir: string; repo: string; bare: string; ids: Record<string, string> }

// 次の状態のリポジトリを作る
// - main: base（a.txt）の上に、sq の中身を写した squash のコミット
// - sq: s.txt を足した revision。push 済みで、中身は main と同じ（squash で入った形）
// - mv: a.txt を b.txt に rename した revision（bookmark なし、中身は trunk と違う）
// - gone: push の後にローカルを進め、リモートで消した bookmark
// - local-only: push していない bookmark
// - w2: 2 つ目の workspace（@ は空）
const makeFixture = (): Fixture => {
  const dir = mkdtempSync(join(tmpdir(), 'tidy-jj-'))
  const config = join(dir, 'jj.toml')
  writeFileSync(config, '[user]\nname = "t"\nemail = "t@example.com"\n')
  process.env.JJ_CONFIG = config
  const bare = join(dir, 'origin.git')
  const repo = join(dir, 'repo')
  sh(dir, 'git', 'init', '-q', '--bare', bare)
  sh(dir, 'jj', 'git', 'init', repo)
  const jj = (...args: string[]): string => sh(repo, 'jj', ...args)
  const commitOf = (rev: string): string => jj('log', '--no-graph', '-r', rev, '-T', 'commit_id').trim()
  jj('git', 'remote', 'add', 'origin', bare)
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  jj('commit', '-m', 'base')
  jj('git', 'push', '--named', 'main=@-')

  jj('new', 'main', '-m', 'sq')
  writeFileSync(join(repo, 's.txt'), 's\n')
  jj('new')
  jj('git', 'push', '--named', 'sq=@-')
  const sq = commitOf('@-')
  jj('new', 'main', '-m', 'squash of sq')
  writeFileSync(join(repo, 's.txt'), 's\n')
  jj('new')
  jj('bookmark', 'set', 'main', '-r', '@-')
  jj('git', 'push', '--bookmark', 'main')

  jj('new', 'main', '-m', 'mv')
  sh(repo, 'mv', 'a.txt', 'b.txt')
  jj('new')
  const mv = commitOf('@-')

  jj('new', 'main', '-m', 'gone')
  writeFileSync(join(repo, 'g.txt'), 'g\n')
  jj('new', '-m', 'gone 2')
  writeFileSync(join(repo, 'g2.txt'), 'g\n')
  jj('new')
  jj('git', 'push', '--named', 'gone=@--')
  jj('bookmark', 'set', 'gone', '-r', '@-')
  sh(dir, 'git', '--git-dir', bare, 'branch', '-D', 'gone')
  jj('git', 'fetch')
  const gone = commitOf('@-')

  jj('new', 'main', '-m', 'local only')
  writeFileSync(join(repo, 'l.txt'), 'l\n')
  jj('bookmark', 'create', 'local-only', '-r', '@')
  const localOnly = commitOf('@')
  jj('new', 'main')

  // 2 つ目のリモート private。trunk のリモート（origin）とは別の、非公開の履歴に当たる
  // - private-base: private にだけある untracked の bookmark（jj の既定で immutable。main@private に当たる）
  // - priv: private-base の上の、どこにも push していない作業
  // - pshared: private へ push 済みで track している作業
  const privateBare = join(dir, 'private.git')
  sh(dir, 'git', 'init', '-q', '--bare', privateBare)
  jj('git', 'remote', 'add', 'private', privateBare)
  jj('new', 'main', '-m', 'private base')
  writeFileSync(join(repo, 'p.txt'), 'p\n')
  jj('new', '-m', 'priv')
  writeFileSync(join(repo, 'p2.txt'), 'p\n')
  jj('new')
  jj('git', 'push', '--remote', 'private', '--named', 'private-base=@--')
  jj('bookmark', 'untrack', 'private-base', '--remote', 'private')
  jj('bookmark', 'delete', 'private-base')
  const priv = commitOf('@-')
  jj('new', 'main', '-m', 'pshared')
  writeFileSync(join(repo, 'ps.txt'), 'p\n')
  jj('new')
  jj('git', 'push', '--remote', 'private', '--named', 'pshared=@-')
  const pshared = commitOf('@-')
  jj('new', 'main')

  jj('workspace', 'add', '--name', 'w2', '-r', 'main', join(dir, 'w2'))
  return { dir, repo, bare, ids: { sq, mv, gone, localOnly, priv, pshared } }
}

type Call = string[]
const fakeRunner = (calls: Call[], fakes: { gh: (argv: string[]) => Ran; deck: (argv: string[]) => Ran }): Runner => async (argv, timeoutMs, cwd) => {
  calls.push(argv)
  if (argv[0] === 'fake-gh') return fakes.gh(argv)
  if (argv[0] === 'fake-deck') return fakes.deck(argv)
  return spawnRunner(argv, timeoutMs, cwd)
}
const TOOLS = { gh: 'fake-gh', claudeDeck: 'fake-deck' }
const noPrs = (): Ran => ({ code: 0, stdout: '[]', stderr: '' })
const noSessions = (): Ran => ({ code: 0, stdout: '[]', stderr: '' })

let fixture: Fixture
const jjConfig = process.env.JJ_CONFIG
beforeAll(() => {
  fixture = makeFixture()
})
afterAll(() => {
  rmSync(fixture.dir, { recursive: true, force: true })
  if (jjConfig === undefined) delete process.env.JJ_CONFIG
  else process.env.JJ_CONFIG = jjConfig
})

describe('collect', () => {
  let facts: Facts
  const calls: Call[] = []
  beforeAll(async () => {
    facts = await collect(fixture.repo, fakeRunner(calls, { gh: noPrs, deck: noSessions }), TOOLS)
  })

  test('revision: trunk に入ったものは出ず、rename は元と先のファイルを持つ', () => {
    const titles = facts.revisions.filter(revision => !revision.empty).map(revision => revision.title)
    expect(titles.sort()).toEqual(['gone', 'gone 2', 'local only', 'mv', 'priv', 'pshared', 'sq'])
    expect(facts.revisions.find(revision => revision.title === 'mv')?.files.sort()).toEqual(['a.txt', 'b.txt'])
    expect(facts.trunk.bookmarkNames).toContain('main')
  })

  test.each<{ name: string; key: string; want: 'same' | 'differs' | 'not-checked' }>([
    { name: 'squash で入った中身は same', key: 'sq', want: 'same' },
    { name: 'rename は trunk と違う', key: 'mv', want: 'differs' },
    { name: '新しいファイルは trunk と違う', key: 'localOnly', want: 'differs' },
  ])('中身の比べ: $name', ({ key, want }) => {
    expect(facts.content.get(fixture.ids[key] ?? '')?.kind).toBe(want)
  })

  test.each<{ name: string; bookmark: string; want: object }>([
    { name: '消えたリモート', bookmark: 'gone', want: { remote: 'origin', tracked: true, present: false } },
    { name: '同じリモート', bookmark: 'sq', want: { remote: 'origin', tracked: true, present: true } },
  ])('リモートの事実: $name', ({ bookmark, want }) => {
    expect(facts.refs.find(ref => ref.name === bookmark && ref.remote === 'origin')).toMatchObject(want)
  })

  test('push していない bookmark にはリモートの行が無い', () => {
    expect(facts.refs.filter(ref => ref.name === 'local-only').filter(ref => ref.remote !== 'git').map(ref => ref.remote)).toEqual([null])
  })

  test('workspace と既定の場所', () => {
    expect(facts.workspaces.map(workspace => [workspace.name, workspace.empty]).sort()).toEqual([
      ['default', true],
      ['w2', true],
    ])
    expect(facts.defaultRoot).toBe(realpathSync(fixture.repo))
  })

  test.each<{ name: string; key: string; want: { remote: string; pushed: boolean }[] }>([
    { name: '別のリモートの bookmark の上で、push していない', key: 'priv', want: [{ remote: 'private', pushed: false }] },
    { name: '別のリモートへ push 済み', key: 'pshared', want: [{ remote: 'private', pushed: true }] },
    { name: 'trunk のリモート（origin）の上だけ', key: 'mv', want: [] },
  ])('別のリモート: $name', ({ key, want }) => {
    expect(facts.otherRemotes.get(fixture.ids[key] ?? '') ?? []).toEqual(want)
  })

  test('origin が GitHub でなければ、gh を呼ばずに unavailable', () => {
    expect(calls.filter(call => call[0] === 'fake-gh')).toEqual([])
    expect([...facts.prs.values()].every(lookup => lookup.kind === 'unavailable')).toBe(true)
  })

  test('端から端まで: squash で入った bookmark は done、消えたリモートの bookmark は stray', () => {
    const inventory = classify(facts)
    const verdicts = Object.fromEntries(inventory.bookmarks.map(entry => [entry.name, entry.verdict.status]))
    expect(verdicts).toEqual({ gone: 'stray', 'local-only': 'stray', pshared: 'other-remote', sq: 'done' })
  })
})

describe('collect: 外のコマンド', () => {
  test('jj を読むだけで、作業コピーを取り込まない', async () => {
    const opCount = (): number => sh(fixture.repo, 'jj', '--ignore-working-copy', 'op', 'log', '--no-graph', '-T', '"x\\n"').split('\n').length
    writeFileSync(join(fixture.repo, 'unsnapshotted.txt'), 'x\n')
    try {
      const before = opCount()
      await collect(fixture.repo, fakeRunner([], { gh: noPrs, deck: noSessions }), TOOLS)
      expect(opCount()).toBe(before)
    } finally {
      rmSync(join(fixture.repo, 'unsnapshotted.txt'))
    }
  })

  test.each<{ name: string; gh: (argv: string[]) => Ran; want: Record<string, 'ok' | 'unavailable'> }>([
    { name: '1 つの bookmark だけ失敗', gh: argv => (argv.includes('gone') ? { code: 1, stdout: '', stderr: 'boom' } : noPrs()), want: { gone: 'unavailable', 'local-only': 'ok', pshared: 'ok', sq: 'ok' } },
    { name: 'gh が無い', gh: () => ({ code: 127, stdout: '', stderr: 'ENOENT' }), want: { gone: 'unavailable', 'local-only': 'unavailable', pshared: 'unavailable', sq: 'unavailable' } },
  ])('gh: $name', async ({ gh, want }) => {
    // origin を GitHub の URL に差し替える（fetch はしない）
    sh(fixture.repo, 'jj', 'git', 'remote', 'set-url', 'origin', 'https://github.com/o/r.git')
    try {
      const calls: Call[] = []
      const facts = await collect(fixture.repo, fakeRunner(calls, { gh, deck: noSessions }), TOOLS)
      expect(Object.fromEntries([...facts.prs].map(([name, lookup]) => [name, lookup.kind]))).toEqual(want)
      const ghCalls = calls.filter(call => call[0] === 'fake-gh')
      expect(ghCalls.map(call => call[call.indexOf('--head') + 1]).sort()).toEqual(['gone', 'local-only', 'pshared', 'sq'])
      expect(ghCalls[0]).toContain('o/r')
    } finally {
      sh(fixture.repo, 'jj', 'git', 'remote', 'set-url', 'origin', fixture.bare)
    }
  })

  const deckRow = (name: string, repoPath: string): object => ({ id: name, name, alias: null, status: 'idle', work_dir: `/deck/ws/${name}`, repo_path: repoPath })
  test.each<{ name: string; deck: () => Ran; want: string[] | null }>([
    // workspace のディレクトリが消えていても、repo_path で絞るので残る
    { name: 'repo_path がこのリポジトリのものだけを残す', deck: () => ({ code: 0, stdout: JSON.stringify([deckRow('w2', fixture.repo), deckRow('other', '/elsewhere/repo')]), stderr: '' }), want: ['w2'] },
    { name: '0 以外で終わる', deck: () => ({ code: 1, stdout: '', stderr: 'no' }), want: null },
    { name: '行の形が違う', deck: () => ({ code: 0, stdout: JSON.stringify([{ id: 'x' }]), stderr: '' }), want: null },
  ])('claude-deck: $name', async ({ deck, want }) => {
    const facts = await collect(fixture.repo, fakeRunner([], { gh: noPrs, deck }), TOOLS)
    expect(facts.sessions.kind === 'ok' ? facts.sessions.value.map(session => session.name) : null).toEqual(want)
  })

  test('jj のリポジトリでなければ、落ちたコマンドを添えて失敗する', async () => {
    await expect(collect(fixture.dir, fakeRunner([], { gh: noPrs, deck: noSessions }), TOOLS)).rejects.toThrow(/jj workspace root/)
  })

  test('CLI: JSON を標準出力に出す。origin が GitHub でなければ prs は null、claude-deck が無ければ sessions に理由', () => {
    const ran = Bun.spawnSync([process.execPath, join(import.meta.dir, 'inventory.ts'), fixture.repo], { env: { ...process.env, PATH: '/usr/bin:/bin:' + dirOf('jj'), HOME: fixture.dir } })
    expect(ran.exitCode).toBe(0)
    const output: unknown = JSON.parse(ran.stdout.toString())
    expect(output).toMatchObject({ bookmarks: expect.arrayContaining([expect.objectContaining({ name: 'sq', prs: null })]), sessions: expect.stringContaining('claude-deck') })
  })
})

const dirOf = (command: string): string => {
  const path = Bun.which(command)
  if (path === null) throw new Error(`${command} が見つからない`)
  return path.slice(0, path.lastIndexOf('/'))
}
