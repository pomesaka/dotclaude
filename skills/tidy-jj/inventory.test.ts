import { describe, expect, test } from 'bun:test'

import { type ContentCheck, classify, type Facts, filesetOf, githubRepo, type Inventory, type Lookup, type OtherRemoteFact, otherRemotesOf, type Pr, type RefFact, type RemoteState, type RevisionFact, type Verdict, type Session, type WorkspaceFact } from './inventory'

// commit の ID は 40 桁にそろえる（出力は先頭 12 桁）
const id = (name: string): string => name.padEnd(40, '0')
const TRUNK = id('trunk')

const rev = (name: string, over: Partial<RevisionFact> = {}): RevisionFact => ({
  commitId: id(name),
  changeId: `ch${name}`.padEnd(32, 'z'),
  parents: [TRUNK],
  title: name,
  authoredAt: '2026-11-30T00:00:00+09:00',
  empty: false,
  conflict: false,
  divergent: false,
  bookmarks: [],
  files: [`${name}.txt`],
  ...over,
})
const local = (name: string, target: string, over: Partial<RefFact> = {}): RefFact => ({ name, remote: null, present: true, tracked: false, conflict: false, targets: [id(target)], ...over })
const remote = (name: string, target: string, over: Partial<RefFact> = {}): RefFact => ({ name, remote: 'origin', present: true, tracked: true, conflict: false, targets: [id(target)], ...over })
const ws = (name: string, target: string, empty = false): WorkspaceFact => ({ name, commitId: id(target), empty })
const session = (name: string, status: string, workDir = `/deck/ws/${name}`): Session => ({ id: `id-${name}`, name, alias: null, status, workDir, repoPath: '/repo' })
const pr = (number: number, state: Pr['state'], head: string, base = 'main'): Pr => ({ number, state, url: `https://github.com/o/r/pull/${number}`, headRefOid: id(head), baseRefName: base })

type FactsInput = {
  revisions?: RevisionFact[]
  refs?: RefFact[]
  workspaces?: WorkspaceFact[]
  sessions?: Lookup<Session[]>
  prs?: Record<string, Lookup<Pr[]>>
  content?: Record<string, ContentCheck>
  inTrunk?: string[]
  trunkNames?: string[]
  others?: Record<string, OtherRemoteFact[]>
}
// 既定では、中身は trunk と違い、PR は 0 件、セッションは無い
const facts = (input: FactsInput): Facts => {
  const revisions = input.revisions ?? []
  const refs = input.refs ?? []
  const prs = new Map<string, Lookup<Pr[]>>(refs.filter(ref => ref.remote === null).map(ref => [ref.name, { kind: 'ok', value: [] }]))
  for (const [name, lookup] of Object.entries(input.prs ?? {})) prs.set(name, lookup)
  const content = new Map<string, ContentCheck>(revisions.map(revision => [revision.commitId, { kind: 'differs', files: revision.files }]))
  for (const [name, check] of Object.entries(input.content ?? {})) content.set(id(name), check)
  return {
    trunk: { bookmarkNames: input.trunkNames ?? ['main'] },
    defaultRoot: '/repo',
    revisions,
    inTrunkBookmarks: input.inTrunk ?? [],
    refs,
    workspaces: input.workspaces ?? [],
    sessions: input.sessions ?? { kind: 'ok', value: [] },
    prs,
    content,
    otherRemotes: new Map(Object.entries(input.others ?? {}).map(([name, others]) => [id(name), others])),
  }
}
const ok = <T>(value: T): Lookup<T> => ({ kind: 'ok', value })
const SAME: ContentCheck = { kind: 'same' }

const revisionVerdict = (inventory: Inventory, name: string) => inventory.revisions.find(entry => entry.commitId === id(name).slice(0, 12))?.verdict
const bookmarkVerdict = (inventory: Inventory, name: string) => inventory.bookmarks.find(entry => entry.name === name)?.verdict
const workspaceVerdict = (inventory: Inventory, name: string) => inventory.workspaces.find(entry => entry.name === name)?.verdict
const kinds = (verdict: ReturnType<typeof revisionVerdict>): string[] => {
  if (verdict === undefined) return []
  switch (verdict.status) {
    case 'stray':
    case 'other-remote':
      return verdict.notes.map(note => note.by)
    case 'done':
    case 'active':
      return verdict.reasons.map(reason => reason.by)
  }
}

describe('classify: 別のリモートの履歴の上の作業', () => {
  const PRIVATE: OtherRemoteFact[] = [{ remote: 'private', pushed: false }]
  test.each<{ name: string; input: FactsInput; want: Verdict['status'] }>([
    { name: '別のリモートの上なら、中身が trunk と違っても迷子にしない', input: { revisions: [rev('a')], others: { a: PRIVATE } }, want: 'other-remote' },
    { name: '中身が trunk と同じでも済みにしない', input: { revisions: [rev('a')], content: { a: SAME }, others: { a: PRIVATE } }, want: 'other-remote' },
    { name: '生きたセッションから届けば進行中', input: { revisions: [rev('a')], workspaces: [ws('w1', 'a')], sessions: ok([session('w1', 'idle')]), others: { a: PRIVATE } }, want: 'active' },
    { name: '別のリモートに当たらなければ迷子', input: { revisions: [rev('a')] }, want: 'stray' },
  ])('revision: $name', ({ input, want }) => {
    expect(revisionVerdict(classify(facts(input)), 'a')?.status).toBe(want)
  })

  test('根拠にリモートの名前と push 済みかを出し、bookmark も引き継ぐ', () => {
    const others: OtherRemoteFact[] = [{ remote: 'private', pushed: true }]
    const inventory = classify(facts({ revisions: [rev('a')], refs: [local('feat', 'a')], others: { a: others } }))
    const verdict = revisionVerdict(inventory, 'a')
    expect(verdict?.status === 'other-remote' ? verdict.remotes : null).toEqual(others)
    expect(bookmarkVerdict(inventory, 'feat')?.status).toBe('other-remote')
    expect(inventory.summary.revisions.otherRemote).toBe(1)
  })
})

test.each<{ name: string; trunkRemotes: string[]; remotes: string[]; want: string[] }>([
  { name: 'trunk のリモートと git の疑似リモートを除く', trunkRemotes: ['origin', 'git'], remotes: ['origin', 'private', 'git'], want: ['private'] },
  { name: 'trunk にリモートが無ければ比べない', trunkRemotes: [], remotes: ['origin', 'private'], want: [] },
  { name: '別のリモートが無い', trunkRemotes: ['origin'], remotes: ['origin'], want: [] },
])('otherRemotesOf: $name', ({ trunkRemotes, remotes, want }) => {
  expect(otherRemotesOf(trunkRemotes, remotes)).toEqual(want)
})

describe('classify: revision の振り分け', () => {
  test.each<{ name: string; revision: RevisionFact; workspaces: WorkspaceFact[]; inRevisions: boolean; inEmpty: boolean }>([
    { name: '空でない', revision: rev('a'), workspaces: [], inRevisions: true, inEmpty: false },
    { name: '空で @ でない', revision: rev('a', { empty: true, files: [] }), workspaces: [], inRevisions: false, inEmpty: true },
    { name: '空で default の @', revision: rev('a', { empty: true, files: [] }), workspaces: [ws('default', 'a', true)], inRevisions: false, inEmpty: false },
    { name: '空で別の workspace の @', revision: rev('a', { empty: true, files: [] }), workspaces: [ws('w1', 'a', true)], inRevisions: false, inEmpty: false },
  ])('$name', ({ revision, workspaces, inRevisions, inEmpty }) => {
    const inventory = classify(facts({ revisions: [revision], workspaces }))
    expect(inventory.revisions.length > 0).toBe(inRevisions)
    expect(inventory.emptyRevisions.length > 0).toBe(inEmpty)
  })
})

test.each<{ name: string; parents: string[]; isMerge: boolean }>([
  { name: '親が 1 つ', parents: [TRUNK], isMerge: false },
  { name: '親が 2 つ（マージ）', parents: [TRUNK, id('o')], isMerge: true },
])('classify: 空の revision の isMerge: $name', ({ parents, isMerge }) => {
  const inventory = classify(facts({ revisions: [rev('a', { empty: true, files: [], parents })] }))
  expect(inventory.emptyRevisions[0]?.isMerge).toBe(isMerge)
})

describe('classify: セッションによる active', () => {
  // a <- b <- c（w1 の @）、x は兄弟の枝
  const chain = [rev('a'), rev('b', { parents: [id('a')] }), rev('c', { parents: [id('b')] }), rev('x')]
  test.each<{ name: string; status: string; target: string; want: 'active' | 'stray' }>([
    ...['running', 'waiting_approval', 'waiting_answer', 'idle', 'subagent_running', 'waiting_action'].map((status): { name: string; status: string; target: string; want: 'active' | 'stray' } => ({ name: `生きた status ${status}`, status, target: 'a', want: 'active' })),
    { name: '終わった status completed', status: 'completed', target: 'a', want: 'stray' },
    { name: '終わった status error', status: 'error', target: 'a', want: 'stray' },
    { name: '知らない status は進行中として止める', status: 'paused', target: 'a', want: 'active' },
    { name: '@ そのもの', status: 'idle', target: 'c', want: 'active' },
    { name: '兄弟の枝には届かない', status: 'idle', target: 'x', want: 'stray' },
  ])('$name', ({ status, target, want }) => {
    const inventory = classify(facts({ revisions: chain, workspaces: [ws('w1', 'c')], sessions: ok([session('w1', status)]) }))
    expect(revisionVerdict(inventory, target)?.status).toBe(want)
  })

  test('終わったセッションから届く revision には ended-session が付く', () => {
    const inventory = classify(facts({ revisions: chain, workspaces: [ws('w1', 'c')], sessions: ok([session('w1', 'completed')]) }))
    expect(kinds(revisionVerdict(inventory, 'a'))).toContain('ended-session')
  })

  test('default の @ から届く revision は、セッションが無くても active', () => {
    const inventory = classify(facts({ revisions: chain, workspaces: [ws('default', 'c')] }))
    expect(kinds(revisionVerdict(inventory, 'a'))).toEqual(['default-workspace'])
  })

  test.each<{ name: string; input: FactsInput }>([
    { name: '中身が trunk と同じでも、生きた workspace から届けば active', input: { revisions: [rev('a')], workspaces: [ws('w1', 'a')], sessions: ok([session('w1', 'idle')]), content: { a: SAME } } },
    {
      name: 'MERGED の bookmark と OPEN の bookmark の両方に覆われれば active',
      input: { revisions: [rev('a'), rev('b', { parents: [id('a')] })], refs: [local('done', 'a'), local('open', 'b')], prs: { done: ok([pr(1, 'MERGED', 'a')]), open: ok([pr(2, 'OPEN', 'b')]) } },
    },
  ])('active は done より先: $name', ({ input }) => {
    expect(revisionVerdict(classify(facts(input)), 'a')?.status).toBe('active')
  })
})

describe('classify: revision の done と stray', () => {
  // a <- b（bookmark feat）、x は覆われない枝
  const revisions = [rev('a'), rev('b', { parents: [id('a')] }), rev('x')]
  test.each<{ name: string; head: string; target: string; want: 'done' | 'stray' }>([
    { name: 'bookmark の commit そのもの', head: 'b', target: 'b', want: 'done' },
    { name: '1 つ下の祖先', head: 'b', target: 'a', want: 'done' },
    { name: '覆われない別の枝', head: 'b', target: 'x', want: 'stray' },
    { name: 'head がずれた bookmark の祖先', head: 'a', target: 'a', want: 'stray' },
  ])('MERGED の PR: $name', ({ head, target, want }) => {
    const inventory = classify(facts({ revisions, refs: [local('feat', 'b')], prs: { feat: ok([pr(1, 'MERGED', head)]) } }))
    expect(revisionVerdict(inventory, target)?.status).toBe(want)
  })

  test.each<{ name: string; check: ContentCheck | null; over?: Partial<RevisionFact>; want: string[] }>([
    { name: 'same は done', check: SAME, want: ['content-in-trunk'] },
    { name: 'differs は stray', check: { kind: 'differs', files: ['a.txt'] }, want: ['content-differs'] },
    { name: 'not-checked は stray', check: { kind: 'not-checked', reason: 'x' }, want: ['content-not-checked'] },
    { name: '比べていなければ stray', check: null, want: ['content-not-checked'] },
    { name: 'conflict は same でも stray', check: SAME, over: { conflict: true }, want: ['conflict'] },
    { name: 'divergent は same でも stray', check: SAME, over: { divergent: true }, want: ['divergent'] },
  ])('中身: $name', ({ check, over, want }) => {
    const input = facts({ revisions: [rev('a', over)] })
    if (check === null) input.content.delete(id('a'))
    else input.content.set(id('a'), check)
    expect(kinds(revisionVerdict(classify(input), 'a'))).toEqual(want)
  })

  test.each<{ name: string; input: FactsInput }>([
    { name: '中身が trunk と同じ', input: { revisions: [rev('a')], content: { a: SAME } } },
    { name: 'MERGED の PR に覆われる', input: { revisions: [rev('a')], refs: [local('feat', 'a')], prs: { feat: ok([pr(1, 'MERGED', 'a')]) } } },
  ])('セッションを読めなければ済みにしない: $name', ({ input }) => {
    const verdict = revisionVerdict(classify(facts({ ...input, sessions: { kind: 'unavailable', reason: 'x' } })), 'a')
    expect(verdict?.status).toBe('stray')
    expect(kinds(verdict)).toContain('sessions-unknown')
  })

  test('違うファイルは 10 件までにし、全体の数を添える', () => {
    const files = Array.from({ length: 12 }, (_, index) => `f${index}`)
    const verdict = revisionVerdict(classify(facts({ revisions: [rev('a')], content: { a: { kind: 'differs', files } } })), 'a')
    expect(verdict?.status === 'stray' ? verdict.notes : []).toEqual([{ by: 'content-differs', files: files.slice(0, 10), total: 12 }])
  })
})

describe('classify: bookmark の分類', () => {
  test.each<{ name: string; prs: Lookup<Pr[]>; ref?: Partial<RefFact>; inTrunk?: boolean; want: 'done' | 'active' | 'stray'; by: string[] }>([
    { name: 'OPEN 1 件', prs: ok([pr(1, 'OPEN', 'a')]), want: 'active', by: ['pr-open'] },
    { name: 'CLOSED と OPEN', prs: ok([pr(1, 'CLOSED', 'a'), pr(2, 'OPEN', 'a')]), want: 'active', by: ['pr-open'] },
    { name: 'MERGED と OPEN', prs: ok([pr(1, 'MERGED', 'a'), pr(2, 'OPEN', 'a')]), want: 'active', by: ['pr-open'] },
    { name: 'trunk に入った', prs: ok([]), inTrunk: true, want: 'done', by: ['in-trunk'] },
    { name: 'MERGED で head が同じ', prs: ok([pr(1, 'MERGED', 'a')]), want: 'done', by: ['pr-merged'] },
    { name: 'CLOSED と MERGED（head が同じ）', prs: ok([pr(1, 'CLOSED', 'a'), pr(2, 'MERGED', 'a')]), want: 'done', by: ['pr-merged'] },
    { name: 'MERGED で head がずれた', prs: ok([pr(1, 'MERGED', 'old')]), want: 'stray', by: ['pr-merged-but-moved'] },
    { name: 'trunk でない base へ MERGED（積んだ PR の下）', prs: ok([pr(1, 'MERGED', 'a', 'feat-base')]), want: 'stray', by: ['pr-merged-into-other-base'] },
    { name: 'CLOSED だけ', prs: ok([pr(1, 'CLOSED', 'a')]), want: 'stray', by: ['pr-closed'] },
    { name: 'PR が 0 件', prs: ok([]), want: 'stray', by: ['no-pr'] },
    { name: 'gh が使えない', prs: { kind: 'unavailable', reason: 'gh が無い' }, want: 'stray', by: ['pr-unknown'] },
    { name: 'bookmark が conflict', prs: ok([pr(1, 'MERGED', 'a')]), ref: { conflict: true }, want: 'stray', by: ['pr-merged-but-moved', 'bookmark-conflict'] },
  ])('$name', ({ prs, ref, inTrunk, want, by }) => {
    const inventory = classify(facts({ revisions: [rev('a')], refs: [local('feat', 'a', ref)], prs: { feat: prs }, inTrunk: inTrunk === true ? ['feat'] : [] }))
    const verdict = bookmarkVerdict(inventory, 'feat')
    expect(verdict?.status).toBe(want)
    // stray の notes には、指す revision の中身の比べは入らない（bookmark 自身の根拠だけ）
    expect(kinds(verdict)).toEqual(by)
  })

  test.each<{ name: string; input: FactsInput; want: 'done' | 'active' }>([
    { name: '指す revision の中身が trunk と同じなら done', input: { revisions: [rev('a')], refs: [local('feat', 'a')], content: { a: SAME } }, want: 'done' },
    { name: '指す revision が生きた workspace から届けば active', input: { revisions: [rev('a')], refs: [local('feat', 'a')], workspaces: [ws('w1', 'a')], sessions: ok([session('w1', 'idle')]) }, want: 'active' },
  ])('$name', ({ input, want }) => {
    expect(bookmarkVerdict(classify(facts(input)), 'feat')?.status).toBe(want)
  })

  test.each<{ name: string; bookmark: string; trunkNames: string[]; listed: boolean }>([
    { name: 'trunk() の bookmark の名前', bookmark: 'develop', trunkNames: ['develop'], listed: false },
    { name: 'main', bookmark: 'main', trunkNames: [], listed: false },
    { name: 'master', bookmark: 'master', trunkNames: [], listed: false },
    { name: 'trunk', bookmark: 'trunk', trunkNames: [], listed: false },
    { name: '似た名前は出る', bookmark: 'main-fix', trunkNames: ['main'], listed: true },
  ])('trunk の bookmark は対象外: $name', ({ bookmark, trunkNames, listed }) => {
    const inventory = classify(facts({ revisions: [rev('a')], refs: [local(bookmark, 'a')], trunkNames }))
    expect(inventory.bookmarks.some(entry => entry.name === bookmark)).toBe(listed)
  })

  test.each<{ name: string; refs: RefFact[]; want: { remote: string; state: RemoteState }[]; note: boolean }>([
    { name: 'synced', refs: [remote('feat', 'a')], want: [{ remote: 'origin', state: 'synced' }], note: false },
    { name: 'ずれている', refs: [remote('feat', 'old')], want: [{ remote: 'origin', state: 'differs' }], note: false },
    { name: 'リモートで消えた', refs: [remote('feat', 'a', { present: false, targets: [] })], want: [{ remote: 'origin', state: 'gone' }], note: true },
    { name: '未 track', refs: [remote('feat', 'a', { tracked: false })], want: [{ remote: 'origin', state: 'untracked' }], note: false },
    { name: 'リモートが無い', refs: [], want: [], note: false },
    { name: 'git の疑似リモートは出さない', refs: [remote('feat', 'a', { remote: 'git' })], want: [], note: false },
  ])('リモートの状態: $name', ({ refs, want, note }) => {
    const inventory = classify(facts({ revisions: [rev('a')], refs: [local('feat', 'a'), ...refs] }))
    expect(inventory.bookmarks[0]?.remotes).toEqual(want)
    expect(kinds(bookmarkVerdict(inventory, 'feat')).includes('remote-gone')).toBe(note)
  })

  test('prs: ok は配列のまま、unavailable は null。bookmark ごとに分かれる', () => {
    const inventory = classify(
      facts({
        revisions: [rev('a')],
        refs: [local('empty', 'a'), local('one', 'a'), local('broken', 'a')],
        prs: { empty: ok([]), one: ok([pr(1, 'CLOSED', 'a')]), broken: { kind: 'unavailable', reason: 'x' } },
      }),
    )
    expect(Object.fromEntries(inventory.bookmarks.map(entry => [entry.name, entry.prs?.length ?? null]))).toEqual({ empty: 0, one: 1, broken: null })
  })
})

describe('classify: workspace の分類', () => {
  // w1 の @ は空の e、その親が a
  const base = (): FactsInput => ({
    revisions: [rev('a'), rev('e', { parents: [id('a')], empty: true, files: [] })],
    workspaces: [ws('w1', 'e', true)],
    content: { a: SAME },
  })
  test.each<{ name: string; change: (input: FactsInput) => FactsInput; want: 'done' | 'active' | 'stray' }>([
    { name: '条件をすべて満たす', change: input => input, want: 'done' },
    { name: '生きたセッションがある', change: input => ({ ...input, sessions: ok([session('w1', 'idle')]) }), want: 'active' },
    { name: 'default', change: input => ({ ...input, workspaces: [ws('default', 'e', true)] }), want: 'active' },
    { name: '@ が空でない', change: input => ({ ...input, workspaces: [ws('w1', 'a', false)] }), want: 'stray' },
    { name: '届く revision に stray がある', change: input => ({ ...input, content: {} }), want: 'stray' },
    { name: '終わったセッションがある', change: input => ({ ...input, sessions: ok([session('w1', 'completed')]) }), want: 'done' },
    { name: 'セッションを調べられない', change: input => ({ ...input, sessions: { kind: 'unavailable', reason: 'x' } }), want: 'stray' },
    { name: '届く空でない revision が無く、@ が空', change: () => ({ revisions: [rev('e', { empty: true, files: [] })], workspaces: [ws('w1', 'e', true)] }), want: 'done' },
  ])('$name', ({ change, want }) => {
    const input = change(base())
    const name = input.workspaces?.[0]?.name ?? 'w1'
    expect(workspaceVerdict(classify(facts(input)), name)?.status).toBe(want)
  })
})

describe('classify: セッションと workspace の対応', () => {
  test.each<{ name: string; sessions: Session[]; workspace: string; want: string | null }>([
    { name: 'workDir が既定の場所なら default', sessions: [session('s1', 'idle', '/repo')], workspace: 'default', want: 's1' },
    { name: '最後の名前が一致', sessions: [session('w1', 'idle')], workspace: 'w1', want: 'w1' },
    { name: '末尾に / が付いた workDir', sessions: [session('w1', 'idle', '/deck/ws/w1/')], workspace: 'w1', want: 'w1' },
    { name: '一致しない', sessions: [session('other', 'idle')], workspace: 'w1', want: null },
    { name: '生きたものと終わったものなら、生きたもの', sessions: [session('dead', 'completed', '/deck/ws/w1'), session('live', 'idle', '/deck/ws/w1')], workspace: 'w1', want: 'live' },
  ])('$name', ({ sessions, workspace, want }) => {
    const inventory = classify(facts({ workspaces: [ws(workspace, 'e', true)], sessions: ok(sessions) }))
    expect(inventory.workspaces[0]?.session?.name ?? null).toBe(want)
  })
})

describe('classify: 決まり（乱数の Facts）', () => {
  // 種を固定した線形合同法。失敗したら種で再現できる
  const random = (seed: number) => {
    let state = seed
    return (n: number): number => {
      state = (state * 1103515245 + 12345) % 2147483648
      return state % n
    }
  }
  const STATUSES = ['idle', 'running', 'completed', 'error']
  const generate = (seed: number): Facts => {
    const pick = random(seed)
    const names = Array.from({ length: 2 + pick(8) }, (_, index) => `r${index}`)
    const revisions = names.map((name, index) => rev(name, { parents: index === 0 || pick(3) === 0 ? [TRUNK] : [id(names[pick(index)] ?? 'r0')], empty: pick(4) === 0, conflict: pick(6) === 0 }))
    const refs = names.filter(() => pick(3) === 0).map(name => local(`b-${name}`, name))
    const states: Pr['state'][] = ['OPEN', 'MERGED', 'CLOSED']
    const prs: Record<string, Lookup<Pr[]>> = Object.fromEntries(refs.map(ref => [ref.name, ok(pick(2) === 0 ? [] : [pr(1, states[pick(3)] ?? 'OPEN', ref.targets[0]?.slice(0, 2) ?? 'r0')])]))
    const workspaces = [ws('default', names[pick(names.length)] ?? 'r0'), ...names.filter(() => pick(4) === 0).map((name, index) => ws(`w${index}`, name))]
    const sessions = workspaces.filter(() => pick(2) === 0).map(workspace => session(workspace.name, STATUSES[pick(STATUSES.length)] ?? 'idle', workspace.name === 'default' ? '/repo' : `/deck/ws/${workspace.name}`))
    const content: Record<string, ContentCheck> = Object.fromEntries(names.filter(() => pick(2) === 0).map(name => [name, SAME]))
    return facts({ revisions, refs, workspaces, sessions: ok(sessions), prs, content })
  }

  test.each(Array.from({ length: 200 }, (_, seed) => ({ seed })))('種 $seed', ({ seed }) => {
    const input = generate(seed)
    const inventory = classify(input)
    const KINDS: ('revisions' | 'bookmarks' | 'workspaces')[] = ['revisions', 'bookmarks', 'workspaces']
    const STATES: ('done' | 'active' | 'otherRemote' | 'stray')[] = ['done', 'active', 'otherRemote', 'stray']
    for (const kind of KINDS) {
      const entries = inventory[kind]
      for (const status of STATES) {
        expect(inventory.summary[kind][status]).toBe(entries.filter(entry => entry.verdict.status === (status === 'otherRemote' ? 'other-remote' : status)).length)
      }
    }
    const listed = inventory.revisions.map(entry => entry.commitId)
    expect(new Set(listed).size).toBe(listed.length)
    expect(listed.length).toBe(input.revisions.filter(revision => !revision.empty).length)
    // 生きた workspace と default から届く revision は、done にも stray にもならない
    const guarded = new Set(inventory.workspaces.filter(entry => entry.isDefault || (entry.session !== null && entry.session.state !== 'ended')).map(entry => entry.name))
    for (const entry of inventory.revisions) {
      if (entry.reachedFrom.some(name => guarded.has(name))) expect(entry.verdict.status).toBe('active')
    }
  })
})

test.each<{ remotes: string; want: string | null }>([
  { remotes: 'origin git@github.com:pomesaka/dotclaude.git\nprivate git@github.com:x/y.git', want: 'pomesaka/dotclaude' },
  { remotes: 'origin https://github.com/o/r.git', want: 'o/r' },
  { remotes: 'origin https://github.com/o/r', want: 'o/r' },
  { remotes: 'origin git@gitlab.com:o/r.git', want: null },
  { remotes: 'upstream git@github.com:o/r.git', want: null },
])('githubRepo: $remotes', ({ remotes, want }) => {
  expect(githubRepo(remotes)).toBe(want)
})

test.each<{ path: string; want: string }>([
  { path: 'a.txt', want: 'root:"a.txt"' },
  { path: 'app/(app)/x y.tsx', want: 'root:"app/(app)/x y.tsx"' },
  { path: 'q"\\.txt', want: 'root:"q\\"\\\\.txt"' },
])('filesetOf: $path', ({ path, want }) => {
  expect(filesetOf(path)).toBe(want)
})
