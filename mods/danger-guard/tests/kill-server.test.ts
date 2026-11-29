import { expect, test, type TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]

// 動いている tmux のサーバー。キーはソケットの指定（-L mine）、値はサーバーの PID
type Servers = Record<string, number>

type Step = {
  command: string
  // このコマンドの前に、ほかで起きた変化の後のサーバー
  others?: Servers
  // このコマンドを実行した後のサーバー
  after?: Servers
  // このコマンドのあいだの、tmux への最初の何回の問い合わせを失敗させるか
  broken?: number
  // このコマンドのあいだの問い合わせが、サーバーの有無と関係ない誤りで失敗する
  isRefused?: boolean
  // このコマンドは、許可されずに実行されない。after は、許可を待つあいだにほかで起きた変化
  isRejected?: boolean
}

const START = 'tmux -L mine new-session -d -s a'
const KILL = 'tmux -L mine kill-server'
const MINE: Servers = { '-L mine': 100 }
const SOCK = '-S /tmp/x/sock'

// 状態を持つ偽の tmux。最後の手順の結果と、そこまでの手順が実行されたことを返す
const play = async ($: Parameters<TestBody>[0], on: On, before: Servers, steps: Step[]) => {
  let servers = before
  let step: Step = { command: '' }
  let queries = 0
  const output = (stdout: string, exitCode: number, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
  on('env.get', (_$, e) => ({ value: e.name === 'HOME' ? '/Users/p' : undefined }))
  on('session.cwd', () => ({ value: '/Users/p/github.com/o/app' }))
  on('process.run', (_$, e) => {
    if (queries++ < (step.broken ?? 0)) throw new Error('timed out')
    if (e.argv[0] !== 'tmux') throw new Error('timed out')
    if (step.isRefused === true) return output('', 1, 'error connecting to /tmp/x (Permission denied)\n')
    const pid = servers[`${e.argv[1]} ${e.argv[2]}`]
    return pid === undefined ? output('', 1, 'no server running on /tmp/x\n') : output(`${pid}\n`, 0)
  })
  on('tool.call', () => {
    servers = step.after ?? servers
    if (step.isRejected === true) return { deny: 'rejected' }
    return { result: 'ran' }
  })
  let called
  for (const [at, one] of steps.entries()) {
    step = one
    queries = 0
    servers = one.others ?? servers
    called = await $.tool.call({ tool: 'Bash', command: one.command })
    if (at < steps.length - 1 && one.isRejected !== true) expect(called.result).toBe('ran')
  }
  return called
}

const ALLOWED: { name: string; before?: Servers; steps: Step[] }[] = [
  { name: '前の呼び出しで起こしたサーバー', steps: [{ command: START, after: MINE }, { command: KILL }] },
  { name: '-S で起こしたサーバー', steps: [{ command: `tmux ${SOCK} new-session -d`, after: { [SOCK]: 100 } }, { command: `tmux ${SOCK} kill-server` }] },
  { name: 'new と書いて起こしたサーバー', steps: [{ command: 'tmux -Lmine new -d', after: MINE }, { command: KILL }] },
  { name: '同じコマンドの中で起こしたサーバー', steps: [{ command: `${START}; ${KILL}` }] },
  { name: '起こした後に、もう無くなったサーバー', steps: [{ command: START, after: MINE }, { command: KILL, others: {} }] },
  { name: '1 つの tmux で起こして止める', steps: [{ command: 'tmux -L mine new-session -d \\; kill-server' }] },
  { name: 'TMUX_TMPDIR は、-S のソケットを変えない', steps: [{ command: `TMUX_TMPDIR=/x tmux ${SOCK} new-session -d; tmux ${SOCK} kill-server` }] },
  { name: '問い合わせに失敗しても、new-session は実行する', steps: [{ command: START, broken: Infinity }] },
]

for (const one of ALLOWED) {
  test(`通す: ${one.name}`, async ($, on) => {
    const called = await play($, on, one.before ?? {}, one.steps)

    expect(called?.result).toBe('ran')
  })
}

const NOT_STARTED = 'this session did not start'

const DENIED: { name: string; before?: Servers; steps: Step[]; why?: string }[] = [
  { name: '起こしていないサーバー', before: MINE, steps: [{ command: KILL }] },
  { name: 'もうあるサーバーに足しただけ', before: MINE, steps: [{ command: START }, { command: KILL }] },
  { name: 'もうあるサーバーに、同じコマンドの中で足しただけ', before: MINE, steps: [{ command: `${START}; ${KILL}` }] },
  { name: '起こせなかった後に、ほかが起こしたサーバー', steps: [{ command: START }, { command: KILL, others: MINE }] },
  { name: '別のソケット', before: { '-L other': 200 }, steps: [{ command: START, after: { ...MINE, '-L other': 200 } }, { command: 'tmux -L other kill-server' }] },
  { name: '同じコマンドの中の、別のソケット', before: { '-L other': 200 }, steps: [{ command: `${START}; tmux -L other kill-server` }] },
  { name: '起こした後に、別のサーバーに入れ替わった', steps: [{ command: START, after: MINE }, { command: KILL, others: { '-L mine': 300 } }] },
  { name: '起こすより前に止める', steps: [{ command: `${KILL}; ${START}` }] },
  { name: '既定のサーバーの kill-server を続ける', steps: [{ command: START, after: MINE }, { command: `${KILL}; tmux kill-server` }], why: 'no -L or -S' },
  { name: '後ろの kill-session -a', steps: [{ command: START, after: MINE }, { command: `${KILL}; tmux -L mine kill-session -a` }], why: 'other than the one you started' },
  { name: '1 つの tmux に kill-session と kill-server をつなぐ', before: MINE, steps: [{ command: 'tmux -L mine kill-session -t a \\; kill-server' }] },
  { name: '止める前の問い合わせに失敗', steps: [{ command: START, after: MINE }, { command: KILL, broken: Infinity }] },
  { name: '同じコマンドの中で起こすが、問い合わせに失敗', steps: [{ command: `${START}; ${KILL}`, broken: Infinity }] },
  { name: '起こしていない、サーバーも無いソケット', steps: [{ command: KILL }] },
  { name: 'サーバーの有無と関係ない誤りは、無いと読まない', steps: [{ command: START, after: MINE }, { command: KILL, isRefused: true }] },
  { name: '実行されなかった new-session の後に、ほかが起こしたサーバー', steps: [{ command: START, isRejected: true, after: MINE }, { command: KILL }] },
  { name: '前にある別の判定が失敗しても、kill-server は調べる', before: MINE, steps: [{ command: `pkill -f x; ${KILL}` }] },
  { name: 'TMUX_TMPDIR を前置きした -L', steps: [{ command: START, after: MINE }, { command: `TMUX_TMPDIR=/x ${KILL}` }], why: 'TMUX_TMPDIR' },
  { name: 'TMUX_TMPDIR を export した後の -L', steps: [{ command: START, after: MINE }, { command: `export TMUX_TMPDIR=/x; ${KILL}` }], why: 'TMUX_TMPDIR' },
  { name: 'env で TMUX_TMPDIR を渡した -L', steps: [{ command: START, after: MINE }, { command: `env TMUX_TMPDIR=/x ${KILL}` }], why: 'TMUX_TMPDIR' },
  { name: '起こす前の問い合わせの失敗は、サーバーが無いと読まない', before: MINE, steps: [{ command: START, broken: 1 }, { command: KILL }] },
]

for (const one of DENIED) {
  test(`止める: ${one.name}`, async ($, on) => {
    const called = await play($, on, one.before ?? {}, one.steps)

    expect(called?.result).toBeUndefined()
    expect(called?.deny).toContain(one.why ?? NOT_STARTED)
  })
}

test('拒否の文は、見分けたソケットの指定と、代わりの打ち方を書く', async ($, on) => {
  const called = await play($, on, MINE, [{ command: KILL }])

  expect(called?.deny).toContain('saw -L mine')
  expect(called?.deny).toContain('tmux -L mine kill-session -t <')
  expect(called?.deny).toContain('`! <command>`')
})
