# agent-tools-guard

サブエージェントがBashを呼んだら、その型の定義の`tools`に書いた`Bash(...)`のパターンで照らし、当たらなければ止めるMod。

エンジンは、定義の`tools`をツールの名前でしか読まない。`tools: Read, Bash(jj diff *)`と書いても、そのエージェントはBashのどのコマンドも打てる。公式の文書の`tools`の欄は名前だけを説明しており、`code-review`を立てて`pwd`や`mise exec -C <別の作業コピー> -- bun --version`を打たせると、どちらも通った（2026-12-08、v2.1.339、autoモード）。`code-review`は、取り込み用の作業コピーで`moon test`を走らせ、取り込みのビルドとぶつかった（2026-12-07）。定義が絞ったように見えて絞れていない形を、書いたとおりに効く形にする。

## 照らすもの

- 照らすのは、サブエージェントのBashの呼び出しだけ。メインの会話は見ない
- 型の定義は、`<作業ディレクトリ>/.claude/agents/<型>.md`、`~/.claude/agents/<型>.md`の順に探す。プラグインの型と組み込みの型（`general-purpose`など）は見ない
- `tools`に裸の`Bash`があるか、`tools`の行が無ければ、絞らない。`Bash`を書いていなければ、エンジンがBashを渡さないので何もしない
- パターンの読み方は権限のルールと同じ。`*`はどの文字列にも当たり、末尾の` *`と`:*`は頭の語だけのコマンドにも当たる。語の頭の`~`は、パターンとコマンドの両方でHOMEに開く
- パイプ、`&&`、`;`、改行、リダイレクト、`$`（変数、`$(…)`、`$'…'`）、バッククォート、語の頭の`#`を、引用符の外か`"…"`の中に持つ呼び出しは、頭がパターンに当たっても止める。パターンは頭のコマンドしか照らせないためだ。`'…'`の中の`|`（jjのrevset）や改行（JSON）は止めない

## 止められないもの

- 定義を持たない型（`general-purpose`、`Explore`、プラグインの型）のBash。`context: fork`と`agent: general-purpose`で動くスキル（`review-code`など）の`allowed-tools`も、許可を聞かずに通す一覧で、絞りにはならない
- パターンに当たるコマンドそのものが持つ副作用。たとえば`jj diff`は、`--ignore-working-copy`が無いと作業コピーを取り込む。`jj`の`--config`、`--config-file`、`--tool`と、`git diff`の`--ext-diff`、`--output`は、外のプログラムを走らせるか、どこにでも書ける。このModは道具ごとの引数を知らないので止めない
- Write、Editの書き込み先。`tools`に`Write`と書けば、どこにでも書ける

## 開発

```bash
claude plugin validate mods/agent-tools-guard
claude plugin test mods/agent-tools-guard
```

実機では、`claude -p --plugin-dir mods/agent-tools-guard`の会話から`code-review`を立て、パターンに無いコマンドを打たせて止まるのを見る。
