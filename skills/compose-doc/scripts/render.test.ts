import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bodyText, CODE_LINES_MAX, type Doc, headsOf, LIMIT, parseDoc, proseWidth, pickMismatch, SHORTEN_HINT, stateGaps, textWidth, unusedTerms } from "./doc";
import { answerText, copyStatus, renderHtml } from "./render";

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "render", name), "utf-8"));

/** 部品を1つだけ持つ最小の資料 */
const withBlock = (block: unknown, extra: Record<string, unknown> = {}) => ({
  kind: "script",
  title: "題",
  lead: "結論",
  sections: [{ head: "見出し", blocks: [block], ...extra }],
});
const errorsOf = (input: unknown): string[] => {
  const r = parseDoc(input);
  return r.ok ? [] : r.errors;
};
const docOf = (input: unknown): Doc => {
  const r = parseDoc(input);
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r.doc;
};
const full = (n: number, ch = "あ") => ch.repeat(n);
const tl = (rows: unknown[], extra: Record<string, unknown> = {}) => ({ type: "timeline", title: "日程", from: "2027-01-01", to: "2027-01-31", rows, ...extra });
/** 箱2つと矢印1つの flow。欄を差し替えて使う */
const flowOf = (extra: Record<string, unknown> = {}) => ({ type: "flow", title: "流れ", nodes: [{ label: "a" }, { label: "b" }], edges: [{ text: "e" }], ...extra });
const nodes = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `n${i}` }));
const edges = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `e${i}` }));
const bar = (b: Record<string, unknown>) => tl([{ label: "行", bars: [{ text: "棒", from: "2027-01-05", ...b }] }]);
/** 言葉の表を持てる型（pyramid）の冒頭の欄 */
const pyramidFront = { kind: "pyramid", audience: "部長", scope: "方式" };
/** 選択肢2つの decide。問いの欄を差し替えて使う */
const decideOf = (item: Record<string, unknown> = {}) => ({ type: "decide", items: [{ q: "方式", options: ["a", "b"], pick: "a", ...item }] });
/** 相手2つ、矢印1本の sequence */
const seqOf = (extra: Record<string, unknown> = {}) => ({ type: "sequence", title: "やりとり", actors: ["a", "b"], messages: [{ from: "a", to: "b", text: "m" }], ...extra });
/** a から終わりの b へ1本の state */
const stateOf = (extra: Record<string, unknown> = {}) => ({
  type: "state",
  title: "状態",
  states: ["a", { label: "b", final: true }],
  transitions: [{ from: "a", to: "b", event: "e" }],
  ...extra,
});

describe("字数の数え方", () => {
  test.each([
    ["全角90字", full(90), true],
    ["全角89字と半角2字", `${full(89)}ab`, true],
    ["全角89字と半角3字", `${full(89)}abc`, false],
    ["リンクの先は数えない", `[${full(89)}](https://example.com/${"x".repeat(200)})`, true],
    ["`code`の記号は数えない", `${full(88)}\`ab\``, true],
    ["半角カナは0.5", `${full(89)}ｱｲ`, true],
  ])("%s", (_name, lead, ok) => {
    expect(parseDoc({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), lead }).ok).toBe(ok);
  });

  test("textWidth", () => {
    expect(textWidth("あa")).toBe(1.5);
  });
});

describe("欄ごとの上限", () => {
  type Make = (s: string) => unknown;
  const cases: [string, number, Make][] = [
    ["lead", LIMIT.lead, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), lead: s })],
    ["meta の値", LIMIT.cell, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), meta: { 前提: s } })],
    ["head", LIMIT.head, (s) => ({ kind: "script", title: "題", lead: "結", sections: [{ head: s, blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] }] })],
    ["table の欄", LIMIT.cell, (s) => withBlock({ type: "table", cols: ["a"], rows: [[s]] })],
    ["cards の題", LIMIT.head, (s) => withBlock({ type: "cards", items: [{ title: s, fields: { 欄: "値" } }] })],
    ["cards の欄", LIMIT.cell, (s) => withBlock({ type: "cards", items: [{ title: "題", fields: { 欄: s } }] })],
    ["cards の配列の要素", LIMIT.cell, (s) => withBlock({ type: "cards", items: [{ title: "題", fields: { 欄: ["a", s] } }] })],
    ["cards の {text}", LIMIT.cell, (s) => withBlock({ type: "cards", marks: ["必ず"], items: [{ title: "題", fields: { 欄: { text: s, mark: "必ず" } } }] })],
    ["checklist の label", LIMIT.checkLabel, (s) => withBlock({ type: "checklist", items: [{ label: s, text: "t" }] })],
    ["checklist の text", LIMIT.cell, (s) => withBlock({ type: "checklist", items: [{ label: "l", text: s }] })],
    ["qa の q", LIMIT.cell, (s) => withBlock({ type: "qa", items: [{ q: s, a: "a" }] })],
    ["qa の a", LIMIT.cell, (s) => withBlock({ type: "qa", items: [{ q: "q", a: s }] })],
    ["timeline の行の名前", LIMIT.rowLabel, (s) => withBlock(tl([{ label: s, ticks: ["2027-01-02"] }]))],
    ["棒の字", LIMIT.barText, (s) => withBlock(bar({ text: s }))],
    ["印の字", LIMIT.markText, (s) => withBlock(tl([{ label: "行", marks: [{ at: "2027-01-02", text: s }] }]))],
    ["title", LIMIT.title, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), title: s })],
    ["文書の src", LIMIT.src, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), src: s })],
    ["節の src", LIMIT.src, (s) => withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }, { src: s })],
    ["meta のラベル", LIMIT.label, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), meta: { [s]: "値" } })],
    ["table の列名", LIMIT.colName, (s) => withBlock({ type: "table", cols: [s], rows: [["x"]] })],
    ["status の語", LIMIT.label, (s) => withBlock({ type: "table", cols: ["状態"], rows: [[s]], status: { col: "状態", words: [{ word: s, note: "n" }] } })],
    ["status の意味", LIMIT.cell, (s) => withBlock({ type: "table", cols: ["状態"], rows: [["済"]], status: { col: "状態", words: [{ word: "済", note: s }] } })],
    ["棒の担当", LIMIT.label, (s) => withBlock(bar({ owner: s }))],
    ["versus の point", LIMIT.cell, (s) => withBlock({ type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items: [s, "点"].map((point) => ({ title: "案", point, rows: [{ label: "行", ticks: ["2027-01-02"] }] })) })],
    ["bars の名前", LIMIT.rowLabel, (s) => withBlock({ type: "bars", title: "t", unit: "件", items: [{ label: s, value: 1 }] })],
    ["bars の題", LIMIT.head, (s) => withBlock({ type: "bars", title: s, unit: "件", items: [{ label: "a", value: 1 }] })],
    ["flow の題", LIMIT.head, (s) => withBlock(flowOf({ title: s }))],
    ["flow の箱の名前", LIMIT.flowLabel, (s) => withBlock(flowOf({ nodes: [{ label: s }, { label: "b" }] }))],
    ["flow の箱の添え書き", LIMIT.flowSub, (s) => withBlock(flowOf({ nodes: [{ label: "a", sub: s }, { label: "b" }] }))],
    ["flow の矢印の字", LIMIT.flowEdge, (s) => withBlock(flowOf({ edges: [{ text: s }] }))],
    ["flow の枝の名前", LIMIT.flowLabel, (s) => withBlock(flowOf({ side: { at: 0, label: s, edge: "e" } }))],
    ["flow の枝の添え書き", LIMIT.flowSub, (s) => withBlock(flowOf({ side: { at: 0, label: "l", sub: s, edge: "e" } }))],
    ["flow の枝の矢印の字", LIMIT.sideEdge, (s) => withBlock(flowOf({ side: { at: 0, label: "l", edge: s } }))],
    ...(["audience", "scope", "asOf"] as const).map((k): [string, number, Make] => [
      `冒頭の欄 ${k}`,
      LIMIT.cell,
      (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), kind: "list", audience: "a", scope: "s", asOf: "t", [k]: s }),
    ]),
    ["bars の単位", LIMIT.unit, (s) => withBlock({ type: "bars", title: "t", unit: s, items: [{ label: "a", value: 1 }] })],
    // 言葉の表の語は本文に出る決まりがあるので、同じ語を表の欄にも置く
    ["terms の語", LIMIT.termWord, (s) => ({ ...withBlock({ type: "table", cols: ["語", "意味"], rows: [[s, "m"]] }), ...pyramidFront, terms: [{ word: s, means: "m" }] })],
    ["terms の意味", LIMIT.cell, (s) => ({ ...withBlock({ type: "table", cols: ["語", "意味"], rows: [["w", "m"]] }), ...pyramidFront, terms: [{ word: "w", means: s }] })],
    ["decide の問い", LIMIT.cell, (s) => withBlock(decideOf({ q: s }))],
    ["decide の選択肢", LIMIT.option, (s) => withBlock(decideOf({ options: [s, "b"], pick: "b" }))],
    ["カードの欄の問い", LIMIT.qaQ, (s) => withBlock({ type: "cards", items: [{ title: "t", fields: { 欄: [{ q: s, a: "a" }] } }] })],
    ["カードの欄の答え", LIMIT.qaA, (s) => withBlock({ type: "cards", items: [{ title: "t", fields: { 欄: [{ q: "q", a: s }] } }] })],
    ["flow の印の語", LIMIT.label, (s) => withBlock(flowOf({ marks: [s] }))],
    ["sequence の題", LIMIT.head, (s) => withBlock(seqOf({ title: s }))],
    ["sequence の相手", LIMIT.actor, (s) => withBlock(seqOf({ actors: [s, "b"], messages: [{ from: s, to: "b", text: "m" }] }))],
    ["sequence の矢印の字", LIMIT.message, (s) => withBlock(seqOf({ messages: [{ from: "a", to: "b", text: s }] }))],
    ["state の題", LIMIT.head, (s) => withBlock(stateOf({ title: s }))],
    ["state の状態", LIMIT.state, (s) => withBlock(stateOf({ states: [s, { label: "b", final: true }], transitions: [{ from: s, to: "b", event: "e" }] }))],
    ["state の出来事", LIMIT.event, (s) => withBlock(stateOf({ transitions: [{ from: "a", to: "b", event: s }] }))],
    ["codeblock の lang", LIMIT.label, (s) => withBlock({ type: "codeblock", lang: s, text: "x" })],
  ];
  test.each(cases)("%s: 上限ちょうどは通り、半角1字足すと止まる", (_name, limit, make) => {
    expect(errorsOf(make(full(limit)))).toEqual([]);
    const errors = errorsOf(make(`${full(limit)}a`));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(SHORTEN_HINT);
  });
});

describe("誤りの集め方と文", () => {
  test("別の節の誤りを全部集め、知らない部品の後ろの部品も見る", () => {
    const errors = errorsOf({
      kind: "script",
      title: "題",
      lead: "結",
      sections: [
        { head: "一", blocks: [{ type: "qa", items: [{ q: full(LIMIT.cell + 1), a: "a" }] }] },
        { head: "二", blocks: [{ type: "chart" }, { type: "table", cols: ["a", "b"], rows: [["x"]] }] },
      ],
    });
    expect(errors).toHaveLength(3);
  });

  test("位置は節の見出しと部品の種類を添えて書き、字数以外の誤りに直し方を付けない", () => {
    const errors = errorsOf({
      kind: "script",
      title: "題",
      lead: "結",
      sections: [
        { head: "一", blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] },
        { head: "二", blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] },
        { head: "聞くこと", blocks: [{ type: "table", cols: ["a", "b", "c"], rows: [["x", "y", "z"], ["x", "y", full(LIMIT.cell + 1)], ["x"]] }] },
      ],
    });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toStartWith("sections[2]「聞くこと」.blocks[0](table).rows[1][2]: ");
    expect(errors[0]).toContain(SHORTEN_HINT);
    expect(errors[1]).toStartWith("sections[2]「聞くこと」.blocks[0](table).rows[2]: ");
    expect(errors[1]).not.toContain(SHORTEN_HINT);
  });
});

describe("文書と節の形", () => {
  const qa = { type: "qa", items: [{ q: "q", a: "a" }] };
  const sec = (s: Record<string, unknown>) => ({ head: "見", blocks: [qa], ...s });
  test.each([
    ["null", null, false],
    ["配列", [], false],
    ["文字列", "x", false],
    ["title が無い", { kind: "script", lead: "結", sections: [sec({})] }, false],
    ["lead が無い", { kind: "script", title: "題", sections: [sec({})] }, false],
    ["kind が無い", { title: "題", lead: "結", sections: [sec({})] }, false],
    ["kind が知らない語", { kind: "memo", title: "題", lead: "結", sections: [sec({})] }, false],
    ["kind が数", { kind: 1, title: "題", lead: "結", sections: [sec({})] }, false],
    ["sections が無い", { kind: "script", title: "題", lead: "結" }, false],
    ["sections が空", { kind: "script", title: "題", lead: "結", sections: [] }, false],
    ["head が無い", { kind: "script", title: "題", lead: "結", sections: [{ blocks: [qa] }] }, false],
    ["blocks が空", { kind: "script", title: "題", lead: "結", sections: [sec({ blocks: [] })] }, false],
    ["id が a-1", { kind: "script", title: "題", lead: "結", sections: [sec({ id: "a-1" })] }, true],
    ["id が大文字", { kind: "script", title: "題", lead: "結", sections: [sec({ id: "A" })] }, false],
    ["id に下線", { kind: "script", title: "題", lead: "結", sections: [sec({ id: "a_1" })] }, false],
    ["id の重複", { kind: "script", title: "題", lead: "結", sections: [sec({ id: "a" }), sec({ id: "a" })] }, false],
    ["id が無い", { kind: "script", title: "題", lead: "結", sections: [sec({}), sec({})] }, true],
    ["自動の id と書いた id の重複", { kind: "script", title: "題", lead: "結", sections: [sec({ id: "s2" }), sec({})] }, false],
    ["知らない欄", { kind: "script", title: "題", lead: "結", sections: [sec({ body: "段落" })] }, false],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });
});

describe("部品ごとの形", () => {
  test.each([
    ["知らない type", { type: "chart" }, false],
    ["type が無い", { items: [] }, false],
    ["表の欄が1つ少ない", { type: "table", cols: ["a", "b"], rows: [["x"]] }, false],
    ["表の欄が1つ多い", { type: "table", cols: ["a", "b"], rows: [["x", "y", "z"]] }, false],
    ["status の列が cols に無い", { type: "table", cols: ["a"], rows: [["x"]], status: { col: "状態", words: [{ word: "x", note: "n" }] } }, false],
    ["status の列に知らない語", { type: "table", cols: ["状態"], rows: [["他"]], status: { col: "状態", words: [{ word: "済", note: "n" }] } }, false],
    ["status の列が語だけ", { type: "table", cols: ["状態"], rows: [["済"]], status: { col: "状態", words: [{ word: "済", note: "n" }] } }, true],
    ["cards の値が文字列", { type: "cards", items: [{ title: "t", fields: { 欄: "v" } }] }, true],
    ["cards の値が配列", { type: "cards", items: [{ title: "t", fields: { 欄: ["v", "w"] } }] }, true],
    ["cards の mark が宣言済み", { type: "cards", marks: ["必ず"], items: [{ title: "t", fields: { 欄: { text: "v", mark: "必ず" } } }] }, true],
    ["cards の mark が未宣言", { type: "cards", marks: ["必ず"], items: [{ title: "t", fields: { 欄: { text: "v", mark: "任意" } } }] }, false],
    ["cards に marks が無い", { type: "cards", items: [{ title: "t", fields: { 欄: { text: "v", mark: "必ず" } } }] }, false],
    ["cards の値が数", { type: "cards", items: [{ title: "t", fields: { 欄: 3 } }] }, false],
    ["bars の値が0", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 0 }] }, true],
    ["bars の値が負", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: -1 }] }, false],
    ["bars の値が文字列", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: "3" }] }, false],
    ["flow 箱2つ・矢印1つ", flowOf({ nodes: nodes(2), edges: edges(1) }), true],
    ["flow 箱5つ・矢印4つ", flowOf({ nodes: nodes(5), edges: edges(4) }), true],
    ["flow 箱1つ・矢印0", flowOf({ nodes: nodes(1), edges: edges(0) }), false],
    ["flow 箱6つ・矢印5つ", flowOf({ nodes: nodes(6), edges: edges(5) }), false],
    ["flow 箱3つ・矢印1つ", flowOf({ nodes: nodes(3), edges: edges(1) }), false],
    ["flow 箱3つ・矢印3つ", flowOf({ nodes: nodes(3), edges: edges(3) }), false],
    ["flow 枝の at が0", flowOf({ side: { at: 0, label: "l", edge: "e" } }), true],
    ["flow 枝の at が箱の数-1", flowOf({ side: { at: 1, label: "l", edge: "e" } }), true],
    ["flow 枝の at が箱の数", flowOf({ side: { at: 2, label: "l", edge: "e" } }), false],
    ["flow 枝の at が-1", flowOf({ side: { at: -1, label: "l", edge: "e" } }), false],
    ["flow 枝の at が1.5", flowOf({ side: { at: 1.5, label: "l", edge: "e" } }), false],
    ["flow 枝の at が文字列", flowOf({ side: { at: "0", label: "l", edge: "e" } }), false],
    ["flow 枝の at が無い", flowOf({ side: { label: "l", edge: "e" } }), false],
    [
      "flow の change に add と remove",
      flowOf({ nodes: [{ label: "a", change: "add" }, { label: "b" }], edges: [{ text: "e", change: "remove" }], side: { at: 0, label: "l", edge: "e", change: "add" } }),
      true,
    ],
    ["flow の change に modify", flowOf({ edges: [{ text: "e", change: "modify" }] }), true],
    ["flow の change に知らない語", flowOf({ nodes: [{ label: "a", change: "move" }, { label: "b" }] }), false],
    ["bars の pick が2つ", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 1, pick: true }, { label: "b", value: 2, pick: true }] }, false],
    // decide
    ["decide 選択肢2つで due が無い", decideOf(), true],
    ["decide の due が日付", decideOf({ due: "2026-12-18" }), true],
    ["decide の選択肢が1つ", decideOf({ options: ["a"] }), false],
    ["decide の選択肢が重なる", decideOf({ options: ["a", "a"] }), false],
    ["decide の選択肢が装飾だけ違う", decideOf({ options: ["`a`", "a"] }), false],
    ["decide の pick が選択肢に無い", decideOf({ pick: "c" }), false],
    ["decide の pick が無い", decideOf({ pick: undefined }), false],
    ["decide の due が2月30日", decideOf({ due: "2026-02-30" }), false],
    ["decide の due が数", decideOf({ due: 20261218 }), false],
    // assumed
    ["棒の assumed", bar({ assumed: true }), true],
    ["棒の assumed が文字列", bar({ assumed: "true" }), false],
    ["節目の assumed", tl([{ label: "行", marks: [{ at: "2027-01-02", text: "印", assumed: true }] }]), true],
    ["節目の assumed が文字列", tl([{ label: "行", marks: [{ at: "2027-01-02", text: "印", assumed: "yes" }] }]), false],
    ["bars の assumed", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 1, assumed: true }] }, true],
    ["bars の assumed が文字列", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 1, assumed: "1" }] }, false],
    // flow の印
    [
      "flow の印を箱、矢印、枝に付ける",
      flowOf({ marks: ["論点"], nodes: [{ label: "a", mark: "論点" }, { label: "b" }], edges: [{ text: "e", mark: "論点" }], side: { at: 0, label: "l", edge: "e", mark: "論点" } }),
      true,
    ],
    ["flow の同じ箱に change と印", flowOf({ marks: ["論点"], nodes: [{ label: "a", change: "add", mark: "論点" }, { label: "b" }] }), true],
    ["flow の印が宣言に無い", flowOf({ marks: ["論点"], nodes: [{ label: "a", mark: "注意" }, { label: "b" }] }), false],
    ["flow に marks が無いのに印", flowOf({ edges: [{ text: "e", mark: "論点" }] }), false],
    // カードの欄の問いと答え
    ["カードの欄に組が1件", { type: "cards", items: [{ title: "t", fields: { 欄: [{ q: "q", a: "a" }] } }] }, true],
    ["カードの欄に組が3件", { type: "cards", items: [{ title: "t", fields: { 欄: Array.from({ length: 3 }, () => ({ q: "q", a: "a" })) } }] }, true],
    ["カードの欄に組が4件", { type: "cards", items: [{ title: "t", fields: { 欄: Array.from({ length: 4 }, () => ({ q: "q", a: "a" })) } }] }, false],
    ["カードの欄に組と文が混ざる", { type: "cards", items: [{ title: "t", fields: { 欄: [{ q: "q", a: "a" }, "文"] } }] }, false],
    ["カードの欄の組に mark", { type: "cards", marks: ["必ず"], items: [{ title: "t", fields: { 欄: [{ q: "q", a: "a", mark: "必ず" }] } }] }, false],
    ["カードの欄の組に a が無い", { type: "cards", items: [{ title: "t", fields: { 欄: [{ q: "q" }] } }] }, false],
    // table の番号の列
    ["table の key の値が重ならない", { type: "table", cols: ["番号", "件"], key: "番号", rows: [["1", "x"], ["2", "y"]] }, true],
    ["table の key が cols に無い", { type: "table", cols: ["番号", "件"], key: "番", rows: [["1", "x"]] }, false],
    ["table の key の列に空の欄", { type: "table", cols: ["番号", "件"], key: "番号", rows: [["", "x"]] }, false],
    ["table の key の値が重なる", { type: "table", cols: ["番号", "件"], key: "番号", rows: [["1", "x"], ["1", "y"]] }, false],
    ["table の key の値が id に直すと重なる", { type: "table", cols: ["番号", "件"], key: "番号", rows: [["12 1", "x"], ["12-1", "y"]] }, false],
    // sequence
    ["sequence 相手2つ・矢印1本", seqOf(), true],
    [
      "sequence の kind 3種",
      seqOf({ messages: (["call", "return", "async"] as const).map((kind, i) => ({ from: i % 2 === 0 ? "a" : "b", to: i % 2 === 0 ? "b" : "a", text: "m", kind })) }),
      true,
    ],
    ["sequence 相手5つ", seqOf({ actors: ["a", "b", "c", "d", "e"], messages: ["b", "c", "d", "e"].map((to, i) => ({ from: ["a", "b", "c", "d"][i], to, text: "m" })) }), true],
    ["sequence 相手1つ", seqOf({ actors: ["a"], messages: [{ from: "a", to: "a", text: "m" }] }), false],
    ["sequence 相手6つ", seqOf({ actors: ["a", "b", "c", "d", "e", "f"], messages: ["b", "c", "d", "e", "f"].map((to, i) => ({ from: ["a", "b", "c", "d", "e"][i], to, text: "m" })) }), false],
    ["sequence の from が相手に無い", seqOf({ messages: [{ from: "x", to: "b", text: "m" }] }), false],
    ["sequence の to が相手に無い", seqOf({ messages: [{ from: "a", to: "x", text: "m" }] }), false],
    ["sequence の相手の名前が重なる", seqOf({ actors: ["a", "a"] }), false],
    ["sequence の知らない kind", seqOf({ messages: [{ from: "a", to: "b", text: "m", kind: "sync" }] }), false],
    ["sequence の矢印が0本", seqOf({ messages: [] }), false],
    ["sequence の印が宣言に無い", seqOf({ marks: ["論点"], messages: [{ from: "a", to: "b", text: "m", mark: "注意" }] }), false],
    ["sequence の自分への矢印", seqOf({ actors: ["a", "b"], messages: [{ from: "a", to: "b", text: "m" }, { from: "a", to: "a", text: "m" }] }), false],
    ["sequence に矢印の無い相手", seqOf({ actors: ["a", "b", "c"] }), false],
    // state
    ["state 最小", stateOf(), true],
    ["state の from が状態に無い", stateOf({ transitions: [{ from: "x", to: "b", event: "e" }] }), false],
    ["state の to が状態に無い", stateOf({ transitions: [{ from: "a", to: "x", event: "e" }] }), false],
    ["state の状態の名前が重なる", stateOf({ states: ["a", "a"] }), false],
    ["state の印が宣言に無い", stateOf({ marks: ["論点"], transitions: [{ from: "a", to: "b", event: "e", mark: "注意" }] }), false],
    ["state の届かない状態", stateOf({ states: ["a", { label: "b", final: true }, { label: "c", final: true }] }), false],
    ["state の行き止まり", stateOf({ states: ["a", "b"] }), false],
    ["state の final から出る遷移", stateOf({ states: [{ label: "a", final: true }, { label: "b", final: true }] }), false],
    ["state 状態1つ", stateOf({ states: [{ label: "a", final: true }], transitions: [{ from: "a", to: "a", event: "e" }] }), false],
    [
      "state 状態6つ",
      stateOf({
        states: ["a", "b", "c", "d", "e", { label: "f", final: true }],
        transitions: ["b", "c", "d", "e", "f"].map((to, i) => ({ from: ["a", "b", "c", "d", "e"][i], to, event: "e" })),
      }),
      false,
    ],
    ["state の自分への遷移", stateOf({ transitions: [{ from: "a", to: "b", event: "e" }, { from: "a", to: "a", event: "e" }] }), false],
  ])("%s", (_name, block, ok) => {
    expect(parseDoc(withBlock(block)).ok).toBe(ok);
  });
});

describe("timeline の日付", () => {
  test.each([
    ["from と to が同じ日", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { to: "2027-01-01" })), true],
    ["from が to より後", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { from: "2027-02-01" })), false],
    ["2月30日", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { to: "2027-02-30" })), false],
    ["13月", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { to: "2027-13-01" })), false],
    ["スラッシュ区切り", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { to: "2027/01/31" })), false],
    ["棒が from と to ちょうど", withBlock(bar({ from: "2027-01-01", to: "2027-01-31" })), true],
    ["棒が from の前日", withBlock(bar({ from: "2026-12-31" })), false],
    ["棒が to の翌日", withBlock(bar({ to: "2027-02-01" })), false],
    ["棒の from が to より後", withBlock(bar({ from: "2027-01-10", to: "2027-01-05" })), false],
    ["棒の to を省く", withBlock(bar({})), true],
    ["印が to の翌日", withBlock(tl([{ label: "行", marks: [{ at: "2027-02-01", text: "印" }] }])), false],
    ["目盛りが from の前日", withBlock(tl([{ label: "行", ticks: ["2026-12-31"] }])), false],
    ["today が to ちょうど", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { today: "2027-01-31" })), true],
    ["today が to の翌日", withBlock(tl([{ label: "行", ticks: ["2027-01-01"] }], { today: "2027-02-01" })), false],
    ["何も無い行", withBlock(tl([{ label: "行" }])), false],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });
});

describe("同じ行の棒の重なり", () => {
  const row = (bars: Record<string, unknown>[]) => withBlock(tl([{ label: "行", bars: bars.map((b) => ({ text: "棒", ...b })) }]));
  test.each([
    ["前の to と次の from が同じ日", row([{ from: "2027-01-05", to: "2027-01-10" }, { from: "2027-01-10", to: "2027-01-12" }]), false],
    ["片方が他方を含む", row([{ from: "2027-01-05", to: "2027-01-20" }, { from: "2027-01-08", to: "2027-01-09" }]), false],
    ["長い棒が、後の2本の両方を含む", row([{ from: "2027-01-01", to: "2027-01-20" }, { from: "2027-01-03", to: "2027-01-04" }, { from: "2027-01-10", to: "2027-01-11" }]), false],
    ["to を省いた1日の棒が、ほかの棒の中にある", row([{ from: "2027-01-05", to: "2027-01-10" }, { from: "2027-01-07" }]), false],
    ["日付の逆順に書いて重なる", row([{ from: "2027-01-10", to: "2027-01-12" }, { from: "2027-01-05", to: "2027-01-10" }]), false],
    ["前の to の翌日が次の from（接するだけ）", row([{ from: "2027-01-05", to: "2027-01-10" }, { from: "2027-01-11", to: "2027-01-12" }]), true],
    [
      "別の行で同じ期間",
      withBlock(tl([1, 2].map((n) => ({ label: `行${n}`, bars: [{ from: "2027-01-05", to: "2027-01-10", text: "棒" }] })))),
      true,
    ],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });

  test("誤りは重なる棒の位置で始まり、「行を分ける」を返す", () => {
    const errors = errorsOf(row([{ from: "2027-01-05", to: "2027-01-10" }, { from: "2027-01-08", to: "2027-01-12" }]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(".rows[0].bars[1]");
    expect(errors[0]).toContain("行を分ける");
  });

  test("長い棒に含まれる2本は、どちらも長い棒と重なると返す", () => {
    const errors = errorsOf(row([{ from: "2027-01-01", to: "2027-01-20" }, { from: "2027-01-03", to: "2027-01-04" }, { from: "2027-01-10", to: "2027-01-11" }]));
    expect(errors).toHaveLength(2);
    expect(errors.every((e) => e.includes("bars[0]"))).toBe(true);
  });

  const vsOf = (rows: Record<string, unknown>[][]) =>
    withBlock({
      type: "versus",
      axis: { from: "2027-01-01", to: "2027-01-31" },
      items: rows.map((bars, i) => ({ title: `案${i}`, point: "点", rows: [{ label: "行", bars: bars.map((b) => ({ text: "棒", ...b })) }] })),
    });
  test.each([
    ["versus の案の行で1日重なる", vsOf([[{ from: "2027-01-05", to: "2027-01-10" }, { from: "2027-01-10" }], [{ from: "2027-01-05" }]]), false],
    ["versus の別の案どうしで同じ期間", vsOf([[{ from: "2027-01-05", to: "2027-01-10" }], [{ from: "2027-01-05", to: "2027-01-10" }]]), true],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });

  // 日の集合に展開して重なりを調べた結果と、parseDoc の判定が一致する
  test.each(Array.from({ length: 30 }, (_, i) => [i]))("乱数の種 %d", (seed) => {
    let x = seed + 1;
    const next = (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % n;
    };
    const spans = Array.from({ length: 2 + next(3) }, () => {
      const from = 1 + next(25);
      return { from, to: from + next(5) };
    });
    const days = spans.flatMap((b) => Array.from({ length: b.to - b.from + 1 }, (_, d) => b.from + d));
    const overlap = new Set(days).size < days.length;
    const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
    expect(parseDoc(row(spans.map((b) => ({ from: day(b.from), to: day(b.to) })))).ok).toBe(!overlap);
  });
});

describe("今日の線と同じ日の印", () => {
  const svgOf = (row: Record<string, unknown>, today?: string) =>
    renderHtml(docOf(withBlock(tl([{ label: "行", ...row }], today === undefined ? {} : { today }))));
  /** 今日の線の線分の [y1, y2] */
  const todaySegments = (out: string) =>
    [...out.matchAll(/<line x1="[\d.]+" y1="([\d.]+)" x2="[\d.]+" y2="([\d.]+)" class="today"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const covered = (out: string, y1: number, y2: number) => todaySegments(out).some(([a = 0, b = 0]) => a < y2 && y1 < b);
  const tickY = (out: string) => {
    const m = /<line x1="[\d.]+" y1="([\d.]+)" x2="[\d.]+" y2="([\d.]+)" class="tick"\/>/.exec(out);
    return [Number(m?.[1]), Number(m?.[2])] as const;
  };
  const markY = (out: string) => {
    const m = /<path d="M[\d.]+,([\d.]+) l7,7 l-7,7 l-7,-7 z" class="mk/.exec(out);
    return [Number(m?.[1]), Number(m?.[1]) + 14] as const;
  };

  test("今日の線は、同じ日の tick を通らない", () => {
    const out = svgOf({ ticks: ["2027-01-10"] }, "2027-01-10");
    expect(todaySegments(out).length).toBeGreaterThan(0);
    expect(covered(out, ...tickY(out))).toBe(false);
  });

  test.each([
    ["mark", false],
    ["bad の mark", true],
  ])("今日の線は、同じ日の %s の菱形を通らない", (_name, bad) => {
    const out = svgOf({ marks: [{ at: "2027-01-10", text: "印", bad }] }, "2027-01-10");
    expect(todaySegments(out).length).toBeGreaterThan(0);
    expect(covered(out, ...markY(out))).toBe(false);
  });

  // 違う日の印は、今日の線の有無で描き方が変わらない
  test.each([
    ["前日の tick", { ticks: ["2027-01-09"] }, /<line [^>]*class="tick"\/>/g],
    ["翌日の tick", { ticks: ["2027-01-11"] }, /<line [^>]*class="tick"\/>/g],
    ["前日の mark", { marks: [{ at: "2027-01-09", text: "印" }] }, /<path [^>]*class="mk[^"]*"\/>/g],
    ["翌日の mark", { marks: [{ at: "2027-01-11", text: "印" }] }, /<path [^>]*class="mk[^"]*"\/>/g],
  ])("%s は、今日の線があっても同じに描く", (_name, row, pattern) => {
    expect(svgOf(row, "2027-01-10").match(pattern)).toEqual(svgOf(row).match(pattern));
  });
});

describe("日程の図の凡例", () => {
  const legendOf = (block: unknown) => [...renderHtml(docOf(withBlock(block))).matchAll(/data-legend="(\w+)"/g)].map((m) => m[1]);
  const bar1 = { from: "2027-01-05", text: "棒" };
  test.each([
    ["印の無い図", tl([{ label: "行", bars: [bar1] }]), []],
    ["mark", tl([{ label: "行", marks: [{ at: "2027-01-05", text: "印" }] }]), ["mark"]],
    ["bad の mark だけ", tl([{ label: "行", marks: [{ at: "2027-01-05", text: "印", bad: true }] }]), ["bad"]],
    ["tick", tl([{ label: "行", ticks: ["2027-01-05"] }]), ["tick"]],
    ["mine", tl([{ label: "行", bars: [{ ...bar1, mine: true }] }]), ["mine"]],
    ["today", tl([{ label: "行", bars: [bar1] }], { today: "2027-01-10" }), ["today"]],
    [
      "書いた順に依らず決まった順",
      tl([{ label: "行", ticks: ["2027-01-20"], bars: [{ ...bar1, mine: true }], marks: [{ at: "2027-01-03", text: "悪", bad: true }, { at: "2027-01-04", text: "印" }] }], { today: "2027-01-10" }),
      ["mark", "bad", "tick", "mine", "today"],
    ],
  ])("%s", (_name, block, expected) => {
    expect(legendOf(block)).toEqual(expected);
  });

  test("versus は、片方の案にだけある印も合わせて、凡例を1つ出す", () => {
    const block = {
      type: "versus",
      axis: { from: "2027-01-01", to: "2027-01-31" },
      items: [
        { title: "案1", point: "点", rows: [{ label: "行", ticks: ["2027-01-05"] }] },
        { title: "案2", point: "点", rows: [{ label: "行", bars: [{ ...bar1, mine: true }] }] },
      ],
    };
    const out = renderHtml(docOf(withBlock(block)));
    expect(out.match(/<p class="lg" data-legend>/g)).toHaveLength(1);
    expect(legendOf(block)).toEqual(["tick", "mine"]);
  });
});

describe("versus", () => {
  const item = (pick: boolean, from = "2027-01-05") => ({ title: "案", point: "点", pick, rows: [{ label: "行", bars: [{ from, text: "棒" }] }] });
  const vs = (items: unknown[]) => withBlock({ type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items });
  test.each([
    ["pick が無い", vs([item(false), item(false)]), true],
    ["pick が1つ", vs([item(true), item(false)]), true],
    ["pick が2つ", vs([item(true), item(true)]), false],
    ["棒が軸の外", vs([item(false, "2027-02-05"), item(false)]), false],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });
});

describe("文の装飾とエスケープ", () => {
  const html = (s: string) => renderHtml(docOf(withBlock({ type: "qa", items: [{ q: s, a: "a" }] })));
  test.each([
    ["code", "`x`", "<code>x</code>"],
    ["リンク", "[題](https://e.example)", '<a href="https://e.example">題</a>'],
    ["太字の記法は文字のまま", "**x**", "**x**"],
    ["見出しの記法は文字のまま", "# x", "# x"],
    ["タグはエスケープ", "<script>", "&lt;script&gt;"],
    ["& はエスケープ", "a&b", "a&amp;b"],
    ["URL の \" で属性が閉じない", '[題](https://e.example/a"b)', 'href="https://e.example/a&quot;b"'],
  ])("%s", (_name, input, expected) => {
    expect(html(input)).toContain(expected);
  });

  test.each([
    ["閉じていない `", "a`b"],
    ["javascript:", "[題](javascript:alert(1))"],
    ["大文字の JavaScript:", "[題](JavaScript:x)"],
  ])("%s は誤り", (_name, input) => {
    expect(parseDoc(withBlock({ type: "qa", items: [{ q: input, a: "a" }] })).ok).toBe(false);
  });

  test("前に空白のある javascript: はリンクにならない", () => {
    expect(html("[題]( javascript:x)")).not.toContain("<a ");
  });
});

describe("文字列を変えても要素が増えない", () => {
  // 見本の文の欄を同じ文字列に置き換え、出力のタグの並びを比べる。字数の検査は通さず、renderHtml を直に呼ぶ
  const tags = (html: string) => [...html.matchAll(/<\/?([a-z0-9]+)/g)].map((m) => m[1]).join(" ");
  const base = docOf(fixture("sample.json"));
  // status の語、marks、mark は互いに一致して意味を持つので、置き換えず元のまま残す
  const swap = (doc: Doc, s: string): Doc => ({
    ...doc,
    title: s,
    lead: s,
    meta: doc.meta.map(() => [s, s]),
    sections: doc.sections.map((sec) => ({
      ...sec,
      head: s,
      ...(sec.src === undefined ? {} : { src: s }),
      blocks: sec.blocks.map((b) => {
        switch (b.type) {
          case "qa":
            return { ...b, items: b.items.map(() => ({ q: s, a: s })) };
          case "checklist":
            return { ...b, items: b.items.map(() => ({ label: s, text: s })) };
          case "table":
            return { ...b, cols: b.cols.map(() => s), rows: b.rows.map((r) => r.map((c, i) => (b.status?.col === i || b.marks.includes(c) || c === "" ? c : s))) };
          case "cards":
            return {
              ...b,
              items: b.items.map((c) => ({
                title: s,
                fields: c.fields.map((f) => ({
                  label: s,
                  value:
                    f.value.kind === "text"
                      ? { ...f.value, items: f.value.items.map((i) => ({ ...i, text: s })) }
                      : { ...f.value, items: f.value.items.map(() => ({ q: s, a: s })) },
                })),
              })),
            };
          case "decide":
            // 推す案は選択肢との一致で札が付くので、選択肢と推す案を同じ文字列にそろえる
            return { ...b, items: b.items.map((i) => ({ ...i, q: s, options: i.options.map((op, n) => (op === i.pick ? s : `${s}${n}`)), pick: s })) };
          case "sequence":
            return { ...b, title: s, actors: b.actors.map((_, n) => `${s}${n}`), messages: b.messages.map((m) => ({ ...m, text: s })) };
          case "state":
            return { ...b, title: s, states: b.states.map((st, n) => ({ ...st, label: `${s}${n}` })), transitions: b.transitions.map((tr) => ({ ...tr, event: s })) };
          case "flow":
            return {
              ...b,
              title: s,
              nodes: b.nodes.map((n) => ({ ...n, label: s, ...(n.sub === undefined ? {} : { sub: s }) })),
              edges: b.edges.map((e) => ({ ...e, text: s })),
              ...(b.side === undefined ? {} : { side: { ...b.side, label: s, edge: s, ...(b.side.sub === undefined ? {} : { sub: s }) } }),
            };
          case "timeline":
          case "bars":
            return { ...b, title: s };
          case "versus":
            return b;
          case "codeblock":
            return { ...b, text: s, ...(b.lang === undefined ? {} : { lang: s }) };
          default:
            b satisfies never;
            return b;
        }
      }),
    })),
  });
  const chars = ["<", ">", "&", '"', "'", "*", "#", "]", "(", ")", "\\", "あ", " ", "/", "=", "-"];
  const random = (seed: number) => {
    let x = seed;
    let out = "";
    for (let i = 0; i < 12; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      out += chars[x % chars.length];
    }
    return out;
  };
  test.each(Array.from({ length: 20 }, (_, i) => [i]))("乱数の種 %d", (seed) => {
    expect(tags(renderHtml(swap(base, random(seed + 1))))).toBe(tags(renderHtml(swap(base, "x"))));
  });
});

describe("描画の中身", () => {
  const html = renderHtml(docOf(fixture("sample.json")));
  test.each([
    ["節の id", 'id="premise"'],
    ["key の節の印", 'id="opinion" class="key" data-key'],
    ["冒頭の欄の札", "<b>読み手</b>自分。会議の前に読む"],
    ["文書の出典", '<a href="../minutes/20261124.md">前回の議事録</a>'],
    ["表の印", 'data-mark="必ず"'],
    ["横並びのカード", 'class="cards row" data-row'],
    ["推す案", "data-pick"],
  ])("%s", (_name, expected) => {
    expect(html).toContain(expected);
  });

  test("key でない節には印が付かない", () => {
    expect(html).toContain('<section id="premise"><h2>');
  });

  test("印の語を一部に含むだけの欄は印にしない", () => {
    const out = renderHtml(docOf(withBlock({ type: "table", cols: ["a"], marks: ["済"], rows: [["済"], ["未済"]] })));
    expect(out.match(/data-mark=/g)).toHaveLength(1);
  });

  test("status の凡例は表より前に出る", () => {
    const out = renderHtml(docOf(withBlock({ type: "table", cols: ["状態"], rows: [["済"]], status: { col: "状態", words: [{ word: "済", note: "答えをもらった" }] } })));
    const legend = out.indexOf("data-status-legend");
    expect(legend).toBeGreaterThan(0);
    expect(out.indexOf("答えをもらった")).toBeGreaterThan(legend);
    expect(out.indexOf("<table")).toBeGreaterThan(out.indexOf("答えをもらった"));
  });

  test("status の凡例に、その列で語ごとの行の数を出す。0件の語も0と出し、ほかの列の同じ語は数えない", () => {
    const words = ["済", "未", "保留"].map((word) => ({ word, note: "n" }));
    const out = renderHtml(
      docOf(withBlock({ type: "table", cols: ["項目", "状態"], rows: [["済", "未"], ["b", "済"], ["c", "済"]], status: { col: "状態", words } })),
    );
    expect([...out.matchAll(/<li data-count="(\d+)"><span class="st">([^<]+)<\/span>/g)].map((m) => [m[2], Number(m[1])])).toEqual([
      ["済", 2],
      ["未", 1],
      ["保留", 0],
    ]);
  });

  test("bars の棒は最大の値を全幅にして値に比例する", () => {
    const out = renderHtml(docOf(withBlock({ type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 10 }, { label: "b", value: 5 }, { label: "c", value: 0 }] })));
    expect([...out.matchAll(/data-ratio="([\d.]+)"/g)].map((m) => Number(m[1]))).toEqual([1, 0.5]);
  });
});

describe("資料の型ごとの冒頭の欄", () => {
  const qa = { type: "qa", items: [{ q: "q", a: "a" }] };
  const docOfKind = (head: Record<string, unknown>) => ({ title: "題", lead: "結", sections: [{ head: "見", blocks: [qa] }], ...head });
  const front = { audience: "部長", scope: "移行" };
  test.each([
    ["pyramid の最小", { kind: "pyramid", ...front }, true],
    ["pyramid に asOf", { kind: "pyramid", ...front, asOf: "12/1" }, true],
    ["explanation の最小", { kind: "explanation", ...front }, true],
    ["script の最小", { kind: "script" }, true],
    ["script に asOf", { kind: "script", asOf: "12/1" }, true],
    ["ledger の最小", { kind: "ledger", asOf: "12/1" }, true],
    ["list の最小", { kind: "list", ...front, asOf: "12/1" }, true],
    ["pyramid に audience が無い", { kind: "pyramid", scope: "移行" }, false],
    ["pyramid に scope が無い", { kind: "pyramid", audience: "部長" }, false],
    ["explanation に audience が無い", { kind: "explanation", scope: "移行" }, false],
    ["list に audience が無い", { kind: "list", scope: "移行", asOf: "12/1" }, false],
    ["list に scope が無い", { kind: "list", audience: "部長", asOf: "12/1" }, false],
    ["list に asOf が無い", { kind: "list", ...front }, false],
    ["ledger に asOf が無い", { kind: "ledger" }, false],
    ["script に audience", { kind: "script", audience: "部長" }, false],
    ["script に scope", { kind: "script", scope: "移行" }, false],
    ["ledger に audience", { kind: "ledger", asOf: "12/1", audience: "部長" }, false],
    ["ledger に scope", { kind: "ledger", asOf: "12/1", scope: "移行" }, false],
    ["audience が空", { kind: "pyramid", ...front, audience: "" }, false],
    ["asOf が空", { kind: "ledger", asOf: "" }, false],
    ["scope が数", { kind: "pyramid", ...front, scope: 1 }, false],
  ])("%s", (_name, head, ok) => {
    expect(parseDoc(docOfKind(head)).ok).toBe(ok);
  });

  test.each([
    ["pyramid に audience と scope が無い", { kind: "pyramid" }, ["audience", "scope"], "pyramid"],
    ["ledger に asOf が無い", { kind: "ledger" }, ["asOf"], "ledger"],
    ["script に audience と scope", { kind: "script", ...front }, ["audience", "scope"], "script"],
  ])("誤りは欄の名前で始まり、型の名前を含む: %s", (_name, head, keys, kind) => {
    const errors = errorsOf(docOfKind(head));
    expect(errors.map((e) => e.split(":")[0])).toEqual(keys);
    expect(errors.every((e) => e.includes(kind))).toBe(true);
  });

  test.each([
    ["読み手", "audience"],
    ["範囲", "scope"],
    ["時点", "asOf"],
  ])("meta の「%s」は止め、%s に書くよう返す", (key, field) => {
    const errors = errorsOf(docOfKind({ kind: "list", ...front, asOf: "12/1", meta: { [key]: "v" } }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(field);
  });

  // 案内どおりに直した入力が通るか、往復で見る
  test.each([
    ["script の読み手", { kind: "script", meta: { 読み手: "自分" } }, { kind: "script" }],
    ["ledger の範囲", { kind: "ledger", asOf: "12/1", meta: { 範囲: "全部" } }, { kind: "ledger", asOf: "12/1" }],
    ["script の時点", { kind: "script", meta: { 時点: "12/1" } }, { kind: "script", asOf: "12/1" }],
    ["pyramid の読み手", { kind: "pyramid", scope: "移行", meta: { 読み手: "部長" } }, { kind: "pyramid", scope: "移行", audience: "部長" }],
  ])("meta の冒頭の欄（%s）は、案内どおりに直すと通る", (_name, wrong, fixed) => {
    const error = errorsOf(docOfKind(wrong)).find((e) => e.startsWith("meta"));
    expect(error).toBeDefined();
    const moved = Object.keys(fixed).find((k) => !(k in wrong));
    if (moved === undefined) expect(error).toContain("meta から消す");
    else expect(error).toContain(`${moved} に書く`);
    expect(errorsOf(docOfKind(fixed))).toEqual([]);
  });

  test("meta の語が冒頭の欄の名前を一部に含むだけなら通す", () => {
    expect(errorsOf(docOfKind({ kind: "script", meta: { 範囲外: "料金" } }))).toEqual([]);
  });

  const labels = (head: Record<string, unknown>) => [...renderHtml(docOf(docOfKind(head))).matchAll(/<li><b>([^<]+)<\/b>/g)].map((m) => m[1]);
  test.each([
    ["list と meta", { kind: "list", ...front, asOf: "12/1", meta: { 前提: "p" } }, ["読み手", "範囲", "時点", "前提"]],
    ["asOf を書いていない pyramid", { kind: "pyramid", ...front }, ["読み手", "範囲"]],
    ["asOf を書いた explanation", { kind: "explanation", ...front, asOf: "12/1" }, ["読み手", "範囲", "時点"]],
    ["ledger と meta", { kind: "ledger", asOf: "12/1", meta: { 最後に直した日: "12/1" } }, ["時点", "最後に直した日"]],
    ["script", { kind: "script" }, []],
  ])("ヘッダーの札の順: %s", (_name, head, expected) => {
    expect(labels(head)).toEqual(expected);
  });
});

describe("図の題", () => {
  const vs = { type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items: ["案1", "案2"].map((title) => ({ title, point: "点", rows: [{ label: "行", ticks: ["2027-01-02"] }] })) };
  test.each([
    ["flow", flowOf({ title: "図の題" })],
    ["bars", { type: "bars", title: "図の題", unit: "件", items: [{ label: "a", value: 1 }] }],
    ["timeline", tl([{ label: "行", ticks: ["2027-01-02"] }], { title: "図の題" })],
  ])("%s の題は、図の上に見える題として出る", (_name, block) => {
    const out = renderHtml(docOf(withBlock(block)));
    expect(out.match(/<figcaption>図の題<\/figcaption>/g)).toHaveLength(1);
    expect(out.indexOf("<figcaption>")).toBeLessThan(out.indexOf("<svg"));
  });

  test("versus の案の図は、案の題が図の外に出ているので figcaption を出さない", () => {
    expect(renderHtml(docOf(withBlock(vs)))).not.toContain("<figcaption");
  });
});

// エージェントは型のファイルの例を写してデータを書くので、例が古くなるとそのまま誤りを写す
describe("型のファイルの例が検査を通る", () => {
  const dir = join(import.meta.dir, "..", "types");
  const examples = readdirSync(dir).flatMap((f) =>
    [...readFileSync(join(dir, f), "utf-8").matchAll(/```json\n([\s\S]*?)```/g)].map((m, i): [string, string] => [`${f} の${i + 1}つ目`, m[1] ?? ""]),
  );
  test("例がある", () => {
    expect(examples.length).toBeGreaterThanOrEqual(4);
  });
  test.each(examples)("%s", (_name, json) => {
    expect(errorsOf(JSON.parse(json))).toEqual([]);
  });
});

describe("flow の描画", () => {
  const html = (block: unknown) => renderHtml(docOf(withBlock(block)));
  const attrs = (out: string, name: string) =>
    [...out.matchAll(new RegExp(`<rect x="([\\d.]+)" y="(\\d+)" width="([\\d.]+)"[^>]*data-flow-${name}`, "g"))].map((m) => ({
      cx: Number(m[1]) + Number(m[3]) / 2,
      y: Number(m[2]),
    }));

  test("箱3つ・矢印2つ・枝で、箱4つと矢印3本。枝は nodes[at] の真下", () => {
    const out = html({ ...flowOf({ nodes: nodes(3), edges: edges(2) }), side: { at: 1, label: "l", edge: "e" } });
    const boxes = attrs(out, "node");
    const [side] = attrs(out, "side");
    expect(boxes).toHaveLength(3);
    expect(out.match(/data-flow-edge/g)).toHaveLength(2);
    expect(out.match(/<line [^>]*class="fa"/g)).toHaveLength(3);
    expect(side?.cx).toBeCloseTo(boxes[1]?.cx ?? Number.NaN);
    expect(side?.y).toBeGreaterThan(boxes[1]?.y ?? Number.POSITIVE_INFINITY);
  });

  test("change の印は、change を書いた要素だけに付く", () => {
    const out = html(flowOf({ nodes: [{ label: "a", change: "add" }, { label: "b" }, { label: "c" }], edges: [{ text: "x" }, { text: "y", change: "remove" }] }));
    expect(out.match(/data-flow-node data-change="add"/g)).toHaveLength(1);
    expect(out.match(/data-flow-edge data-change="remove"/g)).toHaveLength(1);
    expect(out.match(/data-change=/g)).toHaveLength(2);
  });

  test.each([
    ["change が無い", flowOf(), []],
    ["矢印だけ add", flowOf({ edges: [{ text: "e", change: "add" }] }), ["add"]],
    ["枝だけ remove", flowOf({ side: { at: 0, label: "l", edge: "e", change: "remove" } }), ["remove"]],
    ["箱に add と remove", flowOf({ nodes: [{ label: "a", change: "add" }, { label: "b", change: "remove" }] }), ["add", "remove"]],
    ["矢印だけ modify", flowOf({ edges: [{ text: "e", change: "modify" }] }), ["modify"]],
  ])("凡例: %s", (_name, block, expected) => {
    expect([...html(block).matchAll(/data-legend="(\w+)"/g)].map((m) => m[1])).toEqual(expected);
  });
});

describe("節の参照", () => {
  /** id a の節（見出し「前提」）と、参照を書く節の2つ */
  const docWith = (block: unknown, extra: Record<string, unknown> = {}) => ({
    kind: "script",
    title: "題",
    lead: "結論",
    sections: [
      { id: "a", head: "前提", blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] },
      { head: "見出し", blocks: [block], ...extra },
    ],
  });
  const link = '<a href="#a" data-ref="a">前提</a>';
  const R = "[[#a]]";
  const qa = { type: "qa", items: [{ q: "q", a: "a" }] };

  test.each([
    ["lead", { ...docWith(qa), lead: R }],
    ["meta の値", { ...docWith(qa), meta: { 前提: R } }],
    ["文書の src", { ...docWith(qa), src: R }],
    ["節の src", docWith(qa, { src: R })],
    ["table の欄", docWith({ type: "table", cols: ["c"], rows: [[R]] })],
    ["status の note", docWith({ type: "table", cols: ["c"], rows: [["済"]], status: { col: "c", words: [{ word: "済", note: R }] } })],
    ["cards の欄", docWith({ type: "cards", items: [{ title: "t", fields: { 欄: R } }] })],
    ["cards の配列の要素", docWith({ type: "cards", items: [{ title: "t", fields: { 欄: ["x", R] } }] })],
    ["cards の {text}", docWith({ type: "cards", marks: ["必ず"], items: [{ title: "t", fields: { 欄: { text: R, mark: "必ず" } } }] })],
    ["cards の題", docWith({ type: "cards", items: [{ title: R, fields: { 欄: "v" } }] })],
    ["checklist の label", docWith({ type: "checklist", items: [{ label: R, text: "t" }] })],
    ["checklist の text", docWith({ type: "checklist", items: [{ label: "l", text: R }] })],
    ["qa の q", docWith({ type: "qa", items: [{ q: R, a: "a" }] })],
    ["qa の a", docWith({ type: "qa", items: [{ q: "q", a: R }] })],
    ["flow の題", docWith(flowOf({ title: R }))],
    ["bars の題", docWith({ type: "bars", title: R, unit: "件", items: [{ label: "a", value: 1 }] })],
    ["timeline の題", docWith(tl([{ label: "行", ticks: ["2027-01-02"] }], { title: R }))],
    [
      "versus の point",
      docWith({ type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items: [R, "p"].map((point) => ({ title: "案", point, rows: [{ label: "行", ticks: ["2027-01-02"] }] })) }),
    ],
  ])("%s の参照は見出しを題にしたリンクになる", (_name, input) => {
    expect(renderHtml(docOf(input))).toContain(link);
  });

  test("参照、code、リンクが1つの文に混ざっても、それぞれ出る", () => {
    const out = renderHtml(docOf(docWith({ type: "qa", items: [{ q: `${R}と\`x\`と[外](https://e.example)と${R}`, a: "a" }] })));
    expect(out).toContain(`${link}と<code>x</code>と<a href="https://e.example">外</a>と${link}`);
  });

  test("code の中の参照は文字のまま", () => {
    expect(renderHtml(docOf(docWith({ type: "qa", items: [{ q: "`[[#a]]`", a: "a" }] })))).toContain("<code>[[#a]]</code>");
  });

  test.each([
    ["timeline の棒の字", tl([{ label: "行", bars: [{ from: "2027-01-05", text: R }] }])],
    ["flow の箱の名前", flowOf({ nodes: [{ label: R }, { label: "b" }] })],
  ])("svg の中の参照（%s）は見出しの文字だけ", (_name, block) => {
    const out = renderHtml(docOf(docWith(block)));
    expect(out).toContain(">前提</text>");
    expect(out).not.toContain('href="#a"');
  });

  test("参照の題は、見出しの装飾を外し、エスケープする", () => {
    const input = (head: string) => ({ ...docWith(qa), sections: [{ id: "a", head, blocks: [qa] }, { head: "二", blocks: [qa], src: R }] });
    const out = renderHtml(docOf(input("`api` を[直す](https://e.example)")));
    expect(out).toContain('<a href="#a" data-ref="a">api を直す</a>');
    expect(renderHtml(docOf(input("<b>&")))).toContain('<a href="#a" data-ref="a">&lt;b&gt;&amp;</a>');
  });

  // 自動の id は節の位置で決まり、前に節を足すと別の節を指すので、参照させない
  test("id を省いた節の自動の id への参照は止まる", () => {
    const errors = errorsOf({ kind: "script", title: "題", lead: "結", sections: [{ id: "a", head: "一", blocks: [qa], src: "[[#s2]]" }, { head: "二", blocks: [qa] }] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("id を書く");
  });

  test("知らない id は、書いた場所と id を出して止まる", () => {
    const errors = errorsOf(docWith({ type: "qa", items: [{ q: "[[#nope]]", a: "a" }] }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("sections[1]「見出し」.blocks[0](qa).items[0].q");
    expect(errors[0]).toContain("nope");
    expect(errorsOf({ ...docWith(qa), lead: "[[#nope]]" })[0]).toStartWith("lead");
    expect(errorsOf({ ...docWith(qa, { src: "[[#x]]" }), src: "[[#y]]" })).toHaveLength(2);
  });

  test.each([
    ["節の見出し", { kind: "script", title: "題", lead: "結", sections: [{ id: "a", head: "一", blocks: [qa] }, { head: `${R}を見る`, blocks: [qa] }] }],
    ["文書の題", { ...docWith(qa), title: R }],
  ])("%s には参照を書けない", (_name, input) => {
    expect(errorsOf(input)).toHaveLength(1);
  });

  test("参照のある文が字数で止まると、見出しの字で数えたと添える", () => {
    const input = { kind: "script", title: "題", lead: "結", sections: [{ id: "a", head: full(10, "前"), blocks: [qa] }, { head: "二", blocks: [{ type: "qa", items: [{ q: `${R}${full(27)}`, a: "a" }] }] }] };
    expect(errorsOf(input)[0]).toContain("節の参照は見出しの字で数える");
  });

  test.each([
    ["見出し10字と26字で36字", 26, true],
    ["見出し10字と27字で37字", 27, false],
  ])("字数は参照を見出しに置き換えて数える: %s", (_name, n, ok) => {
    const input = { kind: "script", title: "題", lead: "結", sections: [{ id: "a", head: full(10, "前"), blocks: [qa] }, { head: "二", blocks: [{ type: "qa", items: [{ q: `${R}${full(n)}`, a: "a" }] }] }] };
    expect(parseDoc(input).ok).toBe(ok);
  });
});

describe("言葉の表（terms）", () => {
  const body = { type: "table", cols: ["語", "使い方"], rows: [["API", "API を使う"]] };
  const listFront = { kind: "list", audience: "相手", scope: "宿題", asOf: "12/1" };
  test.each([
    ["pyramid に置く", { ...withBlock(body), ...pyramidFront, terms: [{ word: "API", means: "窓口" }] }, true],
    ["list に置く", { ...withBlock(body), ...listFront, terms: [{ word: "API", means: "窓口" }] }, true],
    ["script に置く", { ...withBlock(body), terms: [{ word: "API", means: "窓口" }] }, false],
    ["explanation に置く", { ...withBlock(body), ...pyramidFront, kind: "explanation", terms: [{ word: "API", means: "窓口" }] }, false],
    ["ledger に置く", { ...withBlock(body), kind: "ledger", asOf: "12/1", terms: [{ word: "API", means: "窓口" }] }, false],
    ["空の配列", { ...withBlock(body), ...pyramidFront, terms: [] }, false],
    ["語の重複", { ...withBlock(body), ...pyramidFront, terms: [{ word: "API", means: "窓口" }, { word: "API", means: "別" }] }, false],
    ["word が無い", { ...withBlock(body), ...pyramidFront, terms: [{ means: "窓口" }] }, false],
    ["means が無い", { ...withBlock(body), ...pyramidFront, terms: [{ word: "API" }] }, false],
    ["本文に出ない語", { ...withBlock(body), ...pyramidFront, terms: [{ word: "PR", means: "変更の依頼" }] }, false],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });

  test("本文に出ない語が2つあると、2つの語を並べた1件のエラーにする", () => {
    const errors = errorsOf({ ...withBlock(body), ...pyramidFront, terms: [{ word: "PR", means: "m" }, { word: "CI", means: "m" }] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("PR");
    expect(errors[0]).toContain("CI");
  });

  test("header の meta の後に、書いた順の dl を1つ出し、語をエスケープする", () => {
    const out = renderHtml(
      docOf({ ...withBlock({ type: "table", cols: ["語", "例"], rows: [["<b> と API", "x"]] }), ...pyramidFront, terms: [{ word: "API", means: "窓口" }, { word: "<b>", means: "太字" }] }),
    );
    expect(out.match(/<dl class="terms">/g)).toHaveLength(1);
    expect(out.indexOf('<ul class="meta">')).toBeLessThan(out.indexOf('<dl class="terms">'));
    expect(out).toContain("<dt>API</dt><dd>窓口</dd><dt>&lt;b&gt;</dt><dd>太字</dd>");
  });

  test("terms の無い資料には dl を出さない", () => {
    expect(renderHtml(docOf(withBlock(body)))).not.toContain('class="terms"');
  });
});

describe("本文の文字（bodyText）と使っていない語（unusedTerms）", () => {
  const W = "目印語";
  const at = (block: unknown, extra: Record<string, unknown> = {}) => bodyText(docOf({ ...withBlock(block), ...extra }));
  const qa = { type: "qa", items: [{ q: "q", a: "a" }] };
  test.each([
    ["title", () => at(qa, { title: W })],
    ["lead", () => at(qa, { lead: W })],
    ["meta の札", () => at(qa, { meta: { [W]: "v" } })],
    ["meta の値", () => at(qa, { meta: { 札: W } })],
    ["audience", () => at(qa, { ...pyramidFront, audience: W })],
    ["scope", () => at(qa, { ...pyramidFront, scope: W })],
    ["asOf", () => at(qa, { asOf: W })],
    ["節の見出し", () => bodyText(docOf({ kind: "script", title: "t", lead: "l", sections: [{ head: W, blocks: [qa] }] }))],
    ["節の src", () => bodyText(docOf(withBlock(qa, { src: W })))],
    ["文書の src", () => at(qa, { src: W })],
    ["リンクの字", () => at(qa, { lead: `[${W}](https://example.com)` })],
    ["code の中", () => at(qa, { lead: `\`${W}\`` })],
    ["table", () => at({ type: "table", cols: ["c"], rows: [[W]] })],
    ["cards の文", () => at({ type: "cards", items: [{ title: "t", fields: { 欄: W } }] })],
    ["cards の問い", () => at({ type: "cards", items: [{ title: "t", fields: { 欄: [{ q: W, a: "a" }] } }] })],
    ["cards の答え", () => at({ type: "cards", items: [{ title: "t", fields: { 欄: [{ q: "q", a: W }] } }] })],
    ["checklist", () => at({ type: "checklist", items: [{ label: "l", text: W }] })],
    ["qa", () => at({ type: "qa", items: [{ q: W, a: "a" }] })],
    ["decide の選択肢", () => at(decideOf({ options: ["a", W] }))],
    ["timeline", () => at(tl([{ label: W, ticks: ["2027-01-02"] }]))],
    ["versus", () => at({ type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items: [W, "案"].map((title) => ({ title, point: "点", rows: [{ label: "行", ticks: ["2027-01-02"] }] })) })],
    ["bars", () => at({ type: "bars", title: "t", unit: "件", items: [{ label: W, value: 1 }] })],
    ["flow", () => at(flowOf({ nodes: [{ label: W }, { label: "b" }] }))],
    ["sequence の相手", () => at(seqOf({ actors: [W, "b"], messages: [{ from: W, to: "b", text: "m" }] }))],
    ["sequence の矢印", () => at(seqOf({ messages: [{ from: "a", to: "b", text: W }] }))],
    ["state の状態", () => at(stateOf({ states: [W, { label: "b", final: true }], transitions: [{ from: W, to: "b", event: "e" }] }))],
    ["state の出来事", () => at(stateOf({ transitions: [{ from: "a", to: "b", event: W }] }))],
  ])("含む: %s", (_name, make) => {
    expect(make()).toContain(W);
  });

  test.each([
    ["リンクの先の URL", W, () => at(qa, { lead: "[題](https://example.com/目印語)" })],
    ["節の id", "mejirushi", () => bodyText(docOf({ kind: "script", title: "t", lead: "l", sections: [{ id: "mejirushi", head: "h", blocks: [qa] }] }))],
    ["terms の意味", W, () => at({ type: "table", cols: ["c", "d"], rows: [["API", "x"]] }, { ...pyramidFront, terms: [{ word: "API", means: W }] })],
  ])("含まない: %s", (_name, word, make) => {
    expect(make()).not.toContain(word);
  });

  test.each([
    ["本文に出る語は返さない", [{ word: "API", means: "m" }], "API を使う", []],
    ["出ない語を表の順に返す", [{ word: "CI", means: "m" }, { word: "API", means: "m" }, { word: "PR", means: "m" }], "API", ["CI", "PR"]],
    ["本文の語の一部に含まれる語は出るとみなす", [{ word: "render", means: "m" }], "render.ts を使う", []],
    ["URL にだけ出る語は返す（本文に URL は無い）", [{ word: "example", means: "m" }], "題", ["example"]],
  ])("unusedTerms: %s", (_name, terms, body, expected) => {
    expect(unusedTerms(terms, body)).toEqual(expected);
  });
});

describe("決めてほしいこと（decide）と推す案の食い違い", () => {
  const vs = (pick: string | undefined) => ({
    type: "versus",
    axis: { from: "2027-01-01", to: "2027-01-31" },
    items: ["一括", "段階"].map((title) => ({ title, point: "点", pick: title === pick, rows: [{ label: "行", ticks: ["2027-01-02"] }] })),
  });
  const sectionsOf = (...blocks: unknown[][]) => docOf({ kind: "script", title: "t", lead: "l", sections: blocks.map((b, i) => ({ head: `h${i}`, blocks: b })) }).sections;
  test.each([
    ["versus が無い", () => sectionsOf([decideOf({ options: ["一括", "段階"], pick: "段階" })]), []],
    ["versus に pick が無い", () => sectionsOf([vs(undefined), decideOf({ options: ["一括", "段階"], pick: "段階" })]), []],
    ["decide が無い", () => sectionsOf([vs("段階")]), []],
    ["推す案が同じ", () => sectionsOf([vs("段階"), decideOf({ options: ["一括", "段階"], pick: "段階" })]), []],
    ["別の節の decide の推す案と同じ", () => sectionsOf([vs("段階")], [decideOf({ options: ["一括", "段階"], pick: "段階" })]), []],
  ])("pickMismatch: %s", (_name, make, expected) => {
    expect(pickMismatch(make())).toEqual(expected);
  });

  test("versus の推す案が decide の選択肢にだけあると、その題を返す", () => {
    const doc = { kind: "script", title: "t", lead: "l", sections: [{ head: "h", blocks: [vs("段階"), decideOf({ options: ["一括", "段階"], pick: "一括" })] }] };
    const r = parseDoc(doc);
    expect(r.ok).toBe(false);
    const errors = r.ok ? [] : r.errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("段階");
  });

  test("問い2つを2行で描き、選択肢ごとにチェック欄、推す案にだけ「推す」、期限は書いた問いだけ", () => {
    const out = renderHtml(
      docOf(withBlock({ type: "decide", items: [{ q: "方式", options: ["a", "b", "c"], pick: "b", due: "2026-12-18" }, { q: "日", options: ["x", "y"], pick: "x" }] })),
    );
    const table = out.slice(out.indexOf("data-decide"));
    expect(table.match(/<tr /g)).toHaveLength(2);
    expect(table.match(/type="radio"/g)).toHaveLength(5);
    expect(table.match(/data-pick/g)).toHaveLength(2);
    expect(table.match(/class="pickt"/g)).toHaveLength(2);
    expect(table).toContain('<label class="opt" data-pick><input type="radio" name="s1-0-0" value="b">b<span class="pickt">推す</span>');
    expect(table.match(/data-due/g)).toHaveLength(1);
    expect(table).toContain("2026/12/18まで");
  });

  test.each([
    ["2026-12-31", "2026/12/31まで"],
    ["2027-01-05", "2027/1/5まで"],
  ])("期限 %s は年を付けて %s と描く（年をまたぐ期限を読み違えない）", (due, want) => {
    expect(renderHtml(docOf(withBlock(decideOf({ due }))))).toContain(`<td class="due" data-due>${want}</td>`);
  });
});

describe("答えのテキスト（answerText、copyStatus）", () => {
  test.each([
    ["1問に答えた", "題", [{ q: "方式", picked: "a" }], "【題 への回答】\n1. 方式: a"],
    ["2問目だけ未回答", "題", [{ q: "p", picked: "a" }, { q: "q", picked: null }, { q: "r", picked: "c" }], "【題 への回答】\n1. p: a\n2. q: 未回答\n3. r: c"],
  ])("%s", (_, page, answers, want) => {
    expect(answerText(page, answers)).toBe(want);
  });

  test.each([
    [true, 0, "コピーしました。チャットに貼り付けてください。"],
    [true, 1, "コピーしました。未回答が 1 件あります。"],
    [false, 0, "コピーできませんでした。下の欄を選んで写してください。"],
  ])("コピーできた %p、未回答 %p 件", (copied, left, want) => {
    expect(copyStatus(copied, left)).toBe(want);
  });
});

describe("decide の答えの部品", () => {
  const dec = (q: string, options: string[]) => ({ type: "decide", items: [{ q, options, pick: options[0] }] });
  const namesOf = (html: string) => [...html.matchAll(/type="radio" name="([^"]+)"/g)].map((m) => m[1]);

  test("部品が2つでも、ラジオの組の name が重ならず、ボタンが部品ごとに出る", () => {
    const out = renderHtml(docOf({ ...withBlock(dec("方式", ["a", "b"])), sections: [{ head: "見出し", blocks: [dec("方式", ["a", "b"]), dec("方式", ["a", "b"])] }] }));
    const body = out.slice(0, out.indexOf("<script"));
    const sets = body.split("data-decide-block").slice(1).map((h) => new Set(namesOf(h.slice(0, h.indexOf("data-copy")))));
    expect(sets.map((x) => x.size)).toEqual([1, 1]);
    expect(new Set(sets.flatMap((x) => [...x])).size).toBe(2);
    expect(body.match(/data-copy/g)).toHaveLength(2);
    expect(out).not.toContain(" checked");
  });

  test.each([
    ["選択肢の code", { q: "方式", options: ["`x`", "y"] }, 'value="x"'],
    ["選択肢の節の参照", { q: "方式", options: ["[[#other]]", "y"] }, 'value="ほかの節"'],
    ["問いの code", { q: "`方式`", options: ["x", "y"] }, 'data-q="方式"'],
    ["問いのリンク", { q: "[題](https://e.example)を選ぶ", options: ["x", "y"] }, 'data-q="題を選ぶ"'],
    ["属性を閉じる字", { q: "方式", options: ['a"b<c', "y"] }, 'value="a&quot;b&lt;c"'],
  ])("%s は見える字だけを目印に置く", (_, item, want) => {
    const out = renderHtml(
      docOf({
        kind: "script",
        title: "題",
        lead: "結論",
        sections: [
          { head: "見出し", blocks: [{ type: "decide", items: [{ ...item, pick: "y" }] }] },
          { id: "other", head: "ほかの節", blocks: [{ type: "checklist", items: [{ label: "l", text: "t" }] }] },
        ],
      }),
    );
    expect(out).toContain(want);
  });

  test("decide の無い資料には、スクリプトも答えの部品も入らない", () => {
    const out = renderHtml(docOf(withBlock({ type: "qa", items: [{ q: "問い", a: "答え" }] })));
    for (const mark of ["<script", "data-copy", "data-fallback", "data-status-line"]) expect(out).not.toContain(mark);
    expect(renderHtml(docOf(withBlock(dec("方式", ["a", "b"]))))).toContain("<script");
  });

  test("題はスクリプトに埋め込まない。題にスクリプトを閉じる字があっても、タグの並びが変わらない", () => {
    const tags = (title: string) => [...renderHtml(docOf({ ...withBlock(dec("方式", ["a", "b"])), title })).matchAll(/<\/?([a-z]+)/g)].map((m) => m[1]);
    expect(tags("</script><b>x")).toEqual(tags("x"));
  });
});

describe("置いた値（assumed）", () => {
  const legendOf = (block: unknown) => [...renderHtml(docOf(withBlock(block))).matchAll(/data-legend="(\w+)"/g)].map((m) => m[1]);
  const bar1 = { from: "2027-01-05", text: "棒" };
  test.each([
    ["置いた値の無い図", tl([{ label: "行", bars: [bar1] }]), []],
    ["棒だけ", tl([{ label: "行", bars: [{ ...bar1, assumed: true }] }]), ["assumed"]],
    ["節目だけ", tl([{ label: "行", marks: [{ at: "2027-01-05", text: "印", assumed: true }] }]), ["mark", "assumed"]],
    ["bars の1本だけ", { type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 1 }, { label: "b", value: 2, assumed: true }] }, ["assumed"]],
    ["ほかの印と混ぜても決まった順", tl([{ label: "行", ticks: ["2027-01-20"], bars: [{ ...bar1, mine: true, assumed: true }] }], { today: "2027-01-10" }), ["tick", "mine", "assumed", "today"]],
  ])("凡例: %s", (_name, block, expected) => {
    expect(legendOf(block)).toEqual(expected);
  });

  test("versus は片方の案にだけ置いた値があっても、凡例は1つ", () => {
    const block = {
      type: "versus",
      axis: { from: "2027-01-01", to: "2027-01-31" },
      items: [
        { title: "案1", point: "点", rows: [{ label: "行", bars: [bar1] }] },
        { title: "案2", point: "点", rows: [{ label: "行", bars: [{ ...bar1, assumed: true }] }] },
      ],
    };
    expect(renderHtml(docOf(withBlock(block))).match(/data-legend="assumed"/g)).toHaveLength(1);
  });

  test("置いた値の要素にだけ data-assumed が付く", () => {
    const out = renderHtml(
      docOf(
        withBlock(
          tl([
            { label: "行", bars: [bar1, { from: "2027-01-20", text: "置", assumed: true }] },
            { label: "印", marks: [{ at: "2027-01-03", text: "a" }, { at: "2027-01-25", text: "b", assumed: true }] },
          ]),
        ),
      ),
    );
    expect(out.match(/data-assumed/g)).toHaveLength(2);
  });
});

describe("図の札（mark）とカードの欄の問いと答え", () => {
  const html = (block: unknown) => renderHtml(docOf(withBlock(block)));
  test("flow の札は、mark を書いた箱、矢印、枝にだけ付く", () => {
    const out = html(
      flowOf({
        marks: ["論点"],
        nodes: [{ label: "a", mark: "論点", change: "add" }, { label: "b" }, { label: "c" }],
        edges: [{ text: "x" }, { text: "y", mark: "論点" }],
        side: { at: 1, label: "l", edge: "e", mark: "論点" },
      }),
    );
    expect(out.match(/data-mark="論点"/g)).toHaveLength(3);
    expect(out.match(/data-flow-node data-change="add"/g)).toHaveLength(1);
  });

  test("カードの欄の組は、書いた順に、問い（太字）、答えの順で1行ずつ出る。文の欄は今の描き方のまま", () => {
    const out = html({ type: "cards", items: [{ title: "t", fields: { 言われそう: [{ q: "問1", a: "答1" }, { q: "問2", a: "答2" }], 言う: "文" } }] });
    expect(out).toContain('<ul class="cqa" data-qa><li><b>問1</b><span class="arrow">→</span>答1</li><li><b>問2</b><span class="arrow">→</span>答2</li></ul>');
    expect(out).toContain("<dt>言う</dt><dd>文</dd>");
  });

  test("table の番号の列の欄に、節の id と値の id が付き、key の無い表の欄には付かない", () => {
    const doc = docOf({
      kind: "script",
      title: "t",
      lead: "l",
      sections: [
        { head: "a", blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] },
        { head: "b", blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] },
        { head: "c", blocks: [{ type: "table", cols: ["番号", "件"], key: "番号", rows: [["12", "x"], ["12 1", "y"]] }, { type: "table", cols: ["件"], rows: [["z"]] }] },
      ],
    });
    const out = renderHtml(doc);
    expect(out).toContain('<td id="s3-12">12</td>');
    expect(out).toContain('<td id="s3-12-1">12 1</td>');
    expect(out.match(/<td id=/g)).toHaveLength(2);
  });
});

describe("sequence の描画", () => {
  const html = (block: unknown) => renderHtml(docOf(withBlock(block)));
  test("凡例の見本は種類ごとに図の矢印と同じ線と矢じりを使う（応答と非同期を見分けられる）", () => {
    const out = html(seqOf({ messages: (["call", "return", "async"] as const).map((kind, i) => ({ from: i % 2 === 0 ? "a" : "b", to: i % 2 === 0 ? "b" : "a", text: "m", kind })) }));
    const shapeOf = (frag: string) => [...frag.matchAll(/class="(sa [a-z]+)"/g)].map((m) => m[1]);
    const sample = (k: string) => shapeOf(out.slice(out.indexOf(`data-legend="${k}"`)).split("</svg>")[0] ?? "");
    const drawn = (k: string) => shapeOf(out.slice(out.indexOf(`data-kind="${k}"`)).split("</g>")[0] ?? "");
    for (const k of ["call", "return", "async"]) expect(sample(k)).toEqual(drawn(k));
    expect(sample("return")).not.toEqual(sample("async"));
  });

  const block = seqOf({
    actors: ["画面", "API", "決済"],
    marks: ["論点"],
    messages: [
      { from: "画面", to: "API", text: "支払う" },
      { from: "API", to: "決済", text: "請求", kind: "async", mark: "論点" },
      { from: "決済", to: "API", text: "結果", kind: "return" },
    ],
  });
  test("相手ごとに箱1つ、矢印は書いた順に上から下、kind の属性、札は mark を書いた矢印だけ", () => {
    const out = html(block);
    expect(out.match(/data-actor/g)).toHaveLength(3);
    expect([...out.matchAll(/data-kind="(\w+)"/g)].map((m) => m[1])).toEqual(["call", "async", "return"]);
    const ys = [...out.matchAll(/<g data-message data-kind="\w+"><line x1="([\d.]+)" y1="(\d+)" x2="([\d.]+)"/g)].map((m) => ({ x1: Number(m[1]), y: Number(m[2]), x2: Number(m[3]) }));
    expect(ys.map((m) => m.y)).toEqual([...ys.map((m) => m.y)].sort((a, b) => a - b));
    // 向きは from から to。右向き2本、左向き1本
    expect(ys.map((m) => m.x2 > m.x1)).toEqual([true, true, false]);
    expect(out.match(/data-mark="論点"/g)).toHaveLength(1);
  });

  test("生存線は相手ごとに引く（字をよけて切るので、本数は相手の数以上）", () => {
    expect((html(block).match(/class="life"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("状態の図の抜け（stateGaps）", () => {
  const s = (label: string, final = false) => ({ label, final });
  const t = (from: number, to: number) => ({ from, to, event: "e" });
  test.each([
    ["a→b(final)", [s("a"), s("b", true)], [t(0, 1)], { unreachable: [], deadEnds: [], finalWithExit: [] }],
    ["最初から届かない状態", [s("a"), s("b", true), s("c", true)], [t(0, 1)], { unreachable: [2], deadEnds: [], finalWithExit: [] }],
    ["届かない状態からしか入れない状態", [s("a"), s("b", true), s("c"), s("d", true)], [t(0, 1), t(2, 3)], { unreachable: [2, 3], deadEnds: [], finalWithExit: [] }],
    ["final でないのに出る遷移が無い", [s("a"), s("b")], [t(0, 1)], { unreachable: [], deadEnds: [1], finalWithExit: [] }],
    ["final なのに出る遷移がある", [s("a"), s("b", true)], [t(0, 1), t(1, 0)], { unreachable: [], deadEnds: [], finalWithExit: [1] }],
    ["final の自分への遷移", [s("a"), s("b", true)], [t(0, 1), t(1, 1)], { unreachable: [], deadEnds: [], finalWithExit: [1] }],
    ["a→b→a の輪で final が無い", [s("a"), s("b")], [t(0, 1), t(1, 0)], { unreachable: [], deadEnds: [], finalWithExit: [] }],
  ])("%s", (_name, states, transitions, expected) => {
    expect(stateGaps(states, transitions)).toEqual(expected);
  });

  test.each(Array.from({ length: 30 }, (_, i) => [i]))("遷移を1本足しても、届かない状態は増えない（乱数の種 %d）", (seed) => {
    let x = seed + 1;
    const rnd = (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % n;
    };
    const n = 2 + rnd(5);
    const states = Array.from({ length: n }, (_, i) => s(`s${i}`, rnd(2) === 0));
    const transitions = Array.from({ length: rnd(8) }, () => t(rnd(n), rnd(n)));
    const before = new Set(stateGaps(states, transitions).unreachable);
    const after = stateGaps(states, [...transitions, t(rnd(n), rnd(n))]).unreachable;
    for (const i of after) expect(before.has(i)).toBe(true);
  });
});

describe("state の描画", () => {
  const html = (block: unknown) => renderHtml(docOf(withBlock(block)));
  test("状態ごとに箱1つ、最初と終わりに属性、遷移ごとに矢印と出来事の字、札は mark を書いた遷移だけ", () => {
    const out = html(
      stateOf({
        marks: ["論点"],
        states: ["下書き", "提出", { label: "承認", final: true }],
        transitions: [
          { from: "下書き", to: "提出", event: "出す" },
          { from: "提出", to: "下書き", event: "戻す", mark: "論点" },
          { from: "提出", to: "承認", event: "認める" },
        ],
      }),
    );
    expect(out.match(/data-state[ />]/g)).toHaveLength(3);
    expect(out.match(/data-initial/g)).toHaveLength(1);
    expect(out.match(/data-final/g)).toHaveLength(1);
    expect(out.match(/data-transition/g)).toHaveLength(3);
    for (const ev of ["出す", "戻す", "認める"]) expect(out).toContain(`>${ev}</text>`);
    expect(out.match(/data-mark="論点"/g)).toHaveLength(1);
  });
});

describe("やりとりと状態の図の題", () => {
  test.each([
    ["sequence", seqOf({ title: "図の題" })],
    ["state", stateOf({ title: "図の題" })],
  ])("%s の題は、図の上に見える題として出る", (_name, block) => {
    const out = renderHtml(docOf(withBlock(block)));
    expect(out.match(/<figcaption>図の題<\/figcaption>/g)).toHaveLength(1);
    expect(out.indexOf("<figcaption>")).toBeLessThan(out.indexOf("<svg"));
  });
});

describe("行の id の重なり（資料全体）", () => {
  const keyTable = (rows: string[][]) => ({ type: "table", cols: ["番号", "件"], key: "番号", rows });
  const qa = { type: "qa", items: [{ q: "q", a: "a" }] };
  const doc = (sections: unknown[]) => ({ kind: "script", title: "t", lead: "l", sections });
  test.each([
    ["別の節の番号は同じでよい", doc([{ id: "a", head: "h1", blocks: [keyTable([["1", "x"]])] }, { id: "b", head: "h2", blocks: [keyTable([["1", "x"]])] }]), true],
    ["番号の id が節の id と重なる", doc([{ id: "a", head: "h1", blocks: [keyTable([["1", "x"]])] }, { id: "a-1", head: "h2", blocks: [qa] }]), false],
    ["別の節の番号の id どうしが重なる", doc([{ id: "a", head: "h1", blocks: [keyTable([["b-1", "x"]])] }, { id: "a-b", head: "h2", blocks: [keyTable([["1", "x"]])] }]), false],
    ["同じ節の2つの表で番号が重なる", doc([{ id: "a", head: "h1", blocks: [keyTable([["1", "x"]]), keyTable([["1", "y"]])] }]), false],
    ["装飾を外すと重なる番号", doc([{ id: "a", head: "h1", blocks: [keyTable([["`1`", "x"], ["1", "y"]])] }]), false],
  ])("%s", (_name, input, ok) => {
    expect(parseDoc(input).ok).toBe(ok);
  });

  test("番号の欄の装飾は id に残さない", () => {
    const out = renderHtml(docOf({ kind: "script", title: "t", lead: "l", sections: [{ id: "a", head: "h", blocks: [keyTable([["`12`", "x"]])] }] }));
    expect(out).toContain('id="a-12"');
  });
});

describe("装飾のある語と案", () => {
  test.each([
    ["`render.ts` と書いた語は、本文の render.ts と同じ語", [{ word: "`render.ts`", means: "m" }], "render.ts を使う", []],
    ["装飾を外しても本文に無い語は返す", [{ word: "`doc.ts`", means: "m" }], "render.ts", ["`doc.ts`"]],
  ])("unusedTerms: %s", (_name, terms, body, expected) => {
    expect(unusedTerms(terms, body)).toEqual(expected);
  });

  test("versus の題と decide の推す案は、片方だけ装飾があっても同じ案", () => {
    const vs = {
      type: "versus",
      axis: { from: "2027-01-01", to: "2027-01-31" },
      items: ["`段階`", "一括"].map((title, i) => ({ title, point: "点", pick: i === 0, rows: [{ label: "行", ticks: ["2027-01-02"] }] })),
    };
    expect(parseDoc({ kind: "script", title: "t", lead: "l", sections: [{ head: "h", blocks: [vs, decideOf({ options: ["段階", "一括"], pick: "段階" })] }] }).ok).toBe(true);
  });

  test("推す案の食い違いの誤りは、versus のある節と部品の位置を書く", () => {
    const vs = {
      type: "versus",
      axis: { from: "2027-01-01", to: "2027-01-31" },
      items: ["段階", "一括"].map((title, i) => ({ title, point: "点", pick: i === 0, rows: [{ label: "行", ticks: ["2027-01-02"] }] })),
    };
    const errors = errorsOf({ kind: "script", title: "t", lead: "l", sections: [{ head: "比べる", blocks: [vs] }, { head: "決める", blocks: [decideOf({ options: ["段階", "一括"], pick: "一括" })] }] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("sections[0]「比べる」.blocks[0](versus): ");
  });
});

describe("本文の文字（bodyText）の残りの欄", () => {
  const W = "目印語";
  const at = (block: unknown) => bodyText(docOf(withBlock(block)));
  test.each([
    ["decide の問い", () => at(decideOf({ q: W }))],
    ["flow の箱の札", () => at(flowOf({ marks: [W], nodes: [{ label: "a", mark: W }, { label: "b" }] }))],
    ["flow の矢印の字", () => at(flowOf({ edges: [{ text: W }] }))],
    ["flow の枝の名前", () => at(flowOf({ side: { at: 0, label: W, edge: "e" } }))],
    ["flow の枝の矢印の字", () => at(flowOf({ side: { at: 0, label: "l", edge: W } }))],
  ])("含む: %s", (_name, make) => {
    expect(make()).toContain(W);
  });
});

// 欄ごとの上限だけでは、文を欄に分けて並べれば図の無い段落を書けた
describe("節の文の字数の合計", () => {
  const fronts: Record<string, Record<string, unknown>> = {
    pyramid: pyramidFront,
    explanation: { kind: "explanation", audience: "自分", scope: "方式" },
    script: { kind: "script" },
    ledger: { kind: "ledger", asOf: "2027-01-01" },
    list: { kind: "list", audience: "相手", scope: "宿題", asOf: "2027-01-01" },
  };
  const docOfKind = (kind: string, sections: unknown[]) => ({ ...fronts[kind], title: "題", lead: "結論", sections });
  /** 字数がちょうど w（整数）の qa。欄ごとの上限に収まるよう、30字以下に刻んで q と a に配る */
  const qaOfWidth = (w: number, tail = "") => {
    const slots = 2 * Math.ceil(w / 60);
    const sizes = Array.from({ length: slots }, (_, i) => Math.floor(w / slots) + (i < w % slots ? 1 : 0));
    const items = Array.from({ length: slots / 2 }, (_, i) => ({ q: full(sizes[2 * i] ?? 0), a: full(sizes[2 * i + 1] ?? 0) }));
    const last = items[items.length - 1];
    if (last) last.a += tail;
    return { type: "qa", items };
  };
  const sectionOf = (head: string, w: number, tail = "") => ({ head, blocks: [qaOfWidth(w, tail)] });
  const L = LIMIT.sectionProse;

  test.each(["pyramid", "explanation"])("%s: 上限ちょうどは通り、半角1字足すと止まる", (kind) => {
    expect(errorsOf(docOfKind(kind, [sectionOf("一", L)]))).toEqual([]);
    expect(errorsOf(docOfKind(kind, [sectionOf("一", L, "a")]))).toHaveLength(1);
  });

  test("合計は節ごとに見て、資料全体では足さない", () => {
    expect(errorsOf(docOfKind("pyramid", [sectionOf("一", L), sectionOf("二", L)]))).toEqual([]);
  });

  test("誤りは超えた節を指し、合計の字数と上限を書く", () => {
    const errors = errorsOf(docOfKind("pyramid", [sectionOf("一", L), sectionOf("二", L, "a")]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("sections[1]「二」");
    expect(errors[0]).toContain(`${L + 0.5}字`);
    expect(errors[0]).toContain(`上限${L}字`);
  });

  test("節の参照は、参照先の見出しの字で数える", () => {
    // id の字（0.5）で数えれば上限の内、見出しの字（10）で数えると半角1字超える
    const target = { id: "t", head: full(10), blocks: [{ type: "table", cols: ["a", "b"], rows: [["x", "y"]] }] };
    const errors = errorsOf(docOfKind("pyramid", [sectionOf("一", L - 10, "a[[#t]]"), target]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("sections[0]「一」");
  });

  test("文を cards、checklist、qa に分けて60文並べた節は止まる", () => {
    const sentences = Array.from({ length: 20 }, (_, i) => full(14, "い") + String(i % 10));
    const errors = errorsOf(
      docOfKind("pyramid", [
        {
          head: "経緯",
          blocks: [
            { type: "cards", items: [{ title: "経緯", fields: { 本文: sentences } }] },
            { type: "checklist", items: sentences.map((text, i) => ({ label: `段${i}`, text })) },
            { type: "qa", items: sentences.map((a) => ({ q: "なぜか", a })) },
          ],
        },
      ]),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("sections[0]「経緯」");
  });

  test("部品ごとには上限の内でも、cards、checklist、qa を足して超えれば止まる", () => {
    const w = 80;
    expect(w < L && 3 * w > L).toBe(true);
    const pairs = qaOfWidth(w).items;
    const errors = errorsOf(
      docOfKind("pyramid", [
        {
          head: "経緯",
          blocks: [
            { type: "cards", items: [{ title: full(1), fields: { 本: pairs.flatMap((p) => [p.q, p.a]).map((s, i) => (i === 0 ? s.slice(2) : s)) } }] },
            { type: "checklist", items: pairs.map((p) => ({ label: p.q, text: p.a })) },
            qaOfWidth(w),
          ],
        },
      ]),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`${3 * w}字`);
  });

  test.each(["script", "ledger", "list"])("%s には上限を当てない", (kind) => {
    expect(errorsOf(docOfKind(kind, [sectionOf("一", L, "a")]))).toEqual([]);
  });

  const widthOf = (blocks: unknown[]) => {
    const doc = docOf({ kind: "script", title: "題", lead: "結論", sections: [{ head: "見出し", blocks }] });
    const s = doc.sections[0];
    if (!s) throw new Error("節が無い");
    return proseWidth(s, headsOf(doc.sections));
  };
  const card = (title: string, fields: Record<string, unknown>, marks?: string[]) => ({ type: "cards", ...(marks ? { marks } : {}), items: [{ title, fields }] });
  test.each([
    ["カードの題", [card("あああ", { a: "b" })], 4],
    ["欄の名前", [card("t", { あああ: "b" })], 4],
    ["欄の値の文", [card("t", { a: "あああ" })], 4],
    ["欄の値の配列", [card("t", { a: ["あああ", "b"] })], 4.5],
    ["印の付いた文", [card("t", { a: [{ text: "あああ", mark: "印" }] }, ["印"])], 4],
    ["欄の問いと答え", [card("t", { a: [{ q: "あああ", a: "b" }] })], 4.5],
    ["checklist の label", [{ type: "checklist", items: [{ label: "あああ", text: "b" }] }], 3.5],
    ["checklist の text", [{ type: "checklist", items: [{ label: "b", text: "あああ" }] }], 3.5],
    ["qa の q", [{ type: "qa", items: [{ q: "あああ", a: "b" }] }], 3.5],
    ["qa の a", [{ type: "qa", items: [{ q: "b", a: "あああ" }] }], 3.5],
    ["装飾とリンクの先は数えない", [{ type: "qa", items: [{ q: "q", a: "`ab` [あ](https://x.example/long)" }] }], 3],
    [
      "表、図、decide は数えない",
      [
        { type: "table", cols: ["列"], rows: [["あああ"]] },
        tl([{ label: "あああ", ticks: ["2027-01-02"] }]),
        { type: "versus", axis: { from: "2027-01-01", to: "2027-01-31" }, items: ["案1", "案2"].map((title) => ({ title, point: "あああ", rows: [{ label: "行", ticks: ["2027-01-02"] }] })) },
        { type: "bars", title: "あああ", unit: "件", items: [{ label: "あああ", value: 1 }] },
        flowOf(),
        seqOf(),
        stateOf(),
        decideOf({ q: "あああ" }),
      ],
      0,
    ],
  ])("proseWidth: %s", (_name, blocks, want) => {
    expect(widthOf(blocks)).toBe(want);
  });
});

// 1列の表は、文を縦に並べるだけで、節の文の字数の上限を避けられる
describe("図で組む型の表の列", () => {
  const tableDoc = (front: Record<string, unknown>, cols: string[]) => ({
    ...front,
    title: "題",
    lead: "結論",
    sections: [{ head: "見出し", blocks: [{ type: "table", cols, rows: [cols.map(() => "x")] }] }],
  });
  test.each([
    ["pyramid の1列", pyramidFront, ["a"], false],
    ["explanation の1列", { kind: "explanation", audience: "自分", scope: "方式" }, ["a"], false],
    ["pyramid の2列", pyramidFront, ["a", "b"], true],
    ["script の1列", { kind: "script" }, ["a"], true],
    ["ledger の1列", { kind: "ledger", asOf: "2027-01-01" }, ["a"], true],
    ["list の1列", { kind: "list", audience: "相手", scope: "宿題", asOf: "2027-01-01" }, ["a"], true],
  ])("%s", (_name, front, cols, ok) => {
    const errors = errorsOf(tableDoc(front, cols));
    expect(errors).toEqual(ok ? [] : [expect.stringContaining(".blocks[0](table).cols")]);
  });
});

describe("コードの囲み（codeblock）", () => {
  const code = (extra: Record<string, unknown>) => ({ type: "codeblock", ...extra });
  const htmlOf = (extra: Record<string, unknown>) => renderHtml(docOf(withBlock(code(extra))));
  /** 描いた囲みの <code> の中身 */
  const inner = (extra: Record<string, unknown>) => /<pre tabindex="0"><code>([\s\S]*?)<\/code><\/pre>/.exec(htmlOf(extra))?.[1];

  test.each([
    ["タグはエスケープ", "<script>alert(1)</script>", "&lt;script&gt;alert(1)&lt;/script&gt;"],
    ["& と引用符はエスケープ", `a && echo "x" 'y'`, "a &amp;&amp; echo &quot;x&quot; &#39;y&#39;"],
    ["` は装飾にせず文字のまま", "echo `date`", "echo `date`"],
    ["リンクの記法は文字のまま", "[題](https://e.example)", "[題](https://e.example)"],
    ["節の参照の記法は文字のまま", "[[#nope]]", "[[#nope]]"],
    ["閉じていない ` も通る", "a`b", "a`b"],
    ["改行と字下げを保つ", "{\n  \"a\": 1\n}", "{\n  &quot;a&quot;: 1\n}"],
    ["末尾の改行は外す", "ls\n\n", "ls"],
  ])("%s", (_name, text, expected) => {
    expect(inner({ text })).toBe(expected);
  });

  test.each([
    ["空", "", "空"],
    ["空白と改行だけ", "  \n\t\n", "空"],
    ["text が無い", undefined, "必須の欄が無い"],
    ["text が数", 3, "文字列でない"],
  ])("text が%s なら止まる", (_name, text, msg) => {
    const errors = errorsOf(withBlock(code({ text })));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(msg);
  });

  const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join("\n");
  test.each([
    [`${CODE_LINES_MAX}行`, lines(CODE_LINES_MAX), true],
    [`${CODE_LINES_MAX + 1}行`, lines(CODE_LINES_MAX + 1), false],
    [`${CODE_LINES_MAX}行と末尾の改行`, `${lines(CODE_LINES_MAX)}\n`, true],
    ["全角で上限ちょうどの行", full(LIMIT.codeLine), true],
    ["半角で上限ちょうどの行", "x".repeat(LIMIT.codeLine * 2), true],
    ["半角で上限を1字超える行", "x".repeat(LIMIT.codeLine * 2 + 1), false],
    ["2行目だけが上限を超える", `a\n${full(LIMIT.codeLine)}あ`, false],
  ])("%s", (_name, text, ok) => {
    expect(errorsOf(withBlock(code({ text })))).toHaveLength(ok ? 0 : 1);
  });

  test.each([
    ["lang があれば札を出す", { text: "x", lang: "bash" }, '<span class="lang">bash</span>'],
    ["lang が無ければ札を出さない", { text: "x" }, null],
  ])("%s", (_name, extra, expected) => {
    const out = htmlOf(extra);
    if (expected === null) expect(out).not.toContain('class="lang"');
    else expect(out).toContain(expected);
  });

  test("知らない欄は止まる", () => {
    expect(errorsOf(withBlock(code({ text: "x", title: "t" })))[0]).toContain("知らない欄「title」");
  });

  test.each([
    // 段落の字数の上限（sectionProse）は文の部品だけを数え、コードの囲みは数えない
    ["図で組む型の節に上限まで書いても、節の文の字数に数えない", { ...withBlock(code({ text: Array.from({ length: CODE_LINES_MAX }, () => full(LIMIT.codeLine)).join("\n") })), ...pyramidFront }],
    // 言葉の表の語がコードの中にだけ出ても、本文に出たとみなす
    ["言葉の表の語がコードの中にだけ出る", { ...withBlock(code({ text: "jj git push --allow-new" })), ...pyramidFront, terms: [{ word: "--allow-new", means: "新しい bookmark を送る" }] }],
  ])("%s", (_name, input) => {
    expect(errorsOf(input)).toEqual([]);
  });

  test("bodyText はコードを ` ごと書いたとおりに含む", () => {
    expect(bodyText(docOf(withBlock(code({ text: "echo `date`" }))))).toContain("echo `date`");
  });
});
