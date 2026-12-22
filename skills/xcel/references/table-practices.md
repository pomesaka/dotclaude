# 人が読む表のプラクティス

人が読むブック（会議の論点、質問の一覧、比較表、見積の内訳）の書き方の規則と、その出典。機械で検出できる規則は xcel の `check`（lint）と `format` に入れ、判断が要る規則は `SKILL.md` の「人が読む表のセルの書き方」で書き手が守る。2026-12-09 に調べた。

機械で再利用するデータ（オープンデータ、他のシステムに渡すCSV）は対象外。デジタル庁の機械可読性ルールは、そのための規則で、塗りの禁止や繰り返しの値の省略の禁止が、人が読む表の指針とぶつかる。

## 機械で検出する規則（xcel の check と format へ）

検出の列は、xlsx のどの属性を見るか。直しの列が「できる」でも、format は明示して呼んだときだけ動かす（取引先のブックの書式を勝手に変えないため）。

| 規則 | 検出（xlsx の属性） | 自動で直す | 出典 |
|---|---|---|---|
| セルを結合しない（Excel方眼紙もしない） | `mergeCells` の件数。方眼紙は、狭く同じ幅の列が多く、結合も多い | 案だけ | GOV.UK Tables、Microsoft、デジタル庁 L1-12 |
| 表の中に空の行と列を入れない。間は行の高さで空ける | 使っている範囲の中の、値も書式も無い行と列 | 案だけ | GOV.UK Tables、Microsoft、デジタル庁 L1-03 |
| 1シートに表は1つ | 値のあるセルの塊が2つ以上 | できない | GOV.UK Titles、デジタル庁 L1-02 |
| 表の外（下、右）に何も置かない | 表の範囲の外の値のあるセル | 案だけ | GOV.UK Structure、Microsoft |
| 見出しの行は全列に一意な名前 | 見出しの行の空、重複、`Column1` などの既定の名前 | できない | GOV.UK Tables、Microsoft |
| 見出しを太字か下の細線で本体から分ける | 見出しの行の `font b`、`border bottom` | できる | Schwabish Rule 1（二次）、Microsoft |
| 数値とその列の見出しは右揃え | 数値のセルと見出しの `alignment horizontal` | できる | GOV.UK Numbers、Schwabish Rule 3（二次） |
| 文字は左揃え（中央、右にしない） | 文字のセルの `alignment horizontal` | できる | GOV.UK Formatting、Schwabish Rule 4（二次） |
| 数値は数値の型で入れる（「1,000」「100円」を文字で入れない） | `t="s"` で数値として読めるセル | できる（単位は見出しへ移す案） | デジタル庁 L2-01 |
| 1000以上の数値に桁区切り | `numFmt` に `#,##0` が無い | できる | GOV.UK Numbers |
| 小数の桁を列の中でそろえる | 列ごとの `numFmt` の小数の桁の種類 | そろえるのはできる | GOV.UK Numbers |
| 1未満の小数は0から書く | `numFmt` が `.0` で始まる | できる | GOV.UK Numbers |
| 単位はセルごとに繰り返さず、見出しの括弧に書く | `numFmt` の引用符の文字、セルの末尾の単位 | 案だけ | GOV.UK Tables、ICAEW Part 9 |
| 体裁のための空白を入れない（字下げ、均等割り） | 先頭と末尾の空白、全角の空白、連続する空白 | できる | デジタル庁 L1-06 |
| 書体をそろえ、本文は10pt以上 | `fonts` の `name` と `sz` の種類、10未満 | できる | GOV.UK Formatting、Microsoft |
| 強調は太字。斜体と下線を使わない | `font i`、`font u` | できる | GOV.UK Formatting |
| 文字と塗りのコントラストを保つ | `font color` と `fill` のコントラスト比 | 案だけ | GOV.UK Formatting、Microsoft |
| 縞の塗りを付けない。塗りの色は少なく | 行ごとに交互の塗り、`fill` の色の種類の数 | 縞はできる | GOV.UK、Tufte |
| 罫線を減らす。全セルの格子と太線をやめる | `border` のあるセルの割合、`medium`、`thick` | できる | GOV.UK、Schwabish Rule 2（二次） |
| 行や列を隠したまま残さない | `hidden="1"` | 案だけ | GOV.UK、デジタル庁 L1-13 |
| 注の印を上付きにしない | `vertAlign="superscript"` | 案だけ | GOV.UK Symbols |
| 日付の書式を列の中でそろえる。和暦の略号（R6.4.1）を使わない | 日付のセルの `numFmt` の種類、文字で入った日付 | そろえるのはできる | デジタル庁 L3-05、GOV.UK |
| シート名を `Sheet1` にしない。空のシートを残さない | `sheet name`、シートの `dimension` | 案だけ | Microsoft、GOV.UK、ICAEW Part 9 |
| ズームを100%で保存する | `sheetView zoomScale` | できる | GOV.UK Formatting |
| 列の幅は全角30字ほどまで。超える分は折り返して縦に伸ばす | `cols width`、`wrapText` | できる | GOV.UK Tables（狭い列と折り返し）。30字は pomesaka の指示 |
| 1つのセルは折り返して2行まで | 列の幅と文字数から見積もった行数 | できない | pomesaka の指示。出典なし |
| 行の高さを中身の行数に合わせる | 見積もった高さと `ht` の差 | できる（fit） | pomesaka の指示 |
| 折り返すセルのある行は上揃え | `alignment vertical` | できる | pomesaka の指示。出典なし |
| 見出しの行（と左のラベルの列）を固定する | `sheetView pane state="frozen"` | できる | ICAEW Part 9。GOV.UK は公開用では避ける |

## 書き手が判断する規則（SKILL.md へ）

| 規則 | 理由 | 出典 |
|---|---|---|
| 1つのセルには1つのことを書く | 計算、並べ替え、読み比べが効かない | デジタル庁 L1-07 |
| 同じ列は同じ形で書く（問いなら問い、額なら額） | 縦に読み比べられる | pomesaka の指示 |
| 見出しの名前は、中身の分かる語にする | 列を見出しで探す | GOV.UK Tables |
| 単位を必ず書く | 比較と合計を誤る | GOV.UK、ICAEW Part 9 |
| 小数は要る桁だけにする | 余計な桁は読む邪魔になる | GOV.UK、Schwabish Rule 5（二次） |
| 色は意味のあるものにだけ使い、意味を文字でも書く | 色覚の違いで読めない。色が多いと何が大事か分からない | GOV.UK、Microsoft、ICAEW Part 9（入力と計算の色分け） |
| 似た行をまとめ、群の間は空の行でなく行の高さで空ける | 読み分けやすい | Schwabish Rule 6、9（二次）、GOV.UK |
| 空欄は、空とゼロを分け、"-" や "NA" で埋めない。理由を略号と注で書く | 未回答を0として数える | GOV.UK Cells with no data |
| 合計は表の下か右に置く | 置き場所が予想できる | GOV.UK Tables |
| 似た表どうしで、列の名前と並びをそろえる | 比べやすい | GOV.UK Tables |
| 大事なことを、印刷のヘッダーやテキストボックスに書かない | 読み上げで読まれない | GOV.UK Structure |
| 人が読む表は、A1に題、A2に説明を置いてよい | 何の表か先に分かる | GOV.UK、Microsoft。機械に渡す表は見出しの行から始める（デジタル庁 L3-01） |

## 出典

本文を読んだもの（2026-12-09）

- GOV.UK Analysis Function「Releasing statistics in spreadsheets」 https://analysisfunction.civilservice.gov.uk/policy-store/releasing-statistics-in-spreadsheets/
- Microsoft「Make your Excel documents accessible to people with disabilities」 https://support.microsoft.com/en-us/office/make-your-excel-documents-accessible-to-people-with-disabilities-6cc05fc5-1314-48b5-8eb3-683e49b3e593
- デジタル庁「行政データにおける機械可読性に関するルール」 https://www.digital.go.jp/resources/machine-readability-rule 、ルールの一覧 https://raw.githubusercontent.com/digital-go-jp/machine_readability_rule/main/machine-readability-rules.csv
- ICAEW「Intro to Financial Modelling - Part 9」 https://www.icaew.com/technical/technology/excel-community/excel-community-articles/2020/intro-to-financial-modelling-part-9
- Tufte「Zebra tables and lists」 https://www.edwardtufte.com/notebook/zebra-tables-and-lists/
- data.europa.eu「table design clutter」 https://data.europa.eu/apps/data-visualisation-guide/table-design-clutter
- Schwabish の10の見出しを載せたブログ（論文そのものではないので「二次」と書いた） https://themockup.blog/posts/2020-09-04-10-table-rules-in-r

本文を読めていないもの: Schwabish 2020 の論文（https://doi.org/10.1017/bca.2020.11）、FAST Standard、ICAEW Financial Modelling Code、総務省の統計表の表記方法、Few『Show Me the Numbers』。Excel方眼紙を直接戒める政府の一次の出典と、印刷の設定を勧める一次の出典は見つけていない。
