import type { EngineInterface, Register } from 'claude-code'

import { bashRuleOf, denialOf, toolsOf } from './tools'

// エージェントの型の定義を読む。プロジェクトの定義が、利用者の定義より先（エンジンと同じ順）。見つからなければ null
// WHY プラグインの型（<plugin>:<name>）と組み込みの型は見ない: ファイルの置き場がここで決まらない。必要になったら足す
const definitionOf = async ($: EngineInterface, agentType: string): Promise<string | null> => {
  if (!/^[A-Za-z0-9_-]+$/.test(agentType)) return null
  const home = await $.env.get('HOME')
  const places = [`${await $.session.cwd()}/.claude/agents/${agentType}.md`, ...(home === null ? [] : [`${home}/.claude/agents/${agentType}.md`])]
  for (const place of places) {
    if (await $.fs.exists(place)) return $.fs.read(place)
  }
  return null
}

export const register: Register = on => {
  // サブエージェントの Bash を、その型の定義の tools に書いた Bash(...) のパターンで照らし、当たらなければ止める。
  // WHY: エンジンは tools をツールの名前でしか読まず、パターンを書いても Bash のどのコマンドも通す。
  //   code-review は Bash(jj diff *) などに絞ったつもりで、取り込み用の作業コピーで moon test を走らせた（2026-12-07）
  // WHY NOT 定義ごとの frontmatter の hooks: 定義のたびに同じ hook を書き足すことになり、書き忘れた定義では絞りが効いて見えて効かないまま残る
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (e.agentId === undefined) return next(e)
    const agent = (await $.agent.list()).find(one => one.id === e.agentId)
    // WHY 一覧に無いものは通す: ワークフローのエージェントやエンジンのフォークで、型の定義を持たない
    if (agent === undefined) return next(e)
    const definition = await definitionOf($, agent.type)
    if (definition === null) return next(e)
    const reason = denialOf(agent.type, bashRuleOf(toolsOf(definition)), e.command, await $.env.get('HOME'))
    return reason === null ? next(e) : { deny: reason }
  })
}
