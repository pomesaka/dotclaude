import { expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { OpenQuestion } from '../types'
import { SESSION_CONTEXT } from '../hooks/context'
import { START, line, questionsPane, world } from './world'

const ADD = 'mcp__questions__add_question'
const LIST = 'mcp__questions__list_questions'
const RESOLVE = 'mcp__questions__resolve_question'
const ASKED = { question: '上限は何件か', detail: '一覧に覚える数', options: ['50 件', '100 件'], assumed: '100 件' }
const Q1: OpenQuestion = { id: 1, ...ASKED, answer: null }
const UNANSWERED =
  "resolve_question failed: the user has not answered Q1 yet. Keep it open and keep working on the assumed choice. If the user settled it in this conversation (an answer such as 'Q1 は A で', a conclusion from a consultation, or telling you to drop it), call again with their words as user_answer."
const Q2: OpenQuestion = { id: 2, question: '名前をどうするか', detail: '', options: ['pending', 'todo'], assumed: 'pending', answer: null }

test('add_question で、Claude が保留を一覧に残す。pane に番号、問い、説明、選択肢が出る', async ($, on) => {
  const seen = world(on)

  const called = await $.tool.call({ tool: ADD, ...ASKED })
  expect(called.result).toBe('Recorded as Q1. 1 open.')
  expect(seen.store.get('qs:s1')).toEqual([Q1])
  // 足したら、利用者の操作を待たずに pane を開く
  expect(seen.opened).toEqual(['questions'])

  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^Q1$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^上限は何件か$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^一覧に覚える数$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^○ 50 件$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^○ 100 件$/ })).toBeDefined()
  // 仮に置いた選択肢には、印が付く
  expect((await ui.findAll({ type: 'Text', text: /^いまの仮置き$/ })).length).toBe(1)
  await ui.unmount()
})

test('同じ問いでもう一度呼ぶと、番号はそのままで中身が置き換わる', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)

  const called = await $.tool.call({ tool: ADD, ...ASKED, options: ['10 件', '100 件'] })
  expect(called.result).toBe('Recorded as Q1. 2 open.')
  expect(seen.store.get('qs:s1')).toEqual([{ ...Q1, options: ['10 件', '100 件'] }, Q2])
})

const DENIED: { name: string; tool: typeof ADD | typeof RESOLVE; input: { [key: string]: unknown }; deny: string }[] = [
  {
    name: 'add_question は、仮置きが選択肢に無い入力を拒む',
    tool: ADD,
    input: { ...ASKED, assumed: '100' },
    deny: 'add_question failed: assumed must be one of options, spelled the same (the choice you went with for now)',
  },
  { name: 'resolve_question は、一覧に無い番号を拒む', tool: RESOLVE, input: { id: 9 }, deny: 'resolve_question failed: there is no Q9 on the list' },
  {
    name: 'resolve_question は、番号でない入力を拒む',
    tool: RESOLVE,
    input: { id: 'Q1' },
    deny: 'resolve_question failed: id must be a positive integer (the number after Q)',
  },
  {
    // 仮置きで進めた問いを、Claude が自分の判断で外して、利用者が決めたことにしないようにする
    name: 'resolve_question は、利用者の答えが無い問いを、user_answer 無しでは拒む',
    tool: RESOLVE,
    input: { id: 1 },
    deny: UNANSWERED,
  },
  { name: 'resolve_question は、空の user_answer を答えと見なさない', tool: RESOLVE, input: { id: 1, user_answer: '  ' }, deny: UNANSWERED },
]

for (const one of DENIED) {
  test(one.name, async ($, on) => {
    const seen = world(on, { stored: { 'qs:s1': [Q1] } })
    await $.session.start(START)

    const called = await $.tool.call({ tool: one.tool, ...one.input })
    expect(called.deny).toBe(one.deny)
    expect(seen.store.get('qs:s1')).toEqual([Q1])
  })
}

type Said = { text: string; origin: PromptOrigin }
const typed = (text: string): Said => ({ text, origin: { kind: 'composer' } })
const NOT_SAID =
  "resolve_question failed: user_answer is not in anything the user said since Q1 was asked. Quote the user's own words exactly as they wrote them. If the user has not settled Q1, keep it open."

// 利用者の答えが無い Q1 を、user_answer 付きで外す。before は問いを足す前、after は足した後に届いた文
const BY_WORDS: { name: string; before: Said[]; after: Said[]; userAnswer: string; deny?: string }[] = [
  { name: '利用者が打った文から抜き出した言葉なら外す', before: [], after: [typed('Q1 は 50 件で。ほかは任せる')], userAnswer: 'Q1 は 50 件で', deny: undefined },
  { name: '空白の違いは同じと見なす', before: [], after: [typed('Q1 は\n50 件で')], userAnswer: 'Q1 は 50 件で', deny: undefined },
  {
    name: 'Remote Control から送った文も、利用者の言葉に数える',
    before: [],
    after: [{ text: 'Q1 は要らない', origin: { kind: 'bridge' } }],
    userAnswer: 'Q1 は要らない',
    deny: undefined,
  },
  {
    // 相談の結論の文は、この Mod が利用者の言葉として送る
    name: '相談の結論の文も、利用者の言葉に数える',
    before: [],
    after: [{ text: 'Q1（上限は何件か）について相談した結論: 件数でなく日数で切る', origin: { kind: 'plugin', name: 'questions', asUser: true } }],
    userAnswer: '件数でなく日数で切る',
    deny: undefined,
  },
  {
    name: '表計算のセルのコメントも、利用者の言葉に数える',
    before: [],
    after: [{ text: '<channel source="xcel" kind="comment" book="a.xlsx" comment="c3">Q1 はそれで</channel>', origin: { kind: 'channel', server: 'xcel' } }],
    userAnswer: 'Q1 はそれで',
    deny: undefined,
  },
  {
    name: 'ボードのコメントも、利用者の言葉に数える',
    before: [],
    after: [{ text: 'Q1 は 50 件で', origin: { kind: 'channel', server: 'xwb' } }],
    userAnswer: 'Q1 は 50 件で',
    deny: undefined,
  },
  {
    name: 'ほかの人の文も届くチャネルは、利用者の言葉に数えない',
    before: [],
    after: [{ text: 'Q1 は 50 件で', origin: { kind: 'channel', server: 'slack' } }],
    userAnswer: 'Q1 は 50 件で',
    deny: NOT_SAID,
  },
  // 今回の間違い: 利用者が言っていないことを、決まったことにして外す
  { name: '利用者が言っていない言葉なら拒む', before: [], after: [typed('次の作業に進んで')], userAnswer: 'Q1 は 50 件で', deny: NOT_SAID },
  { name: '問いを足す前の文は数えない', before: [typed('Q1 は 50 件で')], after: [], userAnswer: 'Q1 は 50 件で', deny: NOT_SAID },
  {
    name: 'ほかのセッションからの伝言は、利用者の言葉に数えない',
    before: [],
    after: [{ text: 'Q1 は 50 件で', origin: { kind: 'peer' } }],
    userAnswer: 'Q1 は 50 件で',
    deny: NOT_SAID,
  },
  {
    name: 'ほかの hook が止めた文は、利用者の言葉に数えない',
    before: [],
    after: [typed('止められる: Q1 は 50 件で')],
    userAnswer: 'Q1 は 50 件で',
    deny: NOT_SAID,
  },
]

for (const one of BY_WORDS) {
  test(`答えの無い保留を user_answer で外す: ${one.name}`, async ($, on) => {
    const seen = world(on, { dropsSubmitStartingWith: '止められる' })
    await $.session.start(START)
    for (const said of one.before) await $.prompt.submit(said)
    await $.tool.call({ tool: ADD, ...ASKED })
    await $.tool.call({ tool: ADD, question: Q2.question, detail: Q2.detail, options: Q2.options, assumed: Q2.assumed })
    for (const said of one.after) await $.prompt.submit(said)

    const called = await $.tool.call({ tool: RESOLVE, id: 1, user_answer: one.userAnswer })
    if (one.deny === undefined) {
      expect(called.result).toBe('Q1 removed. 1 open.')
      expect(seen.store.get('qs:s1')).toEqual([Q2])
    } else {
      expect(called.deny).toBe(one.deny)
      expect(seen.store.get('qs:s1')).toEqual([Q1, Q2])
    }
  })
}

test('pane で答えが選ばれた保留は、user_answer 無しで外す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [{ ...Q1, answer: '50 件' }, Q2] } })
  await $.session.start(START)

  const called = await $.tool.call({ tool: RESOLVE, id: 1 })
  expect(called.result).toBe('Q1 removed. 1 open.')
  expect(seen.store.get('qs:s1')).toEqual([Q2])
})

test('いちばん大きい番号を外した後に足しても、その番号は付け直さない', async ($, on) => {
  const seen = world(on)
  await $.session.start(START)

  await $.tool.call({ tool: ADD, ...ASKED })
  await $.tool.call({ tool: ADD, question: Q2.question, detail: Q2.detail, options: Q2.options, assumed: Q2.assumed })
  await $.prompt.submit(typed('Q2 は要らない'))
  await $.tool.call({ tool: RESOLVE, id: 2, user_answer: 'Q2 は要らない' })
  const called = await $.tool.call({ tool: ADD, question: '並びをどうするか', options: ['古い順', '新しい順'], assumed: '古い順' })

  expect(called.result).toBe('Recorded as Q3. 2 open.')
  expect(seen.store.get('qlast:s1')).toBe(3)
})

test('list_questions で、Claude が保留の中身を読み直す', async ($, on) => {
  world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)

  const called = await $.tool.call({ tool: LIST })
  expect(called.result).toBe(JSON.stringify([Q1, Q2]))
})

test('開き直したセッションでは、覚えている保留を戻す。別のセッションの保留は出さない', async ($, on) => {
  world(on, { stored: { 'qs:s1': [Q1], 'qs:other': [Q2] } })
  await $.session.start(START)

  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /^上限は何件か$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^名前をどうするか$/ })).toBeUndefined()
  await ui.unmount()
})

test('選択肢を押すと、その 1 件の答えを Claude に送り、選んだ印を残す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)
  const ui = await $.ui.mount(questionsPane)

  // Q1 の 1 つ目（50 件）
  await ui.press({ key: 'option-1-0' })
  expect(seen.submitted).toEqual(['【保留への回答】Q1 上限は何件か: 50 件'])
  // 自分の pane で押した答えは、利用者の言葉として届く
  expect(seen.asUser).toEqual(['【保留への回答】Q1 上限は何件か: 50 件'])
  expect(seen.store.get('qs:s1')).toEqual([{ ...Q1, answer: '50 件' }, Q2])
  expect(await ui.find({ type: 'Text', text: /^● 50 件$/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Text', text: /^送信済$/ })).length).toBe(1)

  // Q2 は、仮置きのまま（pending）を選ぶ
  await ui.press({ key: 'option-2-0' })
  expect(seen.submitted.at(-1)).toBe('【保留への回答】Q2 名前をどうするか: pending（仮置きのまま）')

  // 選び直すと、新しい答えをもう一度送る
  await ui.press({ key: 'option-1-1' })
  expect(seen.submitted.at(-1)).toBe('【保留への回答】Q1 上限は何件か: 100 件（仮置きのまま）')
  expect(seen.store.get('qs:s1')).toEqual([
    { ...Q1, answer: '100 件' },
    { ...Q2, answer: 'pending' },
  ])
  await ui.unmount()
})

const EXPLAINED: { name: string; env: { [name: string]: string }; message: string }[] = [
  { name: '設定が無ければ、既定の頼み方で送る', env: {}, message: 'Q2（名前をどうするか）について、詳しく説明して' },
  {
    name: '環境変数があれば、その頼み方で送る',
    env: { QLIST_EXPLAIN_PROMPT: '/explain-inline で説明しろ' },
    message: 'Q2（名前をどうするか）について、/explain-inline で説明しろ',
  },
]

for (const one of EXPLAINED) {
  test(`「詳しく聞く」で相談用のエージェントを立てられなければ、メインに頼む: ${one.name}。答えの印は付けない`, async ($, on) => {
    const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] }, env: one.env, spawnsAgents: false })
    await $.session.start(START)
    const ui = await $.ui.mount(questionsPane)

    await ui.press({ key: 'explain-2' })
    expect(seen.submitted).toEqual([one.message])
    expect(seen.store.get('qs:s1')).toEqual([Q1, Q2])
    await ui.unmount()
  })
}

test('「ほかの答えを書く」を押すと、答えの書き出しを入力欄に入れる', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)
  const ui = await $.ui.mount(questionsPane)

  await ui.press({ key: 'write-2' })
  expect(seen.filled).toEqual(['Q2（名前をどうするか）は、'])
  expect(seen.submitted).toEqual([])
  await ui.unmount()
})

test('× を押すと、その保留を一覧からも保存からも外す', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)
  const ui = await $.ui.mount(questionsPane)

  await ui.press({ key: 'drop-1' })
  expect(seen.store.get('qs:s1')).toEqual([Q2])
  expect(seen.submitted).toEqual([])
  await ui.unmount()
})

test('保留が無ければ、その旨を出す', async ($, on) => {
  world(on)

  const ui = await $.ui.mount(questionsPane)
  expect(await ui.find({ type: 'Text', text: /いまありません/ })).toBeDefined()
  expect(await ui.find({ key: 'close' })).toBeDefined()
  await ui.unmount()
})

test('保留があれば、プロンプトの下の行に件数つきの pending が出る。下の層の表示は残す。押すと pane を開く', async ($, on) => {
  const seen = world(on, { stored: { 'qs:s1': [Q1, Q2] } })
  await $.session.start(START)
  const ui = await $.ui.mount(line)

  expect(await ui.find({ type: 'Text', text: /^ pending 2 $/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^BELOW$/ })).toBeDefined()
  await ui.press({ key: 'pending' })
  expect(seen.opened).toEqual(['questions'])
  await ui.unmount()
})

test('保留が無ければ、pending は出ない。下の層の表示は残す', async ($, on) => {
  world(on)
  await $.session.start(START)
  const ui = await $.ui.mount(line)

  expect(await ui.find({ key: 'pending' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^BELOW$/ })).toBeDefined()
  await ui.unmount()
})

const STARTED = { hook_event_name: 'SessionStart', session_id: 's1', transcript_path: '/t.jsonl', cwd: '/repo' } as const

const STARTS: { name: string; agentId: string | undefined; context: string[] }[] = [
  { name: 'メインのセッションには、ほかの説明の後ろに足す', agentId: undefined, context: ['OTHER', SESSION_CONTEXT] },
  { name: 'サブエージェントには渡さない', agentId: 'a1', context: ['OTHER'] },
]

for (const one of STARTS) {
  test(`セッションの始めの説明: ${one.name}`, async ($, on) => {
    world(on, { otherContext: ['OTHER'] })

    const result = await $.classic.SessionStart({ ...STARTED, source: 'startup', ...(one.agentId === undefined ? {} : { agent_id: one.agentId }) })
    expect(result.additionalContext).toEqual(one.context)
  })
}

const NAMED = [
  'mcp__questions__add_question',
  'mcp__questions__resolve_question',
  // 答えの無い保留を外すときの引数
  'user_answer',
  'mcp__questions__list_questions',
  'mcp__questions__follow_session',
  'mcp__questions__unfollow_session',
  '【保留への回答】',
  '相談で決まったこと',
  'について相談した結論',
  // 同席中は保留に置かずに聞く、という場面の分け方
  '同席',
  'AskUserQuestion',
]

for (const name of NAMED) {
  test(`説明は「${name}」に触れている`, async () => {
    expect(SESSION_CONTEXT).toContain(name)
  })
}
