import { describe, expect, test } from "bun:test";
import { parseDoc } from "../compose-doc/scripts/doc";
import { LIMIT } from "../compose-doc/scripts/doc";
import { type Field, type IssueList, main, meetingTable, parseIssues, type Status, STATUSES, toJson } from "./issues";

/** 状態ごとの、要る欄がそろった最小の論点の欄 */
const COMPLETE: Record<Status, [Field, string][]> = {
  案あり: [["選択肢", "一括 / 段階"], ["推す案", "段階"], ["根拠", "戻せる"], ["崩す確認", "停止日 → 動かせる"], ["次の一手", "出す"]],
  調べれば案が出せる: [["次の一手", "調べる"]],
  情報待ち: [["聞くこと", "担当に持ち主を聞く"], ["次の一手", "聞く"]],
  判断待ち: [["選択肢", "一括 / 段階"], ["推す案", "段階"], ["根拠", "戻せる"], ["しきい値", "停止日が動かないなら一括"], ["崩す確認", "停止日 → 動かせる"], ["次の一手", "承認をもらう"]],
  決まった: [["推す案", "段階"], ["根拠", "定例で合意"]],
};
const COMMON: [Field, string][] = [["重要度", "高"], ["決める人", "相手の部長"], ["期限", "2026-12-15"]];

/** 論点1件の Markdown。extra で欄を足し、omit で欄を抜く */
const issue = (id: string, status: Status, opts: { extra?: [string, string][]; omit?: string[]; title?: string } = {}) => {
  const fields: [string, string][] = [["状態", status], ...COMMON, ...COMPLETE[status], ...(opts.extra ?? [])];
  return [`## ${id} ${opts.title ?? "問いの題"}`, ...fields.filter(([k]) => !opts.omit?.includes(k)).map(([k, v]) => `- ${k}: ${v}`), ""].join("\n");
};
const doc = (...issues: string[]) => ["# 論点の一覧", "", "時点: 2026-12-04", "", ...issues].join("\n");
const errorsOf = (md: string) => {
  const r = parseIssues(md);
  return r.ok ? [] : r.errors;
};
const listOf = (md: string): IssueList => {
  const r = parseIssues(md);
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r.list;
};
const ids = (md: string) => listOf(md).issues.map((x) => x.id);

describe("正しい一覧を読める", () => {
  test("根1件の最小形", () => {
    expect(errorsOf(doc(issue("A1", "調べれば案が出せる")))).toEqual([]);
  });
  test("冒頭の見出し、時点、空行があっても誤り0件。時点を読む", () => {
    expect(listOf(doc(issue("A1", "調べれば案が出せる"))).asOf).toBe("2026-12-04");
  });
  test("会議を2回書いた論点は、2件とも読む", () => {
    const list = listOf(doc(issue("A1", "判断待ち", { extra: [["会議", "2026-12-08 決める"], ["会議", "2026-12-15 この方針で合意する"]] })));
    expect(list.issues[0]?.meetings).toEqual([
      { date: "2026-12-08", goal: "決める" },
      { date: "2026-12-15", goal: "この方針で合意する" },
    ]);
  });
});

// 論点の見出しは5行目、欄は6行目から（doc の冒頭が4行）
describe("check の誤り", () => {
  const base = (extra: [string, string][], status: Status = "判断待ち", omit: string[] = []) => doc(issue("A1", status, { extra, omit }));
  test.each([
    ["知らない欄", base([["担当", "x"]]), [16]],
    ["地の文の段落", `${base([])}長い説明を書いた段落\n`, [16]],
    ["最初の論点より前の欄", `- 状態: 案あり\n${doc(issue("A1", "判断待ち"))}`, [1]],
    ["小見出し", `${base([])}### 小見出し\n`, [16]],
    ["状態が決まりの外", doc(issue("A1", "判断待ち").replace("状態: 判断待ち", "状態: 保留")), [6]],
    ["重要度が決まりの外", base([], "判断待ち").replace("重要度: 高", "重要度: 最高"), [7]],
    ["期限が実在しない日", base([]).replace("2026-12-15", "2026-02-29"), [9]],
    ["期限が13月", base([]).replace("2026-12-15", "2026-13-01"), [9]],
    ["期限の日が1桁", base([]).replace("2026-12-15", "2026-12-4"), [9]],
    ["期限がスラッシュ区切り", base([]).replace("2026-12-15", "2026/12/04"), [9]],
    ["会議の日付が実在しない", base([["会議", "2026-02-30 決める"]]), [16]],
    ["推す案が選択肢に無い", base([]).replace("推す案: 段階", "推す案: 段"), [11]],
    ["選択肢の区切りに空白が無い", base([]).replace("一括 / 段階", "一括/段階"), [11]],
    ["今日のゴールが決まりの外", base([["会議", "2026-12-08 決定する"]]), [16]],
    ["今日のゴールが無い", base([["会議", "2026-12-08"]]), [16]],
    ["同じ日の会議を2回", base([["会議", "2026-12-08 決める"], ["会議", "2026-12-08 候補を出す"]]), [17]],
    ["同じ欄を2回", base([["状態", "判断待ち"]]), [16]],
    ["値が空", base([["根拠", ""]]).replace("- 根拠: \n", "- 根拠:\n"), [16]],
    ["値が空白だけ", base([["しきい値", " "]]), [16]],
  ])("%s", (_name, md, lines) => {
    const errors = errorsOf(md);
    expect(errors.map((e) => Number(e.slice(0, e.indexOf(":"))))).toEqual(lines);
  });

  test.each([
    ["期限が閏日", base([]).replace("2026-12-15", "2028-02-29")],
    ["推す案が選択肢にある", base([])],
    ...["決める", "この方針で合意する", "候補を出す", "決める人と期限を決める"].map((g): [string, string] => [`今日のゴール「${g}」`, base([["会議", `2026-12-08 ${g}`]])]),
  ])("%s は通る", (_name, md) => {
    expect(errorsOf(md)).toEqual([]);
  });
});

describe("上と id", () => {
  test.each([
    ["無い id", doc(issue("A1", "決まった", { extra: [["上", "Z9"]] })), 1],
    ["自分自身", doc(issue("A1", "決まった", { extra: [["上", "A1"]] })), 1],
    ["A1 → A2 → A1", doc(issue("A1", "決まった", { extra: [["上", "A2"]] }), issue("A2", "決まった", { extra: [["上", "A1"]] })), 1],
    ["id の重複", doc(issue("A1", "決まった"), issue("A1", "決まった")), 1],
    ["孫まである正しい木", doc(issue("A1", "決まった"), issue("A2", "決まった", { extra: [["上", "A1"]] }), issue("A3", "決まった", { extra: [["上", "A2"]] })), 0],
  ])("%s", (_name, md, count) => {
    expect(errorsOf(md)).toHaveLength(count);
  });

  test("循環の誤りは、輪に入る論点の「上」の行に出す", () => {
    const md = doc(issue("A1", "決まった", { extra: [["上", "A2"]] }), issue("A2", "決まった", { extra: [["上", "A1"]] }));
    const line = md.split("\n").indexOf("- 上: A2") + 1;
    expect(errorsOf(md)[0]).toStartWith(`${line}: `);
  });
});

describe("状態ごとに要る欄", () => {
  test.each(STATUSES.map((s) => [s]))("%s の最小で完全な形は通る", (status) => {
    expect(errorsOf(doc(issue("A1", status)))).toEqual([]);
  });
  const cases: [Status, string][] = [
    ...(["状態", "重要度", "決める人", "期限"] as const).map((f): [Status, string] => ["案あり", f]),
    ...COMPLETE.判断待ち.map(([f]): [Status, string] => ["判断待ち", f]),
    ...COMPLETE.案あり.map(([f]): [Status, string] => ["案あり", f]),
    ...COMPLETE.決まった.map(([f]): [Status, string] => ["決まった", f]),
    ...COMPLETE.情報待ち.map(([f]): [Status, string] => ["情報待ち", f]),
    ...COMPLETE.調べれば案が出せる.map(([f]): [Status, string] => ["調べれば案が出せる", f]),
  ];
  test.each(cases)("%s で %s を抜くと、見出しの行に誤りが出る", (status, field) => {
    const errors = errorsOf(doc(issue("A1", status, { omit: [field] })));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("5: ");
    expect(errors[0]).toContain(field);
  });
  test("決まったに次の一手が無くても通る", () => {
    expect(COMPLETE.決まった.some(([f]) => f === "次の一手")).toBe(false);
    expect(errorsOf(doc(issue("A1", "決まった")))).toEqual([]);
  });
});

test("誤りを全部集め、行番号で始める", () => {
  const md = doc(issue("A1", "決まった").replace("重要度: 高", "重要度: 最高"), issue("A2", "決まった").replace("期限: 2026-12-15", "期限: 2026-12-32"));
  const errors = errorsOf(md);
  expect(errors).toHaveLength(2);
  expect(errors[0]).toStartWith("7: ");
  expect(errors[1]).toStartWith(`${md.split("\n").indexOf("- 期限: 2026-12-32") + 1}: `);
});

describe("木の順", () => {
  test("根をファイルの順に、子を親の直後に並べる。子が親より前に書かれていても", () => {
    const md = doc(
      issue("C1", "決まった", { extra: [["上", "R2"]] }),
      issue("R1", "決まった"),
      issue("R2", "決まった"),
      issue("C2", "決まった", { extra: [["上", "R1"]] }),
      issue("G1", "決まった", { extra: [["上", "C2"]] }),
      issue("C3", "決まった", { extra: [["上", "R1"]] }),
    );
    expect(ids(md)).toEqual(["R1", "C2", "G1", "C3", "R2", "C1"]);
  });

  // 乱数の森で、木の順の3つの決まりを確かめる
  const rand = (seed: number) => {
    let x = seed;
    return (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % n;
    };
  };
  test.each(Array.from({ length: 20 }, (_, i) => [i + 1]))("乱数の森 %d", (seed) => {
    const r = rand(seed);
    const n = 2 + r(10);
    // 親は自分より小さい番号に限るので、循環しない
    const parents = Array.from({ length: n }, (_, i) => (i === 0 || r(3) === 0 ? undefined : `N${r(i)}`));
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = r(i + 1);
      [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
    }
    const written = order.map((i) => `N${i}`);
    const md = doc(...order.map((i) => issue(`N${i}`, "決まった", { extra: parents[i] ? [["上", parents[i] ?? ""]] : [] })));
    const out = ids(md);
    expect([...out].sort()).toEqual([...written].sort());
    out.forEach((id, k) => {
      const p = parents[Number(id.slice(1))];
      if (p) expect(out.indexOf(p)).toBeLessThan(k);
    });
    const siblings = new Map<string, string[]>();
    for (const id of out) {
      const key = parents[Number(id.slice(1))] ?? "";
      siblings.set(key, [...(siblings.get(key) ?? []), id]);
    }
    for (const sibs of siblings.values()) {
      expect(sibs).toEqual([...sibs].sort((a, b) => written.indexOf(a) - written.indexOf(b)));
    }
  });
});

test("状態ごとの件数は、0件の状態も含めて5つ", () => {
  const json = toJson(listOf(doc(issue("A1", "決まった"), issue("A2", "決まった"), issue("A3", "情報待ち"), issue("A4", "案あり"))));
  expect(json.counts).toEqual({ 案あり: 1, 調べれば案が出せる: 0, 情報待ち: 1, 判断待ち: 0, 決まった: 2 });
});

test("json は親、子、深さを持つ", () => {
  const json = toJson(listOf(doc(issue("A1", "決まった"), issue("A2", "決まった", { extra: [["上", "A1"]] }))));
  expect(json.issues.map((x) => [x.id, x.parent, x.children, x.depth])).toEqual([
    ["A1", null, ["A2"], 0],
    ["A2", "A1", [], 1],
  ]);
});

describe("会議の表", () => {
  const md = doc(
    issue("C1", "情報待ち", { extra: [["上", "R1"], ["会議", "2026-12-08 決める人と期限を決める"]], title: "環境の持ち主" }),
    issue("R1", "判断待ち", { extra: [["会議", "2026-12-01 候補を出す"], ["会議", "2026-12-08 決める"]], title: "どう移るか" }),
    issue("R2", "決まった", { extra: [["会議", "2026-12-01 決める"]], title: "費用" }),
  );
  const table = meetingTable(listOf(md), "2026-12-08");

  test("その日付の会議の行がある論点だけを、木の順で、その日のゴールで並べる", () => {
    expect(table).toEqual({
      type: "table",
      cols: ["論点", "推す案", "今日のゴール"],
      rows: [
        ["どう移るか", "段階", "決める"],
        ["環境の持ち主", "", "決める人と期限を決める"],
      ],
    });
  });

  test("compose-doc の資料の table としてそのまま読める", () => {
    expect(parseDoc({ kind: "script", title: "題", lead: "結論", sections: [{ head: "論点", blocks: [table] }] }).ok).toBe(true);
  });
});

// ファイルを読む前に止まる引数の誤りだけをここで見る。ファイルを読むものは統合テストにある
describe("CLI の引数", () => {
  const quiet = { out: () => {}, err: () => {} };
  test.each([
    ["引数なし", []],
    ["知らないサブコマンド", ["show", "x.md"]],
    ["meeting に日付なし", ["meeting", "x.md"]],
    ["meeting の日付の形が違う", ["meeting", "x.md", "2026-12-8"]],
    ["meeting の日付が実在しない", ["meeting", "x.md", "2026-02-30"]],
    ["check に余分な引数", ["check", "x.md", "y"]],
  ])("%s は2", (_name, argv) => {
    expect(main(argv, quiet)).toBe(2);
  });
});

test("時点の行が無いと、1行目に誤りを出す", () => {
  const errors = errorsOf(["# 論点の一覧", "", issue("A1", "決まった")].join("\n"));
  expect(errors).toHaveLength(1);
  expect(errors[0]).toStartWith("1: ");
  expect(errors[0]).toContain("時点");
});

describe("子を持つ論点", () => {
  test.each(STATUSES.map((st) => [st]))("%s の枝は、状態ごとに要る欄が無くても通る", (status) => {
    const branch = issue("P1", status, { omit: COMPLETE[status].map(([f]) => f) });
    expect(errorsOf(doc(branch, issue("C1", "決まった", { extra: [["上", "P1"]] })))).toEqual([]);
  });
  test("枝でも、どの状態でも要る欄が無ければ止まる", () => {
    const branch = issue("P1", "判断待ち", { omit: [...COMPLETE.判断待ち.map(([f]) => f), "期限"] });
    const errors = errorsOf(doc(branch, issue("C1", "決まった", { extra: [["上", "P1"]] })));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("期限");
  });
  test("子を持たない論点には、状態ごとに要る欄を求める", () => {
    expect(errorsOf(doc(issue("P1", "判断待ち", { omit: ["しきい値"] }), issue("C1", "決まった")))).toHaveLength(1);
  });
});

describe("題の字数は、会議の論点の表の欄の上限まで", () => {
  test.each([
    ["上限ちょうど", "あ".repeat(LIMIT.cell), 0],
    ["半角1字超える", `${"あ".repeat(LIMIT.cell)}a`, 1],
    ["半角は0.5で数える", "a".repeat(LIMIT.cell * 2), 0],
  ])("%s", (_name, title, count) => {
    expect(errorsOf(doc(issue("A1", "決まった", { title })))).toHaveLength(count);
  });
});
