---
name: tidy-jj
description: 1 つのリポジトリの jj の revision、bookmark、workspace を棚卸しし、済み、進行中、迷子に分けて、迷子をリポジトリの入れ方に合わせて片付ける。
when_to_use: 「jj を整理して」「要らない revision や bookmark を片付けて」「workspace がたまった」「迷子のコミットを探して」と言われたとき。
argument-hint: "[<リポジトリか workspace のパス>]"
allowed-tools:
  - Bash(bun ${CLAUDE_SKILL_DIR}/inventory.ts *)
  - Bash(bun ~/.claude/skills/tidy-jj/inventory.ts *)
  - Bash(jq *)
  - Bash(jj *)
  - Bash(gh pr *)
  - Bash(~/.local/bin/claude-deck *)
  - Read
  - Glob
  - AskUserQuestion
  - Skill
---

# tidy-jj

範囲は 1 つのリポジトリ（引数のパス、無ければ今いるリポジトリ）。全部のリポジトリをまとめて回すことはしない（pomesaka の判断）。

## 棚卸し

```bash
bun ${CLAUDE_SKILL_DIR}/inventory.ts <パス>
```

jj、gh、claude-deck を読むだけで、何も書き換えない。jj は `--ignore-working-copy` で読むので、ほかのセッションの作業コピーは取り込まない。そのため、まだ取り込まれていない作業コピーの編集は見えない。

出力の JSON の `summary` に件数、`revisions`、`bookmarks`、`workspaces` に 1 件ずつの `verdict` がある。`verdict.status` は次の 4 つで、根拠は `reasons`（済みと進行中）か `notes`（別のリモートと迷子）にある。

| status | 意味 | 主な根拠 |
|---|---|---|
| `done` 済み | 中身が trunk にある | `in-trunk`、`pr-merged`（PR の head がローカルの bookmark と同じ）、`content-in-trunk`（変えたファイルの中身が trunk と同じ。squash で入った形） |
| `active` 進行中 | 触らない | `pr-open`、`live-session`（claude-deck のセッションが生きている workspace から届く）、`session-status-unknown`（知らない status）、`default-workspace` |
| `other-remote` 別のリモート | trunk のリモートとは別のリモート（`main@private` など）の bookmark の上にあるか、そこへ push 済み | `remotes` にリモートの名前と、そこへ push 済みか（`pushed`） |
| `stray` 迷子 | どれでもない | `content-differs`、`pr-merged-but-moved`（マージの後にローカルで足した）、`pr-merged-into-other-base`（trunk でない base へのマージ）、`pr-closed`、`no-pr`、`remote-gone`、`conflict`、`divergent`、`ended-session` など |

確かでないものは迷子に寄せてある。`prs` が `null` なら gh で調べられなかった（0 件は `[]`）。`sessions` が文字列なら claude-deck を読めなかったので、進行中の判定が欠けており、revision はどれも済みにならない。この 2 つのときは、片付けの案を出す前にそのことを伝える。

まず分類ごとの一覧を表で見せる。迷子は revision ごとに題、日時、bookmark、根拠を並べる。`emptyRevisions` は、どの workspace の @ でもない空の revision で、abandon の候補になる。`bookmarks` があれば abandon で bookmark が親に移り、`isMerge` なら abandon でマージそのものが消えるので、この 2 つは案から外すか、そのことを添える。

## リポジトリの入れ方を決める

迷子を PR にするか main に直接 push するかは、そのリポジトリの `CLAUDE.md`、`AGENTS.md`、README から読む。書いていなければ、`AskUserQuestion` で聞く。

## 案を出す

- 済み: revision の `jj abandon` と、bookmark の `jj bookmark delete`（リモートに残っていれば、その後の `jj git push --deleted`）
- 進行中: 触らない
- 別のリモート: 「残す」か「捨てる」だけを案にし、PR と push の案にしない。非公開の履歴（案件名など）を公開のリポジトリへ押し出さないためだ。捨てる案には、`remotes` の `pushed` で、そのリモートに同じ中身がもうあるかを添える。`pushed` が false なら、捨てると中身はどこにも残らない
- 迷子: `jj diff -r <commitId> --stat` と中身を見て、PR を出す（`create-pr` のスキル）、main に入れて push する、捨てる、残す、のどれかを revision ごとに案にする。`pr-merged-but-moved` は、マージの後に足した分だけを新しい PR にする案が多い
- workspace: claude-deck のセッションのもの（`session` が null でない）は jj で直に消さず、`claude-deck close <名前>` と `claude-deck gc` で片付ける。jj で消すと claude-deck の記録と食い違う。close は pomesaka が頼んだセッションだけにする。`claude-deck gc --dry-run` で消えるものを先に見る。セッションの無い workspace は `jj workspace forget`

消す、捨てる、push する、PR を出す操作は、戻しにくいか外に出る。案ごとに対象の一覧（change id、題、bookmark）を `AskUserQuestion` で確かめ、選ばれたものだけを行う。会話の中のボタンや文の中の問いでは聞かない。

セッションの無い workspace の revision を捨てる前には、`jj -R <その workspace> st` で作業コピーを取り込み、取り込まれた編集が無いかを見る。棚卸しは取り込まずに読んでいるためだ。生きたセッションの workspace では走らせない。

## 片付けた後

もう一度 `inventory.ts` を流し、`summary` の前後の件数を並べて報告する。
