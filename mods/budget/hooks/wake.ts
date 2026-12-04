import type { SessionRateLimit } from 'claude-code'

import { type Budget, judge, kindLabel } from './budget'

// 起こす知らせ: 予算を置いたセッションが、閾値に達する前に止まったまま一定の時間たったら、続きに入るよう送る文。
// 閾値の知らせ（Budget の notice）の写しで、送る条件だけが違う。
// 守る決まり: 予算を置いたセッションにだけ送る。番の途中（busy、waiting）では送らない。閾値に達した後、期限の後、予算が無いときは送らない。
// 送った後も止まったままなら、同じ時間たってからまた送る

export const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

// 控えの $.store のキー。どのセッションも測り値を足し、予算を置いたセッションが読む
export const WAKE_KEY = 'budget-wake'
// 見回りの間隔
export const TICK_MS = MINUTE_MS
// 止まったまま、この時間たったら起こす
export const IDLE_MS = 15 * MINUTE_MS

// 使用率の測り値 1 つ
export type Sample = { at: number; percentUsed: number }

// 起こす知らせの控え。$.store に 1 つだけ持つ。予算（kind と resetsAt）ごとに作り直す。
// WHY $.store: 使用率は、止まっているセッションには届かない（そのセッションの API の応答でしか測られない）。
// ほかのセッションが測った値を、予算を置いたセッションが読むため、セッションをまたいで持つ
export type WakeLog = {
  kind: string
  resetsAt: string
  // 直近 1 時間の測り値。古い順
  samples: Sample[]
}

// 直近の使用のペース
export type Pace =
  | { kind: 'unknown' }
  // minutes: 測った区間の長さ（分）。used: その区間で増えた使用率（%）。isReaching: このペースで期限までに閾値に届くか
  | { kind: 'known'; minutes: number; used: number; isReaching: boolean }

// latest: 控えの最新の測り値。null は、まだ測れていない
export type Wake = { kind: 'wake'; latest: Sample | null; pace: Pace }

export type WakeDecision = { kind: 'skip' } | Wake

// ペースを出すのに要る、測った区間の最短の長さ
export const MIN_PACE_MS = 5 * MINUTE_MS
// 最新の測り値がこれより古ければ、文に測った時刻を添える。全部のセッションが止まると測り値は更新されない
export const STALE_MS = 10 * MINUTE_MS

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined

const sampleOf = (value: unknown): Sample | null => {
  const at = field(value, 'at')
  const percentUsed = field(value, 'percentUsed')
  return typeof at === 'number' && typeof percentUsed === 'number' ? { at, percentUsed } : null
}

// $.store の値を控えに戻す。形が合わなければ null
export const wakeLogOf = (value: unknown): WakeLog | null => {
  const kind = field(value, 'kind')
  const resetsAt = field(value, 'resetsAt')
  const rawSamples = field(value, 'samples')
  if (typeof kind !== 'string' || typeof resetsAt !== 'string' || !Array.isArray(rawSamples)) return null
  const samples = rawSamples.map(sampleOf)
  if (samples.some(one => one === null)) return null
  return { kind, resetsAt, samples: samples.filter((one): one is Sample => one !== null) }
}

const isFor = (log: WakeLog | null, budget: Budget): log is WakeLog => log !== null && log.kind === budget.kind && log.resetsAt === budget.resetsAt

const emptyLog = (budget: Budget): WakeLog => ({ kind: budget.kind, resetsAt: budget.resetsAt, samples: [] })

// 測り値を控えに足す。予算が違う控えは捨てて作り直し、1 時間より古い測り値を落とす。
// 予算が無いか、予算の枠の値が無ければ、控えをそのまま返す
export const recordSample = (log: WakeLog | null, budget: Budget | null, rateLimits: SessionRateLimit[], now: number): WakeLog | null => {
  if (budget === null) return log
  const window = rateLimits.find(one => one.kind === budget.kind)
  if (window === undefined) return log
  const base = isFor(log, budget) ? log : emptyLog(budget)
  const samples = [...base.samples.filter(one => one.at >= now - HOUR_MS), { at: now, percentUsed: window.percentUsed }]
  return { ...base, samples }
}

// セッションの状態が変わったときの、止まり始めた時刻。idle なら前の時刻を残し（無ければ now）、それ以外は null
export const idleSinceAfter = (prev: number | null, status: 'busy' | 'waiting' | 'idle', now: number): number | null =>
  status === 'idle' ? (prev ?? now) : null

const paceOf = (samples: Sample[], budget: Budget, now: number): Pace => {
  const recent = samples.filter(one => one.at >= now - HOUR_MS)
  const first = recent[0]
  const last = recent[recent.length - 1]
  if (first === undefined || last === undefined || last.at - first.at < MIN_PACE_MS) return { kind: 'unknown' }
  const span = last.at - first.at
  const used = last.percentUsed - first.percentUsed
  const projected = last.percentUsed + (used * (Date.parse(budget.resetsAt) - now)) / span
  return { kind: 'known', minutes: Math.round(span / MINUTE_MS), used, isReaching: used > 0 && projected >= budget.percent }
}

// 見回りで、起こす知らせを送るかを決める
export const decideWake = (input: { budget: Budget | null; log: WakeLog | null; me: string; idleSince: number | null; idleMs: number; now: number }): WakeDecision => {
  const { budget, log, me, idleSince, idleMs, now } = input
  if (budget === null || budget.sessionId !== me) return { kind: 'skip' }
  if (idleSince === null || now - idleSince < idleMs) return { kind: 'skip' }
  const samples = isFor(log, budget) ? log.samples : []
  const latest = samples[samples.length - 1]
  const rateLimits: SessionRateLimit[] = latest === undefined ? [] : [{ kind: budget.kind, percentUsed: latest.percentUsed }]
  const judged = judge(budget, rateLimits, now)
  if (latest === undefined || judged.kind === 'unmeasured') return { kind: 'wake', latest: null, pace: { kind: 'unknown' } }
  if (judged.kind !== 'below') return { kind: 'skip' }
  return { kind: 'wake', latest, pace: paceOf(samples, budget, now) }
}

const round1 = (value: number): number => Math.round(value * 10) / 10

const paceText = (pace: Pace): string => {
  if (pace.kind === 'unknown') return '直近の使用はまだ測れていない'
  const span = pace.minutes >= 60 ? '1時間' : `${pace.minutes}分`
  return `直近${span}の使用は ${round1(pace.used)}%で、このペースでは閾値まで${pace.isReaching ? '届く' : '届かない'}`
}

const FOLLOW = 'improve-week の SKILL.md の「止まったとき」の節に従って、どこまで終わったかを自問してから続きに入る。'

// 送る文
export const wakeMessage = (budget: Budget, wake: Wake, now: number): string => {
  const label = kindLabel(budget.kind)
  const { latest } = wake
  if (latest === null) return `[budget] 止まったまま時間がたった。${label}の使用率はまだ測れていない。${FOLLOW}`
  const age = now - latest.at
  const measured = age >= STALE_MS ? `${Math.round(age / MINUTE_MS)}分前の測りで、` : ''
  const hours = round1((Date.parse(budget.resetsAt) - now) / HOUR_MS)
  const head = `[budget] ${label}の枠の残り ${round1(100 - latest.percentUsed)}%（${measured}閾値 ${budget.percent}%まで ${round1(budget.percent - latest.percentUsed)}%）、リセットまで ${hours} 時間。`
  return `${head}${paceText(wake.pace)}。${FOLLOW}`
}
