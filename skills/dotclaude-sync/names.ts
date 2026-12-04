// コミットメッセージに、公開しない名前（ほかのプロジェクトの名前、セッションの ID）が入っていないかを見る。
// 名前は dotclaude-ledger の記録から集める。sync.ts の commit が使う
import { readFileSync } from 'node:fs'

// 名前をどこから取ったか。
// WHY 出どころで扱いを分ける: github.com/<組織>/<リポジトリ> は案件の名前そのもの。
//   それ以外の cwd の末尾（~/.claude/projects/…/memory など）は、一般の語のことが多い
export type NameSource = { kind: 'session' } | { kind: 'repo'; cwd: string } | { kind: 'dir'; cwd: string }

// ledger は、その名前を取った記録のファイル名
export type PrivateName = { word: string; ledger: string; source: NameSource }

// 短い名前は一般の語に当たりすぎるので名前にしない
const MIN_LENGTH = 4

// claude-deck のワークスペースのパスを、元のリポジトリのパス（…/github.com/<組織>/<リポジトリ>）に戻す。
// ワークスペースでないか、元のリポジトリが見つからなければ、そのまま返す。
// WHY 戻す: ワークスペースのパスは …/claude-deck/workspace/-Users-x-github.com-<組織>-<リポジトリ>/<名前> の形で、
//   github.com の後が - なので、戻さないと組織名とリポジトリ名を拾えない
// WHY 実在で区切りを決める: 組織名とリポジトリ名の中にも - が入るので、文字列だけではどこで切るかが決まらない
export const repoPathOf = (cwd: string, exists: (path: string) => boolean): string => {
  const encoded = cwd.match(/\/claude-deck\/workspace\/([^/]+)/)?.[1]
  const at = encoded?.indexOf('-github.com-') ?? -1
  if (encoded === undefined || at === -1) return cwd
  const parent = `${encoded.slice(0, at).replaceAll('-', '/')}/github.com`
  const rest = encoded.slice(at + '-github.com-'.length)
  for (const [index, char] of [...rest].entries()) {
    if (char !== '-') continue
    const path = `${parent}/${rest.slice(0, index)}/${rest.slice(index + 1)}`
    if (exists(path)) return path
  }
  return cwd
}

// 名前の出どころの強さ。同じ語が 2 か所から取れたら、強い方を残す（止める側を残す）
const STRENGTH: { [kind in NameSource['kind']]: number } = { session: 2, repo: 1, dir: 0 }

// root は dotclaude のリポジトリのパス（…/github.com/<自分の組織>/dotclaude）。
// toRepoPath は、記録の cwd を元のリポジトリのパスに戻す関数（repoPathOf に実在の確かめを渡したもの）
export const privateNames = (
  records: { ledger: string; session: string; cwd: string }[],
  root: string,
  toRepoPath: (cwd: string) => string = cwd => cwd,
): PrivateName[] => {
  const ownRoot = toRepoPath(root)
  const ownOwner = ownRoot.match(/github\.com\/([^/]+)\//)?.[1]
  const byWord = new Map<string, PrivateName>()
  const add = (name: PrivateName): void => {
    const key = name.word.toLowerCase()
    const found = byWord.get(key)
    if (found === undefined || STRENGTH[name.source.kind] > STRENGTH[found.source.kind]) byWord.set(key, name)
  }
  for (const { ledger, session, cwd } of records) {
    add({ word: session, ledger, source: { kind: 'session' } })
    const path = toRepoPath(cwd)
    if (path === ownRoot || path.startsWith(`${ownRoot}/`)) continue
    const repo = path.match(/github\.com\/([^/]+)\/([^/]+)/)
    const source: NameSource = repo === null ? { kind: 'dir', cwd } : { kind: 'repo', cwd }
    const words = repo === null ? [path.slice(path.lastIndexOf('/') + 1)] : [repo[1] ?? '', repo[2] ?? '']
    for (const word of words) if (word.length >= MIN_LENGTH && word !== ownOwner) add({ word, ledger, source })
  }
  return [...byWord.values()]
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// WHY 語の境界で取る: 部分文字列で取ると、"deck" が "decking" に当たる。日本語の文字は境界として扱う
// WHY 大文字小文字を無視する: 名前が小文字のリポジトリでも、メッセージでは頭を大文字で書きやすい。区別すると素通りする
const appears = (message: string, word: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9])${escape(word)}(?![A-Za-z0-9])`, 'i').test(message)

// 当たった名前を、止めるものと警告にとどめるものに分ける。
// 警告にするのは、ディレクトリ名から取った名前で、辞書にある一般の語だけ。
// WHY NOT リポジトリ名と組織名を警告にする: 案件の名前が一般の語（atlas など）でも、それは案件の名前なので止める
export const screenMessage = (
  message: string,
  names: PrivateName[],
  isCommonWord: (word: string) => boolean,
): { blocked: PrivateName[]; warned: PrivateName[] } => {
  const hits = names.filter(name => appears(message, name.word))
  const isWarning = (name: PrivateName): boolean => name.source.kind === 'dir' && isCommonWord(name.word)
  return { blocked: hits.filter(name => !isWarning(name)), warned: hits.filter(isWarning) }
}

// 辞書（macOS の /usr/share/dict/words）の小文字の行を一般の語とみなす。
// WHY 小文字の行だけ: 頭が大文字の行は固有名詞で、案件の名前と重なりうる
// WHY 読めなければ一般の語は無いとみなす: 辞書の無い機械で、名前が警告に落ちて通らないように、全部を止める扱いにする
export const loadCommonWords = (path: string): ((word: string) => boolean) => {
  let words: Set<string>
  try {
    words = new Set(readFileSync(path, 'utf8').split('\n').filter(line => line !== '' && line === line.toLowerCase()))
  } catch {
    words = new Set()
  }
  return word => words.has(word.toLowerCase())
}

export const describeName = (name: PrivateName): string => {
  switch (name.source.kind) {
    case 'session':
      return `"${name.word}"（記録 ${name.ledger} のセッションの ID）`
    case 'repo':
      return `"${name.word}"（記録 ${name.ledger} の cwd ${name.source.cwd} のリポジトリの名前）`
    case 'dir':
      return `"${name.word}"（記録 ${name.ledger} の cwd ${name.source.cwd} のディレクトリの名前）`
  }
}
