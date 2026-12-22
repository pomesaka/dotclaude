---
name: improve-week
description: 週末に、サブスクリプションの週の枠の余りを使って、dotclaude の改善と、話題の道具や手法の試しを、予算（既定は週 95%）に達するまで進め、達したら区切って報告する。
when_to_use: 「トークンが余ってる」「週の枠が余ってる」「余りで改善を進めて」と言われたとき。
argument-hint: "[予算の%（既定 95）]"
allowed-tools:
  - mcp__budget__set_budget
  - mcp__budget__read_budget
  - mcp__budget__clear_budget
  - mcp__questions__add_question
  - mcp__questions__follow_session
  - mcp__questions__unfollow_session
  - Skill
  - Agent
  - SendMessage
  - ListAgents
  - Read
  - Write
  - Edit
  - Bash(bun ~/.claude/skills/improve-week/metrics.ts:*)
  - Bash(bun ~/.claude/skills/improve-week/agents.ts:*)
  - Bash(bun ~/.claude/skills/curate-docs/usage.ts:*)
  - Bash(bun ~/.claude/skills/session-timeline/timeline.ts:*)
  - Bash(bun ~/.claude/skills/find-repeats/count.ts:*)
  - Bash(/Users/pomesaka/.local/bin/claude-deck *)
  - Bash(jj *)
  - Bash(date *)
---

# improve-week

pomesakaのサブスクリプションの週の枠は、使い切らずに余っている。その余りで、pomesakaが席を外しているあいだに、dotclaudeの改善と、話題の道具や手法の試しを進める。予算に達したら、きりのいい所で区切り、報告して止まる。

## 予算を置く

`read_budget`でいまの枠の値を読み、`set_budget`で予算を置く。閾値は`$ARGUMENTS`の数（無ければ95）、枠は`seven_day`。予算はbudgetのModが持ち、どのセッションが測っても、週の使用率が閾値に達するとこのセッションに「[budget] 予算（週 95%）に達した…」の文が届く。

枠の値は、そのセッションのAPIの応答が届いてから入るので、最初の`read_budget`では`rateLimits`が空のことがある（2026-11-28に`claude -p`で確かめた）。空なら、もう一度読んでから置く。すでに閾値を越えていて置けなければ、何もせずにそう報告して終える。報告の冒頭に、始めたときの使用率と`resetsAt`を書く。

## 進める順

次の6段を順に進める。各段は既にあるスキルやスクリプトを使い、分かったこと、入れたもの、残したことを、段ごとに報告のファイルへ書き足してから次に進む。予算の知らせがいつ届いても、そこまでの報告が残っているようにするためだ。

1. **ベストプラクティスとの差分**: `check-best-practices`を呼ぶ
2. **docsとスキルの整理**: `curate-docs`を呼ぶ。報告の後に直す範囲を`AskUserQuestion`で聞く手順は、聞かずに「食い違いと壊れた参照だけを直す」で進め、ほかの候補は`add_question`に残す。直した後はevalsで確かめる（`curate-docs`の本文にある手順）
3. **メトリクスから性能を直す所を探す**: `bun ~/.claude/skills/improve-week/metrics.ts --days 7`で、xmetrics（手元のPrometheusとLoki）から、トークン、スキルごとと道具ごとの所要時間、失敗の数、所要時間の長いセッションを読む。ready が返らなければ、この段を飛ばして報告に書く。目立つセッションは`session-timeline`で工程を見て、余分な呼び出しや飛ばした工程を探す。繰り返している手順は`find-repeats`で数える。指標と属性の名前は`~/github.com/pomesaka/xmetrics/docs/otel-metrics-reference.md`にあり、スクリプトに無い問いはそこのPromQLとLogQLの例から組む
4. **切り出せる仕事を探す**: `bun ~/.claude/skills/improve-week/agents.ts --days 14 <書き出し先.tsv>`で、エージェントの型ごとの件数と、general-purposeへの依頼の一覧を出す。似た依頼が繰り返されていれば、スキルかエージェントの定義に切り出す候補にする
5. **使っていないスキル、まとめた方がいいスキルを探す**: `curate-docs`の本文の手順（`usage.ts`の日数と、0回のものを消す候補にする前の確かめ方）で数える。2段めで数えていれば、その結果を使う。`--exclude-session`に渡すIDは、`claude-deck list`で自分の行（`id`が環境変数`CLAUDE_DECK_SESSION_ID`の行）の`claude_session_id`にある
6. **話題の道具や手法を試す**: 残りの予算で、`research`のエージェントに、Claude Codeとエージェントの開発でいま話題になっている道具や手法を調べさせ、`~/github.com/pomesaka/sandbox`で試す

段の中で見つけた直しは、pomesakaに聞かずに決めてよい。直しの案は`~/.claude/docs/agent-environment.md`の「仕組みを考える」段で比べて選ぶ。ただし、消す、作りの向きを変えるような、後から戻しにくい直しは入れず、`add_question`で保留に残して先へ進む。pomesakaは席を外しているので、`AskUserQuestion`で止まると予算が使われずに終わる。

## 実装は別のセッションに頼む

直しの実装は、このセッションで書かず、`claude-deck new --prompt -`で新しいセッションを立てて頼む。依頼の文には、目的、選んだ案と選ばなかった案、対象のファイル、守る決まり（`~/.claude/CLAUDE.md`の手順）、「結果はSendMessageで返す。jj commitまでして、pushはしない」を書く。立てたら`follow_session`で相手の保留をこちらのpaneに並べる。`claude -p`は使わない。claude-deckの一覧に出ず、pomesakaが後から追えないためだ。

報告が届いたら、相手のコミットを`jj diff -r <change id>`で読む。ワークスペースは同じリポジトリなので、相手のコミットはここからも見える。よければ`jj rebase -r <change id> -d @-`でこのセッションの作業コピーの下に移し、入れたchange idを報告に書く。入れなかったものは理由を書く。pushとmainへの移動はpomesakaに任せる。報告を受けた後は`claude-deck list`の`hints`を見て、`context_full`なら`claude-deck clear`してから次を頼む。終わった相手は`unfollow_session`で外す。閉じるのはpomesakaに任せる。

## ブログのネタを残す

分かったことと試したことのうち、記事になりそうなものは`~/github.com/pomesaka/pomex.dev/ideas/`に残す。書き方、置き方、コミットとpushの決まりは、その`ideas/README.md`にあるので、書く前に読んで従う。仕事や顧客を特定できる情報は書かない。

## 止まったとき

「[budget] 週の枠の残り…」（5時間の枠なら「5時間の枠の残り…」）か「[budget] 止まったまま時間がたった…」で始まる文が届いたら、このセッションは、予算に達する前に止まったまま15分たっている。任せたセッションの報告もpomesakaの答えも来ず、budgetのModが起こした。文の数字（残り、閾値まで、リセットまでの時間、直近の使用とこのペースで閾値に届くか）は、Modが測って書いたものだ。

続きに入る前に、報告のファイル（`~/.claude/tmp/improve-week/<日付>.md`）と`claude-deck list`を読み、次の3つに答える。答えは報告のファイルに書き足す。

1. 6段のうち、終わった段と残った段はどれか
2. 任せたセッションのうち、報告が届いたのに取り込んでいないものと、止まったままのものはどれか。取り込んでいない報告は「実装は別のセッションに頼む」の手順で読んで入れ、止まったままのセッションにはSendMessageで状況を聞く
3. いま一番枠を使える一手は何か（新しい段、未着手の候補、今の作業の続き）。文に「届かない」とあれば、任せるセッションを増やすか、大きい候補を選ぶ

答えたら、3の一手に入る。何も残っていなければ、`clear_budget`で予算を外して「予算に達したら」の報告を書く。外さないと、15分ごとにまた起こされる。

## 予算に達したら

「[budget] 予算…に達した」の文が届いたら、いま進めている作業を区切る。頼んだセッションには、きりのいい所でコミットして報告するようSendMessageで伝え、届いた報告まで読む。新しい段には入らない。

報告は`~/.claude/tmp/improve-week/<日付>.md`（日付は`date +%F`）に書き、最後の返答にも要点を書く。

- 始めたときと終えたときの使用率、`resetsAt`
- 段ごとに、したこと、入れたもの（どのchange idに入れたか）、残したこと。飛ばした段はその理由
- 頼んだセッションの`name`と状態
- 残した保留の番号、ideasに書いたファイル

予算の知らせが届かないまま6段を終えたら、`clear_budget`で予算を外してから報告する。
