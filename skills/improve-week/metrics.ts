// xmetrics（Claude Code の OpenTelemetry を受ける手元の Prometheus と Loki）から、直近の時間とトークンのかかり方を読む。
// 性能を直す所を探す材料にする。どこを直すかは、読んだエージェントが決める。
//
//   bun metrics.ts [--days 7]
//
// Prometheus か Loki が、間を空けて数回確かめても ready を返さなければ、届かなかった URL と
// 次に確かめるコマンドを書いて 1 で終わる。指標と属性の名前は
// ~/github.com/pomesaka/xmetrics/docs/otel-metrics-reference.md にある
const PROMETHEUS = { base: 'http://127.0.0.1:9090', readyPath: '/-/ready' }
const LOKI = { base: 'http://127.0.0.1:3100', readyPath: '/ready' }
const SERVICE = '{service_name="claude-code"}'

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value ? Reflect.get(value, key) : undefined

export type Row = { labels: { [key: string]: string }; value: number }

// Prometheus と Loki の instant query の答え（resultType vector）を行にする。値の大きい順
export const rowsOf = (body: unknown): Row[] => {
  const result = field(field(body, 'data'), 'result')
  if (!Array.isArray(result)) return []
  const rows = result.flatMap(item => {
    const pair = field(item, 'value')
    const value = Array.isArray(pair) ? Number(pair[1]) : Number.NaN
    const metric = field(item, 'metric')
    if (!Number.isFinite(value) || typeof metric !== 'object' || metric === null) return []
    const labels = Object.fromEntries(Object.entries(metric).flatMap(([key, label]) => (typeof label === 'string' ? [[key, label]] : [])))
    return [{ labels, value }]
  })
  return rows.sort((a, b) => b.value - a.value)
}

export const formatRows = (rows: Row[], keys: string[], top: number): string =>
  rows
    .slice(0, top)
    .map(row => `${Math.round(row.value).toLocaleString('en-US').padStart(14)}  ${keys.map(key => row.labels[key] ?? '-').join('  ')}`)
    .join('\n')

type Server = { base: string; readyPath: string }

const readyUrl = ({ base, readyPath }: Server): string => `${base}${readyPath}`

const isReady = async (server: Server): Promise<boolean> => {
  const ready = await fetch(readyUrl(server), { signal: AbortSignal.timeout(3_000) }).catch(() => null)
  return ready !== null && ready.ok
}

// ready を確かめる回数と間。
// WHY 待ち直す: 動いている xmetrics でも、1 回目だけ ready が返らず、すぐ後の再実行で通ったことがある（2026-12）
const READY_ATTEMPTS = 5
const READY_INTERVAL_MS = 2_000

// ready にならないサーバーを、間を空けて attempts 回まで確かめ直す。最後まで ready にならなかったものを返す
export const waitReady = async <T>(
  servers: T[],
  isReadyOf: (server: T) => Promise<boolean>,
  { attempts, sleep }: { attempts: number; sleep: () => Promise<void> },
): Promise<T[]> => {
  let pending = servers
  for (let attempt = 1; attempt <= attempts && pending.length > 0; attempt++) {
    if (attempt > 1) await sleep()
    // WHY reject を ready でないとして扱う: 投げると、届かなかった URL とコマンドの文が出ないまま落ちる
    const ready = await Promise.all(pending.map(server => isReadyOf(server).catch(() => false)))
    pending = pending.filter((_, i) => ready[i] !== true)
  }
  return pending
}

// WHY NOT「動いていない」と書く: 届かない理由は、止まっている以外にも起動の途中や一時の遅れがある。
//   言い切ると、読んだエージェントが確かめずに諦める
export const notReadyMessage = (urls: string[]): string =>
  `ready が返らない: ${urls.join(', ')}。xmetrics のコンテナが動いているかを /opt/podman/bin/podman ps で確かめる`

// 失敗は投げずに理由の文で返す。並べて投げたクエリの1つが先に落ちても、捕まらない reject で終了コードが 1 にならないように
const query = async (base: string, path: string, promql: string): Promise<Row[] | string> => {
  const url = `${base}${path}?${new URLSearchParams({ query: promql, time: String(Math.floor(Date.now() / 1000)) })}`
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!answer.ok) return `取れなかった: ${answer.status} ${await answer.text()}`
    return rowsOf(await answer.json())
  } catch (error) {
    return `取れなかった: ${String(error)}`
  }
}

const main = async (args: string[]): Promise<void> => {
  const daysAt = args.indexOf('--days')
  const days = daysAt === -1 ? 7 : Number(args[daysAt + 1])
  if (!Number.isInteger(days) || days <= 0) {
    console.error('使い方: bun metrics.ts [--days 7]')
    process.exit(2)
  }
  const range = `${days}d`
  const down = await waitReady([PROMETHEUS, LOKI], isReady, { attempts: READY_ATTEMPTS, sleep: () => Bun.sleep(READY_INTERVAL_MS) })
  if (down.length > 0) {
    console.log(notReadyMessage(down.map(readyUrl)))
    process.exit(1)
  }
  const prometheus = (promql: string) => query(PROMETHEUS.base, '/api/v1/query', promql)
  const loki = (logql: string) => query(LOKI.base, '/loki/api/v1/query', logql)
  const sections: { title: string; keys: string[]; rows: Promise<Row[] | string> }[] = [
    {
      title: `トークン（種類とモデルごと、${range}）`,
      keys: ['type', 'model'],
      rows: prometheus(`sum by (type, model) (increase({__name__="claude_code.token.usage_tokens_total"}[${range}]))`),
    },
    {
      title: `スキルごとの API の所要時間の合計（ミリ秒、${range}）`,
      keys: ['skill_name'],
      rows: loki(`sum by (skill_name) (sum_over_time(${SERVICE} | event_name="api_request" | unwrap duration_ms [${range}]))`),
    },
    {
      title: `スキルごとの読んだキャッシュのトークン（${range}）`,
      keys: ['skill_name'],
      rows: loki(`sum by (skill_name) (sum_over_time(${SERVICE} | event_name="api_request" | unwrap cache_read_tokens [${range}]))`),
    },
    {
      title: `道具ごとの所要時間の合計（ミリ秒、${range}）`,
      keys: ['tool_name'],
      rows: loki(`sum by (tool_name) (sum_over_time(${SERVICE} | event_name="tool_result" | unwrap duration_ms [${range}]))`),
    },
    {
      title: `道具ごとの失敗の数（${range}）`,
      keys: ['tool_name'],
      rows: loki(`sum by (tool_name) (count_over_time(${SERVICE} | event_name="tool_result" | success="false" [${range}]))`),
    },
    {
      title: `所要時間の長いセッション（API の合計、ミリ秒、${range}）`,
      keys: ['session_id'],
      rows: loki(`topk(10, sum by (session_id) (sum_over_time(${SERVICE} | event_name="api_request" | unwrap duration_ms [${range}])))`),
    },
  ]
  for (const section of sections) {
    console.log(`\n== ${section.title}`)
    const rows = await section.rows
    console.log(typeof rows === 'string' ? rows : formatRows(rows, section.keys, 15) || '（0 件）')
  }
}

if (import.meta.main) await main(process.argv.slice(2))
