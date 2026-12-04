---
name: explain
description: 利用者本人に向けた説明を、compose-docの「説明」の型で組み立て、出す先（会話の中、pane、ブラウザのページ）を選んで描く。案の比較、保留の説明、PRのキャッチアップ、コードの設計の説明など。
when_to_use: 「説明して」「図で見せて」「比較して見せて」「まとめて見せて」「richで見せて」「HTMLで説明して」「paneに出して」と言われたとき。番の終わりに、案の比較か流れの図を渡すとき。1〜2文で済む質問と、文章と表で足りる報告には使わず、チャットで答える。
argument-hint: "[説明してほしいこと]"
allowed-tools: Read, Grep, Glob, Write, Edit, Skill, mcp__rich__show, Bash(jj *), Bash(gh *), Bash(rg *), Bash(fd *), Bash(open *), Bash("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" *), Bash(bun ~/.claude/skills/compose-doc/scripts/check-layout.ts:*)
---

# explain

利用者本人が読むための説明を作る。このスキルが持つのは「どこに出し、どう描くか」で、描き方は出す先ごとの参照ファイルに分けてある。何を、どの順で説明するかは`compose-doc`が持つ。

会話の中で決まったことや調べたことを材料にするので、`context: fork`にはしない。

出す先を決めて呼ぶ入口が3つある。どれも、このスキルの手順で中身を決める。

| 入口 | 出す先 |
|---|---|
| `/explain` | 下の「出す先を選ぶ」で決める |
| `/explain-inline` | 会話の中 |
| `/explain-pane` | pane |
| `/explain-html` | ブラウザのページ |

## 中身を組み立てる

書き始める前に、出す先がどこでも`compose-doc`スキルを読み込み、その「説明」の型（`~/.claude/skills/compose-doc/types/explanation.md`）で、読み手がすること、知らないこと、決めてほしいこと、説明の順番を決める。利用者に案の判断を仰ぐ資料や調査の報告なら、型の表で選び直す。`compose-doc`を読まずに見た目のスキル（`artifact-design`）だけで作ったページは、表のセルに長い文を詰めた読みにくいものになった（2026-11-24）。

本文の日本語は`~/.claude/docs/japanese-writing.md`に従う。

## 出す先を選ぶ

入口で決まっていなければ、次で選ぶ。決め手は、長さと、読んだあとも要るか。

| 出す先 | 使う場面 | 読む参照 |
|---|---|---|
| 会話の中 | 1画面に収まり、読んでその場で答えて終わる。迷ったらこれ | `references/rich.md` |
| pane | 横に出したまま会話や作業を続ける。作業の計画、議論している構成の図 | `references/rich.md` |
| ブラウザ | 2画面を超える、斜めの線や多くの箱が要る図、あとで見返す | `references/html.md` |

**出す先を決めたら、その参照ファイルを読んでから描く。** 参照ファイルは、このスキルのディレクトリにある。

- ファイルを書けない会話（保留の相談用に分岐した会話など）では、会話の中に出す。ブラウザのページは作れない
- `mcp__rich__show`が一覧に無いセッションでは、ブラウザに出すか、文章で答える
- 会話の中に収まらないと分かったら、詰め込まずに、タブに分けるか、ブラウザに変える

## 決めてほしいことがあるとき

会話の中とpaneに出す説明では、問いを`show`に入れず、`~/.claude/CLAUDE.md`の「応答」のとおり`AskUserQuestion`かquestionsのModで聞く。ブラウザのページでは、`compose-doc`の`decide`の部品で問いを置く（`references/html.md`の「決めてほしいことがあるとき」）。

届いた答えは、利用者の決定として扱って作業を続ける。
