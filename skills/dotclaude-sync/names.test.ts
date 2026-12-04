// 名前はどれも架空の語。公開のリポジトリなので、本物の案件名を書かない
import { describe, expect, test } from 'bun:test'
import { describeName, type PrivateName, privateNames, repoPathOf, screenMessage } from './names'

const root = '/Users/x/github.com/acme/dotclaude'

describe('privateNames', () => {
  test.each<{ name: string; cwd: string; want: PrivateName[] }>([
    { name: 'dotclaude 自身はセッションの ID だけ', cwd: root, want: [] },
    { name: 'dotclaude の下のワークスペースもセッションの ID だけ', cwd: `${root}/workspace/w1`, want: [] },
    {
      name: 'github.com の組織名とリポジトリ名',
      cwd: '/Users/x/github.com/zorbcorp/quillnet',
      want: [
        { word: 'zorbcorp', ledger: 'l.jsonl', source: { kind: 'repo', cwd: '/Users/x/github.com/zorbcorp/quillnet' } },
        { word: 'quillnet', ledger: 'l.jsonl', source: { kind: 'repo', cwd: '/Users/x/github.com/zorbcorp/quillnet' } },
      ],
    },
    {
      name: '自分の組織名は除き、その下のリポジトリ名は残す',
      cwd: '/Users/x/github.com/acme/widgetry',
      want: [{ word: 'widgetry', ledger: 'l.jsonl', source: { kind: 'repo', cwd: '/Users/x/github.com/acme/widgetry' } }],
    },
    {
      name: 'dotclaude と頭が同じだけの兄弟のリポジトリは除かない',
      cwd: `${root}-fork`,
      want: [{ word: 'dotclaude-fork', ledger: 'l.jsonl', source: { kind: 'repo', cwd: `${root}-fork` } }],
    },
    { name: 'それ以外は末尾のディレクトリ名', cwd: '/Users/x/work/memory', want: [{ word: 'memory', ledger: 'l.jsonl', source: { kind: 'dir', cwd: '/Users/x/work/memory' } }] },
    { name: '3文字は名前にしない', cwd: '/Users/x/work/abc', want: [] },
    { name: '4文字は名前にする', cwd: '/Users/x/work/abcd', want: [{ word: 'abcd', ledger: 'l.jsonl', source: { kind: 'dir', cwd: '/Users/x/work/abcd' } }] },
  ])('$name', ({ cwd, want }) => {
    const session: PrivateName = { word: 's-7f3a9c', ledger: 'l.jsonl', source: { kind: 'session' } }
    expect(privateNames([{ ledger: 'l.jsonl', session: 's-7f3a9c', cwd }], root)).toEqual([session, ...want])
  })
})

describe('repoPathOf', () => {
  // 実在するリポジトリ。組織名とリポジトリ名に - が入る形を含める
  const repos = new Set(['/Users/x/github.com/zorb-corp/quill-net', '/Users/x/github.com/acme/dotclaude'])
  test.each<{ name: string; cwd: string; want: string }>([
    { name: 'ワークスペースを元のリポジトリに戻す', cwd: '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-zorb-corp-quill-net/w1', want: '/Users/x/github.com/zorb-corp/quill-net' },
    { name: 'ワークスペースの下のディレクトリも戻す', cwd: '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-acme-dotclaude/w2/skills', want: '/Users/x/github.com/acme/dotclaude' },
    { name: '元のリポジトリが見つからなければそのまま', cwd: '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-gone-repo/w3', want: '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-gone-repo/w3' },
    { name: 'ワークスペースでなければそのまま', cwd: '/Users/x/github.com/zorb-corp/quill-net', want: '/Users/x/github.com/zorb-corp/quill-net' },
  ])('$name', ({ cwd, want }) => {
    expect(repoPathOf(cwd, path => repos.has(path))).toBe(want)
  })
})

describe('privateNames のワークスペースと重複', () => {
  const toRepoPath = (cwd: string): string => repoPathOf(cwd, path => path === '/Users/x/github.com/zorbcorp/quillnet' || path === root)
  const workspace = '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-zorbcorp-quillnet/w1'
  test.each<{ name: string; records: { ledger: string; session: string; cwd: string }[]; root: string; want: PrivateName[] }>([
    {
      name: 'ワークスペースの cwd から組織名とリポジトリ名を取る',
      records: [{ ledger: 'l.jsonl', session: 's-1', cwd: workspace }],
      root,
      want: [
        { word: 's-1', ledger: 'l.jsonl', source: { kind: 'session' } },
        { word: 'zorbcorp', ledger: 'l.jsonl', source: { kind: 'repo', cwd: workspace } },
        { word: 'quillnet', ledger: 'l.jsonl', source: { kind: 'repo', cwd: workspace } },
      ],
    },
    {
      name: 'dotclaude のワークスペースから呼んでも、自分の組織名と dotclaude を名前にしない',
      records: [{ ledger: 'l.jsonl', session: 's-1', cwd: `${root}/docs` }],
      root: '/Users/x/.local/share/claude-deck/workspace/-Users-x-github.com-acme-dotclaude/w9',
      want: [{ word: 's-1', ledger: 'l.jsonl', source: { kind: 'session' } }],
    },
    {
      name: '大文字小文字だけ違う同じ語は、最初の記録を残す',
      records: [
        { ledger: 'a.jsonl', session: 's-1', cwd: '/Users/x/work/Ledgerly' },
        { ledger: 'b.jsonl', session: 's-1', cwd: '/Users/x/other/ledgerly' },
      ],
      root,
      want: [
        { word: 's-1', ledger: 'a.jsonl', source: { kind: 'session' } },
        { word: 'Ledgerly', ledger: 'a.jsonl', source: { kind: 'dir', cwd: '/Users/x/work/Ledgerly' } },
      ],
    },
    {
      name: '同じ語がディレクトリ名とリポジトリ名の両方なら、リポジトリ名を残す',
      records: [
        { ledger: 'a.jsonl', session: 's-1', cwd: '/Users/x/work/quillnet' },
        { ledger: 'b.jsonl', session: 's-2', cwd: '/Users/x/github.com/zorbcorp/quillnet' },
      ],
      root,
      want: [
        { word: 's-1', ledger: 'a.jsonl', source: { kind: 'session' } },
        { word: 'quillnet', ledger: 'b.jsonl', source: { kind: 'repo', cwd: '/Users/x/github.com/zorbcorp/quillnet' } },
        { word: 's-2', ledger: 'b.jsonl', source: { kind: 'session' } },
        { word: 'zorbcorp', ledger: 'b.jsonl', source: { kind: 'repo', cwd: '/Users/x/github.com/zorbcorp/quillnet' } },
      ],
    },
  ])('$name', ({ records, root: givenRoot, want }) => {
    expect(privateNames(records, givenRoot, toRepoPath)).toEqual(want)
  })
})

const named = (word: string, kind: 'repo' | 'dir'): PrivateName => ({ word, ledger: 'l.jsonl', source: { kind, cwd: `/Users/x/work/${word}` } })

describe('screenMessage の一致', () => {
  const names = [named('quillnet', 'repo'), named('deck', 'dir'), named('quill.net', 'dir')]
  test.each<{ message: string; want: string[] }>([
    { message: 'fix the deck layout', want: ['deck'] },
    { message: 'decking is unrelated', want: [] },
    { message: 'deck', want: ['deck'] },
    { message: 'Quillnet で直した', want: ['quillnet'] },
    { message: 'quillnetの画面', want: ['quillnet'] },
    { message: 'quillnet2 は別物', want: [] },
    { message: 'quillnet-api と quillnet_v2', want: ['quillnet'] },
    { message: 'quillxnet は quill.net ではない', want: ['quill.net'] },
    { message: 'quillxnet だけ', want: [] },
    { message: '何も当たらない', want: [] },
  ])('$message', ({ message, want }) => {
    const { blocked, warned } = screenMessage(message, names, () => false)
    expect({ blocked: blocked.map(name => name.word), warned }).toEqual({ blocked: want, warned: [] })
  })
})

describe('screenMessage の止めると警告の分け方', () => {
  const dictionary = new Set(['memory', 'lantern'])
  const isCommonWord = (word: string): boolean => dictionary.has(word)
  const session: PrivateName = { word: 's-7f3a9c', ledger: 'l.jsonl', source: { kind: 'session' } }
  test.each<{ name: string; message: string; names: PrivateName[]; common: (word: string) => boolean; want: { blocked: PrivateName[]; warned: PrivateName[] } }>([
    { name: 'ディレクトリ名の一般の語は警告', message: 'memory を整理', names: [named('memory', 'dir')], common: isCommonWord, want: { blocked: [], warned: [named('memory', 'dir')] } },
    { name: '辞書に無いディレクトリ名（案件名らしい語）は止める', message: 'zentrovia で直した', names: [named('zentrovia', 'dir')], common: isCommonWord, want: { blocked: [named('zentrovia', 'dir')], warned: [] } },
    { name: 'リポジトリ名は辞書にあっても止める', message: 'lantern で直した', names: [named('lantern', 'repo')], common: isCommonWord, want: { blocked: [named('lantern', 'repo')], warned: [] } },
    { name: 'セッションの ID は止める', message: 's-7f3a9c の記録', names: [session], common: () => true, want: { blocked: [session], warned: [] } },
    {
      name: '同じ文の一般の語と案件名を分ける',
      message: 'quillnet の memory',
      names: [named('memory', 'dir'), named('quillnet', 'repo')],
      common: isCommonWord,
      want: { blocked: [named('quillnet', 'repo')], warned: [named('memory', 'dir')] },
    },
  ])('$name', ({ message, names, common, want }) => {
    expect(screenMessage(message, names, common)).toEqual(want)
  })
})

test.each<{ name: PrivateName; want: string }>([
  { name: { word: 's-7f3a9c', ledger: 'l.jsonl', source: { kind: 'session' } }, want: '"s-7f3a9c"（記録 l.jsonl のセッションの ID）' },
  { name: named('quillnet', 'repo'), want: '"quillnet"（記録 l.jsonl の cwd /Users/x/work/quillnet のリポジトリの名前）' },
  { name: named('memory', 'dir'), want: '"memory"（記録 l.jsonl の cwd /Users/x/work/memory のディレクトリの名前）' },
])('describeName は記録と名前の出どころを出す（$want）', ({ name, want }) => {
  expect(describeName(name)).toBe(want)
})
