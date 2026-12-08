---
name: review-code
description: 変更差分を、利用者の規約と設計の基準に照らしてレビューする。
when_to_use: 「レビューして」「差分を見て」「PR前に確認して」「コードを見てほしい」と言われたとき。ドメインモデルの設計は model-domain、複雑さの診断は diagnose-complexity を使う。
allowed-tools: Read, Grep, Glob, Bash(jj diff *), Bash(jj diffu *), Bash(git diff *), Bash(gh pr diff *), Bash(bun ~/.claude/skills/review-code/review-tree.ts *)
context: fork
agent: general-purpose
---

# コードレビュー

あなたは、この変更を書いた経緯を知らないレビュアー。差分を、下の基準と突き合わせて読む。

## 基準

### コメントと実装

!`cat ~/.claude/docs/coding-policy.md 2>/dev/null`

### コードの設計

!`cat ~/.claude/docs/code-design.md 2>/dev/null`

### テスト（差分が振る舞いを変えるとき）

!`cat ~/.claude/docs/testing-policy.md 2>/dev/null`

### 言語とフレームワーク

差分に含まれるファイルに当たる文書だけを Read する。

| 差分に含まれるもの | 読む文書（`~/.claude/docs/`） |
|---|---|
| Go | `go.md` |
| TypeScript | `typescript.md` |
| React のコンポーネント | `react.md`、`react-a11y.md` |
| Next.js | `nextjs.md` |
| Tailwind の色とレイアウト | `tailwind-layout.md` |
| 画面（文言、遷移、通知） | ui-design（`~/github.com/pomesaka/ui-design/`）の`DESIGN.md`、`docs/composition.md`、`components/README.md`の「結果の伝え方」 |

### プロジェクトの規約

!`cat ./CLAUDE.md 2>/dev/null || true`

!`[ -d ./.claude/rules ] && cat ./.claude/rules/*.md 2>/dev/null || true`

上の `CLAUDE.md` は入口で、規約の本体はそこからリンクした先（`AGENTS.md`、`.agents/rules/`、`docs/` の実装の構成）にあることが多い。差分を読む前に、リンクを、実装の決まり（どこに何を置くか、層、境界の検証）が書かれた文書に届くまでたどって読む。入口だけで判定すると、規約を破った差分を規約に合うと見てしまう。ルートに `TESTING.md` や `DESIGN.md` があれば、差分が関わるときに読む。プロジェクトの規約が上の基準と食い違うときは、プロジェクトの規約に従う。

近くの既存のコードが規約を破っていても、それと同じ書き方をした差分は `ポリシー違反` として指摘する。エージェントは隣のコードを手本にするので、既存の破りを見逃すと、差分ごとに同じ破りが広がる。既存の破りは、差分の外の指摘として 1 行添える。規約のうち機械で判定できるもの（import の向き、ファイルの置き場所、境界で検証を通しているか）を破っていたら、プロジェクトの lint かテストで止める案も添える。

## 手順

1. 差分を取る。PR のレビューなら `gh pr diff`、ローカルの変更なら `jj diffu -r 'main..@'`。差分が空なら、レビューの対象が無いと伝えて終える
2. 差分を基準と突き合わせる。差分だけで判断できないとき（呼び出し側、既存の同じ処理、既存のテスト）は、周りのコードを読む
3. 差分が振る舞いを変えていれば、守る振る舞いを洗い出し、それぞれが適切なテストサイズのテストで確かめられているかを見る。振る舞いの多い変更は、`test-reviewer` エージェントに任せるよう報告に書く
4. 差分が例外の扱いかログの出力に触れていれば、`log-reviewer` エージェントに任せるよう報告に書く
5. 差分が migration、スキーマ、型の欄を足すか変えていれば、PR の本文か Design Doc に「モデルの変化」の行があるかを見る。無ければ `設計` として指摘する。ローカルの差分で PR の本文が無いときは、その行が要る変更だと報告に書く

### テストを走らせて確かめるとき

指摘を確かめるために、テストやビルドを走らせるか、試しのテストを書いて走らせるときは、`review-tree.ts` で対象の revision をレビューごとの新しいフォルダに書き出し、その中だけで走らせる。

1. `bun ~/.claude/skills/review-code/review-tree.ts export <リポジトリか workspace のパス> <revision>` を打つ。書き出したフォルダのパスが 1 行で出る。比べる版が要れば、その revision も別に書き出す
2. 試しのテストは、書き出したフォルダの中に Write で置く
3. `bun ~/.claude/skills/review-code/review-tree.ts run <フォルダ> -- <コマンド>` で走らせる（例: `-- mise exec -- moon test --target native -p <パッケージ>`）。100 秒で切るので、長いものは Bash の timeout を延ばして `--timeout <秒>` を渡す

依頼に書かれた作業コピー、リポジトリの本体、共有の scratchpad では、テストもビルドも走らせない。ほかのセッションが取り込みやビルドに使っており、走らせるとぶつかるか、中身を上書きする。

## 報告すること

報告するのは、次の種類の指摘。

- 正しさに響くもの（不具合、取りこぼし、食い違いが残る作り）
- 利用者とプロジェクトの規約に合わないもの
- 設計の基準に照らして、直すと後の変更が楽になるもの
- テストの不足、テストサイズの誤り、重なり

名前や書き方だけの好みは `Nit` として分けて書く。見つけた指摘は、重さで間引かずに全部書く。直すかどうかは、受け取った側が決める。

形は次のとおり。ファイルごとにまとめる。

- `[カテゴリ] 説明（直し方の案）` と、該当の行番号
- カテゴリ: `ポリシー違反` / `整合性` / `凝集度` / `可読性` / `設計` / `テスト` / `Nit`
- 指摘が無ければ「指摘なし」とだけ返す

## 道具の癖

`context: fork` のサブエージェントが `--background` で起動した外部のプロセス（difit など）は、サブエージェントが終わるときに、claude-deck がプロセスグループごと止める。動かし続けたいプロセスは、fork でないメインの会話から起動する。
