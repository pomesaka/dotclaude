#!/usr/bin/env bun
// 説明用のHTMLをheadlessのChromeで描き、読みにくい所を一覧にする。
//
//   bun ~/.claude/skills/compose-doc/scripts/check-layout.ts <ページ.html>...
//
// 画面の幅1440pxと1920px、明るいテーマと暗いテーマの4通りで描き、次を見る。
// WHY 広い画面だけ: 説明のページはpomesakaがデスクトップのブラウザで見て、スマホではほとんど見ない（pomesakaと確認）。
//   狭い画面に合わせて組むと、広い画面で本文の幅に縮んだ図になっていた
// - 幅が狭い: 1920pxで、いちばん広い文や図が画面の幅の7割に届かない（max-widthで本文を狭く囲んでいる）。
//   1画面に収める台本のように幅を決めて組んだページは、<meta name="compose-doc:page-width" content="1440">で幅を宣言する。
//   宣言した幅を超える画面では、画面の幅でなく宣言した幅を基準にする
// - 折り返し: 狭い箱で文が何行も折り返す（横に並べたカード、3列の表の列）
// - はみ出し: 横のスクロール、親の箱から出る要素、箱で切れる文字、SVGの枠や自分の四角から出る文字
// - 重なり: SVGの文字どうし、文字と線、文字と四角の縁
// - 小さい文字: 表示で11px未満（SVGは縮んだ後の大きさ）
// - コントラスト: 文字と背景の比がWCAGのAAに届かない
// - 横に並んだdetails: 開いたものだけ伸びて列がずれる
// 閉じた<details>の中身は、全部を開いてもう一度測る。開いたときだけ出る指摘には、そうと分かる注記を付ける
// 見つからなければ「通過」で0、見つかれば1、走らせられなければ2で終わる。
//
// WHY 数で決める: 撮った画像をエージェントが見ても、狭い列の折り返しや文字の重なりに気づけず、
//   人に言われるまで残った（ある案件で、同じ種類の読みにくさを1日に4回指摘された）
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, chromium, type Page } from "playwright-core";
import { closeDetails, collect, type Finding, type Limits, openDetails, settle } from "./inpage";

export type View = { width: number; scheme: "light" | "dark" };
export const views: View[] = [
  { width: 1440, scheme: "light" },
  { width: 1440, scheme: "dark" },
  { width: 1920, scheme: "light" },
  { width: 1920, scheme: "dark" },
];

export function limitsFor(_width: number): Limits {
  return { minLineEm: 20, minLines: 3, minFontPx: 11 };
}

/** ページが固定の幅を宣言する印の name。content に幅のpxを書く */
export const PAGE_WIDTH_META = "compose-doc:page-width";

// body の中でいちばん広い要素の幅と、幅の印の値。本文を max-width で囲むと、widest が画面の幅より大きく下回る
const measureWidth = (metaName: string): { widest: number; viewport: number; declared: string | null } => {
  const els = [...document.querySelectorAll("body *")];
  const widest = Math.max(0, ...els.map((el) => el.getBoundingClientRect().width));
  const meta = document.querySelector(`meta[name="${metaName}"]`);
  return {
    widest: Math.round(widest),
    viewport: document.documentElement.clientWidth,
    declared: meta ? (meta.getAttribute("content") ?? "") : null,
  };
};
const NARROW_FROM = 1800;
const NARROW_RATIO = 0.7;

export type PageWidth = { kind: "none" } | { kind: "fixed"; px: number } | { kind: "unreadable"; raw: string };

// WHY 正の整数だけ: 単位を受けると "50%" や "90rem" も受ける形に広がり、宣言した幅の意味が1つに決まらない
export function parsePageWidth(raw: string | null): PageWidth {
  if (raw === null) return { kind: "none" };
  const trimmed = raw.trim();
  const px = Number(trimmed);
  return /^\d+$/.test(trimmed) && px > 0 ? { kind: "fixed", px } : { kind: "unreadable", raw };
}

/** 幅の印が読めなかったときに、「幅が狭い」の detail に足す文 */
export const UNREADABLE_NOTE = "を数（正の整数のpx）として読めず、印が無いものとして見た";
/** 閉じた<details>を開いたときだけ出た指摘の detail に足す文 */
export const OPENED_NOTE = "（閉じた<details>を開いたとき）";

/** 「幅が狭い」の判定。指摘が無ければ null。
 *  幅の印があり画面がそれより広ければ、画面の幅でなく宣言した幅を基準にする。
 *  WHY 基準を替える: 印で指摘を消すだけにすると、宣言した幅より狭く組んだページも通る */
export function narrowFinding(m: { widest: number; viewport: number; declared: PageWidth }): Finding | null {
  if (m.viewport < NARROW_FROM) return null;
  const fixed = m.declared.kind === "fixed" && m.viewport > m.declared.px ? m.declared.px : undefined;
  const base = fixed ?? m.viewport;
  if (m.widest >= base * NARROW_RATIO) return null;
  const pct = Math.round((m.widest / base) * 100);
  const unreadable =
    m.declared.kind === "unreadable" ? `。幅の印 ${PAGE_WIDTH_META} の値「${m.declared.raw}」${UNREADABLE_NOTE}` : "";
  const detail =
    fixed === undefined
      ? `いちばん広い文や図が${m.widest}pxで、画面の幅${m.viewport}pxの${pct}%しか使っていない。本文を囲むmax-widthを外すか広げる${unreadable}`
      : `いちばん広い文や図が${m.widest}pxで、宣言した幅${fixed}pxの${pct}%しか使っていない。宣言した幅まで広げるか、宣言を中身の幅に直す`;
  return { check: "幅が狭い", where: "body", text: "", detail };
}

const keyOf = (f: Finding) => `${f.check}\u0000${f.where}`;

export type Report = { finding: Finding; views: View[] };

export async function checkPage(browser: Browser, file: string): Promise<Report[]> {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(resolve(file)).href, { waitUntil: "load", timeout: 15_000 });
    return await checkLoadedPage(page);
  } finally {
    await context.close();
  }
}

/** 読み込んだページを views の全部で検査する。<details>の開閉は、検査の後に元へ戻す */
/** 1つの view の指摘。opened は、閉じた<details>を開いたときだけ出たか */
export type ViewFindings = { view: View; findings: { finding: Finding; opened: boolean }[] };

/** view ごとの指摘を、検査と場所で1件に寄せる。開いたときだけ出た指摘には注記を付けるが、
 *  1つの view でも閉じたまま出れば付けない。開かなくても見える問題として、先に直すためだ */
export function mergeReports(perView: ViewFindings[]): Report[] {
  const reports = new Map<string, Report & { opened: boolean }>();
  for (const { view, findings } of perView) {
    for (const { finding, opened } of findings) {
      const key = keyOf(finding);
      const seen = reports.get(key);
      if (!seen) reports.set(key, { finding, views: [view], opened });
      else {
        seen.views.push(view);
        if (!opened && seen.opened) {
          seen.finding = finding;
          seen.opened = false;
        }
      }
    }
  }
  return [...reports.values()].map(({ finding, views: seen, opened }) => ({
    finding: opened ? { ...finding, detail: `${finding.detail}${OPENED_NOTE}` } : finding,
    views: seen,
  }));
}

export async function checkLoadedPage(page: Page): Promise<Report[]> {
  const perView: ViewFindings[] = [];
  for (const view of views) {
    await page.setViewportSize({ width: view.width, height: 900 });
    await page.emulateMedia({ colorScheme: view.scheme });
    await page.evaluate(settle);
    const limits = limitsFor(view.width);
    const findings = (await page.evaluate(collect, limits)).map((finding) => ({ finding, opened: false }));
    if ((await page.evaluate(openDetails)) > 0) {
      try {
        await page.evaluate(settle);
        const seen = new Set(findings.map(({ finding }) => keyOf(finding)));
        for (const finding of await page.evaluate(collect, limits)) {
          if (!seen.has(keyOf(finding))) findings.push({ finding, opened: true });
        }
      } finally {
        await page.evaluate(closeDetails);
        await page.evaluate(settle);
      }
    }
    const { widest, viewport, declared } = await page.evaluate(measureWidth, PAGE_WIDTH_META);
    const narrow = narrowFinding({ widest, viewport, declared: parsePageWidth(declared) });
    if (narrow) findings.push({ finding: narrow, opened: false });
    perView.push({ view, findings });
  }
  return mergeReports(perView);
}

export function format(file: string, reports: Report[]): string {
  if (reports.length === 0) return `${file}: 通過`;
  const lines = [`${file}: ${reports.length}件`];
  for (const { finding: f, views: seen } of reports) {
    const at = seen.map((v) => `${v.width}px${v.scheme === "light" ? "明" : "暗"}`).join(" ");
    lines.push(`  [${f.check}] ${f.where}「${f.text}」${f.detail}（${at}）`);
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("使い方: bun ~/.claude/skills/compose-doc/scripts/check-layout.ts <ページ.html>...");
    process.exit(2);
  }
  let browser: Browser;
  try {
    // WHY channel: "chrome": Playwrightの版ごとのChromiumを落とさず、手元のChromeで描く
    browser = await chromium.launch({ channel: "chrome" });
  } catch (e) {
    console.error(`Chromeを起動できなかった。Google Chromeが入っているかを確かめる: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  // WHY 上限: Bashの既定の時間切れ（120秒）で殺されると、途中までの結果も残らない
  const deadline = Date.now() + 100_000;
  let code = 0;
  try {
    for (const [i, file] of files.entries()) {
      if (Date.now() > deadline) {
        console.log(`時間切れで、残りの${files.length - i}件を見ていない。分けて走らせる: ${files.slice(i).join(" ")}`);
        code = 2;
        break;
      }
      try {
        const reports = await checkPage(browser, file);
        console.log(format(file, reports));
        if (reports.length > 0 && code === 0) code = 1;
      } catch (e) {
        console.log(`${file}: 開けなかった（${e instanceof Error ? e.message : String(e)}）`);
        code = 2;
      }
    }
  } finally {
    await browser.close();
  }
  process.exit(code);
}
