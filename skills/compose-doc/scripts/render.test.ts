import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Doc, LIMIT, parseDoc, SHORTEN_HINT, textWidth } from "./doc";
import { renderHtml } from "./render";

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
            return { ...b, items: b.items.map((c) => ({ title: s, fields: c.fields.map((f) => ({ label: s, value: { ...f.value, items: f.value.items.map((i) => ({ ...i, text: s })) } })) })) };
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
