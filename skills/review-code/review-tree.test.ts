import { expect, test } from 'bun:test'

import { outsidePaths, runArgsOf, shellIn, type RunArgs } from './review-tree'

const HOME = '/home/u'
const TREE = '/home/u/.claude/tmp/review-trees/abcd1234-x1'

test.each<{ name: string; argv: string[]; want: string[] }>([
  { name: '相対のパスは見ない', argv: ['moon', 'test', '-p', 'pomesaka/xcel/src/xlsx'], want: [] },
  { name: 'フォルダの中の絶対パス', argv: ['moon', 'test', `${TREE}/src`], want: [] },
  { name: 'フォルダそのもの', argv: ['bun', 'test', TREE], want: [] },
  { name: '-C で本体の作業コピー', argv: ['mise', 'exec', '-C', '/home/u/github.com/pomesaka/xcel', '--', 'moon', 'test'], want: ['/home/u/github.com/pomesaka/xcel'] },
  { name: '--cwd= の形', argv: ['bun', 'test', '--cwd=/w/pm-land'], want: ['--cwd=/w/pm-land'] },
  { name: '~ で始まるパス', argv: ['cargo', 'test', '--manifest-path', '~/github.com/x/Cargo.toml'], want: ['~/github.com/x/Cargo.toml'] },
  { name: '.. で外へ出る絶対パス', argv: ['moon', 'test', `${TREE}/../other`], want: [`${TREE}/../other`] },
  { name: '名前の頭だけ同じ隣のフォルダ', argv: ['moon', 'test', `${TREE}x/src`], want: [`${TREE}x/src`] },
  { name: 'sh -c の中の cd', argv: ['sh', '-c', 'cd /w/pm-land && moon test'], want: ['cd /w/pm-land && moon test'] },
  { name: '相対の .. で外へ出る', argv: ['moon', 'test', '-p', '../../other'], want: ['../../other'] },
  { name: 'sh -c の中で閉じた相対パス', argv: ['sh', '-c', 'moon test -p src/xlsx 2>&1'], want: [] },
  { name: '--manifest-path= の中の ~', argv: ['cargo', 'test', '--manifest-path=~/x/Cargo.toml'], want: ['--manifest-path=~/x/Cargo.toml'] },
  { name: 'オプションにくっついた絶対パス', argv: ['git', '-C/w/repo', 'status'], want: ['-C/w/repo'] },
  { name: ': でつないだ絶対パス', argv: ['bun', 'test', '--cwd:/w/x'], want: ['--cwd:/w/x'] },
  { name: '- で始まらない語の途中の / は相対パス', argv: ['moon', 'test', '-p', 'pomesaka/xcel/src/xlsx'], want: [] },
  { name: '/dev/null は通す', argv: ['moon', 'test', '--output', '/dev/null'], want: [] },
  { name: 'システムのパスも外', argv: ['cargo', 'test', '--manifest-path', '/usr/bin/x'], want: ['/usr/bin/x'] },
])('outsidePaths: $name', ({ argv, want }) => {
  expect(outsidePaths(argv, TREE, HOME)).toEqual(want)
})

test.each<{ name: string; args: string[]; want: RunArgs | 'error' }>([
  { name: '既定の時間切れ', args: [TREE, '--', 'moon', 'test'], want: { tree: TREE, timeoutSeconds: 100, argv: ['moon', 'test'] } },
  { name: '--timeout を渡す', args: [TREE, '--timeout', '300', '--', 'moon', 'test'], want: { tree: TREE, timeoutSeconds: 300, argv: ['moon', 'test'] } },
  { name: '-- が無い', args: [TREE, 'moon', 'test'], want: 'error' },
  { name: 'コマンドが無い', args: [TREE, '--'], want: 'error' },
  { name: '--timeout が数でない', args: [TREE, '--timeout', 'x', '--', 'moon'], want: 'error' },
  { name: 'コマンドの中の -- はそのまま', args: [TREE, '--', 'mise', 'exec', '--', 'moon', 'test'], want: { tree: TREE, timeoutSeconds: 100, argv: ['mise', 'exec', '--', 'moon', 'test'] } },
])('runArgsOf: $name', ({ args, want }) => {
  const got = runArgsOf(args)
  if (want === 'error') expect(typeof got).toBe('string')
  else expect(got).toEqual(want)
})

test.each<{ name: string; argv: string[]; want: string | null }>([
  { name: 'sh -c', argv: ['sh', '-c', 'cd && moon test'], want: 'sh' },
  { name: 'mise exec の後ろの bash', argv: ['mise', 'exec', '--', 'bash', '-c', 'moon test'], want: 'bash' },
  { name: '絶対パスの zsh', argv: ['/bin/zsh', '-c', 'x'], want: '/bin/zsh' },
  { name: '道具を直接', argv: ['mise', 'exec', '--', 'moon', 'test'], want: null },
])('shellIn: $name', ({ argv, want }) => {
  expect(shellIn(argv)).toBe(want)
})
