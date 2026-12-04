import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { OpenQuestion } from '../types'
import { START, line, questionsPane, world } from './world'

// セッションをまたぐ保留。s1 が束ねる側（PM）、s2 が保留を足した側（担当）。
// 1 つのテストの中で、土台のセッション ID を be で切り替え、同じ $.store を両方から使う

const FOLLOW = 'mcp__questions__follow_session'
const UNFOLLOW = 'mcp__questions__unfollow_session'
const RESOLVE = 'mcp__questions__resolve_question'

const MINE: OpenQuestion = { id: 1, question: '名前をどうするか', detail: '', options: ['pending', 'todo'], assumed: 'pending', answer: null }
const THEIRS: OpenQuestion = { id: 3, question: '上限は何件か', detail: '一覧に覚える数', options: ['50 件', '100 件'], assumed: '100 件', answer: null }
const ANSWER = '【保留への回答】Q3 上限は何件か: 50 件'
const PEER = { origin: { kind: 'peer' as const, plugin: 'questions' }, text: ANSWER }

// 待たずに走らせた処理が済むのを待つ。pane を描く操作は、それまでに始まった処理が済んでから返る
const settle = async ($: Parameters<TestBody>[0]): Promise<void> => {
  const ui = await $.ui.mount(questionsPane)
  await ui.unmount()
}

const FOLLOWED = { 'follow:s1': [{ sessionId: 's2', label: '実装' }] }

test('follow_session で束ねると、相手の保留が名前の見出しと一緒に pane に出る。束ねていないセッションの保留は出ない', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [MINE], 'qs:s2': [THEIRS], 'qs:s9': [{ ...THEIRS, question: '関係の無い問い' }] } })
  await $.session.start(START)

  const called = await $.tool.call({ tool: FOLLOW, session_id: 's2', label: '実装' })
  expect(called.result).toBe('Following 実装 (s2): 1 open there.')
  expect(seen.store.get('follow:s1')).toEqual([{ sessionId: 's2', label: '実装' }])

  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^名前をどうするか$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^実装 の保留/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^上限は何件か$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^一覧に覚える数$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^関係の無い問い$/ })).toBeUndefined()
  // 相手の保留は、答えるだけ。相談、書く、外すは、持ち主のセッションでする
  expect(await ui.find({ key: 'other-s2-3-0' })).toBeDefined()
  expect(await ui.find({ key: 'explain-3' })).toBeUndefined()
  expect(await ui.find({ key: 'write-3' })).toBeUndefined()
  expect(await ui.find({ key: 'drop-3' })).toBeUndefined()
  await ui.unmount()
})

test('プロンプトの下の pending は、自分と束ねたセッションの保留の合計', async ($, on) => {
  world(on, { stored: { 'qs:s1': [MINE], 'qs:s2': [THEIRS], ...FOLLOWED } })
  await $.session.start(START)
  const ui = await $.ui.mount(line)

  expect(await ui.find({ type: 'Text', text: /^ pending 2 $/ })).toBeDefined()
  await ui.unmount()
})

test('保留の無いセッションは、見出しも出さない', async ($, on) => {
  world(on, { stored: { 'qs:s1': [MINE], 'qs:s2': [], ...FOLLOWED } })
  await $.session.start(START)
  const ui = await $.ui.mount(questionsPane)

  expect(await ui.find({ type: 'Text', text: /^実装 の保留/ })).toBeUndefined()
  await ui.unmount()
})

const DENIED: { name: string; tool: typeof FOLLOW | typeof UNFOLLOW; input: { [key: string]: unknown }; deny: string }[] = [
  { name: '自分を束ねない', tool: FOLLOW, input: { session_id: 's1', label: '自分' }, deny: 'follow_session failed: session_id is this session: its own questions are shown already' },
  { name: '名前の無い束ね', tool: FOLLOW, input: { session_id: 's2' }, deny: 'follow_session failed: label must be a non-empty string (the name the pane shows)' },
  { name: '束ねていないセッションは外せない', tool: UNFOLLOW, input: { session_id: 's9' }, deny: 'unfollow_session failed: s9 is not followed' },
]

for (const one of DENIED) {
  test(`${one.tool}: ${one.name}`, async ($, on) => {
    const seen = world(on, { stored: { ...FOLLOWED } })
    await $.session.start(START)

    const called = await $.tool.call({ tool: one.tool, ...one.input })
    expect(called.deny).toBe(one.deny)
    expect(seen.store.get('follow:s1')).toEqual(FOLLOWED['follow:s1'])
  })
}

test('unfollow_session で外すと、相手の保留は pane から消える。相手の保留そのものは消さない', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], ...FOLLOWED } })
  await $.session.start(START)

  const called = await $.tool.call({ tool: UNFOLLOW, session_id: 's2' })
  expect(called.result).toBe('Stopped following s2.')
  expect(seen.store.get('follow:s1')).toEqual([])
  expect(seen.store.get('qs:s2')).toEqual([THEIRS])
  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^上限は何件か$/ })).toBeUndefined()
  await ui.unmount()
})

test('束ねた側で押した答えは、届け待ちに置き、保留を足したセッションが受け取って Mod の文として Claude に送る。届いた側が外すと、束ねた側の pane からも消える', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [MINE], 'qs:s2': [THEIRS], ...FOLLOWED } })
  await $.session.start(START)
  const pm = await $.ui.mount(questionsPane)

  await pm.press({ key: 'other-s2-3-0' })
  // ほかのセッションのメッセージとしては送らない。持ち主に「ほかのセッション経由の承認」として読まれるため
  expect(seen.sentTo).toEqual([])
  expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })
  // 束ねた側の Claude には、何も送らない。自分の保留にも印を付けない
  expect(seen.submitted).toEqual([])
  expect(seen.store.get('qs:s1')).toEqual([MINE])
  expect(seen.toasts.at(-1)).toBe('実装 の Q3 の答えを届け待ちにしました。そのセッションのターンが終わったとき（止まっていれば再開したとき）に届きます')
  expect(await pm.find({ type: 'Text', text: /^届け待ち$/ })).toBeDefined()
  expect(await pm.find({ type: 'Text', text: /^● 50 件$/ })).toBeDefined()
  // 持ち主の一覧は、束ねた側が書かない
  expect(seen.store.get('qs:s2')).toEqual([THEIRS])
  await pm.unmount()

  // ここから担当のセッション。開始で受け取り（見回りの経路は別のテスト）、自分の保留に印を付けて、Mod の文として送る
  seen.be('s2')
  await $.session.start(START)
  expect(seen.submitted).toEqual([ANSWER])
  expect(seen.asUser).toEqual([])
  expect(seen.store.has('ans:s2:3')).toBe(false)
  expect(seen.store.get('qs:s2')).toEqual([{ ...THEIRS, answer: '50 件' }])
  await $.tool.call({ tool: RESOLVE, id: 3 })

  // 束ねた側が読み直すと、消えている
  seen.be('s1')
  await $.session.start(START)
  const again = await $.ui.mount(questionsPane)
  expect(await again.find({ type: 'Text', text: /^上限は何件か$/ })).toBeUndefined()
  expect(await again.find({ type: 'Text', text: /^名前をどうするか$/ })).toBeDefined()
  await again.unmount()
})

type Shown = { 送信済: boolean; 届け待ち: boolean }
const MARK_NAMES: (keyof Shown)[] = ['送信済', '届け待ち']
const MARKS: { name: string; answer: string | null; queued: string | null; chosen: string | null; shown: Shown }[] = [
  { name: '答えも届け待ちも無ければ、印も ● も無い', answer: null, queued: null, chosen: null, shown: { 送信済: false, 届け待ち: false } },
  { name: '持ち主が受け取った答えには、送信済', answer: '50 件', queued: null, chosen: '50 件', shown: { 送信済: true, 届け待ち: false } },
  { name: '届け待ちには、届け待ち', answer: null, queued: '50 件', chosen: '50 件', shown: { 送信済: false, 届け待ち: true } },
  {
    name: '受け取った後に別の答えを置いたら、届け待ちの答えに ● と届け待ち',
    answer: '100 件',
    queued: '50 件',
    chosen: '50 件',
    shown: { 送信済: false, 届け待ち: true },
  },
]

for (const one of MARKS) {
  test(`束ねた側の pane の印: ${one.name}`, async ($, on) => {
    const queued = one.queued === null ? {} : { 'ans:s2:3': { option: one.queued } }
    world(on, { stored: { 'qs:s2': [{ ...THEIRS, answer: one.answer }], ...queued, ...FOLLOWED } })
    await $.session.start(START)
    const ui = await $.ui.mount(questionsPane)

    for (const option of THEIRS.options) {
      const mark = option === one.chosen ? '●' : '○'
      expect(await ui.find({ type: 'Text', text: new RegExp(`^${mark} ${option}$`) })).toBeDefined()
    }
    for (const mark of MARK_NAMES) {
      expect((await ui.find({ type: 'Text', text: new RegExp(`^${mark}$`) })) !== undefined).toBe(one.shown[mark])
    }
    await ui.unmount()
  })
}

test('ほかのセッションからのメッセージは、答えの文でも保留に印を付けない。そのまま渡す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS] } })
  seen.be('s2')
  await $.session.start(START)

  const received = await $.session.receive(PEER)
  expect(received.text).toBe(ANSWER)
  expect(seen.store.get('qs:s2')).toEqual([THEIRS])
  expect(seen.submitted).toEqual([])
})

test('止まっていたセッションは、始まったときに自分あての届け待ちを受け取る', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], 'ans:s2:3': { option: '50 件' } } })
  seen.be('s2')
  await $.session.start(START)

  expect(seen.submitted).toEqual([ANSWER])
  expect(seen.store.has('ans:s2:3')).toBe(false)
  expect(seen.store.get('qs:s2')).toEqual([{ ...THEIRS, answer: '50 件' }])
})

test('届け待ちの答えが外した保留あてなら、送らずに消す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [], 'ans:s2:3': { option: '50 件' } } })
  seen.be('s2')
  await $.session.start(START)

  expect(seen.submitted).toEqual([])
  expect(seen.store.has('ans:s2:3')).toBe(false)
})

const HELD: { name: string; given: { dropsSubmit?: boolean; failsSubmit?: boolean } }[] = [
  { name: 'ほかの hook が止めた', given: { dropsSubmit: true } },
  { name: '送る処理が失敗した', given: { failsSubmit: true } },
]

for (const one of HELD) {
  test(`届け待ちの答えを送れなかったら、$.store に戻して知らせる: ${one.name}`, async ($, on) => {
    const seen = world(on, { stored: { 'qs:s2': [THEIRS], 'ans:s2:3': { option: '50 件' } }, ...one.given })
    seen.be('s2')
    await $.session.start(START)
    // 送れなかった後の始末は、送る処理を待たずに走る。pane を描いて、それが済むのを待つ
    await settle($)

    expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })
    expect(seen.store.get('qs:s2')).toEqual([THEIRS])
    expect(seen.toasts.at(-1)).toBe('Q3 の答えを受け取れませんでした。このセッションを開き直すと、もう一度受け取ります')
  })
}

test('ほかのセッションあての届け待ちには触れない', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [{ ...THEIRS }], 'ans:s2:3': { option: '50 件' } } })
  await $.session.start(START)

  expect(seen.submitted).toEqual([])
  expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })
})

test('同じ ID でもう一度束ねると、見出しの名前を置き換える', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], ...FOLLOWED } })
  await $.session.start(START)

  await $.tool.call({ tool: FOLLOW, session_id: 's2', label: '実装の担当' })
  expect(seen.store.get('follow:s1')).toEqual([{ sessionId: 's2', label: '実装の担当' }])
  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^実装の担当 の保留/ })).toBeDefined()
  await ui.unmount()
})

test('束ねた側は、見回りのたびに $.store を読み直す。持ち主が足した保留は出て、外した保留は消える', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], ...FOLLOWED } })
  await $.session.start(START)

  // 持ち主（s2）が、別のプロセスで一覧を書き換えた
  seen.store.set('qs:s2', [{ ...THEIRS, id: 4, question: '並びをどうするか' }])
  seen.tick()
  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^並びをどうするか$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^上限は何件か$/ })).toBeUndefined()
  await ui.unmount()
})

test('持ち主は、見回りのたびに自分あての届け待ちを受け取る', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS] } })
  seen.be('s2')
  await $.session.start(START)

  // 束ねた側が、届かなかった答えを置いた
  seen.store.set('ans:s2:3', { option: '50 件' })
  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual([ANSWER])
  expect(seen.asUser).toEqual([])
  expect(seen.store.has('ans:s2:3')).toBe(false)
})

test('受け取れずに戻した答えは、見回りでは受け取り直さない', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], 'ans:s2:3': { option: '50 件' } }, dropsSubmit: true })
  seen.be('s2')
  await $.session.start(START)
  await settle($)
  seen.tick()
  await settle($)

  expect(seen.toasts.filter(one => one.startsWith('Q3 の答えを受け取れませんでした'))).toHaveLength(1)
  expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })
})

test('受け取れずに戻した後に、束ねた側が別の答えに答え直すと、次の見回りで受け取り直す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], 'ans:s2:3': { option: '50 件' } }, dropsSubmit: true })
  seen.be('s2')
  await $.session.start(START)
  await settle($)
  expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })

  // 束ねた側が答え直した。止めていた hook は、もう止めない
  seen.store.set('ans:s2:3', { option: '100 件' })
  seen.allowSubmit()
  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual(['【保留への回答】Q3 上限は何件か: 100 件（仮置きのまま）'])
  expect(seen.store.has('ans:s2:3')).toBe(false)
})

test('持ち主が受け取る前に答え直すと、届け待ちを新しい答えで置き換える', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s2': [THEIRS], 'ans:s2:3': { option: '100 件' }, ...FOLLOWED } })
  await $.session.start(START)
  const pm = await $.ui.mount(questionsPane)

  await pm.press({ key: 'other-s2-3-0' })
  expect(seen.store.get('ans:s2:3')).toEqual({ option: '50 件' })
  expect(await pm.find({ type: 'Text', text: /^● 50 件$/ })).toBeDefined()
  expect(await pm.find({ type: 'Text', text: /^届け待ち$/ })).toBeDefined()
  await pm.unmount()
})

test('ツールの呼び出しの中では、自分あての届け待ちを受け取らない。次の見回りで受け取る', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [{ ...THEIRS }] } })
  await $.session.start(START)
  seen.store.set('ans:s1:3', { option: '50 件' })

  await $.tool.call({ tool: FOLLOW, session_id: 's2', label: '実装' })
  expect(seen.submitted).toEqual([])
  expect(seen.store.get('ans:s1:3')).toEqual({ option: '50 件' })

  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual([ANSWER])
})
