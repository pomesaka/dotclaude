import { type TestBody, expect, test } from 'claude-code/testing'
import type { Budget } from '../hooks/budget'
import { IDLE_MS, TICK_MS, WAKE_KEY, wakeLogOf, wakeMessage } from '../hooks/wake'
import { ME, NOW, OTHER, RESETS_AT, START, WEEK, budget, world } from './world'

const MIN = 60 * 1000
const WATCHING: Budget = { kind: 'seven_day', percent: 95, sessionId: ME, resetsAt: RESETS_AT, notice: { state: 'watching' } }
type Status = 'busy' | 'waiting' | 'idle'

// WHY 宣言する: テストの環境には setTimeout があるが、型定義に無い
declare const setTimeout: (fn: () => void, ms: number) => unknown

// 待たずに投げた処理（見回り、送信）が済み、次の周期が頼まれるのを待つ。
// 何も変えない測りでエンジンを何度か往復させ、最後にマクロタスクを 1 回待つ。次の周期は、それまで頼まれない。
// WHY 測りで往復: テストの $ はイベントを起こす側で、$.clock や $.session.id が無い
const settle = async ($: Parameters<TestBody>[0]): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: [] })
  await new Promise<void>(resolve => setTimeout(resolve, 0))
}

const measure = (percentUsed: number, changed: ('rateLimits' | 'context')[] = ['rateLimits']) => ({
  context: { window: 200_000 },
  rateLimits: [WEEK(percentUsed)],
  changed,
})

test('読み込んでから 15 分止まったら起こし、止まったままならまた 15 分で起こす', async ($, on) => {
  const seen = world(on, { stored: { budget: budget() } })
  // ほかのセッションの測りも、同じ控えに入る
  await $.session.measure(measure(30))
  seen.advance(10 * MIN)
  await $.session.measure(measure(31))
  await $.session.start(START)
  expect(seen.periods).toEqual([TICK_MS])

  seen.advance(IDLE_MS)
  seen.tick()
  await settle($)
  // 期限まで 36 時間から、測った 10 分と止まった 15 分を引いた残り。10 分で 1% なら、31% から届く
  const first = wakeMessage(WATCHING, { kind: 'wake', latest: { at: NOW + 10 * MIN, percentUsed: 31 }, pace: { kind: 'known', minutes: 10, used: 1, isReaching: true } }, NOW + 25 * MIN)
  expect(seen.submitted).toEqual([first])

  // 送った時刻から数え直す
  seen.advance(MIN)
  seen.tick()
  await settle($)
  expect(seen.submitted.length).toBe(1)

  seen.advance(IDLE_MS - MIN)
  seen.tick()
  await settle($)
  expect(seen.submitted.length).toBe(2)
  // 10 分前と 25 分前の測り値は、まだ 1 時間の内にある
  expect(seen.submitted[1]).toBe(
    wakeMessage(WATCHING, { kind: 'wake', latest: { at: NOW + 10 * MIN, percentUsed: 31 }, pace: { kind: 'known', minutes: 10, used: 1, isReaching: true } }, NOW + 40 * MIN),
  )
})

const QUIET: { name: string; status: Status }[] = [
  { name: '番の途中のまま 15 分では起こさない', status: 'busy' },
  { name: '利用者を待つあいだも起こさない', status: 'waiting' },
]

for (const one of QUIET) {
  test(`見回り: ${one.name}`, async ($, on) => {
    const seen = world(on, { stored: { budget: budget() } })
    await $.session.measure(measure(40))
    await $.session.start(START)
    await $.session.state({ status: one.status })
    seen.advance(IDLE_MS + MIN)
    seen.tick()
    await settle($)
    expect(seen.submitted).toEqual([])
  })
}

test('見回り: 番が終わった時刻から 15 分で起こす', async ($, on) => {
  const seen = world(on, { stored: { budget: budget() } })
  await $.session.measure(measure(40))
  await $.session.start(START)
  await $.session.state({ status: 'busy' })
  seen.advance(5 * MIN)
  await $.session.state({ status: 'idle' })
  seen.advance(IDLE_MS - MIN)
  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual([])
  seen.advance(MIN)
  seen.tick()
  await settle($)
  expect(seen.submitted.length).toBe(1)
})

test('見回り: 閾値に達した後は起こさない。届くのは閾値の知らせだけ', async ($, on) => {
  const seen = world(on, { stored: { budget: budget() } })
  await $.session.measure(measure(96))
  await seen.toasted
  await $.session.start(START)
  seen.advance(IDLE_MS)
  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual(['[budget] 予算（週 95%）に達した（いま 96%）。今の作業を区切り、したことを報告して止まる。'])
})

test('見回り: 別のセッションの予算なら、自分にも相手にも送らない', async ($, on) => {
  const seen = world(on, { stored: { budget: budget({ sessionId: OTHER }) } })
  await $.session.measure(measure(40))
  await $.session.start(START)
  seen.advance(IDLE_MS)
  seen.tick()
  await settle($)
  expect(seen.submitted).toEqual([])
  expect(seen.sent).toEqual([])
})

test('clear_budget: 起こす知らせの控えも消す', async ($, on) => {
  const seen = world(on, { stored: { budget: budget() } })
  await $.session.measure(measure(40))
  expect(seen.store.has(WAKE_KEY)).toBe(true)
  await $.tool.call({ tool: 'mcp__budget__clear_budget' })
  expect(seen.store.has(WAKE_KEY)).toBe(false)
})

const RECORDS: { name: string; changed: ('rateLimits' | 'context')[]; samples: number | null }[] = [
  { name: '別のセッションの予算でも、枠が動けば測り値を足す', changed: ['rateLimits'], samples: 1 },
  { name: '枠が動いていなければ足さない', changed: ['context'], samples: null },
]

for (const one of RECORDS) {
  test(`session.measure: ${one.name}`, async ($, on) => {
    const seen = world(on, { stored: { budget: budget({ sessionId: OTHER }) } })
    await $.session.measure(measure(40, one.changed))
    expect(wakeLogOf(seen.store.get(WAKE_KEY))?.samples.length ?? null).toBe(one.samples)
  })
}
