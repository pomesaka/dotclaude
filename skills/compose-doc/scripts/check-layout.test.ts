import { describe, expect, test } from "bun:test";
import { mergeReports, narrowFinding, OPENED_NOTE, parsePageWidth, UNREADABLE_NOTE, type View, type ViewFindings } from "./check-layout";
import type { Finding } from "./inpage";

// 「幅が狭い」を出すかを、画面の幅、いちばん広い文や図の幅、幅の印の値（meta の content。null は印なし）で決める
const cases: [string, { viewport: number; widest: number; declared: string | null }, "出す" | "出さない" | "読めないと出す"][] = [
  ["印なし", { viewport: 1920, widest: 960, declared: null }, "出す"],
  ["印の幅を超える画面で、印の幅の7割に届く", { viewport: 1920, widest: 1008, declared: "1440" }, "出さない"],
  ["印の幅を超える画面で、印の幅の7割に1px届かない", { viewport: 1920, widest: 1007, declared: "1440" }, "出す"],
  ["印の幅を1px超える画面", { viewport: 1920, widest: 1344, declared: "1919" }, "出さない"],
  ["印の幅と同じ画面", { viewport: 1920, widest: 960, declared: "1920" }, "出す"],
  ["前後に空白のある印", { viewport: 1920, widest: 1008, declared: " 1440 " }, "出さない"],
  ["数でない印", { viewport: 1920, widest: 960, declared: "広め" }, "読めないと出す"],
  ["0 の印", { viewport: 1920, widest: 960, declared: "0" }, "読めないと出す"],
  ["単位の付いた印", { viewport: 1920, widest: 960, declared: "1440px" }, "読めないと出す"],
  ["小数の印", { viewport: 1920, widest: 960, declared: "1440.5" }, "読めないと出す"],
  ["負の印", { viewport: 1920, widest: 960, declared: "-1440" }, "読めないと出す"],
  ["空の印", { viewport: 1920, widest: 960, declared: "" }, "読めないと出す"],
  ["狭くなければ、読めない印でも出さない", { viewport: 1920, widest: 1600, declared: "広め" }, "出さない"],
  ["7割に1px届かない", { viewport: 1920, widest: 1343, declared: null }, "出す"],
  ["ちょうど7割", { viewport: 1920, widest: 1344, declared: null }, "出さない"],
  ["1440の画面は見ない", { viewport: 1440, widest: 400, declared: null }, "出さない"],
  ["1440の画面は、読めない印でも見ない", { viewport: 1440, widest: 400, declared: "広め" }, "出さない"],
];

test.each(cases)("%s", (_, { viewport, widest, declared }, expected) => {
  const finding = narrowFinding({ viewport, widest, declared: parsePageWidth(declared) });
  const got = finding === null ? "出さない" : finding.detail.includes(UNREADABLE_NOTE) ? "読めないと出す" : "出す";
  expect(got).toBe(expected);
});

// view ごとの指摘を寄せる。開いたときだけ出た指摘に注記を付け、1つの view でも閉じたまま出れば付けない
describe("view をまたいだ指摘の寄せ方", () => {
  const a: View = { width: 1440, scheme: "light" };
  const b: View = { width: 1920, scheme: "light" };
  const f: Finding = { check: "小さい文字", where: "p.note", text: "注", detail: "文字が10px" };
  const at = (view: View, ...opened: boolean[]): ViewFindings => ({ view, findings: opened.map((o) => ({ finding: f, opened: o })) });
  test.each([
    ["どの view でも開いたときだけ", [at(a, true), at(b, true)], true],
    ["1つ目は開いたときだけ、2つ目は閉じたまま", [at(a, true), at(b, false)], false],
    ["1つ目は閉じたまま、2つ目は開いたときだけ", [at(a, false), at(b, true)], false],
    ["どの view でも閉じたまま", [at(a, false), at(b, false)], false],
  ])("%s", (_name, perView, noted) => {
    const reports = mergeReports(perView);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.views).toEqual([a, b]);
    expect(reports[0]?.finding.detail.includes(OPENED_NOTE)).toBe(noted);
  });
});
