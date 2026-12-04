import { expect, test } from 'claude-code/testing'
import type { Budget } from '../hooks/budget'
import {
  HOUR_MS,
  IDLE_MS,
  type Sample,
  type Wake,
  type WakeDecision,
  type WakeLog,
  decideWake,
  idleSinceAfter,
  recordSample,
  wakeLogOf,
  wakeMessage,
} from '../hooks/wake'
import { NOW, RESETS_AT, type RateLimit, WEEK } from './world'

const MIN = 60 * 1000
const WATCHING: Budget = { kind: 'seven_day', percent: 95, sessionId: 's1', resetsAt: RESETS_AT, notice: { state: 'watching' } }
const logOf = (samples: Sample[], over: Partial<WakeLog> = {}): WakeLog => ({ kind: 'seven_day', resetsAt: RESETS_AT, samples, ...over })
// 止まって 15 分たち、測り値が 1 時間ぶんある見回り
const IDLE_ENOUGH = { me: 's1', idleSince: NOW - IDLE_MS, idleMs: IDLE_MS, now: NOW }
const HOUR_OF_40 = logOf([
  { at: NOW - HOUR_MS, percentUsed: 39 },
  { at: NOW, percentUsed: 40 },
])

const DECIDES: { name: string; input: Parameters<typeof decideWake>[0]; want: WakeDecision }[] = [
  { name: '予算が無い', input: { ...IDLE_ENOUGH, budget: null, log: HOUR_OF_40 }, want: { kind: 'skip' } },
  { name: '別のセッションの予算', input: { ...IDLE_ENOUGH, budget: { ...WATCHING, sessionId: 's2' }, log: HOUR_OF_40 }, want: { kind: 'skip' } },
  { name: '期限ちょうど', input: { ...IDLE_ENOUGH, now: Date.parse(RESETS_AT), idleSince: Date.parse(RESETS_AT) - IDLE_MS, budget: WATCHING, log: HOUR_OF_40 }, want: { kind: 'skip' } },
  {
    name: '閾値の知らせの後',
    input: { ...IDLE_ENOUGH, budget: { ...WATCHING, notice: { state: 'notified', at: 'a', isDelivered: true } }, log: HOUR_OF_40 },
    want: { kind: 'skip' },
  },
  { name: '最新の測り値が閾値ちょうど', input: { ...IDLE_ENOUGH, budget: WATCHING, log: logOf([{ at: NOW, percentUsed: 95 }]) }, want: { kind: 'skip' } },
  { name: '番の途中（止まり始めが無い）', input: { ...IDLE_ENOUGH, idleSince: null, budget: WATCHING, log: HOUR_OF_40 }, want: { kind: 'skip' } },
  { name: '止まって 15 分の 1ms 前', input: { ...IDLE_ENOUGH, idleSince: NOW - IDLE_MS + 1, budget: WATCHING, log: HOUR_OF_40 }, want: { kind: 'skip' } },
  {
    name: '止まってちょうど 15 分で、閾値の下',
    input: { ...IDLE_ENOUGH, budget: WATCHING, log: logOf([{ at: NOW, percentUsed: 94.9 }]) },
    want: { kind: 'wake', latest: { at: NOW, percentUsed: 94.9 }, pace: { kind: 'unknown' } },
  },
  { name: '控えが無ければ、数字の無い知らせ', input: { ...IDLE_ENOUGH, budget: WATCHING, log: null }, want: { kind: 'wake', latest: null, pace: { kind: 'unknown' } } },
  {
    name: '別の予算の控えは、無いのと同じ',
    input: { ...IDLE_ENOUGH, budget: WATCHING, log: { ...HOUR_OF_40, resetsAt: '2026-11-23T00:00:00.000Z' } },
    want: { kind: 'wake', latest: null, pace: { kind: 'unknown' } },
  },
  {
    name: '別の枠の控えは、無いのと同じ',
    input: { ...IDLE_ENOUGH, budget: WATCHING, log: { ...HOUR_OF_40, kind: 'five_hour' } },
    want: { kind: 'wake', latest: null, pace: { kind: 'unknown' } },
  },
]

for (const one of DECIDES) {
  test(`decideWake: ${one.name}`, async () => {
    expect(decideWake(one.input)).toEqual(one.want)
  })
}

// 期限まで 36 時間。1 時間に 1% なら 36% 増える
const PACES: { name: string; samples: Sample[]; want: Wake['pace'] }[] = [
  { name: '測り値 1 つでは分からない', samples: [{ at: NOW, percentUsed: 40 }], want: { kind: 'unknown' } },
  {
    name: '区間が 5 分の 1ms 前では分からない',
    samples: [
      { at: NOW - 5 * MIN + 1, percentUsed: 39 },
      { at: NOW, percentUsed: 40 },
    ],
    want: { kind: 'unknown' },
  },
  {
    name: '区間がちょうど 5 分なら分かる',
    samples: [
      { at: NOW - 5 * MIN, percentUsed: 39.95 },
      { at: NOW, percentUsed: 40 },
    ],
    want: { kind: 'known', minutes: 5, used: 0.05, isReaching: false },
  },
  {
    name: '1 時間より古い測り値は使わない',
    samples: [
      { at: NOW - HOUR_MS - 10 * MIN, percentUsed: 30 },
      { at: NOW - HOUR_MS - 1, percentUsed: 40 },
    ],
    want: { kind: 'unknown' },
  },
  {
    name: '延ばした値が閾値ちょうどなら届く',
    samples: [
      { at: NOW - HOUR_MS, percentUsed: 58 },
      { at: NOW, percentUsed: 59 },
    ],
    want: { kind: 'known', minutes: 60, used: 1, isReaching: true },
  },
  {
    name: '延ばした値が閾値の少し下なら届かない',
    samples: [
      { at: NOW - HOUR_MS, percentUsed: 57.9 },
      { at: NOW, percentUsed: 58.9 },
    ],
    want: { kind: 'known', minutes: 60, used: 1, isReaching: false },
  },
  {
    name: '使用が増えていなければ届かない',
    samples: [
      { at: NOW - HOUR_MS, percentUsed: 40 },
      { at: NOW, percentUsed: 40 },
    ],
    want: { kind: 'known', minutes: 60, used: 0, isReaching: false },
  },
]

for (const one of PACES) {
  test(`decideWake のペース: ${one.name}`, async () => {
    const decided = decideWake({ ...IDLE_ENOUGH, budget: WATCHING, log: logOf(one.samples) })
    if (decided.kind !== 'wake') throw new Error(`skipped: ${JSON.stringify(decided)}`)
    expect({ ...decided.pace, ...(decided.pace.kind === 'known' ? { used: Math.round(decided.pace.used * 1000) / 1000 } : {}) }).toEqual(one.want)
  })
}

const RECORDS: { name: string; log: WakeLog | null; budget: Budget | null; rateLimits: RateLimit[]; want: WakeLog | null }[] = [
  { name: '予算が無ければ控えのまま', log: HOUR_OF_40, budget: null, rateLimits: [WEEK(41)], want: HOUR_OF_40 },
  { name: '予算の枠が測れていなければ控えのまま', log: null, budget: WATCHING, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }], want: null },
  { name: '控えが無ければ作る', log: null, budget: WATCHING, rateLimits: [WEEK(41)], want: logOf([{ at: NOW, percentUsed: 41 }]) },
  {
    name: '別の予算の控えは作り直す',
    log: logOf([{ at: NOW - MIN, percentUsed: 1 }], { resetsAt: '2026-11-23T00:00:00.000Z' }),
    budget: WATCHING,
    rateLimits: [WEEK(41)],
    want: logOf([{ at: NOW, percentUsed: 41 }]),
  },
  {
    name: 'ちょうど 1 時間前は残し、それより古いものは落とす',
    log: logOf(
      [
        { at: NOW - HOUR_MS - 1, percentUsed: 38 },
        { at: NOW - HOUR_MS, percentUsed: 39 },
      ],
    ),
    budget: WATCHING,
    rateLimits: [WEEK(41)],
    want: logOf(
      [
        { at: NOW - HOUR_MS, percentUsed: 39 },
        { at: NOW, percentUsed: 41 },
      ],
    ),
  },
]

for (const one of RECORDS) {
  test(`recordSample: ${one.name}`, async () => {
    expect(recordSample(one.log, one.budget, one.rateLimits, NOW)).toEqual(one.want)
  })
}

test('recordSample: 乱数の時刻で続けて足しても、測り値は古い順で、最後の時刻から 1 時間以内', async () => {
  // 決まった種の線形合同法。落ちたときに同じ並びで再現できるようにする
  let seed = 7
  const random = (): number => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  let log: WakeLog | null = null
  let at = NOW
  for (let i = 0; i < 300; i += 1) {
    at += Math.floor(random() * 20 * MIN)
    log = recordSample(log, WATCHING, [WEEK(random() * 90)], at)
    const samples = log?.samples ?? []
    expect(samples.every((one, k) => k === 0 || (samples[k - 1]?.at ?? 0) <= one.at)).toBe(true)
    expect(samples.every(one => one.at >= at - HOUR_MS && one.at <= at)).toBe(true)
    expect(samples[samples.length - 1]?.at).toBe(at)
  }
})

const IDLES: { name: string; prev: number | null; status: 'busy' | 'waiting' | 'idle'; want: number | null }[] = [
  { name: '止まり始めたら今の時刻', prev: null, status: 'idle', want: NOW },
  { name: '止まったままなら最初の時刻を残す', prev: NOW - MIN, status: 'idle', want: NOW - MIN },
  { name: '番が始まったら消す', prev: NOW - MIN, status: 'busy', want: null },
  { name: '利用者を待っていても消す', prev: NOW - MIN, status: 'waiting', want: null },
]

for (const one of IDLES) {
  test(`idleSinceAfter: ${one.name}`, async () => {
    expect(idleSinceAfter(one.prev, one.status, NOW)).toBe(one.want)
  })
}

const FOLLOW = 'improve-week の SKILL.md の「止まったとき」の節に従って、どこまで終わったかを自問してから続きに入る。'

const MESSAGES: { name: string; wake: Wake; now: number; want: string }[] = [
  {
    name: '届かない',
    wake: { kind: 'wake', latest: { at: NOW, percentUsed: 40 }, pace: { kind: 'known', minutes: 60, used: 1, isReaching: false } },
    now: NOW,
    want: `[budget] 週の枠の残り 60%（閾値 95%まで 55%）、リセットまで 36 時間。直近1時間の使用は 1%で、このペースでは閾値まで届かない。${FOLLOW}`,
  },
  {
    name: '届く。数字は小数 1 桁に丸める',
    wake: { kind: 'wake', latest: { at: NOW + 30 * MIN, percentUsed: 59.7 }, pace: { kind: 'known', minutes: 30, used: 2.25, isReaching: true } },
    now: NOW + 30 * MIN,
    want: `[budget] 週の枠の残り 40.3%（閾値 95%まで 35.3%）、リセットまで 35.5 時間。直近30分の使用は 2.3%で、このペースでは閾値まで届く。${FOLLOW}`,
  },
  {
    name: 'ペースが分からない',
    wake: { kind: 'wake', latest: { at: NOW, percentUsed: 85.3 }, pace: { kind: 'unknown' } },
    now: NOW,
    want: `[budget] 週の枠の残り 14.7%（閾値 95%まで 9.7%）、リセットまで 36 時間。直近の使用はまだ測れていない。${FOLLOW}`,
  },
  {
    name: '最新の測り値が 10 分以上前なら、測った時刻を添える',
    wake: { kind: 'wake', latest: { at: NOW - 10 * MIN, percentUsed: 40 }, pace: { kind: 'unknown' } },
    now: NOW,
    want: `[budget] 週の枠の残り 60%（10分前の測りで、閾値 95%まで 55%）、リセットまで 36 時間。直近の使用はまだ測れていない。${FOLLOW}`,
  },
  {
    name: '最新の測り値が 10 分の 1ms 前までなら添えない',
    wake: { kind: 'wake', latest: { at: NOW - 10 * MIN + 1, percentUsed: 40 }, pace: { kind: 'unknown' } },
    now: NOW,
    want: `[budget] 週の枠の残り 60%（閾値 95%まで 55%）、リセットまで 36 時間。直近の使用はまだ測れていない。${FOLLOW}`,
  },
  {
    name: '使用率が測れていない',
    wake: { kind: 'wake', latest: null, pace: { kind: 'unknown' } },
    now: NOW,
    want: `[budget] 止まったまま時間がたった。週の使用率はまだ測れていない。${FOLLOW}`,
  },
]

for (const one of MESSAGES) {
  test(`wakeMessage: ${one.name}`, async () => {
    expect(wakeMessage(WATCHING, one.wake, one.now)).toBe(one.want)
  })
}

const STORED: { name: string; value: unknown; want: WakeLog | null }[] = [
  { name: '正しい形', value: HOUR_OF_40, want: HOUR_OF_40 },
  { name: '何も無い', value: undefined, want: null },
  { name: '測り値の時刻が欠けている', value: { ...HOUR_OF_40, samples: [{ percentUsed: 1 }] }, want: null },
  { name: '測り値が配列でない', value: { ...HOUR_OF_40, samples: {} }, want: null },
]

for (const one of STORED) {
  test(`wakeLogOf: ${one.name}`, async () => {
    expect(wakeLogOf(one.value)).toEqual(one.want)
  })
}
