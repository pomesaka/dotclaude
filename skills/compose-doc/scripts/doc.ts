// render.ts が読む資料のデータの型と、その検査。
//
// 書ける文は、題、冒頭の結論、メタ、節の見出し、部品の欄、出典の1行だけで、段落の部品は無い。
// 欄ごとに字数の上限を置き、超えたら止める。長く書きたくなった中身は、句に縮めるか、列か部品を足して構造にする。
// WHY 上限で止める: 「図を先に、文章は要点1行」を文書で決めても、エージェントの作るHTMLは文章が多いままだった

/** 字数を超えたときの直し方。超えた欄には、文章で書き足さず構造にするよう返す */
export const SHORTEN_HINT = "句に縮めるか、列か別の資料に分ける";

/** 字数の上限。全角を1、半角を0.5で数える */
export const LIMIT = {
  title: 50,
  lead: 90,
  head: 50,
  cell: 36,
  label: 12,
  checkLabel: 20,
  colName: 20,
  rowLabel: 14,
  barText: 8,
  markText: 12,
  unit: 8,
  src: 120,
  flowLabel: 14,
  flowSub: 10,
  flowEdge: 6,
  sideEdge: 10,
  termWord: 20,
  // 選択肢は versus の案の題（head）と同じ字にする決まりがある（pickMismatch）ので、上限も head にそろえる
  option: 50,
  qaQ: 16,
  qaA: 20,
  actor: 14,
  message: 16,
  state: 12,
  event: 10,
  /** codeblock の1行。半角で120字。超える行は横にスクロールして読むことになる */
  codeLine: 60,
  // 見本と型の例で最大の節（fixtures/render/sample.json の「議題」、170字）に余裕を足した値（pomesakaと確認、2026-12-06）
  sectionProse: 200,
} as const;

/** 図で組む型。節ごとに文の部品の字数の合計を見て、1列の表も許さない（1列の表は文を縦に並べるだけになる）。
 *  台本、台帳、一覧は文の部品で組むので見ない。
 *  WHY 欄ごとの上限だけで足りない: 文を欄に分けて並べれば、図の無い段落を書けた
 *  WHY NOT 2列以上の表を数える: 表は行と列で比べる構造で、型の決まりも対応は表にさせる。文を表へ移すのは、構造にする直しとして認める */
export const PROSE_KINDS: readonly Kind[] = ["pyramid", "explanation"];

export type Item = { text: string; mark?: string };
export type QaPair = { q: string; a: string };
/** カードの欄の値。text の list は配列で書かれたか（箇条にして出す）。qa は問いと答えの組の並び（台本の「言われそうなこと」） */
export type FieldValue = { kind: "text"; list: boolean; items: Item[] } | { kind: "qa"; items: QaPair[] };
export type Field = { label: string; value: FieldValue };
/** カードの欄に書ける問いと答えの組の数。台本の型の「2〜3件まで」 */
export const QA_MAX = 3;

export type StatusWord = { word: string; note: string };
export type TableBlock = {
  type: "table";
  cols: string[];
  rows: string[][];
  /** この語と一致する欄を印として目立たせる。印は注意の色（赤）で出すので、「必ず」「期限切れ」のような注意の語に使う */
  marks: string[];
  /** その列の欄を words の語に限り、表の上に凡例を出す。入力では列名で書き、ここでは cols の添字 */
  status?: { col: number; words: StatusWord[] };
  /** 行を指す番号の列。入力では列名で書き、ここでは cols の添字。値は重ならず、空でない。
   *  番号は議事録の宿題の番号の写しで、ここでは振らない。振り直すと、持ち越しで行が減るたびに番号が変わる */
  key?: number;
};
export type CardsBlock = {
  type: "cards";
  /** 横に並べる。台本の議題のように、1画面に収めたいときだけ */
  row: boolean;
  marks: string[];
  items: { title: string; fields: Field[] }[];
};
export type ChecklistBlock = { type: "checklist"; items: { label: string; text: string }[] };
export type QaBlock = { type: "qa"; items: QaPair[] };

/** 決めてほしいこと。推す案は boolean の配列にせず名前で持ち、「選択肢の中にちょうど1つ」を形で守る */
export type DecideItem = { q: string; options: string[]; pick: string; due?: number };
export type DecideBlock = { type: "decide"; items: DecideItem[] };

/** 日付は YYYY-MM-DD を 1970-01-01 からの日数にしたもの */
export type Axis = { from: number; to: number; today?: number };
/** assumed は、根拠が無く書き手が置いた値。点線で描き、根拠のある値と描き分ける（SKILL.md の「数のある図」） */
export type TimelineBar = { from: number; to: number; text: string; mine: boolean; assumed: boolean; owner?: string };
export type TimelineMark = { at: number; text: string; bad: boolean; assumed: boolean };
export type TimelineRow = { label: string; bars: TimelineBar[]; marks: TimelineMark[]; ticks: number[] };
export type TimelineBlock = { type: "timeline"; title: string; axis: Axis; rows: TimelineRow[] };
export type VersusBlock = {
  type: "versus";
  axis: Axis;
  items: { title: string; point: string; pick: boolean; rows: TimelineRow[] }[];
};
export type BarsItem = { label: string; value: number; pick: boolean; assumed: boolean };
export type BarsBlock = { type: "bars"; title: string; unit: string; items: BarsItem[] };

/** 変更の前と後を描くときの、変わるものの種類。無ければ変わらないもの。
 *  開発の図の決まり（足すものは緑、消すものは赤の点線、変えるものは太線）を、部品の側で守らせる */
export const CHANGES = ["add", "remove", "modify"] as const;
export type Change = (typeof CHANGES)[number];
/** mark は、ブロックの marks で宣言した語。説明の「論点の場所」を図の上で指す。change の色と分けるため札で描く */
export type FlowNode = { label: string; sub?: string; change?: Change; mark?: string };
export type FlowEdge = { text: string; change?: Change; mark?: string };
/** 箱を左から右へ矢印でつなぐ流れ。side は nodes[at] の下に置く枝の箱で、edge はその矢印の字 */
export type FlowBlock = {
  type: "flow";
  title: string;
  marks: string[];
  nodes: FlowNode[];
  edges: FlowEdge[];
  side?: FlowNode & { at: number; edge: string };
};

/** やりとりの矢印の種類。同期の呼び出しは実線、応答と非同期は点線（SKILL.md の開発の図の決まり） */
export const MESSAGE_KINDS = ["call", "return", "async"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
/** from と to は actors の添字。入力では名前で書く */
export type SeqMessage = { from: number; to: number; text: string; kind: MessageKind; mark?: string };
export type SequenceBlock = { type: "sequence"; title: string; actors: string[]; marks: string[]; messages: SeqMessage[] };

/** 最初の状態は states[0]。final は終わりの状態で、出る遷移を持たない */
export type StateNode = { label: string; final: boolean };
/** from と to は states の添字。入力では名前で書く */
export type Transition = { from: number; to: number; event: string; mark?: string };
export type StateBlock = { type: "state"; title: string; states: StateNode[]; marks: string[]; transitions: Transition[] };

/** コマンドや設定を数行そのまま見せる囲み。text は装飾を読まず、書いたとおりに出す。lang は囲みの上に出す札（bash、json など）で、色分けはしない。
 *  名前を code にしないのは、文の中の `code`（Token の code）と取り違えないため */
export type CodeBlock = { type: "codeblock"; text: string; lang?: string };
/** codeblock の行の数の上限。資料に載せるのは要る数行だけにし、ファイルの全体はリンクか src で指す */
export const CODE_LINES_MAX = 20;

export const BLOCK_TYPES = ["table", "cards", "checklist", "qa", "decide", "timeline", "versus", "bars", "flow", "sequence", "state", "codeblock"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type Block =
  | TableBlock
  | CardsBlock
  | ChecklistBlock
  | QaBlock
  | DecideBlock
  | TimelineBlock
  | VersusBlock
  | BarsBlock
  | FlowBlock
  | SequenceBlock
  | StateBlock
  | CodeBlock;

export type Section = { id: string; head: string; key: boolean; blocks: Block[]; src?: string };
/** 資料の型。SKILL.md の型の表の写し */
export const KINDS = ["pyramid", "explanation", "script", "ledger", "list"] as const;
export type Kind = (typeof KINDS)[number];

/** 冒頭の欄の、画面に出す名前。meta にこの名前で書かせず、型ごとの欄に書かせる */
export const FRONT_KEYS = ["audience", "scope", "asOf"] as const;
export type FrontKey = (typeof FRONT_KEYS)[number];
export const FRONT_LABEL: Record<FrontKey, string> = { audience: "読み手", scope: "範囲", asOf: "時点" };

/** 読み手と範囲。転送されて、書き手が想定していない人も読むので、読み手が自分でも「自分」と書く */
export type Front = { audience: string; scope: string };

/** 言葉の表の1行。SKILL.md の「前提」の言葉の表（言葉 → 指すもの）の写し */
export type Term = { word: string; means: string };

/** 型ごとに、冒頭に必ず書く欄。台本（読み手は話し手本人）と台帳（読み手は自分とエージェント）は読み手と範囲を持たない。
 *  台帳と一覧は時点が要る。書かないと、古い期限や状態が今のものとして読まれる。ほかの型も時点は書いてよい。
 *  言葉の表（terms）は、外に渡す資料と会議の前に読む資料の型（ピラミッド、一覧）だけが持つ。
 *  説明、台本、台帳は、読み手が書き手本人かエージェントで、語を知っている */
export type DocKind =
  | ({ kind: "pyramid"; asOf?: string; terms?: Term[] } & Front)
  | ({ kind: "explanation"; asOf?: string } & Front)
  | { kind: "script"; asOf?: string }
  | { kind: "ledger"; asOf: string }
  | ({ kind: "list"; terms?: Term[] } & Front & { asOf: string });

export type Doc = DocKind & { title: string; lead: string; meta: [string, string][]; src?: string; sections: Section[] };

/** 冒頭の欄を、画面に出す順（読み手、範囲、時点）に並べる */
export function frontOf(d: DocKind): [FrontKey, string][] {
  const asOf = (v: string | undefined): [FrontKey, string][] => (v === undefined ? [] : [["asOf", v]]);
  switch (d.kind) {
    case "pyramid":
    case "explanation":
      return [["audience", d.audience], ["scope", d.scope], ...asOf(d.asOf)];
    case "script":
      return asOf(d.asOf);
    case "ledger":
      return [["asOf", d.asOf]];
    case "list":
      return [
        ["audience", d.audience],
        ["scope", d.scope],
        ["asOf", d.asOf],
      ];
    default:
      d satisfies never;
      return [];
  }
}

// ---- 文の中の装飾 ----

export type Token =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string }
  /** 節の参照 [[#id]]。その節の見出しを題にしたリンクとして出す。節の番号は足すとずれるので、id で引く */
  | { kind: "ref"; id: string };

const REF = /^\[\[#([a-z0-9][a-z0-9-]*)\]\]/;
const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)/;
const SAFE_HREF = /^(https?:|mailto:|file:|[^:]*$)/i;

/** `code`、[題](URL)、[[#節のid]] だけを装飾として読む。ほかは文字のまま。誤りは文で返す */
export function tokenize(s: string): Token[] | string {
  const out: Token[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const ch = s.charAt(i);
    if (ch === "`") {
      const j = s.indexOf("`", i + 1);
      if (j < 0) return "` が閉じていない";
      flush();
      out.push({ kind: "code", text: s.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (s.startsWith("[[#", i)) {
      const ref = REF.exec(s.slice(i));
      if (!ref) return "節の参照は [[#id]] の形で書く（id は英小文字、数字、ハイフン）";
      flush();
      out.push({ kind: "ref", id: ref[1] ?? "" });
      i += ref[0].length;
      continue;
    }
    const link = ch === "[" ? LINK.exec(s.slice(i)) : null;
    if (link) {
      const [whole, label = "", href = ""] = link;
      if (!SAFE_HREF.test(href)) return `リンクの先「${href}」は使えない（http、https、mailto、file か相対のパスにする）`;
      flush();
      out.push({ kind: "link", text: label, href });
      i += whole.length;
      continue;
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

/** 半角として0.5で数える文字。render.ts の文字の幅の見積もりもこれを使う */
export const isHalf = (code: number) => code <= 0x7e || (code >= 0xff61 && code <= 0xff9f);

/** 節の id から、参照の題にする見出しの文字を引く。見出しの装飾は外す（リンクの中にリンクを入れない） */
export type Heads = ReadonlyMap<string, string>;
export function headsOf(sections: readonly { id: string; head: string }[]): Heads {
  return new Map(sections.map((s) => [s.id, shown(s.head, new Map())]));
}

/** 画面に出る文字。装飾の記号とリンクの先を外し、参照は見出しの文字にする */
export function shown(s: string, heads: Heads): string {
  const tokens = tokenize(s);
  if (typeof tokens === "string") return s;
  return tokens.map((t) => (t.kind === "ref" ? (heads.get(t.id) ?? t.id) : t.text)).join("");
}

/** 読む文字の幅。全角を1、半角を0.5。リンクの先と装飾の記号は数えず、参照は見出しの文字で数える */
export function textWidth(s: string, heads: Heads = new Map()): number {
  const plain = shown(s, heads);
  let w = 0;
  for (const ch of plain) w += isHalf(ch.codePointAt(0) ?? 0) ? 0.5 : 1;
  return w;
}

// ---- 検査 ----

// 誤りは集めて全部返す。誤りのある値は代わりの空の値で埋めて先へ進むが、
// 誤りが1件でもあれば parseDoc は doc を返さないので、代わりの値が資料に出ることはない
type Deferred = { at: string; value: string; limit: number };
class Ctx {
  errors: string[] = [];
  /** 節の参照を含む文。見出しが全部そろってから、参照先と字数を確かめる */
  deferred: Deferred[] = [];
  fail(at: string, msg: string) {
    this.errors.push(`${at}: ${msg}`);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function record(c: Ctx, v: unknown, at: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(v)) {
    c.fail(at, "オブジェクトでない");
    return {};
  }
  for (const k of Object.keys(v)) {
    if (!allowed.includes(k)) c.fail(at, `知らない欄「${k}」（書ける欄: ${allowed.join(", ")}）`);
  }
  return v;
}

function list<T>(c: Ctx, v: unknown, at: string, min: number, each: (x: unknown, at: string, i: number) => T): T[] {
  if (!Array.isArray(v)) {
    c.fail(at, "配列でない");
    return [];
  }
  if (v.length < min) c.fail(at, `${min}件以上要る`);
  return v.map((x, i) => each(x, `${at}[${i}]`, i));
}

type TextOpts = { empty?: boolean; noRef?: boolean };
function text(c: Ctx, v: unknown, at: string, limit: number, opts: TextOpts = {}): string {
  if (typeof v !== "string") {
    c.fail(at, v === undefined ? "必須の欄が無い" : "文字列でない");
    return "";
  }
  if (!opts.empty && v.trim() === "") c.fail(at, "空");
  const tokens = tokenize(v);
  if (typeof tokens === "string") {
    c.fail(at, `${tokens}:「${v}」`);
    return v;
  }
  if (tokens.some((t) => t.kind === "ref")) {
    if (opts.noRef) c.fail(at, `ここには節の参照を書けない:「${v}」`);
    else c.deferred.push({ at, value: v, limit });
    return v;
  }
  checkWidth(c, at, v, limit, new Map());
  return v;
}

function checkWidth(c: Ctx, at: string, v: string, limit: number, heads: Heads) {
  const w = textWidth(v, heads);
  // 参照は見出しの字で数えるので、書いた字より長くなる。止まった理由が分かるように添える
  const note = heads.size > 0 && w !== textWidth(v) ? "（節の参照は見出しの字で数える）" : "";
  if (w > limit) c.fail(at, `${w}字${note}で、上限${limit}字を超える。${SHORTEN_HINT}:「${v}」`);
}

function optText(c: Ctx, v: unknown, at: string, limit: number): string | undefined {
  return v === undefined ? undefined : text(c, v, at, limit);
}

function bool(c: Ctx, v: unknown, at: string): boolean {
  if (v === undefined) return false;
  if (typeof v !== "boolean") c.fail(at, "true か false でない");
  return v === true;
}

const DAY = 86_400_000;
export const dayOf = (iso: string): number | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return undefined;
  return t / DAY;
};
export const dateOf = (day: number): Date => new Date(day * DAY);

function date(c: Ctx, v: unknown, at: string, axis?: Axis): number {
  const d = typeof v === "string" ? dayOf(v) : undefined;
  if (d === undefined) {
    c.fail(at, `日付（YYYY-MM-DD）でない: ${JSON.stringify(v)}`);
    return 0;
  }
  if (axis && (d < axis.from || d > axis.to)) c.fail(at, `${String(v)} が軸の範囲の外`);
  return d;
}

function changeOf(c: Ctx, v: unknown, at: string): Change | undefined {
  if (v === undefined) return undefined;
  const change = CHANGES.find((x) => x === v);
  if (!change) c.fail(at, `${JSON.stringify(v)} は使えない（${CHANGES.join("、")}のどれか。変わらないものは書かない）`);
  return change;
}

function marksOf(c: Ctx, v: unknown, at: string): string[] {
  if (v === undefined) return [];
  return list(c, v, at, 1, (x, a) => text(c, x, a, LIMIT.label));
}

function axisOf(c: Ctx, o: Record<string, unknown>, at: string): Axis {
  const from = date(c, o.from, `${at}.from`);
  const to = date(c, o.to, `${at}.to`);
  if (from > to) c.fail(at, "from が to より後");
  const axis: Axis = { from, to };
  if (o.today !== undefined) axis.today = date(c, o.today, `${at}.today`, axis);
  return axis;
}

function rowsOf(c: Ctx, v: unknown, at: string, axis: Axis): TimelineRow[] {
  return list(c, v, at, 1, (x, a) => {
    const r = record(c, x, a, ["label", "bars", "marks", "ticks"]);
    const bars = list(c, r.bars ?? [], `${a}.bars`, 0, (bx, ba) => {
      const b = record(c, bx, ba, ["from", "to", "text", "mine", "assumed", "owner"]);
      const from = date(c, b.from, `${ba}.from`, axis);
      const to = b.to === undefined ? from : date(c, b.to, `${ba}.to`, axis);
      if (from > to) c.fail(ba, "from が to より後");
      const bar: TimelineBar = {
        from,
        to,
        text: text(c, b.text, `${ba}.text`, LIMIT.barText),
        mine: bool(c, b.mine, `${ba}.mine`),
        assumed: bool(c, b.assumed, `${ba}.assumed`),
      };
      const owner = optText(c, b.owner, `${ba}.owner`, LIMIT.label);
      if (owner !== undefined) bar.owner = owner;
      return bar;
    });
    const marks = list(c, r.marks ?? [], `${a}.marks`, 0, (mx, ma): TimelineMark => {
      const m = record(c, mx, ma, ["at", "text", "bad", "assumed"]);
      return {
        at: date(c, m.at, `${ma}.at`, axis),
        text: text(c, m.text, `${ma}.text`, LIMIT.markText),
        bad: bool(c, m.bad, `${ma}.bad`),
        assumed: bool(c, m.assumed, `${ma}.assumed`),
      };
    });
    const ticks = list(c, r.ticks ?? [], `${a}.ticks`, 0, (tx, ta) => date(c, tx, ta, axis));
    if (bars.length + marks.length + ticks.length === 0) c.fail(a, "bars、marks、ticks のどれも無い");
    // 1行の棒は1本の帯に描くので、期間が重なると棒と字が重なる。接するだけ（前の to の翌日が次の from）は描ける
    // 前の1本とだけ比べると、長い棒に包まれた3本目を見落とすので、それまでで最も遅く終わる棒と比べる
    let last: { bar: TimelineBar; i: number } | undefined;
    for (const cur of bars.map((bar, i) => ({ bar, i })).sort((p, q) => p.bar.from - q.bar.from)) {
      if (last && cur.bar.from <= last.bar.to) {
        c.fail(`${a}.bars[${cur.i}]`, `bars[${last.i}]「${last.bar.text}」と期間が重なる。重なる棒は行を分ける`);
      }
      if (!last || cur.bar.to > last.bar.to) last = cur;
    }
    return { label: text(c, r.label, `${a}.label`, LIMIT.rowLabel), bars, marks, ticks };
  });
}

/** 印の語を読む。ブロックの marks で宣言した語だけを通す。table と cards と図の部品で同じ決まりを使う */
function markOf(c: Ctx, v: unknown, at: string, marks: readonly string[]): string {
  const mark = text(c, v, at, LIMIT.label);
  if (!marks.includes(mark)) c.fail(at, `「${mark}」はブロックの marks に無い（宣言した語: ${marks.join(", ") || "無し"}）`);
  return mark;
}

function optMark(c: Ctx, v: unknown, at: string, marks: readonly string[]): string | undefined {
  return v === undefined ? undefined : markOf(c, v, at, marks);
}

function itemOf(c: Ctx, v: unknown, at: string, marks: string[]): Item {
  if (typeof v === "string") return { text: text(c, v, at, LIMIT.cell) };
  const o = record(c, v, at, ["text", "mark"]);
  const mark = markOf(c, o.mark, `${at}.mark`, marks);
  return { text: text(c, o.text, `${at}.text`, LIMIT.cell), mark };
}

const isQaPair = (v: unknown): boolean => isRecord(v) && ("q" in v || "a" in v);

/** カードの欄の値。配列の要素が q と a の組なら問いと答えの並び、文か {text, mark} なら文の並びとして読む */
function fieldValueOf(c: Ctx, v: unknown, at: string, marks: string[]): FieldValue {
  if (!Array.isArray(v)) return { kind: "text", list: false, items: [itemOf(c, v, at, marks)] };
  const pairs = v.filter(isQaPair).length;
  if (pairs === 0) return { kind: "text", list: true, items: list(c, v, at, 1, (y, ya) => itemOf(c, y, ya, marks)) };
  if (pairs !== v.length) {
    c.fail(at, "問いと答えの組（{q, a}）と文を1つの欄に混ぜている。欄を分ける");
    return { kind: "qa", items: [] };
  }
  if (v.length > QA_MAX) c.fail(at, `問いと答えの組が${v.length}件。${QA_MAX}件までにする。長い答えは準備のメモへリンクする`);
  const items = list(c, v, at, 1, (y, ya): QaPair => {
    const p = record(c, y, ya, ["q", "a"]);
    return { q: text(c, p.q, `${ya}.q`, LIMIT.qaQ), a: text(c, p.a, `${ya}.a`, LIMIT.qaA) };
  });
  return { kind: "qa", items };
}

/** codeblock の text。装飾（`…`、リンク、節の参照）を読まないので text() を通さず、行の数と1行の字数だけを見る。
 *  末尾の改行は外す。JSON に書くとき最後の行に付けがちで、描くと空の行が1つ増えるため
 *  WHY 1行の字数も見る: 行の数だけでは、段落をコードの囲みに入れれば字数の上限をよけられる */
function codeText(c: Ctx, v: unknown, at: string): string {
  if (typeof v !== "string") {
    c.fail(at, v === undefined ? "必須の欄が無い" : "文字列でない");
    return "";
  }
  const body = v.replace(/\n+$/, "");
  if (body.trim() === "") {
    c.fail(at, "空");
    return body;
  }
  const lines = body.split("\n");
  if (lines.length > CODE_LINES_MAX) c.fail(at, `${lines.length}行で、上限${CODE_LINES_MAX}行を超える。要る行だけを載せ、全体はリンクか src で指す`);
  lines.forEach((line, i) => {
    let w = 0;
    for (const ch of line) w += isHalf(ch.codePointAt(0) ?? 0) ? 0.5 : 1;
    if (w > LIMIT.codeLine) c.fail(at, `${i + 1}行目が${w}字で、上限${LIMIT.codeLine}字（半角${LIMIT.codeLine * 2}字）を超える。行を分けるか、長い値を変数に置く`);
  });
  return body;
}

/** 名前で書いた端（sequence の from と to、state の from と to）を添字にする */
function nameIndex(c: Ctx, v: unknown, at: string, names: readonly string[], what: string): number {
  const name = typeof v === "string" ? v : undefined;
  const i = name === undefined ? -1 : names.indexOf(name);
  if (i < 0) c.fail(at, `${JSON.stringify(v)} は ${what} に無い（${names.join("、")}のどれか）`);
  return i;
}

function messageKindOf(c: Ctx, v: unknown, at: string): MessageKind {
  if (v === undefined) return "call";
  const kind = MESSAGE_KINDS.find((k) => k === v);
  if (!kind) c.fail(at, `${JSON.stringify(v)} は使えない（${MESSAGE_KINDS.join("、")}のどれか）`);
  return kind ?? "call";
}

/** 図の箱の数の上限。開発の図の「1枚の四角は6つまで」より狭いのは、1200の幅に字が収まる箱の幅で決めたため（flow と同じ） */
const BOX_MAX = 5;

/** 状態の図の抜けと行き止まり。SKILL.md の「状態の図は、先に状態と遷移を一覧にして、抜けと行き止まりを確かめてから描く」 */
export function stateGaps(
  states: readonly StateNode[],
  transitions: readonly Transition[],
): { unreachable: number[]; deadEnds: number[]; finalWithExit: number[] } {
  const reached = new Set<number>(states.length > 0 ? [0] : []);
  const queue = [...reached];
  while (queue.length > 0) {
    const from = queue.shift();
    for (const t of transitions) {
      if (t.from === from && !reached.has(t.to)) {
        reached.add(t.to);
        queue.push(t.to);
      }
    }
  }
  const exits = (i: number) => transitions.some((t) => t.from === i);
  const all = states.map((s, i) => ({ s, i }));
  return {
    unreachable: all.filter(({ i }) => !reached.has(i)).map(({ i }) => i),
    deadEnds: all.filter(({ s, i }) => !s.final && !exits(i)).map(({ i }) => i),
    finalWithExit: all.filter(({ s, i }) => s.final && exits(i)).map(({ i }) => i),
  };
}

function block(c: Ctx, v: unknown, at: string): Block | undefined {
  const type = isRecord(v) ? v.type : undefined;
  const known = BLOCK_TYPES.find((t) => t === type);
  if (!known) {
    c.fail(at, `知らない部品の種類 ${JSON.stringify(type)}（使える種類: ${BLOCK_TYPES.join(", ")}）`);
    return undefined;
  }
  const a = `${at}(${known})`;
  switch (known) {
    case "table": {
      const o = record(c, v, a, ["type", "cols", "rows", "marks", "status", "key"]);
      const cols = list(c, o.cols, `${a}.cols`, 1, (x, xa) => text(c, x, xa, LIMIT.colName));
      const marks = marksOf(c, o.marks, `${a}.marks`);
      const rows = list(c, o.rows, `${a}.rows`, 1, (r, ra) =>
        list(c, r, ra, 0, (x, xa) => (typeof x === "string" && marks.includes(x) ? x : text(c, x, xa, LIMIT.cell, { empty: true }))),
      );
      rows.forEach((r, i) => {
        if (r.length !== cols.length) c.fail(`${a}.rows[${i}]`, `欄が${r.length}つで、cols の${cols.length}つと違う`);
      });
      const block: TableBlock = { type: "table", cols, rows, marks };
      if (o.status !== undefined) {
        const sa = `${a}.status`;
        const s = record(c, o.status, sa, ["col", "words"]);
        const colName = text(c, s.col, `${sa}.col`, LIMIT.colName);
        const col = cols.indexOf(colName);
        if (col < 0) c.fail(`${sa}.col`, `「${colName}」が cols に無い`);
        const words = list(c, s.words, `${sa}.words`, 1, (wx, wa) => {
          const w = record(c, wx, wa, ["word", "note"]);
          return { word: text(c, w.word, `${wa}.word`, LIMIT.label), note: text(c, w.note, `${wa}.note`, LIMIT.cell) };
        });
        if (col >= 0) {
          rows.forEach((r, i) => {
            const cell = r[col];
            if (cell !== undefined && !words.some((w) => w.word === cell)) {
              c.fail(`${a}.rows[${i}][${col}]`, `「${cell}」は status の語に無い（${words.map((w) => w.word).join("、")}のどれかにする）`);
            }
          });
        }
        block.status = { col, words };
      }
      if (o.key !== undefined) {
        const ka = `${a}.key`;
        const keyName = text(c, o.key, ka, LIMIT.colName);
        const key = cols.indexOf(keyName);
        if (key < 0) c.fail(ka, `「${keyName}」が cols に無い`);
        else {
          // 重なりは、節の id とほかの表の番号も合わせて parseDoc の最後で見る（anchorClashes）
          rows.forEach((r, i) => {
            if (rowIdOf(shown(r[key] ?? "", new Map())) === "") c.fail(`${a}.rows[${i}][${key}]`, `番号の列「${keyName}」が空。行を番号で指せない`);
          });
          block.key = key;
        }
      }
      return block;
    }
    case "cards": {
      const o = record(c, v, a, ["type", "row", "marks", "items"]);
      const marks = marksOf(c, o.marks, `${a}.marks`);
      const items = list(c, o.items, `${a}.items`, 1, (x, xa) => {
        const card = record(c, x, xa, ["title", "fields"]);
        const fo = record(c, card.fields, `${xa}.fields`, Object.keys(isRecord(card.fields) ? card.fields : {}));
        const fields = Object.entries(fo).map(([label, value]): Field => {
          const fa = `${xa}.fields「${label}」`;
          text(c, label, fa, LIMIT.label);
          return { label, value: fieldValueOf(c, value, fa, marks) };
        });
        if (fields.length === 0) c.fail(`${xa}.fields`, "欄が無い");
        return { title: text(c, card.title, `${xa}.title`, LIMIT.head), fields };
      });
      return { type: "cards", row: bool(c, o.row, `${a}.row`), marks, items };
    }
    case "checklist": {
      const o = record(c, v, a, ["type", "items"]);
      const items = list(c, o.items, `${a}.items`, 1, (x, xa) => {
        const i = record(c, x, xa, ["label", "text"]);
        return { label: text(c, i.label, `${xa}.label`, LIMIT.checkLabel), text: text(c, i.text, `${xa}.text`, LIMIT.cell) };
      });
      return { type: "checklist", items };
    }
    case "qa": {
      const o = record(c, v, a, ["type", "items"]);
      const items = list(c, o.items, `${a}.items`, 1, (x, xa) => {
        const i = record(c, x, xa, ["q", "a"]);
        return { q: text(c, i.q, `${xa}.q`, LIMIT.cell), a: text(c, i.a, `${xa}.a`, LIMIT.cell) };
      });
      return { type: "qa", items };
    }
    case "decide": {
      const o = record(c, v, a, ["type", "items"]);
      const items = list(c, o.items, `${a}.items`, 1, (x, xa): DecideItem => {
        const i = record(c, x, xa, ["q", "options", "pick", "due"]);
        const options = list(c, i.options, `${xa}.options`, 2, (y, ya) => text(c, y, ya, LIMIT.option));
        // 答えのテキストには見える字だけが入るので、見える字で比べる。装飾だけが違う2つは、貼り戻した答えで見分けられない
        const seen = options.map((op) => shown(op, new Map()));
        const dup = options.find((_, n) => seen.indexOf(seen[n] ?? "") !== n);
        if (dup !== undefined) c.fail(`${xa}.options`, `「${dup}」と見える字が同じ選択肢がほかにある`);
        const pick = text(c, i.pick, `${xa}.pick`, LIMIT.option);
        if (pick !== "" && !options.includes(pick)) c.fail(`${xa}.pick`, `「${pick}」が options に無い。推す案は選択肢のどれかにする`);
        const item: DecideItem = { q: text(c, i.q, `${xa}.q`, LIMIT.cell), options, pick };
        if (i.due !== undefined) item.due = date(c, i.due, `${xa}.due`);
        return item;
      });
      return { type: "decide", items };
    }
    case "timeline": {
      const o = record(c, v, a, ["type", "title", "from", "to", "today", "rows"]);
      const axis = axisOf(c, o, a);
      return { type: "timeline", title: text(c, o.title, `${a}.title`, LIMIT.head), axis, rows: rowsOf(c, o.rows, `${a}.rows`, axis) };
    }
    case "versus": {
      const o = record(c, v, a, ["type", "axis", "items"]);
      const axis = axisOf(c, record(c, o.axis, `${a}.axis`, ["from", "to", "today"]), `${a}.axis`);
      const items = list(c, o.items, `${a}.items`, 2, (x, xa) => {
        const i = record(c, x, xa, ["title", "point", "pick", "rows"]);
        return {
          title: text(c, i.title, `${xa}.title`, LIMIT.head),
          point: text(c, i.point, `${xa}.point`, LIMIT.cell),
          pick: bool(c, i.pick, `${xa}.pick`),
          rows: rowsOf(c, i.rows, `${xa}.rows`, axis),
        };
      });
      if (items.filter((i) => i.pick).length > 1) c.fail(`${a}.items`, "pick が2つ以上ある。推す案は1つにする");
      return { type: "versus", axis, items };
    }
    case "bars": {
      const o = record(c, v, a, ["type", "title", "unit", "items"]);
      const items = list(c, o.items, `${a}.items`, 1, (x, xa): BarsItem => {
        const i = record(c, x, xa, ["label", "value", "pick", "assumed"]);
        const value = typeof i.value === "number" && Number.isFinite(i.value) ? i.value : Number.NaN;
        if (Number.isNaN(value)) c.fail(`${xa}.value`, "数でない");
        else if (value < 0) c.fail(`${xa}.value`, "負の数。棒は0から描くので、差を見せたいなら別の部品を足す");
        return {
          label: text(c, i.label, `${xa}.label`, LIMIT.rowLabel),
          value,
          pick: bool(c, i.pick, `${xa}.pick`),
          assumed: bool(c, i.assumed, `${xa}.assumed`),
        };
      });
      if (items.filter((i) => i.pick).length > 1) c.fail(`${a}.items`, "pick が2つ以上ある。目立たせる棒は1つにする");
      return { type: "bars", title: text(c, o.title, `${a}.title`, LIMIT.head), unit: text(c, o.unit, `${a}.unit`, LIMIT.unit, { empty: true }), items };
    }
    case "flow": {
      const o = record(c, v, a, ["type", "title", "marks", "nodes", "edges", "side"]);
      const marks = marksOf(c, o.marks, `${a}.marks`);
      const nodeOf = (x: unknown, xa: string, extra: readonly string[] = []): FlowNode => {
        const n = record(c, x, xa, ["label", "sub", "change", "mark", ...extra]);
        const node: FlowNode = { label: text(c, n.label, `${xa}.label`, LIMIT.flowLabel) };
        const sub = optText(c, n.sub, `${xa}.sub`, LIMIT.flowSub);
        if (sub !== undefined) node.sub = sub;
        const change = changeOf(c, n.change, `${xa}.change`);
        if (change !== undefined) node.change = change;
        const mark = optMark(c, n.mark, `${xa}.mark`, marks);
        if (mark !== undefined) node.mark = mark;
        return node;
      };
      const nodes = list(c, o.nodes, `${a}.nodes`, 0, (x, xa) => nodeOf(x, xa));
      if (nodes.length < 2 || nodes.length > BOX_MAX) c.fail(`${a}.nodes`, `箱が${nodes.length}つ。2〜${BOX_MAX}つにする。超えるなら範囲を分けた図にする`);
      const edges = list(c, o.edges, `${a}.edges`, 0, (x, xa): FlowEdge => {
        const e = record(c, x, xa, ["text", "change", "mark"]);
        const edge: FlowEdge = { text: text(c, e.text, `${xa}.text`, LIMIT.flowEdge) };
        const change = changeOf(c, e.change, `${xa}.change`);
        if (change !== undefined) edge.change = change;
        const mark = optMark(c, e.mark, `${xa}.mark`, marks);
        if (mark !== undefined) edge.mark = mark;
        return edge;
      });
      if (edges.length !== nodes.length - 1) c.fail(`${a}.edges`, `矢印が${edges.length}つ。箱の数より1つ少ない${Math.max(0, nodes.length - 1)}つにする`);
      const block: FlowBlock = { type: "flow", title: text(c, o.title, `${a}.title`, LIMIT.head), marks, nodes, edges };
      if (o.side !== undefined) {
        const sa = `${a}.side`;
        const node = nodeOf(o.side, sa, ["at", "edge"]);
        const raw = isRecord(o.side) ? o.side : {};
        const at = typeof raw.at === "number" && Number.isInteger(raw.at) ? raw.at : -1;
        if (at < 0 || at >= nodes.length) c.fail(`${sa}.at`, `${JSON.stringify(raw.at)} は箱の添字でない（0〜${nodes.length - 1}）`);
        block.side = { ...node, at, edge: text(c, raw.edge, `${sa}.edge`, LIMIT.sideEdge) };
      }
      return block;
    }
    case "sequence": {
      const o = record(c, v, a, ["type", "title", "actors", "marks", "messages"]);
      const marks = marksOf(c, o.marks, `${a}.marks`);
      const actors = list(c, o.actors, `${a}.actors`, 0, (x, xa) => text(c, x, xa, LIMIT.actor));
      if (actors.length < 2 || actors.length > BOX_MAX) c.fail(`${a}.actors`, `相手が${actors.length}つ。2〜${BOX_MAX}つにする。超えるなら範囲を分けた図にする`);
      const dupActor = actors.find((x, n) => actors.indexOf(x) !== n);
      if (dupActor !== undefined) c.fail(`${a}.actors`, `「${dupActor}」が2回ある`);
      const messages = list(c, o.messages, `${a}.messages`, 1, (x, xa): SeqMessage => {
        const m = record(c, x, xa, ["from", "to", "text", "kind", "mark"]);
        const from = nameIndex(c, m.from, `${xa}.from`, actors, "actors");
        const to = nameIndex(c, m.to, `${xa}.to`, actors, "actors");
        if (from >= 0 && from === to) c.fail(xa, "from と to が同じ。自分への呼び出しは描けないので、相手を分けるか表に書く");
        const msg: SeqMessage = { from, to, text: text(c, m.text, `${xa}.text`, LIMIT.message), kind: messageKindOf(c, m.kind, `${xa}.kind`) };
        const mark = optMark(c, m.mark, `${xa}.mark`, marks);
        if (mark !== undefined) msg.mark = mark;
        return msg;
      });
      // どの相手も矢印でつなぐ（SKILL.md の「つながらない四角は描かない」）
      actors.forEach((name, i) => {
        if (!messages.some((m) => m.from === i || m.to === i)) c.fail(`${a}.actors[${i}]`, `「${name}」に出入りする矢印が無い。描かないか、矢印を足す`);
      });
      return { type: "sequence", title: text(c, o.title, `${a}.title`, LIMIT.head), actors, marks, messages };
    }
    case "state": {
      const o = record(c, v, a, ["type", "title", "states", "marks", "transitions"]);
      const marks = marksOf(c, o.marks, `${a}.marks`);
      const states = list(c, o.states, `${a}.states`, 0, (x, xa): StateNode => {
        if (typeof x === "string") return { label: text(c, x, xa, LIMIT.state), final: false };
        const s = record(c, x, xa, ["label", "final"]);
        return { label: text(c, s.label, `${xa}.label`, LIMIT.state), final: bool(c, s.final, `${xa}.final`) };
      });
      if (states.length < 2 || states.length > BOX_MAX) c.fail(`${a}.states`, `状態が${states.length}つ。2〜${BOX_MAX}つにする。超えるなら範囲を分けた図にする`);
      const names = states.map((s) => s.label);
      const dupState = names.find((x, n) => names.indexOf(x) !== n);
      if (dupState !== undefined) c.fail(`${a}.states`, `「${dupState}」が2回ある`);
      const transitions = list(c, o.transitions, `${a}.transitions`, 1, (x, xa): Transition => {
        const t = record(c, x, xa, ["from", "to", "event", "mark"]);
        const from = nameIndex(c, t.from, `${xa}.from`, names, "states");
        const to = nameIndex(c, t.to, `${xa}.to`, names, "states");
        if (from >= 0 && from === to) c.fail(xa, "from と to が同じ。同じ状態に戻る遷移は描けないので、表に書く");
        const tr: Transition = { from, to, event: text(c, t.event, `${xa}.event`, LIMIT.event) };
        const mark = optMark(c, t.mark, `${xa}.mark`, marks);
        if (mark !== undefined) tr.mark = mark;
        return tr;
      });
      const seenEdge = new Set<string>();
      transitions.forEach((t, i) => {
        const k = `${t.from}\u0000${t.to}\u0000${t.event}`;
        if (seenEdge.has(k)) c.fail(`${a}.transitions[${i}]`, "同じ遷移が2回ある");
        seenEdge.add(k);
      });
      // 名前の誤りがあると添字が -1 になり、抜けと行き止まりを誤って数えるので、そのときは見ない
      if (transitions.every((t) => t.from >= 0 && t.to >= 0)) {
        const gaps = stateGaps(states, transitions);
        for (const i of gaps.unreachable) c.fail(`${a}.states[${i}]`, `「${names[i]}」に最初の状態「${names[0]}」から届かない。入る遷移を足すか、状態を消す`);
        for (const i of gaps.deadEnds) c.fail(`${a}.states[${i}]`, `「${names[i]}」から出る遷移が無い。終わりの状態なら final: true を付ける`);
        for (const i of gaps.finalWithExit) c.fail(`${a}.states[${i}]`, `「${names[i]}」は final なのに出る遷移がある`);
      }
      return { type: "state", title: text(c, o.title, `${a}.title`, LIMIT.head), states, marks, transitions };
    }
    case "codeblock": {
      const o = record(c, v, a, ["type", "text", "lang"]);
      const block: CodeBlock = { type: "codeblock", text: codeText(c, o.text, `${a}.text`) };
      if (o.lang !== undefined) block.lang = text(c, o.lang, `${a}.lang`, LIMIT.label, { noRef: true });
      return block;
    }
    default:
      known satisfies never;
      throw new Error(`部品の種類 ${String(known)} の検査が無い`);
  }
}

const ID = /^[a-z0-9][a-z0-9-]*$/;

/** 型ごとに、書くと止める冒頭の欄。kindOf と、meta に冒頭の欄を書いたときの案内が読む */
const NEVER: Record<Kind, readonly FrontKey[]> = {
  pyramid: [],
  explanation: [],
  script: ["audience", "scope"],
  ledger: ["audience", "scope"],
  list: [],
};

/** 資料の言葉の表。持てる型かどうかは DocKind の型だけで決め、ほかに型の一覧を持たない */
export const termsOfDoc = (d: DocKind): readonly Term[] | undefined => ("terms" in d ? d.terms : undefined);

function termsOf(c: Ctx, v: unknown): Term[] {
  const terms = list(c, v, "terms", 1, (x, xa): Term => {
    const t = record(c, x, xa, ["word", "means"]);
    return { word: text(c, t.word, `${xa}.word`, LIMIT.termWord, { noRef: true }), means: text(c, t.means, `${xa}.means`, LIMIT.cell) };
  });
  const words = terms.map((t) => t.word);
  const dup = words.find((w, n) => words.indexOf(w) !== n);
  if (dup !== undefined) c.fail("terms", `「${dup}」が2回ある`);
  return terms;
}

/** 画面に出る行の番号（shown を通した字）から、行へのリンクの的にする文字。前後の空白を除き、中の空白をハイフンにする。重なりもこの文字で見る */
export const rowIdOf = (value: string): string => value.trim().replace(/\s+/g, "-");

/** 本文に画面で出る文字。言葉の表の語が本文に出るかを見るのに使う。リンクの先と節の id は含めない */
export function bodyText(doc: Doc): string {
  const heads = headsOf(doc.sections);
  const out: string[] = [doc.title, doc.lead, ...frontOf(doc).map(([, v]) => v), ...doc.meta.flatMap(([k, v]) => [k, v])];
  if (doc.src !== undefined) out.push(doc.src);
  const timeRows = (rows: TimelineRow[]) => rows.flatMap((r) => [r.label, ...r.bars.flatMap((b) => [b.text, b.owner ?? ""]), ...r.marks.map((m) => m.text)]);
  const flowNode = (n: FlowNode) => [n.label, n.sub ?? "", n.mark ?? ""];
  /** 書いたとおりに画面に出る字 */
  const raw: string[] = [];
  for (const s of doc.sections) {
    out.push(s.head);
    if (s.src !== undefined) out.push(s.src);
    for (const b of s.blocks) {
      switch (b.type) {
        case "table":
          out.push(...b.cols, ...b.rows.flat(), ...(b.status?.words.flatMap((w) => [w.word, w.note]) ?? []));
          break;
        case "cards":
          for (const card of b.items) {
            out.push(card.title);
            for (const f of card.fields) {
              out.push(f.label);
              if (f.value.kind === "text") out.push(...f.value.items.flatMap((i) => [i.text, i.mark ?? ""]));
              else out.push(...f.value.items.flatMap((p) => [p.q, p.a]));
            }
          }
          break;
        case "checklist":
          out.push(...b.items.flatMap((i) => [i.label, i.text]));
          break;
        case "qa":
          out.push(...b.items.flatMap((i) => [i.q, i.a]));
          break;
        case "decide":
          out.push(...b.items.flatMap((i) => [i.q, ...i.options]));
          break;
        case "timeline":
          out.push(b.title, ...timeRows(b.rows));
          break;
        case "versus":
          out.push(...b.items.flatMap((i) => [i.title, i.point, ...timeRows(i.rows)]));
          break;
        case "bars":
          out.push(b.title, b.unit, ...b.items.map((i) => i.label));
          break;
        case "flow":
          out.push(b.title, ...b.nodes.flatMap(flowNode), ...b.edges.flatMap((e) => [e.text, e.mark ?? ""]));
          if (b.side) out.push(...flowNode(b.side), b.side.edge);
          break;
        case "sequence":
          out.push(b.title, ...b.actors, ...b.messages.flatMap((m) => [m.text, m.mark ?? ""]));
          break;
        case "state":
          out.push(b.title, ...b.states.map((st) => st.label), ...b.transitions.flatMap((t) => [t.event, t.mark ?? ""]));
          break;
        case "codeblock":
          // text は装飾を読まずに出すので、shown を通さない（下の map で通ると ` を装飾として外してしまう）
          out.push(b.lang ?? "");
          raw.push(b.text);
          break;
        default:
          b satisfies never;
      }
    }
  }
  return [...out.map((s) => shown(s, heads)), ...raw].join("\n");
}

/** 節の文の部品（cards、checklist、qa）の字数の合計。表、図、decide は数えない */
export function proseWidth(section: Section, heads: Heads): number {
  const texts = section.blocks.flatMap((b): string[] => {
    switch (b.type) {
      case "cards":
        return b.items.flatMap((card) => [
          card.title,
          ...card.fields.flatMap((f) => [f.label, ...(f.value.kind === "text" ? f.value.items.map((i) => i.text) : f.value.items.flatMap((p) => [p.q, p.a]))]),
        ]);
      case "checklist":
        return b.items.flatMap((i) => [i.label, i.text]);
      case "qa":
        return b.items.flatMap((i) => [i.q, i.a]);
      default:
        return [];
    }
  });
  return texts.reduce((w, s) => w + textWidth(s, heads), 0);
}

/** 表の語のうち、本文に出ないもの。表に入れる語は書き手が「読み手の前提を見積もる」で選ぶので、本文の語が表にあるかは見ない。
 *  WHY 逆向きを見ない: PR、HTML、CI のように読み手が普段使う語まで表に入れさせると、表が膨らんで読まれなくなる */
export function unusedTerms(terms: readonly Term[], body: string): string[] {
  // 語も画面に出る字にしてから比べる。`render.ts` と書いた語が、本文の render.ts と食い違わないように
  // WHY 部分一致: 「render」が「render.ts」の中に出るように、語は本文の語の一部として出ることが多い。CI が CIRCLE に当たる誤りは許す
  return terms.map((t) => t.word).filter((w) => !body.includes(shown(w, new Map())));
}

/** 行の id（`<節の id>-<番号>`）のうち、節の id か、先に出た行の id と重なるもの。重なると、リンクは最初の方へ飛び、エラーにならない */
export function anchorClashes(sections: readonly Section[], heads: Heads): { at: string; id: string }[] {
  const seen = new Set(sections.map((s) => s.id));
  const out: { at: string; id: string }[] = [];
  sections.forEach((s, i) => {
    s.blocks.forEach((b, j) => {
      if (b.type !== "table" || b.key === undefined) return;
      const key = b.key;
      b.rows.forEach((r, n) => {
        const no = rowIdOf(shown(r[key] ?? "", heads));
        if (no === "") return;
        const id = `${s.id}-${no}`;
        if (seen.has(id)) out.push({ at: `sections[${i}]「${s.head}」.blocks[${j}](table).rows[${n}][${key}]`, id });
        seen.add(id);
      });
    });
  });
  return out;
}

/** versus で推した案の題のうち、decide のどの推す案にも無いもの。decide が無い資料では見ない（調査の報告は推す案を決めてもらわない） */
export function pickMismatch(sections: readonly Section[]): { at: string; title: string }[] {
  // 装飾（`…`、リンク）は画面に出る字にしてから比べる。片方だけに装飾があっても同じ案とみなす
  const heads = headsOf(sections);
  const plain = (s: string) => shown(s, heads);
  const picks = new Set(sections.flatMap((s) => s.blocks.flatMap((b) => (b.type === "decide" ? b.items.map((i) => plain(i.pick)) : []))));
  if (picks.size === 0) return [];
  return sections.flatMap((s, i) =>
    s.blocks.flatMap((b, j) =>
      b.type === "versus" ? b.items.filter((it) => it.pick && !picks.has(plain(it.title))).map((it) => ({ at: `sections[${i}]「${s.head}」.blocks[${j}](versus)`, title: it.title })) : [],
    ),
  );
}

/** 型と、その型に要る冒頭の欄を読む。要る欄が無ければ、型の名前を添えて返す。型に無い欄を書いても止める */
function kindOf(c: Ctx, o: Record<string, unknown>): DocKind {
  const kind = KINDS.find((k) => k === o.kind);
  if (!kind) {
    c.fail("kind", `${o.kind === undefined ? "必須の欄が無い" : `${JSON.stringify(o.kind)} は使えない`}。資料の型を ${KINDS.join("、")} のどれかで書く（SKILL.md の型の表）`);
    return { kind: "script" };
  }
  const need = (k: FrontKey) => {
    if (o[k] !== undefined) return text(c, o[k], k, LIMIT.cell);
    c.fail(k, `${kind} の資料には${FRONT_LABEL[k]}が要る（SKILL.md の「読み手と範囲」）`);
    return "";
  };
  for (const k of NEVER[kind]) if (o[k] !== undefined) c.fail(k, `${kind} の資料には書かない`);
  const asOf = optText(c, o.asOf, "asOf", LIMIT.cell);
  const opt = asOf === undefined ? {} : { asOf };
  const terms = o.terms === undefined ? {} : { terms: termsOf(c, o.terms) };
  switch (kind) {
    case "pyramid":
      return { kind, audience: need("audience"), scope: need("scope"), ...opt, ...terms };
    case "explanation":
      return { kind, audience: need("audience"), scope: need("scope"), ...opt };
    case "script":
      return { kind, ...opt };
    case "ledger":
      return { kind, asOf: asOf ?? need("asOf") };
    case "list":
      return { kind, audience: need("audience"), scope: need("scope"), asOf: asOf ?? need("asOf"), ...terms };
    default:
      kind satisfies never;
      return { kind: "script" };
  }
}

export function parseDoc(input: unknown): { ok: true; doc: Doc } | { ok: false; errors: string[] } {
  const c = new Ctx();
  const o = record(c, input, "資料", ["kind", "audience", "scope", "asOf", "terms", "title", "lead", "meta", "src", "sections"]);
  const kind = kindOf(c, o);
  if (o.terms !== undefined && termsOfDoc(kind) === undefined) {
    c.fail("terms", `${kind.kind} の資料には書かない。言葉の表は、外に渡す資料と会議の前に読む資料に置く（SKILL.md の「前提」）`);
  }
  const meta = Object.entries(record(c, o.meta ?? {}, "meta", Object.keys(isRecord(o.meta) ? o.meta : {}))).map(
    ([k, v]): [string, string] => [text(c, k, `meta「${k}」`, LIMIT.label), text(c, v, `meta「${k}」`, LIMIT.cell)],
  );
  // 冒頭の欄を meta にも書くと、同じ札が2つ出て、片方だけ直される
  // 型がその欄を持たなければ、移す先を案内せず消すよう返す。案内どおりに移すと、今度は型の検査で止まるため
  for (const [k] of meta) {
    const front = FRONT_KEYS.find((f) => FRONT_LABEL[f] === k);
    if (!front) continue;
    if (NEVER[kind.kind].includes(front)) c.fail(`meta「${k}」`, `${kind.kind} の資料には書かない。meta から消す`);
    else c.fail(`meta「${k}」`, `meta でなく ${front} に書く`);
  }
  const ids = new Set<string>();
  const autoIds = new Set<string>();
  const sections = list(c, o.sections, "sections", 1, (x, at, i): Section => {
    const s = record(c, x, at, ["id", "head", "key", "blocks", "src"]);
    const head = text(c, s.head, `${at}.head`, LIMIT.head, { noRef: true });
    const sa = `${at}「${head}」`;
    let id = `s${i + 1}`;
    const auto = s.id === undefined;
    if (!auto) {
      if (typeof s.id !== "string" || !ID.test(s.id)) c.fail(`${sa}.id`, "英小文字、数字、ハイフンで書く");
      else id = s.id;
    }
    if (auto) autoIds.add(id);
    if (ids.has(id)) {
      c.fail(`${sa}.id`, auto ? `id を書いていないので「${id}」を付けたが、ほかの節の id と重なる。どちらかの節に別の id を書く` : `「${id}」がほかの節と重なる`);
    }
    ids.add(id);
    const blocks = list(c, s.blocks, `${sa}.blocks`, 1, (b, ba) => block(c, b, ba)).filter((b) => b !== undefined);
    const section: Section = { id, head, key: bool(c, s.key, `${sa}.key`), blocks };
    const src = optText(c, s.src, `${sa}.src`, LIMIT.src);
    if (src !== undefined) section.src = src;
    return section;
  });
  const doc: Doc = { ...kind, title: text(c, o.title, "title", LIMIT.title, { noRef: true }), lead: text(c, o.lead, "lead", LIMIT.lead), meta, sections };
  const src = optText(c, o.src, "src", LIMIT.src);
  if (src !== undefined) doc.src = src;
  const heads = headsOf(sections);
  for (const d of c.deferred) {
    const tokens = tokenize(d.value);
    if (typeof tokens === "string") continue;
    for (const t of tokens) {
      if (t.kind !== "ref") continue;
      // WHY 自動の id を引かせない: s1、s2… は節の位置で決まるので、前に節を足すと別の節を指したまま、正しいリンクに見える
      if (autoIds.has(t.id)) c.fail(d.at, `「[[#${t.id}]]」は id を書いていない節に自動で付けた id。参照される節には id を書く`);
      else if (!heads.has(t.id)) c.fail(d.at, `「[[#${t.id}]]」の節が無い（書いた id: ${[...heads.keys()].filter((k) => !autoIds.has(k)).join(", ") || "無し"}）`);
    }
    checkWidth(c, d.at, d.value, d.limit, heads);
  }
  for (const { at, title } of pickMismatch(sections)) {
    c.fail(at, `推した案「${title}」が、決めてほしいこと（decide）のどの推す案にも無い。図と決めてほしいことで推す案をそろえる`);
  }
  if (PROSE_KINDS.includes(doc.kind)) {
    sections.forEach((s, i) => {
      const at = `sections[${i}]「${s.head}」`;
      const w = proseWidth(s, heads);
      if (w > LIMIT.sectionProse) {
        c.fail(at, `cards、checklist、qa の字が合わせて${w}字で、節の上限${LIMIT.sectionProse}字を超える。図か表にするか、節か別の資料に分ける`);
      }
      s.blocks.forEach((b, j) => {
        if (b.type === "table" && b.cols.length < 2) c.fail(`${at}.blocks[${j}](table).cols`, `${doc.kind} の表は2列以上にする。1列の表は文の並びになるので、比べる列を足すか図にする`);
      });
    });
  }
  for (const { at, id } of anchorClashes(sections, heads)) c.fail(at, `行の id「${id}」が、節の id かほかの番号の行と重なる。番号か節の id を変える`);
  const terms = termsOfDoc(doc);
  if (terms !== undefined) {
    const unused = unusedTerms(terms, bodyText(doc));
    if (unused.length > 0) c.fail("terms", `本文に出ない語: ${unused.join("、")}。表から外す`);
  }
  return c.errors.length > 0 ? { ok: false, errors: c.errors } : { ok: true, doc };
}
