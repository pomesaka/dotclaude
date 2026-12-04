import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, chromium } from "playwright-core";
import { checkLoadedPage, checkPage, OPENED_NOTE } from "./check-layout";
import type { Check } from "./inpage";

// 見本は、検査ごとに問題を1つだけ入れたページ。検査が落ちることと、ほかの検査が誤って当たらないことを、
// 当たった検査の集まりが期待と一致するかで確かめる。clean.html はどの検査にも当たらない
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
afterAll(async () => {
  await browser.close();
});

const cases: [string, Check[]][] = [
  ["clean.html", []],
  ["cards.html", ["折り返し"]], // 文の多いカードを minmax(240px) で横に4列並べた
  ["details.html", ["横に並んだdetails"]],
  ["table3.html", ["折り返し"]], // 項目、聞くこと、決まることの3列の表
  ["svg-band.html", ["はみ出し"]], // 帯の四角に文字が入りきらない
  ["svg-line.html", ["重なり"]], // 注記が線に乗る
  ["svg-box.html", ["重なり"]], // 注記がほかの箱の枠線に乗る
  ["svg-text.html", ["重なり"]], // 文字どうし
  ["svg-edge.html", ["はみ出し"]], // viewBox の外
  ["small.html", ["小さい文字"]],
  ["contrast.html", ["コントラスト"]], // 暗いテーマで背景だけ変えた
  ["hscroll.html", ["はみ出し"]],
  ["clip.html", ["はみ出し"]],
  ["tall.html", ["はみ出し"]],
  ["narrow.html", ["幅が狭い"]], // clean.html の本文を max-width: 960px で囲んだ
  ["details-closed.html", ["小さい文字"]], // 閉じた details の中だけに 10px の注
  ["details-name.html", ["小さい文字", "はみ出し"]], // name で排他にした3つ。閉じた真ん中に 10px の注、閉じた最後に広い中身
  ["details-closed-wide.html", ["はみ出し"]], // 閉じた details の中に、開いて組むと本文より広い中身
  ["details-nested.html", ["小さい文字"]], // 閉じた details の中の、閉じた details に 10px の注
  // 中身の長さが違う閉じた details を3つ横に並べた。全部開いて測っても、ほかの検査が増えない
  ["details-row-closed.html", ["横に並んだdetails"]],
  ["svg-shrunk.html", ["小さい文字"]], // viewBox 3000 の図を本文の幅に縮め、14px の字が表示で 11px 未満
  ["svg-shrunk-ok.html", []], // viewBox 1800 の図を縮めても、20px の字が表示で 11px 以上
  ["svg-shrunk-11.html", []], // 幅 1000px の図に viewBox 2000。22px の字が表示でちょうど 11px
  ["svg-shrunk-10.html", ["小さい文字"]], // 同じ図で 21px の字が表示で 10.5px
  ["svg-enlarged.html", []], // viewBox 300 の図を本文の幅に広げ、8px の字が表示で 11px 以上
  ["page-width.html", []], // narrow.html（本文 960px）に、幅 1200 の印を足した。1920 は印の幅を超え、960 は 1200 の7割に届く
  ["page-width-loose.html", ["幅が狭い"]], // 同じ本文に幅 1440 の印。960 は 1440 の7割に届かない
  ["page-width-full.html", ["幅が狭い"]], // 印の幅が 1920 で、1920 の画面は超えない
  ["page-width-bad.html", ["幅が狭い"]], // 印の値が数でない
];

test.each(cases)(
  "%s",
  async (name, expected) => {
    const reports = await checkPage(browser, join(import.meta.dir, "fixtures", name));
    const checks = [...new Set(reports.map((r) => r.finding.check))].sort();
    expect(checks).toEqual([...expected].sort());
  },
  30_000,
);

// 開いたときだけ出た指摘には注記が付き、もとから見えている所の指摘には付かない
const notes: [string, boolean][] = [
  ["details-closed.html", true],
  ["details-open-small.html", false],
  // 1440 では開いたときだけ、1920 では閉じたままでも見える。1つの画面で閉じたまま見えれば注記を付けない
  ["details-shown-wide.html", false],
  ["small.html", false],
];

test.each(notes)(
  "%s の小さい文字に、開いたときの注記が付くか: %p",
  async (name, noted) => {
    const reports = await checkPage(browser, join(import.meta.dir, "fixtures", name));
    const small = reports.filter((r) => r.finding.check === "小さい文字");
    expect(small.length).toBe(1);
    expect(small.every((r) => r.finding.detail.includes(OPENED_NOTE))).toBe(noted);
  },
  30_000,
);

test(
  "検査の後、details の開閉が検査の前と同じに戻る",
  async () => {
    const page = await browser.newPage();
    try {
      await page.goto(pathToFileURL(join(import.meta.dir, "fixtures", "details-mixed.html")).href);
      const state = () =>
        page.$$eval("details", (ds) => ds.map((d) => `${d.open}:${d.getAttribute("name") ?? ""}:${d.attributes.length}`));
      const before = await state();
      await checkLoadedPage(page);
      expect(await state()).toEqual(before);
    } finally {
      await page.close();
    }
  },
  30_000,
);
