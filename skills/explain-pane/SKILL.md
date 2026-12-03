---
name: explain-pane
description: explainの説明を、出す先を「pane」に決めて作る。中身の決め方はexplainと同じ。
when_to_use: 「paneに出して」「横に出しておいて」と言われたとき。出す先を決めずに頼まれたときは explain を使う。
argument-hint: "[説明してほしいこと]"
allowed-tools: Read, Grep, Glob, mcp__rich__show, Bash(jj *), Bash(gh *), Bash(rg *), Bash(fd *)
---

# explain-pane

`explain`の入口の1つ。出す先を「pane」に決めてある。

中身は、下の`explain`の「中身を組み立てる」のとおり`compose-doc`の説明の型で決める。「出す先を選ぶ」の節は飛ばす。描き方は、その下の`rich.md`に従い、`mcp__rich__show`は`where: "pane"`で呼ぶ。

このファイルに説明の決まりは書かない。直すときは`explain`の側を直す。

## explainの手順（スキルを読み込んだ時点で取得した）

!`cat ~/.claude/skills/explain/SKILL.md`

## richでの描き方（スキルを読み込んだ時点で取得した）

!`cat ~/.claude/skills/explain/references/rich.md`
