import { describe, expect, test } from 'bun:test'
import { type Row, formatRows, notReadyMessage, rowsOf, waitReady } from './metrics'

describe('rowsOf', () => {
  test.each<{ name: string; body: unknown; want: Row[] }>([
    {
      name: '値の大きい順に並べる',
      body: { data: { result: [{ metric: { tool_name: 'Read' }, value: [1, '10'] }, { metric: { tool_name: 'Bash' }, value: [1, '99.5'] }] } },
      want: [
        { labels: { tool_name: 'Bash' }, value: 99.5 },
        { labels: { tool_name: 'Read' }, value: 10 },
      ],
    },
    { name: 'ラベルの無い行は空のラベル', body: { data: { result: [{ metric: {}, value: [1, '3'] }] } }, want: [{ labels: {}, value: 3 }] },
    { name: '数でない値は落とす', body: { data: { result: [{ metric: {}, value: [1, 'NaN'] }] } }, want: [] },
    { name: '形の違う答え', body: { status: 'error' }, want: [] },
  ])('$name', ({ body, want }) => {
    expect(rowsOf(body)).toEqual(want)
  })
})

test('formatRows はラベルが無ければ - を出し、上位だけを出す', () => {
  const rows: Row[] = [
    { labels: { skill_name: 'review-code' }, value: 1234.4 },
    { labels: {}, value: 10 },
    { labels: { skill_name: 'x' }, value: 1 },
  ]
  expect(formatRows(rows, ['skill_name'], 2)).toBe(`${'1,234'.padStart(14)}  review-code\n${'10'.padStart(14)}  -`)
})

describe('waitReady', () => {
  // readyAt: そのサーバーが何回目の試しで ready になるか。null は最後までならない
  test.each<{ name: string; readyAt: { [server: string]: number | null }; attempts: number; want: { notReady: string[]; sleeps: number; calls: { [server: string]: number } } }>([
    { name: '全部が1回目で ready', readyAt: { a: 1, b: 1 }, attempts: 5, want: { notReady: [], sleeps: 0, calls: { a: 1, b: 1 } } },
    { name: '途中で ready になれば、ready のものは確かめ直さない', readyAt: { a: 3, b: 1 }, attempts: 5, want: { notReady: [], sleeps: 2, calls: { a: 3, b: 1 } } },
    { name: '最後まで ready にならないものだけを返す', readyAt: { a: null, b: 2 }, attempts: 5, want: { notReady: ['a'], sleeps: 4, calls: { a: 5, b: 2 } } },
    { name: '最後の試しで ready', readyAt: { a: 5, b: 5 }, attempts: 5, want: { notReady: [], sleeps: 4, calls: { a: 5, b: 5 } } },
    { name: '1回だけで失敗したら sleep しない', readyAt: { a: null }, attempts: 1, want: { notReady: ['a'], sleeps: 0, calls: { a: 1 } } },
  ])('$name', async ({ readyAt, attempts, want }) => {
    const calls: { [server: string]: number } = {}
    let sleeps = 0
    const notReady = await waitReady(
      Object.keys(readyAt),
      async server => {
        calls[server] = (calls[server] ?? 0) + 1
        const at = readyAt[server]
        return at !== null && at !== undefined && calls[server] >= at
      },
      { attempts, sleep: async () => void sleeps++ },
    )
    expect({ notReady, sleeps, calls }).toEqual(want)
  })

  test('isReady が reject しても、ready でないとして試しを続ける', async () => {
    let calls = 0
    const rejecting = (): Promise<boolean> => {
      calls++
      return Promise.reject(new Error('ECONNREFUSED'))
    }
    const notReady = await waitReady(['a'], rejecting, { attempts: 3, sleep: async () => {} })
    expect({ notReady, calls }).toEqual({ notReady: ['a'], calls: 3 })
  })
})

test.each<{ urls: string[]; want: string }>([
  { urls: ['http://127.0.0.1:3100/ready'], want: 'ready が返らない: http://127.0.0.1:3100/ready。xmetrics のコンテナが動いているかを /opt/podman/bin/podman ps で確かめる' },
  {
    urls: ['http://127.0.0.1:9090/-/ready', 'http://127.0.0.1:3100/ready'],
    want: 'ready が返らない: http://127.0.0.1:9090/-/ready, http://127.0.0.1:3100/ready。xmetrics のコンテナが動いているかを /opt/podman/bin/podman ps で確かめる',
  },
])('notReadyMessage は届かなかった URL と次のコマンドを出す（$urls）', ({ urls, want }) => {
  expect(notReadyMessage(urls)).toBe(want)
})
