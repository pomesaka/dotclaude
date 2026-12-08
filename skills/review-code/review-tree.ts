// レビューする revision を、レビューごとに新しいフォルダへ書き出し、テストやビルドの道具をそのフォルダの中だけで走らせる。
//
//   bun review-tree.ts export <リポジトリか workspace のパス> <revision>
//     -> 書き出したフォルダのパスを 1 行で出す
//   bun review-tree.ts run <書き出したフォルダ> [--timeout <秒>] -- <コマンド> [引数...]
//     -> そのフォルダを cwd にしてコマンドを走らせ、出力と終了コードをそのまま返す
//
// 終了コード: export は 0 書き出せた、1 jj か git が失敗、2 引数の誤り。run は走らせたコマンドの終了コード、124 時間切れ、2 引数の誤り
//
// WHY: レビューのエージェントが、テストを走らせる場所を毎回自分で決めていた。取り込み用の作業コピーで moon test を走らせて
//   取り込みのビルドとぶつかり（mise exec -C で本体の作業コピーも使った）、共有の scratchpad/tree を別のレビューの差分で上書きした（2026-12）。
//   書き出す先をレビューごとに新しく作り、走らせる場所をこのフォルダに固定する
// WHY git archive: jj の git の保存先には、どの revision のコミットも入っている。ファイルごとの jj file show とリダイレクトは、
//   パスの引用を誤ると中身の無いファイルを書いた。git archive は .gitattributes の export-ignore のファイルと submodule を書き出さないので、
//   作業コピーとテストの結果が食い違ったら、まずそれを疑う
// WHY --ignore-working-copy: ほかのセッションの workspace の @ を、このスクリプトが取り込んで書き換えないようにする
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'

const MARKER = '.review-tree.json'
// WHY 100 秒: エージェントは Bash を既定の 120 秒で呼ぶことが多い。殺される前に自分で切って、途中までの出力を返す
const DEFAULT_TIMEOUT_SECONDS = 100

export const treesRoot = (home: string): string => join(home, '.claude', 'tmp', 'review-trees')

// フォルダの外を指してよいパス。捨てる出力の先
const ALLOWED_OUTSIDE = new Set(['/dev/null'])

const isOutside = (word: string, tree: string, home: string): boolean => {
  if (ALLOWED_OUTSIDE.has(word)) return false
  const opened = word === '~' || word.startsWith('~/') ? home + word.slice(1) : word
  const inside = relative(tree, resolve(tree, opened))
  return inside.startsWith('..') || isAbsolute(inside)
}

// 引数のうち、書き出したフォルダの外を指すパスを含むもの。-C /w/repo、-C/w/repo、--cwd=/w/repo、--cwd:/w/x、~/github.com/x、../x で、
// ほかの作業コピーを使わせない。引数を空白と区切りの記号で語に分け、語そのものと、- で始まる語（-C/w/repo）の中の最初の / か ~ から後ろを、
// フォルダから解いて確かめる。- で始まらない語（pomesaka/xcel/src）の途中の / は、相対パスの区切りなので切り出さない。
// WHY /usr/bin のようなシステムのパスも止める: 走らせる道具は PATH で引けるので、パスで渡す要るのはフォルダの中の物だけだ
export const outsidePaths = (argv: string[], tree: string, home: string): string[] =>
  argv.filter(arg =>
    arg
      .split(/[\s=:;&|()<>'"`]+/)
      .filter(word => word !== '')
      .some(word => {
        const at = word.startsWith('-') ? word.search(/[/~]/) : -1
        return isOutside(word, tree, home) || (at > 0 && isOutside(word.slice(at), tree, home))
      }),
  )

// シェルに渡す呼び出し。sh -c の中の cd や $HOME は、語を調べても塞ぎきれない（引数の無い cd は HOME へ移る）
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh'])
export const shellIn = (argv: string[]): string | null => argv.find(arg => SHELLS.has(basename(arg))) ?? null

export type RunArgs = { tree: string; timeoutSeconds: number; argv: string[] }

export const runArgsOf = (args: string[]): RunArgs | string => {
  const split = args.indexOf('--')
  if (split === -1) return 'run は -- の後ろに走らせるコマンドを書く: run <フォルダ> [--timeout <秒>] -- <コマンド>'
  const head = args.slice(0, split)
  const argv = args.slice(split + 1)
  const tree = head[0]
  if (tree === undefined || argv.length === 0) return 'run <フォルダ> [--timeout <秒>] -- <コマンド> の形で呼ぶ'
  if (head.length === 1) return { tree, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS, argv }
  const seconds = Number(head[2])
  if (head.length !== 3 || head[1] !== '--timeout' || !Number.isInteger(seconds) || seconds <= 0) return '--timeout には正の整数の秒を渡す'
  return { tree, timeoutSeconds: seconds, argv }
}

const fail = (code: number, lines: string[]): never => {
  console.error(lines.join('\n'))
  process.exit(code)
}

const capture = (argv: string[]): string => {
  const ran = Bun.spawnSync(argv, { stdout: 'pipe', stderr: 'pipe' })
  if (ran.exitCode !== 0) fail(1, [`${argv.join(' ')} が終了コード ${ran.exitCode} で失敗した。`, ran.stderr.toString().trim()])
  return ran.stdout.toString().trim()
}

const exportTree = (repo: string, rev: string, home: string): void => {
  const jj = ['jj', '--ignore-working-copy', '-R', repo]
  const ids = capture([...jj, 'log', '--no-graph', '-r', rev, '-T', 'commit_id ++ " " ++ change_id.short(8) ++ "\\n"']).split('\n')
  if (ids.length !== 1) fail(2, [`revision ${rev} は ${ids.length} 個の revision を指す。1 個を指す変更 ID かコミット ID を渡す。`])
  const [commit, change] = (ids[0] ?? '').split(' ')
  if (commit === undefined || change === undefined) return fail(1, [`jj log の出力を読めなかった: ${ids[0]}`])
  const gitDir = capture([...jj, 'git', 'root'])
  mkdirSync(treesRoot(home), { recursive: true })
  const tree = mkdtempSync(join(treesRoot(home), `${change}-`))
  const archive = Bun.spawnSync(['git', '--git-dir', gitDir, 'archive', '--format=tar', commit], { stdout: 'pipe', stderr: 'pipe' })
  if (archive.exitCode !== 0) fail(1, [`git archive ${commit} が失敗した。`, archive.stderr.toString().trim()])
  const tar = Bun.spawnSync(['tar', '-x', '-C', tree], { stdin: archive.stdout, stdout: 'pipe', stderr: 'pipe' })
  if (tar.exitCode !== 0) fail(1, [`tar で ${tree} に展開できなかった。`, tar.stderr.toString().trim()])
  writeFileSync(join(tree, MARKER), `${JSON.stringify({ repo: resolve(repo), rev, commit, change })}\n`)
  console.log(tree)
  console.error(`revision ${change}（commit ${commit.slice(0, 12)}）を書き出した。テストとビルドは run ${tree} -- <コマンド> で走らせる。`)
}

const runInTree = async (args: RunArgs, home: string): Promise<void> => {
  const root = realpathSync(treesRoot(home))
  const tree = existsSync(args.tree) ? realpathSync(args.tree) : args.tree
  if (relative(root, tree).includes('/') || relative(root, tree).startsWith('..') || !existsSync(join(tree, MARKER))) {
    fail(2, [`${args.tree} は export で書き出したフォルダでない。先に export <リポジトリ> <revision> で書き出し、出たパスを渡す。`])
  }
  const shell = shellIn(args.argv)
  if (shell !== null) {
    fail(2, [`シェル（${shell}）を通しては走らせない。テストやビルドの道具を直接渡す（例: -- mise exec -- moon test -p <パッケージ>）。`])
  }
  const outside = outsidePaths(args.argv, tree, home)
  if (outside.length > 0) {
    fail(2, [`書き出したフォルダの外を指す引数がある: ${outside.join(' ')}`, 'ほかの作業コピーでは走らせない。フォルダの中の相対パスで指定する。'])
  }
  const [program, ...rest] = args.argv
  if (program === undefined) return fail(2, ['走らせるコマンドが無い'])
  // WHY MISE_TRUSTED_CONFIG_PATHS: 書き出したフォルダの mise の設定は信頼されておらず、mise exec が止まる。信頼をこのフォルダに限って渡す
  // WHY detached: 時間切れのとき、mise exec から moon test と続く孫のプロセスまで、プロセスグループごと止める
  const child = spawn(program, rest, { cwd: tree, env: { ...process.env, MISE_TRUSTED_CONFIG_PATHS: tree }, stdio: 'inherit', detached: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    if (child.pid !== undefined) process.kill(-child.pid, 'SIGTERM')
  }, args.timeoutSeconds * 1000)
  const code = await new Promise<number>(done => {
    child.on('error', error => {
      console.error(`${program} を起動できなかった: ${error.message}`)
      done(127)
    })
    child.on('exit', (exitCode, signal) => done(exitCode ?? (signal === null ? 1 : 128)))
  })
  clearTimeout(timer)
  if (timedOut) {
    console.error(`${args.timeoutSeconds} 秒で切った（${basename(tree)}）。対象のパッケージやテストを絞るか、Bash の timeout を延ばして --timeout <秒> を渡す。`)
    process.exit(124)
  }
  process.exit(code)
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const home = homedir()
  if (command === 'export' && rest.length === 2) exportTree(rest[0] ?? '', rest[1] ?? '', home)
  else if (command === 'run') {
    const args = runArgsOf(rest)
    if (typeof args === 'string') fail(2, [args])
    else await runInTree(args, home)
  } else fail(2, ['使い方: export <リポジトリ> <revision> | run <フォルダ> [--timeout <秒>] -- <コマンド>'])
}
