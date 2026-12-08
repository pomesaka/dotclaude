import { expect, test, type TestBody } from 'claude-code/testing'

import { bashRuleOf, compoundMark, denialOf, matches, toolsOf, type BashRule } from '../hooks/tools'

type On = Parameters<TestBody>[1]

const HOME = '/home/u'
const CWD = '/w/repo'
const REVIEW = [
  '---',
  'name: code-review',
  'description: 差分を読む',
  'tools: Read, Bash(jj diff *), Bash(jj log *), Bash(bun ~/.claude/skills/review-code/review-tree.ts *), Write',
  '---',
  '',
  '本文',
].join('\n')

const TOOLS: { name: string; definition: string; want: string[] | null }[] = [
  { name: '1行のカンマ区切り', definition: REVIEW, want: ['Read', 'Bash(jj diff *)', 'Bash(jj log *)', 'Bash(bun ~/.claude/skills/review-code/review-tree.ts *)', 'Write'] },
  { name: '括弧の中のカンマで切らない', definition: '---\ntools: Bash(echo a, b), Read\n---\n', want: ['Bash(echo a, b)', 'Read'] },
  { name: 'YAML の一覧', definition: '---\nname: x\ntools:\n  - Read\n  - "Bash(jj diff *)"\nmodel: haiku\n---\n', want: ['Read', 'Bash(jj diff *)'] },
  { name: 'tools の行が無い', definition: '---\nname: x\n---\n', want: null },
  { name: 'frontmatter が無い', definition: '本文だけ', want: null },
]

for (const one of TOOLS) {
  test(`toolsOf: ${one.name}`, async () => {
    expect(toolsOf(one.definition)).toEqual(one.want)
  })
}

const RULES: { name: string; tools: string[] | null; want: BashRule }[] = [
  { name: 'パターンだけ', tools: ['Read', 'Bash(jj diff *)'], want: { kind: 'patterns', patterns: ['jj diff *'] } },
  { name: '裸の Bash があれば絞らない', tools: ['Bash', 'Bash(jj diff *)'], want: { kind: 'unrestricted' } },
  { name: 'tools が無ければ絞らない', tools: null, want: { kind: 'unrestricted' } },
  { name: 'Bash を書いていない', tools: ['Read', 'Write'], want: { kind: 'none' } },
]

for (const one of RULES) {
  test(`bashRuleOf: ${one.name}`, async () => {
    expect(bashRuleOf(one.tools)).toEqual(one.want)
  })
}

const MARKS: { name: string; command: string; want: string | null }[] = [
  { name: '1つのコマンド', command: 'jj diff --no-pager -r abc', want: null },
  { name: "'' の中の | は revset", command: "jj log -r 'main | @' --no-graph", want: null },
  { name: '"" の中の ;', command: 'jj log -T "a;b"', want: null },
  { name: 'パイプ', command: 'jj diff -r a | head', want: '|' },
  { name: 'cd でつなぐ', command: 'cd /w/pm-land && moon test', want: '&' },
  { name: 'セミコロン', command: 'jj diff; moon test', want: ';' },
  { name: 'リダイレクト', command: 'jj file show -r a x > out/x', want: '>' },
  { name: '2>&1', command: 'jj diff 2>&1', want: '>' },
  { name: '改行', command: 'jj diff\nmoon test', want: 'a newline' },
  { name: '$( の置き換え', command: 'jj diff -r $(moon test)', want: '$' },
  { name: '"" の中の $(', command: 'jj diff -r "$(moon test)"', want: '$' },
  { name: "$'…' は \\' で閉じない", command: "jj log -T $'\\'' ; moon test", want: '$' },
  { name: '変数', command: 'jj diff $HOME', want: '$' },
  { name: "注釈の後ろの ' と改行", command: "jj diff #'\nmoon test", want: '#' },
  { name: '語の途中の # は注釈でない', command: 'jj log -r abc#1', want: null },
  { name: "'' の中の #", command: "jj log -T '#x'", want: null },
  { name: 'バッククォート', command: 'jj diff -r `moon test`', want: '`' },
  { name: "'' の中の $( は文字", command: "jj log -T '$(x)'", want: null },
  { name: '\\ で外した |', command: 'jj log -T a\\|b', want: null },
]

for (const one of MARKS) {
  test(`compoundMark: ${one.name}`, async () => {
    expect(compoundMark(one.command)).toBe(one.want)
  })
}

const MATCHES: { name: string; pattern: string; command: string; want: boolean }[] = [
  { name: '後ろに引数', pattern: 'jj diff *', command: 'jj diff --no-pager -r abc', want: true },
  { name: '頭の語だけ', pattern: 'jj diff *', command: 'jj diff', want: true },
  { name: '語の途中で当たらない', pattern: 'jj diff *', command: 'jj diffedit', want: false },
  { name: '別のサブコマンド', pattern: 'jj diff *', command: 'jj abandon x', want: false },
  { name: '頭に前置きがあれば当たらない', pattern: 'jj diff *', command: 'FOO=1 jj diff', want: false },
  { name: 'cd で始まれば当たらない', pattern: 'jj diff *', command: 'cd /w jj diff', want: false },
  { name: ':* の書き方', pattern: 'jj log:*', command: 'jj log -r @', want: true },
  { name: '~ のパターンと開いたパスのコマンド', pattern: 'bun ~/.claude/x.ts *', command: 'bun /home/u/.claude/x.ts export', want: true },
  { name: '~ のコマンド', pattern: 'bun ~/.claude/x.ts *', command: 'bun ~/.claude/x.ts export', want: true },
  { name: '正規表現の文字は文字どおり', pattern: 'gh pr view *', command: 'gh pr viewXX', want: false },
  { name: '途中の *', pattern: 'jj -R * diff *', command: 'jj -R /w diff -r a', want: true },
]

for (const one of MATCHES) {
  test(`matches: ${one.name}`, async () => {
    expect(matches(one.pattern, one.command, HOME)).toBe(one.want)
  })
}

const PATTERNS: BashRule = { kind: 'patterns', patterns: ['jj diff *', 'jj log *'] }
const DENIALS: { name: string; rule: BashRule; command: string; denied: boolean }[] = [
  { name: 'パターンに当たれば通す', rule: PATTERNS, command: 'jj diff -r a', denied: false },
  { name: '当たらなければ止める', rule: PATTERNS, command: 'mise exec -C /w/pm-land -- moon test', denied: true },
  { name: '当たる頭でもつないでいれば止める', rule: PATTERNS, command: 'jj diff -r a && moon test', denied: true },
  { name: '絞らない定義は通す', rule: { kind: 'unrestricted' }, command: 'moon test', denied: false },
  { name: 'Bash の無い定義はエンジンに任せる', rule: { kind: 'none' }, command: 'moon test', denied: false },
]

for (const one of DENIALS) {
  test(`denialOf: ${one.name}`, async () => {
    expect(denialOf('code-review', one.rule, one.command, HOME) !== null).toBe(one.denied)
  })
}

const world = (on: On, agents: { id: string; type: string }[], files: Record<string, string>) => {
  on('session.cwd', () => ({ value: CWD }))
  on('env.get', () => ({ value: HOME }))
  on('agent.list', () => ({ value: agents.map(agent => ({ ...agent, description: '', status: 'running' })) }))
  on('fs.exists', (_$, e) => ({ value: e.path in files }))
  on('fs.read', (_$, e) => ({ value: files[e.path] ?? '' }))
  on('tool.call', () => ({ result: 'ran' }))
}

const CALLS: { name: string; agentId: string | undefined; command: string; files: Record<string, string>; denied: boolean }[] = [
  { name: '利用者の定義のパターンに当たらない呼び出しを止める', agentId: 'a1', command: 'moon test', files: { [`${HOME}/.claude/agents/code-review.md`]: REVIEW }, denied: true },
  { name: 'パターンに当たる呼び出しは通す', agentId: 'a1', command: 'jj diff -r a', files: { [`${HOME}/.claude/agents/code-review.md`]: REVIEW }, denied: false },
  { name: 'プロジェクトの定義を利用者の定義より先に読む', agentId: 'a1', command: 'moon test', files: { [`${CWD}/.claude/agents/code-review.md`]: '---\ntools: Bash\n---\n', [`${HOME}/.claude/agents/code-review.md`]: REVIEW }, denied: false },
  { name: 'メインの呼び出しは見ない', agentId: undefined, command: 'moon test', files: { [`${HOME}/.claude/agents/code-review.md`]: REVIEW }, denied: false },
  { name: '一覧に無いエージェントは通す', agentId: 'zz', command: 'moon test', files: { [`${HOME}/.claude/agents/code-review.md`]: REVIEW }, denied: false },
  { name: '定義のファイルが無い型は通す', agentId: 'a1', command: 'moon test', files: {}, denied: false },
]

for (const one of CALLS) {
  test(`tool.call: ${one.name}`, async ($, on) => {
    world(on, [{ id: 'a1', type: 'code-review' }], one.files)
    const called = await $.tool.call({ tool: 'Bash', command: one.command, ...(one.agentId === undefined ? {} : { agentId: one.agentId }) })
    const denied = typeof called === 'object' && called !== null && 'deny' in called && called.deny !== undefined
    expect(denied).toBe(one.denied)
  })
}
