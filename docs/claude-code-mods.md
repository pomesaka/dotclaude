# Claude Code Mods の作り方で分かったこと

> **TL;DR**: Mods（Claude Codeの画面や動きを変える拡張）を作ったときに実機と型定義で確かめた事実。作る前に`plugin-authoring`スキルを読み込む。型検査が通っても読み込みで弾かれる書き方があるので、`claude plugin validate`と`claude plugin test`で確かめる。

Mods（`plugins/mods`）は早期アクセスで、型定義の冒頭に「予告なく変わる」とある。ここに書いたのは、v2.1.295で`mods/human-edit`と`mods/rich`を作ったときに確かめたことだ（2026-10-09）。版が上がったら、型定義（`<mod>/.claude-plugin/types/claude-code/index.d.ts`）で確かめ直す。整理する前の版は`../archive/2026-11-16/docs/claude-code-mods.md`にある。

## hookの設計（Modでも`settings.json`のhookでも）

- **未使用の検出を持つfixer（biome、`eslint --fix`）は、`PostToolUse:Edit`でなく`Stop`のhookで走らせる**。編集の途中には「変数を定義したが、使う箇所はまだ書いていない」状態があり、fixerがそれを未使用と見て、`_`を付けた名前に変えたりimportを消したりする。次の編集で`Cannot find name 'X'`になる。ターンの終わりなら、使う箇所もそろっている。
- **hookのトリガーは、「何が変わったか」でなく「何が欠けているか」で選ぶ**。worktreeで並列に開発するときに欠けているのはnode_modulesで、lockfileは変わっていないので、`FileChanged`でlockfileを見張っても発火しない。判断基準は「このイベントは、困っている状態のときに実際に発火するか」。イベントの名前から動きを推測せず、公式の文書で発火の条件を読む。`Setup`はふつうのセッションの開始では発火せず、`WorktreeCreate`は通知でなく作成の処理そのものを置き換える。`SessionStart`の標準出力は文脈に入るので、副作用だけが目的なら`> /dev/null`にする。
- **自動で走るhookに、追跡されているファイルを書き換えさせない**。利用者が見ていないところで走るので、lockfileなどを書き換えると、作った覚えのない変更がコミットに混ざる。`bun install --frozen-lockfile`（npmなら`ci`）のように、書き換えずに失敗する版を使う。
- **止めるコマンドを相手しだいで通す判定は、そのコマンドと同じ相手を調べられるときだけ通す**。hookは自分の環境と作業ディレクトリで調べるので、コマンドに環境変数の前置き、`env`、`export`、`cd`があると、調べた相手と実行が及ぶ相手が別になり、守るはずのものが消える。これらで指す先がどう変わるかを洗い出し、読めない形と調べ損ねは止める。

## 読み込みと設定

- **Claude Codeが機能を出さないときは、周りの設定を変える前に、「出さない」と決めている条件を読む**: 推測で利用者の環境を変えると、外れたときに変更だけが残る。公式の文書に無ければ、型定義、エラーや代わりの表示の文言、配布されたバイナリの文字列を見る。バイナリは`rg -a -o ".{0,300}<画面に出た文言や機能名>.{0,300}" <バイナリ>`で前後のコードが読める
- **dotclaudeのModは、フォルダのマーケットプレイスから入れている**: リポジトリ直下の`.claude-plugin/marketplace.json`が一覧で、`settings.json`の`extraKnownMarketplaces`と`enabledPlugins`に登録がある。マーケットプレイスがフォルダで`source`が相対パスなら、コピーではなくフォルダから直接読まれる（`claude plugin list`の`Read from:`で確認）。編集は`/reload-plugins`で反映する。Modを足す手順は`mods/README.md`
- `settings.json`の`env.CLAUDE_CODE_PLUGIN_DIRS`に絶対パスを書いても読み込める。複数は`:`で区切る（バイナリが`path.delimiter`で分けている）。親のフォルダを書いて中身をまとめて読ませることはできない。こちらは保存のたびに自動で読み込み直される。変更は再起動するまで効かない。マーケットプレイスから入れたModと同時に指定すると二重になる
- **長く動いているセッションは、起動したときの版のエンジンで読み込み直す**: 型定義と`claude plugin validate`、`claude plugin test`は最新の版（`claude`が指す版）で通っても、古い版で動いているセッションのエンジンが知らないイベントを`on`に書くと、`/reload-plugins`で`"<event>" is not an event ... the version loaded before is unloaded`となり、モジュールごと読み込めない。前の版も外れるので、Modのツールは`MCP server <mod> disconnected`で消え、戻らない。`mods/budget`が`session.state`を足したとき、2.1.327で動くセッションで起きた（2.1.333以降は読み込める。2026-12-05に会話の記録の行と各版の`validate`で確認）。そのセッションを`claude --resume`で開き直すと、最新の版で動き、読み込める
- `plugin-authoring`スキルを読み込むと、`~/.claude/dev-mods/<セッションID>/`が監視され、そこに書いたModは番の終わりに読み込み直される。利用者が一度だけ許可を聞かれる
- 読み込まれたModのディレクトリには、エンジンが`tsconfig.json`と`.claude-plugin/types/`を書き出す。`types/`は中の`.gitignore`で追跡対象外になる。`tsconfig.json`はコミットしてよい
- 一度も読み込んでいないModを型検査するときは、別の場所に`tsconfig.json`を置き、読み込み済みのModの`.claude-plugin/types`を`typeRoots`に指す
- **テストは通るのに、エディタでファイル全体に型のエラー（`--jsx`の指定やES5の機能を求めるもの）が出たら、先に`.claude-plugin/types/`の有無を見る**: `tsconfig.json`はこのフォルダを前提にしているので、無いとどのファイルもエラーになる。上の`typeRoots`の方法で`tsc`を走らせ、0件ならコードでなく環境の問題だ。エラーを放っておかず、この方法で本物のエラーと分ける
- スキルの名前とModのスラッシュコマンドの名前が同じだと、スキルが優先されてModのコマンドを呼べない。Modのコマンドは別の名前にする（`/rich`と重なり、`/rich-pane`に変えた）

## 型検査は通るのに、読み込みで弾かれるもの

- **`$`を渡す先の関数は、ファイルの先頭の階層に宣言する**: `register`の中に`const draw = ($, ...) => ...`を置くと、`$ is passed to "draw", which is not a function declared at the top of this file`で読み込みに失敗する。`tsc`は通る
- **`Uint8Array.prototype.toBase64`は型に無い**: 型定義の例は使っているが、同じ型定義が指定する`lib: es2023`には宣言が無い。base64への変換は自前で書く
- **状態の操作に答えるhookは`{ value }`を返す**: テストで`ui.open`に答えるなら`{ value: { isPlaced: true } }`。`{ isPlaced: true }`を直接返すと無視される
- **plugin toolの`result`は文字列かcontent blockの配列だけ**: オブジェクトを返すなら`JSON.stringify`する
- **同じイベントは、matcher無しで2回登録できない**: `on("tool.call") is registered twice without a matcher`で読み込みに失敗する。2つ目は`on('tool.call', { tool: 'Bash' }, ...)`のようにmatcherを付ける。matcherは文字列でなくオブジェクトで書く
- **`Button`の中に`Box`は置けない**: `holds strings and Text, not <Box>`で、その描画のhookが丸ごと飛ばされる。行全体を押せるようにはできないので、行の中の1つの`Text`をボタンにする
- **別のModのファイルは`import`できない**: `cannot import "../../rich/hooks/layout" (from hooks/cursor.ts): it is outside the plugin's folder`で、`claude plugin validate`も`claude plugin test`も失敗する（v2.1.295、2026-10-10に確認）。Modどうしで部品は共有できない。別のModの描画を使いたいときは、Claudeにそのツールを呼ばせる
- **`$.env.get`の名前は、文字列をその場に書く**: 定数で渡すと`$.env.get takes a literal name as its first argument, so the variables a module reads and writes can be listed`で読み込みに失敗する。`tsc`は通る
- **`$.ui.open`の`focus`は`true`しか書けない**: フォーカスを移さないときは、項目ごと省く
- **テストで共有する土台は、`.test`の付かないファイルに置ける**: `tests/world.tsx`のような名前なら、`claude plugin test`はテストとして拾わず、各テストから`import`できる（`mods/status-band`で確認）

## Claudeに文脈を渡す

- **セッションの始めに説明を渡すなら`classic.SessionStart`**: `const result = await next(e)`の後に、`{ ...result, additionalContext: [...(result.additionalContext ?? []), text] }`を返す。ほかのhookが足した分を消さないよう、後ろへ足す。起動、再開、fork、`/clear`、compactのたびに来る（`e.source`）。サブエージェントから来たときは`e.agent_id`があるので、渡さないなら見分ける。claude-deckのModと`mods/status-band`が使っている
- **利用者の画面を変えるModは、その説明もClaudeに渡す**: 帯やボタンを足しても、新しいセッションのClaudeはそれを知らない。画面に出ているもの、操作がClaudeにどう届くか、Modが送る文の意味を、Mod自身に持たせて渡す。説明をModの隣に置けば、Modを外したマシンでは説明も消える

## モデルに聞く

- **hookからモデルを呼べる**: `$.model.fork({ prompt })`は、メインが最後に送った要求（モデル、システムプロンプト、会話）の後ろに`prompt`を足して1回だけ答えさせる。ツールは使えず、依頼と返事は会話に残らない。`$.model.complete({ model, prompt })`は、会話を持たない単発の呼び出しで、モデルを選べる。どちらも失敗で例外を投げず、`isAnswered`と`reason`で分かれる（forkは`mods/next-step`の最初の版で動かして確認。completeは同じModのいまの版が使っているが、実機での確認はまだ）
- **forkはモデルを選べない。そのかわり、会話の全部をキャッシュから読む**: 入力は`prompt`だけ。メインが最後に送った要求（モデル、システムプロンプト、ツール、会話）をそのまま送り直すので、APIのキャッシュが効く（型定義の説明）。キャッシュはモデルごとなので、モデルを選ぶ入力が無い。Claude Code自身の次のプロンプトの案（prompt suggestion）も同じやり方で作られている（実行ファイルの`prompt_suggestion`の呼び出しで確認）。小さいモデルに聞きたいなら`$.model.complete`で、`$.session.messages()`から自分で会話を渡す。`model`、`effort`、`maxTokens`、`timeoutMs`を指定できるが、渡した分はキャッシュなしで読まれる。スキルの`context: fork`は名前が同じでも別物で、会話を引き継がない新しいサブエージェントにスキルの文を渡す（公式の文書）。だからモデルを選べる
- **会話の末尾だけを小さいモデルに渡した案は、それらしいだけで的を外す**: `mods/next-step`で、haikuに末尾の6発言を渡して「次に送るとよい指示」を聞いたところ、的を射た案が出なかった。会話の全部を読ませて「利用者が打とうとしている文を当てる」と頼む形（fork）に戻した
- **`prompt.suggest`のhookで、Claude Code自身の案を受け取れる**: `e.origin.kind === 'suggestion'`がエンジンの案で、`e.text`がその文。`next(e)`を返せば入力欄の薄い表示は残る。エンジンは、次の一手がはっきりしないターンやエラーの後には案を出さないので、このhookも来ない。`mods/next-step`は、これを札を出すきっかけにしている。hookの中から`void`で`$.model.fork`を投げて、返事で`$.state`を書き換える形も動く（2026-10-10に実機で確認）
- **エンジンは、案が20回続けて使われないと、案を作るのを10ターンに1回に減らす**: 使われなかった回数は`~/.claude.json`の`promptSuggestionUnusedStreak`に入り、20に達すると控える状態になる（1度だけ「Showing fewer prompt suggestions · use one to bring them back」と出て、値は21になる）。控えているあいだは`prompt.suggest`のhookも来ないので、`mods/next-step`の札も出ない。next-stepの札を押して送っても、エンジンの案を受け入れたことにはならないようで、札で運用していると回数がたまる（値が21になっていたことから見た読み。札を押すたびに増えることは実測していない）。環境変数`CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION`を有効にすると、控える判定が常に偽になる。`settings.json`の`env`に`"1"`で入れてある（v2.1.296の実行ファイルの`promptSuggestionUnusedStreak`まわりを読んで確認、2026-10-11）
- **`turn.complete`でforkしても、直前の答えは会話に入っていない**: forkが使うのは「最後に送った要求」で、その要求への返事である最後の答えは含まれない（型定義のforkの説明）。`e.answer`を依頼の文に入れて渡す
- **`turn.complete`のhookは、モデルの返事を待たずに戻ってよい**: `void think($, ...)`で投げておけば、hookが戻った後も問い合わせは走り切り、返事で`$.state`を書き換えると帯が描き直される（v2.1.295、2026-10-10に`mods/next-step`のforkで確認）。待つと、返事が来るまでの数秒、ターンが終わらない
- **`Button`に`hotkey`を付けると、エンジンが札の前に「1: 」とキーを描く**: 自分でも番号を書くと「1: 1 …」と二重になる（`AbovePrompt`の帯で確認）
- **`turn.complete`はサブエージェントのターンでも来る**: `e.agentId`があればサブエージェント。`turn.start`も、サブエージェントの実行で来る（`claude-deck`の`deckmod/hooks/register.ts`のコメントに、v2.1.327の実機で確認とある）
- **会話を引き継いだエージェントを立てて、続けてやりとりできる**: `$.agent.spawn({ prompt, description, subagentType: 'fork' })`は、メインの会話とモデルを引き継いだフォークを立てて`{ model, agentId }`を返す。答えは、その`agentId`が付いた`turn.complete`の`e.answer`で届く。答え終わった後も`$.session.send({ to: { agentId }, text })`で続きを送ると、前のやりとりを覚えたまま答える。フォークはツールを使える。メインのターンの最中でも、paneの`Input`の`onSubmit`から立てることも送ることもできる。途中で立てたフォークは、進行中のターンのそこまでを見ている（v2.1.296、2026-10-11にスクラッチパッドの試作で確認。モデルはHaiku）
- **会話を持たないサブエージェントも、モデルを選んで立てられる**: `$.agent.spawn`は`subagentType`と`model`を受け取り、エンジンの`Agent`ツールへ`{ subagent_type, model, run_in_background: true }`として渡す。`subagentType: 'general-purpose'`なら会話を引き継がないので、ツールの往復で会話の全部を送り直さない。`claude plugin test`の`on('agent.spawn')`には、この`Agent`ツールの入力の形（`subagent_type`）で届く。`mods/retro`は、分岐で発見を聞き、発見があるときだけ`general-purpose`に書かせる（v2.1.323の実行ファイルとテストで確認。実機で立つかは未確認）
- **compactの前に処理を挟める**: `session.compact`のhookは、compactの前に`{ trigger, agentId?, instructions?, messages }`で呼ばれ、`next(e)`の下でcompactが走る。`next`の前に`await`した処理は、compactの前の会話で動く。`{ skip: 理由 }`を返すとcompactを止める。テストの土台は、空の`messages`を渡すと拒む（v2.1.323の実行ファイルとテストで確認。hookの中から`$.model.fork`が動くかは未確認）
- **利用者が入力欄から送った文の出どころは`composer`**: `prompt.submit`の`e.origin.kind`に`human`は無く、比べると型検査で弾かれる（v2.1.323の`claude plugin validate`で確認）
- **立てたフォークのツールは、`tool.call`のhookで絞れる**: フォークはメインと同じツールと権限で動くので、そのままだとファイルを書ける。`tool.call`の入力にはそのループの`e.agentId`が付く（メインでは無い）。自分が立てた`agentId`を覚えておき、その呼び出しのうち通したくないツールに`{ deny: 理由 }`を返すと、フォークは理由を読んで「拒否された」と答える。`Write`と`Bash`を止めて`Read`だけ通す形で確認した（v2.1.296、2026-10-11に同じ試作で確認）
- **複数のModが、同じ場所の描画を重ねて包める。ただし幅は下へ渡せない**: `ui.render`のhookは`await next(e)`で下の層の木を受け取り、包んで返せる。`PromptHint`で`<Box flexDirection="row">{inner}<Button/></Box>`と右にボタンを足すと、帯と同じ行の右端に積まれ、帯の箱は足した分だけ縮んだ（200桁と100桁で確認）。幅を変える2つの書き方は拒否される。`next({ ...e, viewport: 狭めた幅 })`は`next() passed an argument with a changed viewport`で例外になる。受け取った木を`width`を付けた`Box`の下に置くと、`ui.render (PromptHint) refused: engine node under a Box with prop "width"; the engine drew its own`と会話に出て、重ねたhookの全部が捨てられ、エンジンの元の表示だけになる。積む順は読み込みの順で、先に読まれたModが外側（右端）になる。`--plugin-dir`で渡したModがいちばん外で、入れてあるModどうしは`settings.json`の`enabledPlugins`に先に書いたほうが外側になる。`claude plugin install`は末尾に足すので、入れたばかりのModはいちばん内側になる。いまは`questions`、`refs`、`pr`、`jj`、`status-band`の順に書いてあり、札を足すModを`status-band`より後ろに書くと、札は帯の右でなく帯の下の行に出る。型定義の段（tier）は、管理者が配るModと利用者が入れたModを分けるもので、利用者が入れたModどうしの順は決めない（v2.1.296、2026-10-11にスクラッチパッドの試作と`mods/refs`で確認）
- **下の層の右に足す箱には、`flexShrink={0}`を付ける**: 下の層（status-bandの帯）が行の幅いっぱいを取っていると、右に足した箱も一緒に縮められる。`<Box flexDirection="row" columnGap={1}><Text>●</Text><Text>43</Text></Box>`が1桁ぶん縮み、`43`が`4`と次の行の`3`に折り返した。箱に`flexShrink={0}`を付けると折り返さず、帯の側だけが縮んだ。`Button`で包んだ札（`refs`、`pending N`）は、付けなくても折り返していない（v2.1.296、2026-10-11に`mods/jj`の実機で、200桁と100桁で確認）

- **立てたエージェントとの会話は、エンジンの画面に任せられる。paneに作り直さない**: 画面の下の並び（エージェントが動いているあいだ出る。下矢印で選んでEnter）か`/tasks`の一覧からエージェントを選ぶと、その会話が通常のセッションと同じ表示で開く。入力欄が`Message @fork…`になり、打った文がそのエージェントに届く。richの`show`も会話の行に描かれる。開いているあいだ、Modのpaneは横に残り、paneの`e.props.view.agentId`に、開いているエージェントのIDが入る（メインを開いていれば無い）。どの会話を開くかは利用者が切り替えるもので、Modからは切り替えられない（型定義に「The person's to switch, the plugin's to read」）。`mods/questions`は最初、paneに入力欄と答えの描画を自作したが、この画面に置き換えた（v2.1.296、2026-10-11に実機で確認）
- **答え終わったエージェントは、その会話を開いていないと30秒後に一覧から外される**: エンジンは、終わった（`completed`）エージェントのタスクを、終了の知らせを済ませた後、30秒で外す。画面の下の並びからも`/tasks`からも消える。利用者がそのエージェントの会話の画面を開いているあいだは外されず、画面を出ると30秒の時計が動く。Modから延ばす手段は、型定義には見当たらない。`mods/questions`の相談は、説明を読んでからメインで話していると、相談の会話に戻れなくなる。外れた後に`$.session.send`で動き直すかは未確認（型定義には「a message may yet resume one, under the same id」とある）（v2.1.296の実行ファイルで、タスクを外す条件と`30000`の定数を読んで確認、2026-10-11）

- **Modのモジュール変数は、セッションを裏に回して戻すと消える**: 入力欄で左矢印を押すとセッションの一覧（`← for agents`）に移り、Escで戻ると、paneが消え、モジュール変数が初期値に戻っていた。覚えていたエージェントのIDが消えて、終了の知らせの遮断が効かず、メインが1ターン動いた。消えて困る値は`$.store`に持つか、エンジンから読み直せる形にする。`mods/questions`は、相談用のエージェントかどうかを`$.agent.list()`の説明の文で判定し、開いている相談は`$.store`に持つ（v2.1.296、2026-10-11に実機で確認）
- **描くhookの中では、状態を書けない**: `ui.render`のhookの中で`update($, atom, …)`を呼ぶと、`state.set: denied: it was made while ui.render is being dispatched, and drawing is pure`で、そのhookが飛ばされる。描くときに`$.store`から読み直す必要があれば、読むだけにして、書き戻すのはボタンやほかのイベントの処理に置く（`claude plugin test`で確認、v2.1.296）
- **`prompt.submit`を止めたときの「Prompt dropped by a hook: 理由」の行は、消せない**: 出さずに止める指定は無く（型定義に「The text is shown to the user as the reason」）、`AssistantMessage`、`CommandOutput`、`InfoNotice`の文を書き換えるhookを掛けても、この行は変わらなかった。裏で動くエージェントの知らせを止め続けると、往復の数だけ行が溜まる。理由の文は、何度出ても誤解しない短い文にする（`mods/questions`は「終了の知らせ」と書いていて、相談が終わったように読まれた）（v2.1.296、2026-10-11に試作で確認）

- **Modは、自分が送った文の行を描き直せない。行の見出しは、どのModからも消せない**: `$.prompt.submit`で送った文は、会話に`UserMessage`の行として出る。`ui.render`の`{ component: 'UserMessage' }`のhookで、`next({ ...e, props: { ...e.props, text } })`と文を書き換えられるが、送ったMod自身のhookは、その行には呼ばれない（利用者が打った行には呼ばれる）。別のModのhookなら効いた。`e.props.origin`は`{ kind: 'plugin', name, asUser? }`で、`asUser`でない文の`text`には、エンジンの枠（先頭の「The <名前> plugin sent a message:」と、末尾の「This is how Claude Code surfaces a prompt a plugin submits …」の段落）が入っている。行の上の「Prompt from the <名前> plugin」の見出しは、部品の外でエンジンが描くので、文を書き換えても残る。`asUser`で送っても付く。畳む役は`mods/quiet-prompts`に置いた（v2.1.296、2026-10-11に、送るModと描き直すModを分けた試作で確認）

- **ほかのModのボタンの押下と、ほかのModが送る文は、hookで受けられる。ほかのModが自分で答えるツールの呼び出しは、内側には届かない**: 条件を付けない`on('ui.press', …)`には、ほかのModが描いたボタンの押下も届く（`e.plugin`がそのModの名前、`e.requestId`が、ボタンを描いた行のツールの呼び出しのID）。ほかのModが`$.prompt.submit({ text, asUser: true })`で送る文は、`prompt.submit`のhookに`origin`が`{ kind: 'plugin', name, asUser: true }`で届き、`{ drop: 理由 }`で止められる。一方、`tool.call`は、設定で先に書いたMod（外側）が`next`を呼ばずに答えると、後ろのModには届かない。`rich`の`show`の呼び出しは、`rich`より後ろに書いた`questions`の`tool.call`のhookに届かなかった。呼び出しのIDが要るなら、`$.session.messages({ agentId })`の`toolUses`から読む（v2.1.296、2026-10-11に`mods/questions`で確認）
- **部品の`onPress`や`onSubmit`の中から立てたエージェントには、そのMod自身のhookが呼ばれない**: `Button`の`onPress`から`$.agent.spawn`したフォークのツールの呼び出しには、同じModの`tool.call`、`tool.check`、`agent.spawn`のhookが1度も呼ばれず、絞り込みが効かなかった（フォークの`touch`が通った）。`turn.complete`と終了の知らせの`prompt.submit`は届く。同じ処理を`on('ui.press', { plugin, component: 'Pane' }, ...)`のhookの中へ移すと、hookが呼ばれて拒否できた。`command.run`のhookから立てたときも呼ばれる。エージェントへの`$.session.send`も、`ui.input`のhookの中から送る形にしている。ボタンの動きがそのModのほかのhookに掛かるなら、`onPress`は空にして`ui.press`のhookに書く（v2.1.296、2026-10-11に`mods/questions`（当時は`mods/status-band`の中）の相談のpaneで確認）
- **`claude plugin test`の土台は、`agent.spawn`の答えの`agentId`を捨てる**: テストで`on('agent.spawn', ...)`が`{ model, agentId }`を返しても、Modが受け取るのは`{ model: 'inherit' }`になる（型定義に「agentIdはcoreが入れる」とある）。`on('agent.spawn')`を登録しないと`no implementation for agent.spawn`で失敗する。`mods/questions`は、IDが無いときに`$.agent.list()`から説明の一致するエージェントを探す道を持ち、テストは`on('agent.list', ...)`でIDを答えている。`$.tool.call`にも`agentId`は渡せないので、サブエージェントのツールを絞るhookは、判定を関数に出して試す
- **動いている最中のエージェントに`$.session.send`した文は、そのターンの中で読まれる**: エージェントには「The coordinator sent a message while you were working: …」として届き、1回の`turn.complete`にまとめて答える。`Input`は送ると空になるので、待ち中の送信を断ると打った文が消える。断らずに送る（同じ確認）
- **`tool.check`のエンジンの判定は「読むだけ」の判定ではない**: `tool.check`のhookで`await next(e)`すると、エンジンの判定`{ decision, rule?, reason? }`が読める。`e.agentId`も付く。autoモードで見た判定は次のとおり。設定の許可ルールに合うコマンド（`ls`、`rg`、`cat`）は`allow`で`rule`にそのルールが入る。`rg x > out.txt`と`ls && touch x`は、許可ルールに合う部分があっても`ask`になる（リダイレクトと、つないだ先の書き込みをエンジンが見分ける）。許可ルールに無いコマンドは、`pwd`や`echo hi`でも`ask`になる。`sed -i.bak …`は`Bash(sed:*)`のルールで`allow`になる。`allow`は「利用者が確認なしで通すと決めた」という意味で、ファイルを書き換えるコマンドも含む。読み取り専用に絞るなら、自分で読むコマンドの一覧を持ち、エンジンの`allow`は「リダイレクトが無い」ことの確認に使う（v2.1.296、2026-10-11に同じ試作で確認）
- **Modが立てたエージェントが終わると、メインに知らせが届いてメインが1ターン動く**: `prompt.submit`に`origin.kind === 'task-notification'`で来る。文は`<task-notification><task-id>エージェントのID</task-id><tool-use-id>toolu_plugin_…`で始まる。メインが動いている最中は、ターンが終わるまで待たされてから届く。`prompt.submit`のhookが`next`を呼ばずに`{ drop: 理由 }`を返すと、メインは動かない。ただし会話の行に「Prompt dropped by a hook: 理由」が1行出る。バックグラウンドのシェルが終わった知らせも同じ出どころなので、止めるのは`task-id`が自分の立てたエージェントのものだけにする。観察では、知らせが届いたのは`session.send`で続きを送った後の答えのときだけで、最初の答えの後は4〜11秒待っても届かなかった（理由は調べていない。同じ試作で確認）。エージェントの報告は、この形だけで届くとは限らない。エンジンが報告用のツールを呼ばせるエージェントの報告は、`<agent-message from="エージェントのID">`の形で、`task-notification`とは別の出どころから届き、`<task-id>`だけを見ていた`mods/retro`は止められずにメインが1ターン動いた（v2.1.323、2026-11に実機で確認）。この報告は、エージェントが`SubagentHandback`のツールを呼んだ後、`origin.kind`が`peer`の`prompt.submit`で届く（v2.1.327、claude-deckのセッションが記録するだけのModで確認）。止める、拾う、数える判定は、実機で届いた文を1件見てから形を決める。見られないときは、出どころの種類で絞らず、文に入っている自分のエージェントのIDで判定する
- **`{ drop }`で止めた`prompt.submit`では、`turn.start`も`turn.complete`も来ない**: ターンは`prompt.submit`が決着してから始まる（型定義にも、`turn.start`は`prompt.submit`の後とある）。状態をターンの始まりと終わりで切り替えるModは、dropで状態が動かないので、dropを気にしなくてよい（v2.1.327、claude-deckのセッションが確認）
- **`$.agent.spawn`で立てたエージェントの`Agent`の呼び出しは、ほかのModの`tool.call`に、agentIdの無いメインの呼び出しとして届く**: `tool_use_id`は`toolu_plugin_`で始まる（型定義には書かれていない）。メインのターンの外でも届くので、「agentIdが無いからメインのターンの中だ」と決めると誤る。claude-deckの状態は、retroが書き手を立てるたびに`running`のまま残っていた。メインの呼び出しかを見るなら、`tool_use_id`の頭も見る（v2.1.327、claude-deckのセッションが実機で再現して確認）

## ツールの呼び出し（`tool.call`）

- **入力は平ら**: Bashのコマンドは`e.command`で読む。`e.input`は無い
- **結果は`const ran = await next(e)`の`ran.result`**: 型は`{} | null`で、項目は見えない。形を確かめてから読む。Bashなら`stdout`、`stderr`、`gitOperation`などが入る
- **Bashの結果の`gitOperation`で、gitとPRの操作が分かる**: Claude Codeがコマンドの文字列を見て分類し、`commit`（`sha`、`kind`、`branch`）、`push`、`pr`（`number`、`url`、`action`）を入れる。`gh pr create`は`action: 'created'`、`gh pr edit`は`edited`になる。出力からURLを探す処理を自分で書かなくて済む（`mods/pr`がPRの一覧に使っている）。操作が無いコマンドでは`undefined`
- **手元のセッションでは、GitHubのイベントを受け取れない**: `session.receive`のhookと`subscribe_pr_activity`ツールは型定義とバイナリにあるが、ツールはRemote Controlをつないでも一覧に出ない。`/autofix-pr`はクラウドに別のセッションを起こし、Webhookはそちらに届く。引数は指示文として使われ、PRは「いまのgitのブランチ」から探すので、jjの作業コピーでは`not on any branch`で止まる（v2.1.295のバイナリと実行結果で確認）。PRの状態は`gh`で取りに行くしかない
- **`gitOperation`が見るのは`git <動詞>`と`gh pr <動詞>`の形だけ**: `jj git push`は`push`にならず、`gh api`で作ったPRは`pr`にならない。`gh pr close`の結果には`url`が無く、`number`だけが入る（バイナリの正規表現と、実際のPRで確認）

## 描画

- **描ける場所は6つ**: pane（横置きか上置き。どちらになるかは画面の側が決める）、プロンプトの上の帯（`AbovePrompt`）、プロンプトの下の行（`PromptHint`）、会話の中の行（`CommandOutput`か`ToolUse`を自分の木で置き換える）、既存の行の差し替え、toastとstatus。画面全体を覆う表示は無い
- **プロンプトの下にも、色とボタン付きの木を描ける**: `PromptHint`は`manual mode on`や`esc to interrupt`が出る行で、自分の木を返せる。元の表示は`const original = await next(e)`で取れるので、`<Box flexDirection="column">{自分の行}{original}</Box>`のように並べれば消さずに済む。`$.ui.status(text)`は色もボタンも無い文字だけなので、混同しない
- **モデルが開くpaneは、幅が足りないと描かれない**: 利用者の操作を受けない`$.ui.open`は、144桁（一度開いた後は110桁）より狭いと`isPlaced: false`で待たされる。利用者が打ったコマンドから開けば幅に関係なく出る。開き直すコマンドを用意しておく
- **`Raster`には幅1の文字しか置けない**: 日本語のラベルは置けない。枠と線を`Raster`に描き、同じ親の中に`<Box position="absolute" top left>`で`Text`を重ねる。全角は2桁として位置を計算する
- **`Image`はtmuxの中で出ない**: Claude Codeは環境変数`TMUX`か`STY`があると、問い合わせずに「絵は描けない」と決める（バイナリの判定関数で確認）。`alt`の文字が出る。`CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1`で強制すると、場所だけ確保されて中身が出ない。tmuxの`allow-passthrough`は関係が無い。tmuxの外のGhostty 1.3.1では、PNGが絵として出ることを確かめた
- **`Svg`はターミナルに無い**: デスクトップアプリ、VS Code、モバイルの表だけにある
- **セッションの状態（`$.state`）は開き直すと消えうる**: 会話の行は、記録に残る`ToolUse`の`props.input`から描く。そうすれば開き直しても同じ行を描ける（`rich`で確認済み）。ただし`$.state`に入れていた値は消える。「送信済み」を`$.state`に持つと、開き直した後に過去の行のボタンがもう一度押せる状態に戻り、答え済みの質問を送り直せてしまう（`rich`で起きた）。押されたくないものは`$.store`に残す。`$.store`は描画の途中でも読める。書き込みで描き直しは起きないので、書いた後に`$.state`の値を更新して描き直させる
- **「済んだもの」だけを`$.store`に残さない。「まだのもの」も残す**: 済んだ記録だけだと、記録に無いものを「まだ」と見なすことになり、上限を超えて消えた古いものが、また未処理に戻る。両方を残し、どちらにも無いものは閉じたものとして扱う。件数には上限を付けて、古いものから消す（`rich`は未回答30件、答え50件）

## 操作

- **キーボードを受け取れるのはpaneと帯だけ**: `ui.focus`の対象がこの2つしか無い。会話の行に置いた`Select`には矢印キーが届かない。会話の行では、クリックで押せる`Button`を並べる
- **ボタンから pane を開くなら、ボタンと pane を同じModに置く**: `$.ui.open`が開けるのは自分のModの pane だけ。別のModの pane を開くには、そのModのスラッシュコマンドを`$.command.run`で実行することになり、ターンの途中に押すとターンが終わるまで開かない（PRの一覧を別のModに分け、帯のボタンからコマンドで開いたときに起きた。コマンドの登録に`immediate: true`を付けても直らなかった。原因は切り分けていない）。いまの`mods/pr`は、自分で足した札から自分のpaneを直接開く
- **`Button`の`hotkey`に書けるのは、数字1つか小文字1つだけ**: 大文字、`Enter`、矢印は書けない。Shiftを押しても小文字と同じ扱いになるので（型定義に「Shift+w is `"w"`」）、`y`と`Y`を別の操作にはできない。押されたときに渡る値にも、Shiftの有無は入っていない
- **一覧をキーで選ぶ仕組みは、`Client`が無くても作れる**: `j`と`k`をhotkeyに持つボタンを置き、押されたら「何行目を選んでいるか」を`$.state`に書いて描き直す。1回押すたびにhookを往復するが、数十行の一覧なら足りる。`Client`ならキーを自分で受けられてShiftも区別できるが、キーが届くのはその部分をクリックした後だけなので、キーボードで使う一覧には向かない（`mods/pr`と`mods/refs`のpane）
- **paneの下にキーのヒントを残すなら、一覧を収まる分だけ描く**: paneは、描いた木が見えている行数より長いと、全体が流れる。下に置いたボタンも一緒に流れて見えなくなる。下に固定する部品は無いので、`e.props.scroll.bodyRows`（見えている行数）から一覧に使える行数を出し、選んでいる行の前後だけを描く。はみ出した分は「あと N 件」と件数で示す。折り返す文は高さが読めないので、選んでいる行だけ全文を出し、ほかは1行に切る（`mods/pr/hooks/cursor.ts`の`windowOf`）
- **`Button`の`hotkey`は、置いた場所がキーボードを持っているあいだだけ効く**: paneをクリックするか`ctrl+x tab`でフォーカスを移してから押す
- **答えは`$.prompt.submit({ text, asUser: true })`でそのまま送れる**: 利用者が打って送ったのと同じ扱いで届く。`asUser`を付けないと「プラグインが送った」という枠が付く。番の途中で呼ぶと、番が終わるまで待たされる。入力欄に入れるだけなら`$.prompt.fill`
- **ターンを止めているhook（`tool.call`、`command.run`）からは、`$.prompt.submit`を呼べない**: `called from a tool.call hook, it would wait on the turn this hook is holding; submit from a later event (turn.complete)`で拒まれる（`command.run`でも同じ文）。送信はいまのターンが終わるのを待つので、ターンを止めている側から呼ぶと待ち合いになる。`$.clock.after(0, ...)`を挟んでも同じだった（`claude plugin test`で確認、v2.1.295）。ツールの後に送りたい文は`$.state`に溜め、`turn.complete`のhookで`await`せずに`void`で投げる（`mods/pr`のマージの知らせで確認）。コマンドからClaudeに伝えたいことは、結果の`context`（Claudeだけが読む文。ターンは始めない）で返す。`context`は、利用者の次のプロンプトと一緒にClaudeに届く（`mods/devrep`の`/devrep on`で、2026-10-10に実機で確認）。ボタンの`onPress`からは、その場で呼べる
- **`prompt.submit`のhookが受け取る出どころは、`asUser`を付けても`{ kind: 'plugin', name, asUser: true }`**: テストで「利用者の文として送ったか」を見るなら、`e.origin.asUser`を読む
- **一定の間隔で動かすなら`$.clock.every(ms, fn)`**: 戻り値の`cancel()`で止める。1回だけなら`$.clock.after`。戻り値はJSONにできないので`$.state`には置けず、モジュールの変数に持つ。Modを読み込み直すと、エンジンが古いタイマーを止める。テストでは`on('clock.every', ...)`が1周期ごとに呼ばれるので、`Promise`を返しておき、テストの側でそれを解決して時間を進める（`mods/pr/tests/world.tsx`の`tick()`）
- **同じhookの中で状態を読み直しても、書く前の値が返る**: 型定義に「1回のdispatchの`get`は、同じ時点を読む」とある。`update`した直後の値が要るなら、状態から読み直さずに、書いた値を関数の戻り値で受け渡す
- **書き込みは、ボタンの`onPress`やイベントの処理の中で`update($, atom, fn)`を使う**: 描画中の書き込みは拒否される（「モデルに聞く」の節の「描くhookの中では、状態を書けない」）。続けて処理するときは、描いた時点の値でなく`update`の戻り値を使う

## テスト（`claude plugin test`）

- `test(name, async ($, on) => ...)`の`on`は、`$`を最初に呼ぶ前に登録する。後から登録すると`on("...") after the test first called $`で失敗する
- テストの土台にはエンジンの描画が無い。hookが`next(e)`を返す経路を確かめるには、テストの側で`on('ui.render', ...)`に目印の木を返させる
- `prompt.submit`や`ui.open`のように外へ出る呼び出しも、テストの側で`on`を登録して答える。登録が無いと`no implementation for ...`になる
- `$.tool.call`の引数は平らに書く（`{ tool, title, blocks }`）。`{ tool, input: {...} }`ではない
- JSXを書くテストは`.test.tsx`にする
- **イベントの順と入力の形は、記録するだけのModを`claude -p`に渡して実機で見る**: テストの土台は、テストが流したイベントしか届けないので、エンジンがどの順で何を届けるかは分からない。イベントをファイルに書くだけのModをスクラッチパッドに作り、`claude -p --plugin-dir <そのMod>`で走らせる。Modが呼ぶ外部のコマンドは、引数を記録するスクリプトに置き換える。入れてあるModや共有のバイナリを差し替えずに済むので、未コミットの修正を共有の場所へ入れる前に、この形で確かめる。直す前の版は`jj file show -r @- <パス>`で取り出し、同じ構成で並べて走らせる。モデルはHaikuで足りる。この方法で、`$.agent.spawn`の呼び出しが、`agentId`の無い`Agent`の`tool.call`として、`tool_use_id`が`toolu_plugin_`で始まる形で届くことと、`{ drop }`で止められた`prompt.submit`では`turn.start`が来ないことが分かった（v2.1.327、2026-11に`claude-deck`の`deckmod`で確認）

## tmuxと環境変数

- `tmux new-window`で起動したプロセスには、`tmux`を呼んだ側の環境変数は引き継がれない。claude-deckは`new-window -e`で3つだけ渡している
