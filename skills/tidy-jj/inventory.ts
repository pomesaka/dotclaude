// 1 つの jj リポジトリの revision、bookmark、workspace を棚卸しし、済み（done）、進行中（active）、迷子（stray）に分けて JSON で出す。
// 片付けの判断と操作は SKILL.md の側で行い、このスクリプトは読むだけにする。
//
//   bun inventory.ts [<リポジトリか workspace のパス>]
//
// 終了コード: 0 出せた、1 jj が読めない、2 引数の誤り
//
// WHY --ignore-working-copy: jj は読み取りのコマンドでも作業コピーを取り込む。ほかのセッションが使っている workspace の @ を
//   このスクリプトが書き換えないようにする。そのぶん、まだ取り込まれていない作業コピーの編集は見えない（SKILL.md で補う）
// WHY 分類は jj と PR の状態の写し: 新しく保存するものは無い。毎回、jj、gh、claude-deck から導き直す
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

// ---- 集めた事実 ----

export type RevisionFact = {
  commitId: string
  changeId: string
  parents: string[]
  title: string
  authoredAt: string
  empty: boolean
  conflict: boolean
  divergent: boolean
  bookmarks: string[]
  // この revision が変えたファイル。rename は元と先の両方
  files: string[]
}
// jj bookmark list --all-remotes の 1 行。remote が null ならローカルの bookmark
export type RefFact = { name: string; remote: string | null; present: boolean; tracked: boolean; conflict: boolean; targets: string[] }
export type WorkspaceFact = { name: string; commitId: string; empty: boolean }
export type Session = { id: string; name: string; alias: string | null; status: string; workDir: string; repoPath: string }
export type PrState = 'OPEN' | 'MERGED' | 'CLOSED'
export type Pr = { number: number; state: PrState; url: string; headRefOid: string; baseRefName: string }
export type Lookup<T> = { kind: 'ok'; value: T } | { kind: 'unavailable'; reason: string }
// revision の結果の中身が、変えたファイルについて trunk と同じか
export type ContentCheck = { kind: 'same' } | { kind: 'differs'; files: string[] } | { kind: 'not-checked'; reason: string }

export type Facts = {
  trunk: { bookmarkNames: string[] }
  defaultRoot: string
  // mutable() ~ ::trunk() のすべて（空のものも含む）
  revisions: RevisionFact[]
  // ::trunk() にあるローカルの bookmark の名前
  inTrunkBookmarks: string[]
  refs: RefFact[]
  workspaces: WorkspaceFact[]
  sessions: Lookup<Session[]>
  prs: Map<string, Lookup<Pr[]>>
  content: Map<string, ContentCheck>
  // trunk のリモートとは別のリモート（main@private など）の bookmark の上にあるか、そこへ push 済みの revision
  otherRemotes: Map<string, OtherRemoteFact[]>
}
// pushed は、そのリモートの bookmark の祖先（同じ中身がもうそのリモートにある）か
export type OtherRemoteFact = { remote: string; pushed: boolean }

// ---- 分類 ----

export type DoneReason =
  | { by: 'in-trunk' }
  | { by: 'pr-merged'; bookmark: string; pr: number }
  | { by: 'content-in-trunk' }
  | { by: 'only-done-work'; revisions: number }
export type ActiveReason =
  | { by: 'pr-open'; bookmark: string; pr: number }
  | { by: 'live-session'; workspace: string; session: string; status: string }
  | { by: 'session-status-unknown'; workspace: string; session: string; status: string }
  | { by: 'default-workspace' }
export type StrayNote =
  | { by: 'conflict' }
  | { by: 'divergent' }
  | { by: 'content-differs'; files: string[]; total: number }
  | { by: 'content-not-checked'; reason: string }
  | { by: 'pr-merged-but-moved'; bookmark: string; pr: number; prHead: string; local: string[] }
  | { by: 'pr-merged-into-other-base'; bookmark: string; pr: number; base: string }
  | { by: 'pr-closed'; bookmark: string; pr: number }
  | { by: 'no-pr'; bookmark: string }
  | { by: 'pr-unknown'; bookmark: string; reason: string }
  | { by: 'remote-gone'; remote: string }
  | { by: 'bookmark-conflict' }
  | { by: 'ended-session'; workspace: string; session: string; status: string }
  | { by: 'working-copy-not-empty' }
  | { by: 'unfinished-work'; revisions: string[] }
  | { by: 'sessions-unknown'; reason: string }
// other-remote: trunk と別のリモートの履歴の上の作業。公開のリポジトリへ押し出さないよう、push と PR の案にしない
export type Verdict =
  | { status: 'done'; reasons: DoneReason[] }
  | { status: 'active'; reasons: ActiveReason[] }
  | { status: 'other-remote'; remotes: OtherRemoteFact[]; notes: StrayNote[] }
  | { status: 'stray'; notes: StrayNote[] }

export type RemoteState = 'synced' | 'differs' | 'gone' | 'untracked'
export type RevisionEntry = {
  changeId: string
  commitId: string
  title: string
  authoredAt: string
  bookmarks: string[]
  // @ がこの revision の workspace
  workingCopyOf: string[]
  // @ から祖先をたどってこの revision に届く workspace（@ 自身を含む）
  reachedFrom: string[]
  conflict: boolean
  divergent: boolean
  verdict: Verdict
}
export type EmptyRevisionEntry = { changeId: string; commitId: string; title: string; bookmarks: string[]; hasChildren: boolean; isMerge: boolean }
export type BookmarkEntry = {
  name: string
  targets: string[]
  inTrunk: boolean
  remotes: { remote: string; state: RemoteState }[]
  // gh が使えなければ null。PR が 0 件なら []
  prs: Pr[] | null
  verdict: Verdict
}
export type WorkspaceEntry = {
  name: string
  isDefault: boolean
  commitId: string
  empty: boolean
  session: { id: string; name: string; alias: string | null; status: string; state: SessionState } | null
  verdict: Verdict
}
type Counts = { done: number; active: number; otherRemote: number; stray: number }
export type Inventory = {
  summary: { revisions: Counts; bookmarks: Counts; workspaces: Counts; emptyRevisions: number }
  sessions: string | null
  revisions: RevisionEntry[]
  emptyRevisions: EmptyRevisionEntry[]
  bookmarks: BookmarkEntry[]
  workspaces: WorkspaceEntry[]
}

// claude-deck の IsLive と同じ集合と、終わった状態（claude-deck の internal/session/session.go）
const LIVE = new Set(['running', 'waiting_approval', 'waiting_answer', 'idle', 'subagent_running', 'waiting_action'])
const ENDED = new Set(['completed', 'error'])
// WHY 知らない status を終わった扱いにしない: claude-deck に生きた status が足されたとき、生きたセッションの workspace を
//   片付けの候補に出さないため。知らないものは進行中として止める
export type SessionState = 'live' | 'ended' | 'unknown'
export const sessionState = (status: string): SessionState => (LIVE.has(status) ? 'live' : ENDED.has(status) ? 'ended' : 'unknown')

const sessionParts = (workspace: string, session: Session | undefined): { active: ActiveReason[]; notes: StrayNote[] } => {
  if (session === undefined) return { active: [], notes: [] }
  const about = { workspace, session: session.name, status: session.status }
  switch (sessionState(session.status)) {
    case 'live':
      return { active: [{ by: 'live-session', ...about }], notes: [] }
    case 'unknown':
      return { active: [{ by: 'session-status-unknown', ...about }], notes: [] }
    case 'ended':
      return { active: [], notes: [{ by: 'ended-session', ...about }] }
  }
}
// trunk() の指す名前が取れなくても、この名前は片付けの対象にしない
const TRUNK_NAMES = ['main', 'master', 'trunk']
const short = (id: string): string => id.slice(0, 12)

// start から parents をたどり、revisions の中にある祖先（start を含む）を返す
export const ancestorsWithin = (start: string, byId: Map<string, RevisionFact>): Set<string> => {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length > 0) {
    const id = stack.pop()
    if (id === undefined || seen.has(id)) continue
    const revision = byId.get(id)
    if (revision === undefined) continue
    seen.add(id)
    stack.push(...revision.parents)
  }
  return seen
}

// claude-deck のセッションを workspace に当てる。work_dir が既定の workspace の場所なら default、
// そうでなければ work_dir の最後の名前（claude-deck は workspace をセッションの名前で作る）
export const sessionsByWorkspace = (workspaces: WorkspaceFact[], sessions: Session[], defaultRoot: string): Map<string, Session> => {
  const names = new Set(workspaces.map(workspace => workspace.name))
  const found = new Map<string, Session>()
  for (const session of sessions) {
    const name = resolve(session.workDir) === resolve(defaultRoot) ? 'default' : basename(session.workDir)
    if (!names.has(name)) continue
    // 同じ workspace に 2 つ当たったら、生きているほうを残す
    const current = found.get(name)
    if (current === undefined || (sessionState(current.status) === 'ended' && sessionState(session.status) !== 'ended')) found.set(name, session)
  }
  return found
}

// WHY other-remote を done より先に置く: 済みの案（abandon）でも、別のリモートの履歴の上の作業は「残す」「捨てる」の確かめで扱う
const verdictOf = (active: ActiveReason[], done: DoneReason[], notes: StrayNote[], others: OtherRemoteFact[] = []): Verdict => {
  if (active.length > 0) return { status: 'active', reasons: active }
  if (others.length > 0) return { status: 'other-remote', remotes: others, notes }
  if (done.length > 0) return { status: 'done', reasons: done }
  return { status: 'stray', notes }
}

type PrReading = { open: ActiveReason[]; merged: DoneReason[]; notes: StrayNote[] }

// 1 つの bookmark の PR を読む。MERGED は、trunk へのマージで、PR の head がローカルの bookmark と同じときだけ済みとみなす
// WHY head を比べる: マージの後にローカルで足した作業を、済みと取り違えて捨てないため
// WHY base を比べる: 積んだ PR の下のブランチへのマージは、中身がまだ trunk に無い
export const readPrs = (bookmark: string, local: RefFact, lookup: Lookup<Pr[]> | undefined, trunkNames: Set<string>): PrReading => {
  const reading: PrReading = { open: [], merged: [], notes: [] }
  if (lookup === undefined || lookup.kind === 'unavailable') {
    reading.notes.push({ by: 'pr-unknown', bookmark, reason: lookup?.reason ?? 'PR を調べていない' })
    return reading
  }
  if (lookup.value.length === 0) reading.notes.push({ by: 'no-pr', bookmark })
  for (const pr of lookup.value) {
    switch (pr.state) {
      case 'OPEN':
        reading.open.push({ by: 'pr-open', bookmark, pr: pr.number })
        break
      case 'CLOSED':
        reading.notes.push({ by: 'pr-closed', bookmark, pr: pr.number })
        break
      case 'MERGED':
        if (!trunkNames.has(pr.baseRefName)) reading.notes.push({ by: 'pr-merged-into-other-base', bookmark, pr: pr.number, base: pr.baseRefName })
        else if (!local.conflict && local.targets.length === 1 && local.targets[0] === pr.headRefOid) reading.merged.push({ by: 'pr-merged', bookmark, pr: pr.number })
        else reading.notes.push({ by: 'pr-merged-but-moved', bookmark, pr: pr.number, prHead: short(pr.headRefOid), local: local.targets.map(short) })
        break
    }
  }
  return reading
}

export const remoteStates = (local: RefFact, refs: RefFact[]): { remote: string; state: RemoteState }[] =>
  refs
    .filter(ref => ref.name === local.name && ref.remote !== null && ref.remote !== 'git')
    .map(ref => {
      const remote = ref.remote ?? ''
      if (!ref.tracked) return { remote, state: 'untracked' }
      if (!ref.present) return { remote, state: 'gone' }
      const same = ref.targets.length === local.targets.length && ref.targets.every(target => local.targets.includes(target))
      return { remote, state: same ? 'synced' : 'differs' }
    })

const contentNotes = (check: ContentCheck | undefined): { done: DoneReason[]; notes: StrayNote[] } => {
  if (check === undefined) return { done: [], notes: [{ by: 'content-not-checked', reason: '比べていない' }] }
  switch (check.kind) {
    case 'same':
      return { done: [{ by: 'content-in-trunk' }], notes: [] }
    case 'differs':
      return { done: [], notes: [{ by: 'content-differs', files: check.files.slice(0, 10), total: check.files.length }] }
    case 'not-checked':
      return { done: [], notes: [{ by: 'content-not-checked', reason: check.reason }] }
  }
}

const count = (verdicts: Verdict[]): Counts => ({
  done: verdicts.filter(verdict => verdict.status === 'done').length,
  active: verdicts.filter(verdict => verdict.status === 'active').length,
  otherRemote: verdicts.filter(verdict => verdict.status === 'other-remote').length,
  stray: verdicts.filter(verdict => verdict.status === 'stray').length,
})

export const classify = (facts: Facts): Inventory => {
  const byId = new Map(facts.revisions.map(revision => [revision.commitId, revision]))
  const sessions = facts.sessions.kind === 'ok' ? sessionsByWorkspace(facts.workspaces, facts.sessions.value, facts.defaultRoot) : new Map<string, Session>()

  // workspace ごとに、@ から届く revision
  const reach = new Map(facts.workspaces.map(workspace => [workspace.name, ancestorsWithin(workspace.commitId, byId)]))
  const reachedFrom = (commitId: string): string[] => facts.workspaces.filter(workspace => reach.get(workspace.name)?.has(commitId)).map(workspace => workspace.name)

  // bookmark ごとの PR の読み
  const trunkNames = new Set([...facts.trunk.bookmarkNames, ...TRUNK_NAMES])
  const locals = facts.refs.filter(ref => ref.remote === null && !trunkNames.has(ref.name))
  const prReadings = new Map(locals.map(local => [local.name, readPrs(local.name, local, facts.prs.get(local.name), trunkNames)]))
  // revision ごとに、それを祖先に含む bookmark
  const coveredBy = new Map<string, string[]>()
  for (const local of locals) {
    for (const target of local.targets) {
      for (const id of ancestorsWithin(target, byId)) coveredBy.set(id, [...new Set([...(coveredBy.get(id) ?? []), local.name])])
    }
  }

  const sessionReasons = (commitId: string): { active: ActiveReason[]; notes: StrayNote[] } => {
    const active: ActiveReason[] = []
    const notes: StrayNote[] = []
    for (const workspace of reachedFrom(commitId)) {
      if (workspace === 'default') active.push({ by: 'default-workspace' })
      const parts = sessionParts(workspace, sessions.get(workspace))
      active.push(...parts.active)
      notes.push(...parts.notes)
    }
    return { active, notes }
  }

  const revisionVerdicts = new Map<string, Verdict>()
  const revisions: RevisionEntry[] = []
  for (const revision of facts.revisions) {
    if (revision.empty) continue
    const fromSessions = sessionReasons(revision.commitId)
    const active = [...fromSessions.active]
    const done: DoneReason[] = []
    const notes: StrayNote[] = [...fromSessions.notes]
    for (const bookmark of coveredBy.get(revision.commitId) ?? []) {
      const reading = prReadings.get(bookmark)
      if (reading === undefined) continue
      active.push(...reading.open)
      done.push(...reading.merged)
      notes.push(...reading.notes)
    }
    if (revision.conflict) notes.push({ by: 'conflict' })
    // WHY divergent は中身で済みにしない: どちらの版を比べたかが確かでない
    else if (revision.divergent) notes.push({ by: 'divergent' })
    else {
      const content = contentNotes(facts.content.get(revision.commitId))
      done.push(...content.done)
      notes.push(...content.notes)
    }
    // WHY セッションを読めなければ済みにしない: 生きたセッションの @ の祖先を abandon の案に載せないため
    if (facts.sessions.kind === 'unavailable') {
      notes.push({ by: 'sessions-unknown', reason: facts.sessions.reason })
      done.length = 0
    }
    const verdict = verdictOf(active, done, notes, facts.otherRemotes.get(revision.commitId) ?? [])
    revisionVerdicts.set(revision.commitId, verdict)
    revisions.push({
      changeId: short(revision.changeId),
      commitId: short(revision.commitId),
      title: revision.title,
      authoredAt: revision.authoredAt,
      bookmarks: revision.bookmarks,
      workingCopyOf: facts.workspaces.filter(workspace => workspace.commitId === revision.commitId).map(workspace => workspace.name),
      reachedFrom: reachedFrom(revision.commitId),
      conflict: revision.conflict,
      divergent: revision.divergent,
      verdict,
    })
  }

  const workingCopies = new Set(facts.workspaces.map(workspace => workspace.commitId))
  const parentsInSet = new Set(facts.revisions.flatMap(revision => revision.parents))
  const emptyRevisions: EmptyRevisionEntry[] = facts.revisions
    .filter(revision => revision.empty && !workingCopies.has(revision.commitId))
    .map(revision => ({
      changeId: short(revision.changeId),
      commitId: short(revision.commitId),
      title: revision.title,
      bookmarks: revision.bookmarks,
      hasChildren: parentsInSet.has(revision.commitId),
      isMerge: revision.parents.length > 1,
    }))

  const inTrunk = new Set(facts.inTrunkBookmarks)
  const bookmarks: BookmarkEntry[] = locals.map(local => {
    const reading = prReadings.get(local.name) ?? { open: [], merged: [], notes: [] }
    const remotes = remoteStates(local, facts.refs)
    const active: ActiveReason[] = [...reading.open]
    const done: DoneReason[] = [...reading.merged]
    const notes: StrayNote[] = [...reading.notes]
    if (inTrunk.has(local.name)) done.push({ by: 'in-trunk' })
    if (local.conflict) notes.push({ by: 'bookmark-conflict' })
    for (const remote of remotes) if (remote.state === 'gone') notes.push({ by: 'remote-gone', remote: remote.remote })
    // 指す revision の分類を引き継ぐ。済みは、指す先がすべて中身で trunk に入っているときだけ
    const targetVerdicts = local.targets.map(target => revisionVerdicts.get(target))
    for (const verdict of targetVerdicts) {
      if (verdict?.status === 'active') active.push(...verdict.reasons.filter(reason => reason.by !== 'pr-open'))
    }
    const others = targetVerdicts.flatMap(verdict => (verdict?.status === 'other-remote' ? verdict.remotes : []))
    const contentDone =!local.conflict && targetVerdicts.length > 0 && targetVerdicts.every(verdict => verdict?.status === 'done' && verdict.reasons.some(reason => reason.by === 'content-in-trunk'))
    if (contentDone) done.push({ by: 'content-in-trunk' })
    const lookup = facts.prs.get(local.name)
    return { name: local.name, targets: local.targets.map(short), inTrunk: inTrunk.has(local.name), remotes, prs: lookup?.kind === 'ok' ? lookup.value : null, verdict: verdictOf(active, done, notes, others) }
  })

  const workspaces: WorkspaceEntry[] = facts.workspaces.map(workspace => {
    const session = sessions.get(workspace.name)
    const isDefault = workspace.name === 'default'
    const active: ActiveReason[] = []
    const done: DoneReason[] = []
    const notes: StrayNote[] = []
    const parts = sessionParts(workspace.name, session)
    active.push(...parts.active)
    notes.push(...parts.notes)
    if (isDefault) active.push({ by: 'default-workspace' })
    const work = [...(reach.get(workspace.name) ?? [])].filter(id => byId.get(id)?.empty === false)
    const unfinished = work.filter(id => revisionVerdicts.get(id)?.status !== 'done')
    if (!workspace.empty) notes.push({ by: 'working-copy-not-empty' })
    if (unfinished.length > 0) notes.push({ by: 'unfinished-work', revisions: unfinished.map(id => short(byId.get(id)?.changeId ?? id)) })
    if (facts.sessions.kind === 'unavailable') notes.push({ by: 'sessions-unknown', reason: facts.sessions.reason })
    else if (workspace.empty && unfinished.length === 0) done.push({ by: 'only-done-work', revisions: work.length })
    return {
      name: workspace.name,
      isDefault,
      commitId: short(workspace.commitId),
      empty: workspace.empty,
      session: session === undefined ? null : { id: session.id, name: session.name, alias: session.alias, status: session.status, state: sessionState(session.status) },
      verdict: verdictOf(active, done, notes),
    }
  })

  return {
    summary: {
      revisions: count(revisions.map(entry => entry.verdict)),
      bookmarks: count(bookmarks.map(entry => entry.verdict)),
      workspaces: count(workspaces.map(entry => entry.verdict)),
      emptyRevisions: emptyRevisions.length,
    },
    sessions: facts.sessions.kind === 'ok' ? null : facts.sessions.reason,
    revisions,
    emptyRevisions,
    bookmarks,
    workspaces,
  }
}

// ---- 外から集める ----

export type Ran = { code: number; stdout: string; stderr: string }
export type Runner = (argv: string[], timeoutMs: number, cwd?: string) => Promise<Ran>

export const spawnRunner: Runner = async (argv, timeoutMs, cwd) => {
  try {
    const child = Bun.spawn(argv, { cwd, stdout: 'pipe', stderr: 'pipe', timeout: timeoutMs })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code: child.signalCode === null ? code : 124, stdout, stderr: child.signalCode === null ? stderr : `${stderr}\n${timeoutMs}ms で打ち切った` }
  } catch (error) {
    // コマンドが無い（ENOENT）とき
    return { code: 127, stdout: '', stderr: String(error) }
  }
}

const JJ_TIMEOUT = 30_000
const GH_TIMEOUT = 20_000
const GH_PARALLEL = 4
const JJ_PARALLEL = 8

export class CommandError extends Error {}

const jjArgs = (repo: string, args: string[]): string[] => ['jj', '-R', repo, '--ignore-working-copy', '--color=never', '--no-pager', ...args]

const runJj = async (run: Runner, repo: string, args: string[]): Promise<string> => {
  const ran = await run(jjArgs(repo, args), JJ_TIMEOUT)
  if (ran.code !== 0) throw new CommandError(`jj ${args.join(' ')} が ${ran.code} で落ちた: ${ran.stderr.trim()}`)
  return ran.stdout
}

const bool = (expr: string): string => `if(${expr}, "true", "false")`
const list = (expr: string): string => `"[" ++ ${expr}.join(",") ++ "]"`
const fields = (pairs: [string, string][]): string => `"{" ++ ${pairs.map(([key, expr], index) => `"${index === 0 ? '' : ','}\\"${key}\\":" ++ ${expr}`).join(' ++ ')} ++ "}\\n"`

const REVISION_TEMPLATE = fields([
  ['commitId', 'stringify(commit_id).escape_json()'],
  ['changeId', 'stringify(change_id).escape_json()'],
  ['parents', list('parents.map(|p| stringify(p.commit_id()).escape_json())')],
  ['title', 'description.first_line().escape_json()'],
  ['authoredAt', 'author.timestamp().format("%Y-%m-%dT%H:%M:%S%:z").escape_json()'],
  ['empty', bool('empty')],
  ['conflict', bool('conflict')],
  ['divergent', bool('divergent')],
  ['bookmarks', list('local_bookmarks.map(|b| stringify(b.name()).escape_json())')],
  ['files', list('diff.files().map(|e| stringify(e.source().path()).escape_json() ++ "," ++ stringify(e.path()).escape_json())')],
])
const REF_TEMPLATE = fields([
  ['name', 'stringify(name).escape_json()'],
  ['remote', 'if(remote, stringify(remote).escape_json(), "null")'],
  ['present', bool('present')],
  ['tracked', bool('tracked')],
  ['conflict', bool('conflict')],
  ['targets', list('added_targets.map(|c| stringify(c.commit_id()).escape_json())')],
])
const WORKSPACE_TEMPLATE = fields([
  ['name', 'stringify(name).escape_json()'],
  ['commitId', 'stringify(target.commit_id()).escape_json()'],
  ['empty', bool('target.empty()')],
])

// ---- 外の出力を型にする（境界の検証） ----

type Json = unknown
const isRecord = (value: Json): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const field = (record: Record<string, Json>, key: string): Json => record[key]
const text = (record: Record<string, Json>, key: string): string => {
  const value = field(record, key)
  if (typeof value !== 'string') throw new CommandError(`${key} が文字列でない: ${JSON.stringify(record)}`)
  return value
}
const flag = (record: Record<string, Json>, key: string): boolean => {
  const value = field(record, key)
  if (typeof value !== 'boolean') throw new CommandError(`${key} が真偽値でない: ${JSON.stringify(record)}`)
  return value
}
const texts = (record: Record<string, Json>, key: string): string[] => {
  const value = field(record, key)
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new CommandError(`${key} が文字列の配列でない: ${JSON.stringify(record)}`)
  return value.filter(item => typeof item === 'string')
}
const records = (output: string): Record<string, Json>[] =>
  output
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => {
      const parsed: Json = JSON.parse(line)
      if (!isRecord(parsed)) throw new CommandError(`JSON の行がオブジェクトでない: ${line}`)
      return parsed
    })

export const parseRevisions = (output: string): RevisionFact[] =>
  records(output).map(record => ({
    commitId: text(record, 'commitId'),
    changeId: text(record, 'changeId'),
    parents: texts(record, 'parents'),
    title: text(record, 'title'),
    authoredAt: text(record, 'authoredAt'),
    empty: flag(record, 'empty'),
    conflict: flag(record, 'conflict'),
    divergent: flag(record, 'divergent'),
    bookmarks: texts(record, 'bookmarks'),
    files: [...new Set(texts(record, 'files'))],
  }))

export const parseRefs = (output: string): RefFact[] =>
  records(output).map(record => {
    const remote = field(record, 'remote')
    return {
      name: text(record, 'name'),
      remote: typeof remote === 'string' ? remote : null,
      present: flag(record, 'present'),
      tracked: flag(record, 'tracked'),
      conflict: flag(record, 'conflict'),
      targets: texts(record, 'targets'),
    }
  })

export const parseWorkspaces = (output: string): WorkspaceFact[] => records(output).map(record => ({ name: text(record, 'name'), commitId: text(record, 'commitId'), empty: flag(record, 'empty') }))

export const parseSessions = (output: string): Session[] => {
  const parsed: Json = JSON.parse(output)
  if (!Array.isArray(parsed)) throw new CommandError('claude-deck list の出力が配列でない')
  return parsed.map(record => {
    if (!isRecord(record)) throw new CommandError(`claude-deck list の行がオブジェクトでない: ${JSON.stringify(record)}`)
    const alias = field(record, 'alias')
    return { id: text(record, 'id'), name: text(record, 'name'), alias: typeof alias === 'string' ? alias : null, status: text(record, 'status'), workDir: text(record, 'work_dir'), repoPath: text(record, 'repo_path') }
  })
}

const PR_STATES: PrState[] = ['OPEN', 'MERGED', 'CLOSED']
const prState = (value: string): PrState | null => PR_STATES.find(state => state === value) ?? null

export const parsePrs = (output: string): Pr[] => {
  const parsed: Json = JSON.parse(output)
  if (!Array.isArray(parsed)) throw new CommandError('gh pr list の出力が配列でない')
  // WHY 形の違う行で失敗にする: 行を黙って落とすと、OPEN の PR の守りが消えたまま正しそうな分類になる
  return parsed.map(record => {
    if (!isRecord(record)) throw new CommandError(`gh pr list の行がオブジェクトでない: ${JSON.stringify(record)}`)
    const state = prState(text(record, 'state'))
    const number = field(record, 'number')
    if (state === null || typeof number !== 'number') throw new CommandError(`gh pr list の行の形が違う: ${JSON.stringify(record)}`)
    return { number, state, url: text(record, 'url'), headRefOid: text(record, 'headRefOid'), baseRefName: text(record, 'baseRefName') }
  })
}

// git のリモートの URL から GitHub の owner/repo を取る
export const githubRepo = (remotes: string): string | null => {
  for (const line of remotes.split('\n')) {
    const [name, url] = line.trim().split(/\s+/)
    if (name !== 'origin' || url === undefined) continue
    const match = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)
    return match?.[1] ?? null
  }
  return null
}

// jj のパスの式で、1 つのファイルをそのまま指す
export const filesetOf = (path: string): string => `root:"${path.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

// シンボリックリンクを解いた場所。claude-deck の work_dir と jj の workspace root の書き方の違いで、対応が外れないようにする
const canonical = (path: string): string => (existsSync(path) ? realpathSync(path) : resolve(path))

// workspace の .jj/repo は、既定の workspace ならディレクトリ、ほかの workspace なら既定の .jj/repo を指すファイル
export const defaultRootOf = (workspaceRoot: string): string => {
  const repo = resolve(workspaceRoot, '.jj', 'repo')
  if (statSync(repo).isDirectory()) return workspaceRoot
  return dirname(dirname(resolve(workspaceRoot, '.jj', readFileSync(repo, 'utf8').trim())))
}

// 同時に走らせる数を limit までにして、items の順に結果を返す
// WHY 上限: bookmark や revision が多いリポジトリで、GitHub の secondary rate limit とプロセスの数に当たらないため
export const pooled = async <T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const results: R[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      const item = items[index]
      if (item !== undefined) results[index] = await work(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

const contentCheck = async (run: Runner, repo: string, root: string, revision: RevisionFact): Promise<ContentCheck> => {
  if (revision.conflict) return { kind: 'not-checked', reason: 'conflict がある' }
  if (revision.files.length === 0) return { kind: 'not-checked', reason: '変えたファイルが無い' }
  const ran = await run(jjArgs(repo, ['diff', '--name-only', '--from', revision.commitId, '--to', 'trunk()', '--', ...revision.files.map(filesetOf)]), JJ_TIMEOUT, root)
  if (ran.code !== 0) return { kind: 'not-checked', reason: ran.stderr.trim() }
  const differs = ran.stdout.split('\n').filter(line => line !== '')
  return differs.length === 0 ? { kind: 'same' } : { kind: 'differs', files: differs }
}

export type Tools = { claudeDeck: string; gh: string }
const DEFAULT_TOOLS: Tools = { claudeDeck: `${process.env.HOME ?? ''}/.local/bin/claude-deck`, gh: 'gh' }

const sessionsOf = async (run: Runner, tool: string, defaultRoot: string): Promise<Lookup<Session[]>> => {
  const ran = await run([tool, 'list', '--repo', basename(defaultRoot)], JJ_TIMEOUT)
  if (ran.code !== 0) return { kind: 'unavailable', reason: `claude-deck list が ${ran.code} で落ちた: ${ran.stderr.trim()}` }
  try {
    // --repo は名前を含むかで選ぶので、repo_path がこのリポジトリのものだけに絞る
    const sessions = parseSessions(ran.stdout).map(session => ({ ...session, workDir: canonical(session.workDir), repoPath: canonical(session.repoPath) }))
    return { kind: 'ok', value: sessions.filter(session => session.repoPath === defaultRoot) }
  } catch (error) {
    return { kind: 'unavailable', reason: String(error) }
  }
}

const prsOf = async (run: Runner, tool: string, github: string | null, names: string[]): Promise<Map<string, Lookup<Pr[]>>> => {
  if (github === null) return new Map(names.map(name => [name, { kind: 'unavailable', reason: 'origin が GitHub のリポジトリでない' }]))
  const lookups = await pooled(
    names,
    GH_PARALLEL,
    async (name): Promise<[string, Lookup<Pr[]>]> => {
      const ran = await run([tool, 'pr', 'list', '--repo', github, '--state', 'all', '--head', name, '--limit', '20', '--json', 'number,state,url,headRefOid,baseRefName'], GH_TIMEOUT)
      if (ran.code !== 0) return [name, { kind: 'unavailable', reason: `gh pr list が ${ran.code} で落ちた: ${ran.stderr.trim()}` }]
      try {
        return [name, { kind: 'ok', value: parsePrs(ran.stdout) }]
      } catch (error) {
        return [name, { kind: 'unavailable', reason: String(error) }]
      }
    },
  )
  return new Map(lookups)
}

export const collect = async (repo: string, run: Runner, tools: Tools = DEFAULT_TOOLS): Promise<Facts> => {
  const workspaceRoot = (await runJj(run, repo, ['workspace', 'root'])).trim()
  const defaultRoot = canonical(defaultRootOf(workspaceRoot))
  const [revisionsOut, refsOut, workspacesOut, trunkOut, inTrunkOut, remotesOut] = await Promise.all([
    runJj(run, repo, ['log', '--no-graph', '-r', 'mutable() ~ ::trunk()', '-T', REVISION_TEMPLATE]),
    runJj(run, repo, ['bookmark', 'list', '--all-remotes', '-T', REF_TEMPLATE]),
    runJj(run, repo, ['workspace', 'list', '-T', WORKSPACE_TEMPLATE]),
    runJj(run, repo, ['log', '--no-graph', '-r', 'trunk()', '-T', 'remote_bookmarks.map(|b| b.name() ++ "\\t" ++ b.remote()).join("\\n")']),
    runJj(run, repo, ['log', '--no-graph', '-r', '::trunk() & bookmarks()', '-T', 'local_bookmarks.map(|b| b.name()).join("\\n") ++ "\\n"']),
    runJj(run, repo, ['git', 'remote', 'list']),
  ])
  const trunkRefs = trunkOut
    .split('\n')
    .filter(line => line !== '')
    .map(line => line.split('\t'))
  const trunkNames = trunkRefs.map(([name]) => name ?? '')
  const others = otherRemotesOf(
    trunkRefs.map(([, remote]) => remote ?? ''),
    remoteNames(remotesOut),
  )
  const revisions = parseRevisions(revisionsOut)
  const refs = parseRefs(refsOut)
  const trunkSet = new Set([...trunkNames, ...TRUNK_NAMES])
  const localNames = refs.filter(ref => ref.remote === null && !trunkSet.has(ref.name)).map(ref => ref.name)
  const [contents, sessions, prs, onOthers] = await Promise.all([
    pooled(revisions.filter(revision => !revision.empty), JJ_PARALLEL, async (revision): Promise<[string, ContentCheck]> => [revision.commitId, await contentCheck(run, repo, workspaceRoot, revision)]),
    sessionsOf(run, tools.claudeDeck, defaultRoot),
    prsOf(run, tools.gh, githubRepo(remotesOut), localNames),
    Promise.all(others.map(remote => otherRemoteFacts(run, repo, remote))),
  ])
  const otherRemotes = new Map<string, OtherRemoteFact[]>()
  for (const facts of onOthers) for (const [commitId, fact] of facts) otherRemotes.set(commitId, [...(otherRemotes.get(commitId) ?? []), fact])
  return {
    trunk: { bookmarkNames: [...new Set(trunkNames)] },
    defaultRoot,
    revisions,
    inTrunkBookmarks: inTrunkOut.split('\n').filter(line => line !== ''),
    refs,
    workspaces: parseWorkspaces(workspacesOut),
    sessions,
    prs,
    content: new Map(contents),
    otherRemotes,
  }
}

// git のリモートの名前の一覧（jj git remote list の 1 列目）
export const remoteNames = (remotes: string): string[] =>
  remotes
    .split('\n')
    .map(line => line.trim().split(/\s+/)[0] ?? '')
    .filter(name => name !== '')

// trunk() の bookmark が載っているリモートとは別のリモート。trunk にリモートが無ければ、比べる基準が無いので空
export const otherRemotesOf = (trunkRemotes: string[], remotes: string[]): string[] => {
  const trunk = new Set(trunkRemotes.filter(remote => remote !== '' && remote !== 'git'))
  if (trunk.size === 0) return []
  return remotes.filter(remote => remote !== 'git' && !trunk.has(remote))
}

const revsetString = (value: string): string => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

// そのリモートの bookmark の上に積んだか、そのリモートへ push 済みの revision
const otherRemoteFacts = async (run: Runner, repo: string, remote: string): Promise<[string, OtherRemoteFact][]> => {
  const heads = `remote_bookmarks(remote=exact:${revsetString(remote)})`
  const ids = async (revset: string): Promise<Set<string>> =>
    new Set((await runJj(run, repo, ['log', '--no-graph', '-r', `(mutable() ~ ::trunk()) & (${revset})`, '-T', 'commit_id ++ "\\n"'])).split('\n').filter(line => line !== ''))
  const [above, pushed] = await Promise.all([ids(`${heads}::`), ids(`::${heads}`)])
  return [...new Set([...above, ...pushed])].map(commitId => [commitId, { remote, pushed: pushed.has(commitId) }])
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length > 1 || args.some(arg => arg.startsWith('-'))) {
    console.error('使い方: bun inventory.ts [<リポジトリか workspace のパス>]')
    process.exit(2)
  }
  try {
    const facts = await collect(resolve(args[0] ?? '.'), spawnRunner)
    console.log(JSON.stringify(classify(facts), null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error('jj のリポジトリか workspace のパスを渡す。jj の出力の形が変わったなら、テンプレートを jj help -k templates と突き合わせる')
    process.exit(1)
  }
}
