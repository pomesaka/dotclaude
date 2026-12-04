import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Doc, LIMIT, parseDoc, SHORTEN_HINT, textWidth } from "./doc";
import { renderHtml } from "./render";

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "render", name), "utf-8"));

/** 部品を1つだけ持つ最小の資料 */
const withBlock = (block: unknown, extra: Record<string, unknown> = {}) => ({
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
    ["meta の値", LIMIT.cell, (s) => ({ ...withBlock({ type: "qa", items: [{ q: "q", a: "a" }] }), meta: { 読み手: s } })],
    ["head", LIMIT.head, (s) => ({ title: "題", lead: "結", sections: [{ head: s, blocks: [{ type: "qa", items: [{ q: "q", a: "a" }] }] }] })],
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
    ["title が無い", { lead: "結", sections: [sec({})] }, false],
    ["lead が無い", { title: "題", sections: [sec({})] }, false],
    ["sections が無い", { title: "題", lead: "結" }, false],
    ["sections が空", { title: "題", lead: "結", sections: [] }, false],
    ["head が無い", { title: "題", lead: "結", sections: [{ blocks: [qa] }] }, false],
    ["blocks が空", { title: "題", lead: "結", sections: [sec({ blocks: [] })] }, false],
    ["id が a-1", { title: "題", lead: "結", sections: [sec({ id: "a-1" })] }, true],
    ["id が大文字", { title: "題", lead: "結", sections: [sec({ id: "A" })] }, false],
    ["id に下線", { title: "題", lead: "結", sections: [sec({ id: "a_1" })] }, false],
    ["id の重複", { title: "題", lead: "結", sections: [sec({ id: "a" }), sec({ id: "a" })] }, false],
    ["id が無い", { title: "題", lead: "結", sections: [sec({}), sec({})] }, true],
    ["自動の id と書いた id の重複", { title: "題", lead: "結", sections: [sec({ id: "s2" }), sec({})] }, false],
    ["知らない欄", { title: "題", lead: "結", sections: [sec({ body: "段落" })] }, false],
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
          case "timeline":
          case "versus":
          case "bars":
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
    ["meta のラベル", "<b>読み手</b>自分。会議の前に読む"],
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

  test("bars の棒は最大の値を全幅にして値に比例する", () => {
    const out = renderHtml(docOf(withBlock({ type: "bars", title: "t", unit: "件", items: [{ label: "a", value: 10 }, { label: "b", value: 5 }, { label: "c", value: 0 }] })));
    expect([...out.matchAll(/data-ratio="([\d.]+)"/g)].map((m) => Number(m[1]))).toEqual([1, 0.5]);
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
