---
name: send-to-sessions
description: claude-deck の止まっているセッションに、入力欄が空のときだけ、利用者が打ったのと同じ形で1行の文を送る（/reload-plugins など）。
when_to_use: 利用者が「ほかのセッションに /reload-plugins 送って」「全部のセッションで読み込み直して」「止まってるセッションに〜を打って」と頼んだとき。頼まれていないのに、自分の判断でほかのセッションへ打ち込まない。
allowed-tools: Bash(~/.local/bin/claude-deck broadcast:*), Bash(~/.local/bin/claude-deck send --self:*), Bash(~/.local/bin/claude-deck list:*), Bash(tmux capture-pane:*)
---

# ほかのセッションに文を送る

`claude-deck broadcast`は、生きているセッションの入力欄に文を打ってEnterを送る。利用者が打って送ったのと同じに届くので、`/reload-plugins`のようなスラッシュコマンドも動く。SendMessageと違い、相手の会話には利用者の発言として入る。

```bash
~/.local/bin/claude-deck broadcast -p '<文>' --dry-run
~/.local/bin/claude-deck broadcast -p '<文>'
```

文の指定が無い頼み（「読み込み直して」）なら`/reload-plugins`を送る。宛先は次で絞れる。省けば全部。

- `--alias <語>`、`--repo <語>`: 部分一致
- `--only <IDか名前,...>`: 完全一致。aliasは指定できない

自分のセッションは飛ばされる。自分にも打つときは`~/.local/bin/claude-deck send --self -p '<文>'`を使う。

## 送る前に

まず`--dry-run`で送る先と飛ばす理由（`skipped_reason`）を出し、利用者に見せてから送る。打ち込んだ文は利用者の発言として相手の会話に残り、取り消せないためだ。利用者が送る先と文をもう言っていれば、続けて送ってよい。

## 報告

送った数と、飛ばしたセッションの名前と理由を書く。送った文が効いたかは、1つのウィンドウの画面を`tmux capture-pane -p -t claude-deck:<deckのID>`で読んで確かめる（`/reload-plugins`なら、`Reloaded:`の行と、読み直したModの名前が出る）。
