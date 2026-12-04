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
} as const;

export type Item = { text: string; mark?: string };
/** カードの欄の値。list は配列で書かれたか（箇条にして出す） */
export type FieldValue = { list: boolean; items: Item[] };
export type Field = { label: string; value: FieldValue };

export type StatusWord = { word: string; note: string };
export type TableBlock = {
  type: "table";
  cols: string[];
  rows: string[][];
  /** この語と一致する欄を印として目立たせる。印は注意の色（赤）で出すので、「必ず」「期限切れ」のような注意の語に使う */
  marks: string[];
  /** その列の欄を words の語に限り、表の上に凡例を出す。入力では列名で書き、ここでは cols の添字 */
  status?: { col: number; words: StatusWord[] };
};
export type CardsBlock = {
  type: "cards";
  /** 横に並べる。台本の議題のように、1画面に収めたいときだけ */
  row: boolean;
  marks: string[];
  items: { title: string; fields: Field[] }[];
};
export type ChecklistBlock = { type: "checklist"; items: { label: string; text: string }[] };
export type QaBlock = { type: "qa"; items: { q: string; a: string }[] };

/** 日付は YYYY-MM-DD を 1970-01-01 からの日数にしたもの */
export type Axis = { from: number; to: number; today?: number };
export type TimelineBar = { from: number; to: number; text: string; mine: boolean; owner?: string };
export type TimelineMark = { at: number; text: string; bad: boolean };
export type TimelineRow = { label: string; bars: TimelineBar[]; marks: TimelineMark[]; ticks: number[] };
export type TimelineBlock = { type: "timeline"; title: string; axis: Axis; rows: TimelineRow[] };
export type VersusBlock = {
  type: "versus";
  axis: Axis;
  items: { title: string; point: string; pick: boolean; rows: TimelineRow[] }[];
};
export type BarsBlock = {
  type: "bars";
  title: string;
  unit: string;
  items: { label: string; value: number; pick: boolean }[];
};

/** 変更の前と後を描くときの、変わるものの種類。無ければ変わらないもの。
 *  開発の図の決まり（足すものは緑、消すものは赤の点線、変えるものは太線）を、部品の側で守らせる */
export const CHANGES = ["add", "remove", "modify"] as const;
export type Change = (typeof CHANGES)[number];
export type FlowNode = { label: string; sub?: string; change?: Change };
export type FlowEdge = { text: string; change?: Change };
/** 箱を左から右へ矢印でつなぐ流れ。side は nodes[at] の下に置く枝の箱で、edge はその矢印の字 */
export type FlowBlock = {
  type: "flow";
  title: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  side?: FlowNode & { at: number; edge: string };
};

export const BLOCK_TYPES = ["table", "cards", "checklist", "qa", "timeline", "versus", "bars", "flow"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type Block = TableBlock | CardsBlock | ChecklistBlock | QaBlock | TimelineBlock | VersusBlock | BarsBlock | FlowBlock;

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

/** 型ごとに、冒頭に必ず書く欄。台本（読み手は話し手本人）と台帳（読み手は自分とエージェント）は読み手と範囲を持たない。
 *  台帳と一覧は時点が要る。書かないと、古い期限や状態が今のものとして読まれる。ほかの型も時点は書いてよい */
export type DocKind =
  | ({ kind: "pyramid"; asOf?: string } & Front)
  | ({ kind: "explanation"; asOf?: string } & Front)
  | { kind: "script"; asOf?: string }
  | { kind: "ledger"; asOf: string }
  | ({ kind: "list" } & Front & { asOf: string });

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
      const b = record(c, bx, ba, ["from", "to", "text", "mine", "owner"]);
      const from = date(c, b.from, `${ba}.from`, axis);
      const to = b.to === undefined ? from : date(c, b.to, `${ba}.to`, axis);
      if (from > to) c.fail(ba, "from が to より後");
      const bar: TimelineBar = { from, to, text: text(c, b.text, `${ba}.text`, LIMIT.barText), mine: bool(c, b.mine, `${ba}.mine`) };
      const owner = optText(c, b.owner, `${ba}.owner`, LIMIT.label);
      if (owner !== undefined) bar.owner = owner;
      return bar;
    });
    const marks = list(c, r.marks ?? [], `${a}.marks`, 0, (mx, ma) => {
      const m = record(c, mx, ma, ["at", "text", "bad"]);
      return { at: date(c, m.at, `${ma}.at`, axis), text: text(c, m.text, `${ma}.text`, LIMIT.markText), bad: bool(c, m.bad, `${ma}.bad`) };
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

function itemOf(c: Ctx, v: unknown, at: string, marks: string[]): Item {
  if (typeof v === "string") return { text: text(c, v, at, LIMIT.cell) };
  const o = record(c, v, at, ["text", "mark"]);
  const mark = text(c, o.mark, `${at}.mark`, LIMIT.label);
  if (!marks.includes(mark)) c.fail(`${at}.mark`, `「${mark}」はブロックの marks に無い（宣言した語: ${marks.join(", ") || "無し"}）`);
  return { text: text(c, o.text, `${at}.text`, LIMIT.cell), mark };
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
      const o = record(c, v, a, ["type", "cols", "rows", "marks", "status"]);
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
          if (Array.isArray(value)) return { label, value: { list: true, items: list(c, value, fa, 1, (y, ya) => itemOf(c, y, ya, marks)) } };
          return { label, value: { list: false, items: [itemOf(c, value, fa, marks)] } };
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
      const items = list(c, o.items, `${a}.items`, 1, (x, xa) => {
        const i = record(c, x, xa, ["label", "value", "pick"]);
        const value = typeof i.value === "number" && Number.isFinite(i.value) ? i.value : Number.NaN;
        if (Number.isNaN(value)) c.fail(`${xa}.value`, "数でない");
        else if (value < 0) c.fail(`${xa}.value`, "負の数。棒は0から描くので、差を見せたいなら別の部品を足す");
        return { label: text(c, i.label, `${xa}.label`, LIMIT.rowLabel), value, pick: bool(c, i.pick, `${xa}.pick`) };
      });
      if (items.filter((i) => i.pick).length > 1) c.fail(`${a}.items`, "pick が2つ以上ある。目立たせる棒は1つにする");
      return { type: "bars", title: text(c, o.title, `${a}.title`, LIMIT.head), unit: text(c, o.unit, `${a}.unit`, LIMIT.unit, { empty: true }), items };
    }
    case "flow": {
      const o = record(c, v, a, ["type", "title", "nodes", "edges", "side"]);
      const nodeOf = (x: unknown, xa: string, extra: readonly string[] = []): FlowNode => {
        const n = record(c, x, xa, ["label", "sub", "change", ...extra]);
        const node: FlowNode = { label: text(c, n.label, `${xa}.label`, LIMIT.flowLabel) };
        const sub = optText(c, n.sub, `${xa}.sub`, LIMIT.flowSub);
        if (sub !== undefined) node.sub = sub;
        const change = changeOf(c, n.change, `${xa}.change`);
        if (change !== undefined) node.change = change;
        return node;
      };
      const nodes = list(c, o.nodes, `${a}.nodes`, 0, (x, xa) => nodeOf(x, xa));
      if (nodes.length < 2 || nodes.length > 5) c.fail(`${a}.nodes`, `箱が${nodes.length}つ。2〜5つにする。超えるなら範囲を分けた図にする`);
      const edges = list(c, o.edges, `${a}.edges`, 0, (x, xa): FlowEdge => {
        const e = record(c, x, xa, ["text", "change"]);
        const edge: FlowEdge = { text: text(c, e.text, `${xa}.text`, LIMIT.flowEdge) };
        const change = changeOf(c, e.change, `${xa}.change`);
        if (change !== undefined) edge.change = change;
        return edge;
      });
      if (edges.length !== nodes.length - 1) c.fail(`${a}.edges`, `矢印が${edges.length}つ。箱の数より1つ少ない${Math.max(0, nodes.length - 1)}つにする`);
      const block: FlowBlock = { type: "flow", title: text(c, o.title, `${a}.title`, LIMIT.head), nodes, edges };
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
  switch (kind) {
    case "pyramid":
    case "explanation":
      return { kind, audience: need("audience"), scope: need("scope"), ...opt };
    case "script":
      return { kind, ...opt };
    case "ledger":
      return { kind, asOf: asOf ?? need("asOf") };
    case "list":
      return { kind, audience: need("audience"), scope: need("scope"), asOf: asOf ?? need("asOf") };
    default:
      kind satisfies never;
      return { kind: "script" };
  }
}

export function parseDoc(input: unknown): { ok: true; doc: Doc } | { ok: false; errors: string[] } {
  const c = new Ctx();
  const o = record(c, input, "資料", ["kind", "audience", "scope", "asOf", "title", "lead", "meta", "src", "sections"]);
  const kind = kindOf(c, o);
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
  return c.errors.length > 0 ? { ok: false, errors: c.errors } : { ok: true, doc };
}
