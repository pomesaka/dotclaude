#!/usr/bin/env bun
// 資料のデータ（JSON）から、決まった部品でHTMLを組み立て、check-layout の検査まで走らせる。
//
//   bun ~/.claude/skills/compose-doc/scripts/render.ts <資料>.json
//
// 同じディレクトリに同じ名前の .html を書く。データの形と字数の上限は doc.ts にある。
// 終わりのコード: 0 は検査の指摘が0件、1 はデータの誤りか検査の指摘あり（データの誤りのときはHTMLを書かない）、
// 2 は走らせられない（ファイルが無い、JSONが壊れている、Chromeが起動しない）。
//
// 部品だけで組む理由は doc.ts の先頭にある。部品が足りなくて文章を書きたくなったら、文章でなく部品をここに足す
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { type Browser, chromium } from "playwright-core";
import { checkPage, format } from "./check-layout";
import {
  type Axis,
  type Block,
  type CardsBlock,
  type CodeBlock,
  dateOf,
  isHalf,
  LIMIT,
  type Doc,
  type FieldValue,
  type Item,
  parseDoc,
  type TableBlock,
  type TimelineRow,
  tokenize,
  type Change,
  type FlowBlock,
  type FlowNode,
  type Heads,
  headsOf,
  shown,
  CHANGES,
  FRONT_LABEL,
  frontOf,
  type BarsItem,
  type DecideBlock,
  type SequenceBlock,
  type StateBlock,
  type Term,
  rowIdOf,
  MESSAGE_KINDS,
  type MessageKind,
  termsOfDoc,
} from "./doc";

// ---- 文字 ----

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** 文の描き方。節の参照を見出しに引くので、資料ごとに作る */
type TextRender = {
  /** `code`、リンク、節の参照を装飾してHTMLにする。検査を通った文を受け取る */
  html: (s: string) => string;
  /** 装飾を外し、参照は見出しの文字にしてエスケープした文字。svgの中、title、aria-label に使う */
  plain: (s: string) => string;
  /** 画面に出る文字（エスケープ前）。svgの文字の幅を見積もるのに使う */
  shown: (s: string) => string;
};

function texter(heads: Heads): TextRender {
  const html = (s: string): string => {
    const tokens = tokenize(s);
    if (typeof tokens === "string") return escapeHtml(s);
    return tokens
      .map((tk) => {
        switch (tk.kind) {
          case "text":
            return escapeHtml(tk.text);
          case "code":
            return `<code>${escapeHtml(tk.text)}</code>`;
          case "link":
            return `<a href="${escapeHtml(tk.href)}">${escapeHtml(tk.text)}</a>`;
          case "ref":
            return `<a href="#${escapeHtml(tk.id)}" data-ref="${escapeHtml(tk.id)}">${escapeHtml(heads.get(tk.id) ?? tk.id)}</a>`;
          default:
            tk satisfies never;
            return "";
        }
      })
      .join("");
  };
  return { html, plain: (s) => escapeHtml(shown(s, heads)), shown: (s) => shown(s, heads) };
}

/** svgの文字の幅の見積もり。全角は字の大きさ、半角はその0.6倍 */
function inkWidth(s: string, px: number): number {
  let w = 0;
  for (const ch of s) {
    w += isHalf(ch.codePointAt(0) ?? 0) ? px * 0.6 : px;
  }
  return w;
}

// ---- 部品: 表、カード、チェック、問いと答え ----

function table(t: TextRender, b: TableBlock, sectionId: string): string {
  const head = b.cols.map((c) => `<th>${t.html(c)}</th>`).join("");
  const rows = b.rows
    .map((r) => {
      const cells = r.map((cell, i) => {
        // 番号の列の欄は、ほかの資料から行を指すリンクの的にする
        const id = b.key === i ? ` id="${escapeHtml(`${sectionId}-${rowIdOf(t.shown(cell))}`)}"` : "";
        if (b.status && i === b.status.col) return `<td${id}><span class="st" data-status="${escapeHtml(cell)}">${t.html(cell)}</span></td>`;
        if (b.marks.includes(cell)) return `<td${id} class="pri" data-mark="${escapeHtml(cell)}">${t.html(cell)}</td>`;
        return `<td${id}>${t.html(cell)}</td>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("");
  // 件数は表の行から数える。手で別の表に写すと、行を直したときに食い違う
  const status = b.status;
  const legend = status
    ? `<ul class="legend" data-status-legend>${status.words
        .map((w) => {
          const count = b.rows.filter((r) => r[status.col] === w.word).length;
          return `<li data-count="${count}"><span class="st">${t.html(w.word)}</span><span class="cnt">${count}件</span>${t.html(w.note)}</li>`;
        })
        .join("")}</ul>`
    : "";
  return `${legend}<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function item(t: TextRender, i: Item): string {
  const mark = i.mark === undefined ? "" : `<span class="chip" data-mark="${escapeHtml(i.mark)}">${t.html(i.mark)}</span>`;
  return `${mark}${t.html(i.text)}`;
}

function fieldValue(t: TextRender, v: FieldValue): string {
  switch (v.kind) {
    case "text":
      if (!v.list) return v.items.map((i) => item(t, i)).join("");
      return `<ul>${v.items.map((i) => `<li>${item(t, i)}</li>`).join("")}</ul>`;
    case "qa":
      return `<ul class="cqa" data-qa>${v.items.map((p) => `<li><b>${t.html(p.q)}</b><span class="arrow">→</span>${t.html(p.a)}</li>`).join("")}</ul>`;
    default:
      v satisfies never;
      return "";
  }
}

/** 年/月/日。期限に使う。年を省くと、年をまたぐ期限（12月に書いた1月の期限）を前の年と読み違える */
const ymd = (day: number) => {
  const d = dateOf(day);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

/**
 * 決めてほしいことへの答えを、チャットに貼り戻す1つのテキストにする。
 * WHY ページの中のスクリプトにも toString で本体を埋め込み、ブラウザとテストで同じ関数を使う。
 * そのため、この関数の外の名前（import、定数）を中で使わない。
 * 引き継ぐ決まり（explain の question.html）: どのページへの回答かと、問いごとの名前と答えが入ること
 */
export function answerText(page: string, answers: readonly { q: string; picked: string | null }[]): string {
  const lines = [`【${page} への回答】`];
  answers.forEach((a, i) => {
    lines.push(`${i + 1}. ${a.q}: ${a.picked === null ? "未回答" : a.picked}`);
  });
  return lines.join("\n");
}

/** コピーの後に状態の行に出す文。answerText と同じく、ページのスクリプトに本体を埋め込む。失敗の文は未回答の数を使わない */
export function copyStatus(copied: boolean, unanswered: number): string {
  if (!copied) return "コピーできませんでした。下の欄を選んで写してください。";
  return unanswered > 0 ? `コピーしました。未回答が ${unanswered} 件あります。` : "コピーしました。チャットに貼り付けてください。";
}

/** at は資料の中で一意な部品の名前。ラジオの組の name に使い、部品をまたいで組が混ざらないようにする */
function decide(t: TextRender, b: DecideBlock, at: string): string {
  const rows = b.items.map((i, n) => {
    const options = i.options
      .map((op) => {
        const pick = op === i.pick;
        return `<label class="opt"${pick ? " data-pick" : ""}><input type="radio" name="${escapeHtml(`${at}-${n}`)}" value="${escapeHtml(t.shown(op))}">${t.html(op)}${pick ? '<span class="pickt">推す</span>' : ""}</label>`;
      })
      .join("");
    const due = i.due === undefined ? "<td></td>" : `<td class="due" data-due>${ymd(i.due)}まで</td>`;
    return `<tr data-q="${escapeHtml(t.shown(i.q))}"><td id="${escapeHtml(`${at}-${n}-q`)}">${t.html(i.q)}</td><td><div class="opts" role="radiogroup" aria-labelledby="${escapeHtml(`${at}-${n}-q`)}">${options}</div></td>${due}</tr>`;
  });
  // 手で写す欄は、コピーできない環境でだけ出す（question.html の決まり）
  return `<div class="dcd" data-decide-block><div class="tw"><table class="decide" data-decide><tbody>${rows.join("")}</tbody></table></div><div class="dact"><button type="button" data-copy>回答をコピー</button><span data-status-line role="status"></span></div><textarea data-fallback readonly rows="4" aria-label="回答のテキスト" hidden></textarea></div>`;
}

/** decide の部品を動かすスクリプト。decide のある資料にだけ入れる */
const DECIDE_SCRIPT = `<script>
${answerText.toString()}
${copyStatus.toString()}
document.querySelectorAll("[data-decide-block]").forEach(function (blk) {
  var btn = blk.querySelector("[data-copy]"), line = blk.querySelector("[data-status-line]"), fb = blk.querySelector("[data-fallback]");
  var rows = Array.prototype.slice.call(blk.querySelectorAll("tr[data-q]"));
  function fallback(text, left) {
    fb.value = text; fb.hidden = false; fb.select();
    line.textContent = copyStatus(false, left);
  }
  btn.addEventListener("click", function () {
    var answers = rows.map(function (r) {
      var c = r.querySelector("input[type=radio]:checked");
      return { q: r.getAttribute("data-q"), picked: c ? c.value : null };
    });
    var text = answerText(document.title, answers);
    var left = answers.filter(function (a) { return a.picked === null; }).length;
    if (!navigator.clipboard || !navigator.clipboard.writeText) { fallback(text, left); return; }
    navigator.clipboard.writeText(text).then(function () {
      fb.hidden = true;
      line.textContent = copyStatus(true, left);
    }, function () { fallback(text, left); });
  });
});
</script>`;

function terms(t: TextRender, ts: readonly Term[]): string {
  return `<dl class="terms">${ts.map((x) => `<dt>${t.html(x.word)}</dt><dd>${t.html(x.means)}</dd>`).join("")}</dl>`;
}

function cards(t: TextRender, b: CardsBlock): string {
  const out = b.items.map((c) => {
    const fields = c.fields.map((f) => `<dt>${t.html(f.label)}</dt><dd>${fieldValue(t, f.value)}</dd>`).join("");
    return `<div class="card"><div class="ct">${t.html(c.title)}</div><dl>${fields}</dl></div>`;
  });
  return `<div class="cards${b.row ? " row" : ""}"${b.row ? " data-row" : ""}>${out.join("")}</div>`;
}

// ---- 部品: 日程の図 ----

const W = 1200; // viewBox の幅
const LW = LIMIT.rowLabel * 14 + 24; // 行の名前の列。上限の字数の名前（14pxの太字）と、軸の始まりに置いた印の菱形が重ならない幅
const AXIS_H = 26;
const FS = 13; // 図の文字の大きさ（viewBox の単位）
type Ink = { x1: number; x2: number; y1: number; y2: number };

/** 文字の箱。baseline から上に0.9、下に0.25 */
const inkAt = (x: number, baseline: number, w: number, px: number): Ink => ({ x1: x, x2: x + w, y1: baseline - px * 0.9, y2: baseline + px * 0.25 });

/** 縦の線を、文字の箱と印をよけて切った線分にする。
 *  WHY: 目盛りや今日の線が文字の上を通ると読みにくく、check-layout も「文字が線と重なる」と出す */
function verticalLine(x: number, y1: number, y2: number, inks: Ink[], cls: string): string {
  const cuts = inks
    .filter((b) => x >= b.x1 - 3 && x <= b.x2 + 3)
    .map((b) => [b.y1 - 2, b.y2 + 2] as const)
    .sort((a, b) => a[0] - b[0]);
  const out: string[] = [];
  let from = y1;
  for (const [c1, c2] of cuts) {
    if (c1 > from) out.push(`<line x1="${x.toFixed(1)}" y1="${from.toFixed(1)}" x2="${x.toFixed(1)}" y2="${Math.min(c1, y2).toFixed(1)}" class="${cls}"/>`);
    from = Math.max(from, c2);
    if (from >= y2) break;
  }
  if (from < y2) out.push(`<line x1="${x.toFixed(1)}" y1="${from.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y2.toFixed(1)}" class="${cls}"/>`);
  return out.join("");
}

/** 図の外枠。caption は図の上に見える題で、versus の案の図のように題が外に出ているときは省く */
function figure(t: TextRender, svg: string, caption: string | undefined, legend = ""): string {
  const cap = caption === undefined ? "" : `<figcaption>${t.html(caption)}</figcaption>`;
  return `<figure>${cap}<div class="tw">${svg}</div>${legend}</figure>`;
}

/** 置いた値の凡例の語。日程の図と bars で同じ語にする */
const ASSUMED_LABEL = "置いた値（点線）";

/** 日程の図の凡例の札。並びはこの順に固める */
const TIME_LEGEND = [
  ["mark", "節目"],
  ["bad", "注意の節目"],
  ["tick", "予定の日"],
  ["mine", "こちらの作業"],
  ["assumed", ASSUMED_LABEL],
  ["today", "今日"],
] as const;

/** 置いた値の要素に付ける class と属性 */
const assumedAttr = (assumed: boolean) => (assumed ? { cls: " assumed", attr: " data-assumed" } : { cls: "", attr: "" });

/** 日程の図で使った印だけの凡例。versus は全部の案の行を合わせて1つ出す */
function timeLegend(axis: Axis, rows: TimelineRow[]): string {
  const used = new Set<string>();
  for (const r of rows) {
    if (r.marks.some((m) => !m.bad)) used.add("mark");
    if (r.marks.some((m) => m.bad)) used.add("bad");
    if (r.ticks.length > 0) used.add("tick");
    if (r.bars.some((b) => b.mine)) used.add("mine");
    if (r.bars.some((b) => b.assumed) || r.marks.some((m) => m.assumed)) used.add("assumed");
  }
  if (axis.today !== undefined) used.add("today");
  const items = TIME_LEGEND.filter(([key]) => used.has(key))
    .map(([key, label]) => `<span class="lgi" data-legend="${key}"><span class="ls ${key}"></span>${label}</span>`)
    .join("");
  return items === "" ? "" : `<p class="lg" data-legend>${items}</p>`;
}

/** 日程の図の svg。題と凡例は呼び出し側が figure で付ける */
function timeline(t: TextRender, axis: Axis, rows: TimelineRow[], label: string): string {
  const span = axis.to - axis.from + 1;
  const inner = W - LW - 10;
  const x = (d: number) => LW + ((d - axis.from) / span) * inner;
  const dayW = inner / span;
  const inks: Ink[] = [];
  // 縦の線がよける印（tick と菱形）。今日の線と同じ日の印が、線と重なって見えなくなるため
  const shapes: Ink[] = [];
  const fg: string[] = [];
  const text = (tx: number, baseline: number, s: string, cls: string, px = FS, anchor: "start" | "end" = "start") => {
    const w = inkWidth(t.shown(s), px);
    const left = anchor === "start" ? tx : tx - w;
    inks.push(inkAt(left, baseline, w, px));
    fg.push(`<text x="${tx.toFixed(1)}" y="${baseline.toFixed(1)}" class="${cls}"${anchor === "end" ? ' text-anchor="end"' : ""}>${t.plain(s)}</text>`);
  };

  let y = AXIS_H + 6;
  for (const r of rows) {
    // 印だけの行は、印の帯だけの高さにし、行の名前を印にそろえる
    const marksOnly = r.bars.length === 0 && r.ticks.length === 0;
    const markH = r.marks.length > 0 ? 22 : 0;
    const barY = y + markH + 4;
    text(0, marksOnly ? y + 16 : barY + 17, r.label, "rl", 14);
    for (const tick of r.ticks) {
      const tx = x(tick);
      fg.push(`<line x1="${tx.toFixed(1)}" y1="${barY + 25}" x2="${tx.toFixed(1)}" y2="${barY + 31}" class="tick"/>`);
      shapes.push({ x1: tx - 1, x2: tx + 1, y1: barY + 25, y2: barY + 31 });
    }
    for (const bar of r.bars) {
      const x1 = x(bar.from);
      const x2 = x(bar.to) + dayW;
      const as = assumedAttr(bar.assumed);
      fg.push(`<rect x="${x1.toFixed(1)}" y="${barY}" width="${(x2 - x1).toFixed(1)}" height="24" rx="3" class="bar${bar.mine ? " mine" : ""}${as.cls}"${as.attr}/>`);
      // 字と担当を、棒の中、棒の右、棒の左の順に、収まる所へ置く。
      // 棒の左は行の名前の列（LW）より右に限る。どこにも収まらなければ右に出し、check-layout のはみ出しに任せる
      const parts = [{ s: bar.text, cls: "bt" }, ...(bar.owner === undefined ? [] : [{ s: bar.owner, cls: "ow" }])];
      const widthOf = (ps: typeof parts) => ps.reduce((sum, p) => sum + inkWidth(t.shown(p.s), FS) + 8, -8);
      const inside = parts.filter((_, i) => widthOf(parts.slice(0, i + 1)) + 12 <= x2 - x1);
      if (inside.length === 0 || inside[0] !== parts[0]) inside.length = 0;
      const outside = parts.slice(inside.length);
      let ix = x1 + 6;
      for (const p of inside) {
        // 棒の中は棒の色の上なので、担当も薄い色にしない（暗いテーマで比が足りない）
        text(ix, barY + 17, p.s, "bt");
        ix += inkWidth(t.shown(p.s), FS) + 8;
      }
      if (outside.length > 0) {
        const total = widthOf(outside);
        let ox = x2 + 6 + total <= W - 2 || x1 - 6 - total < LW + 4 ? x2 + 6 : x1 - 6 - total;
        for (const p of outside) {
          text(ox, barY + 17, p.s, p.cls);
          ox += inkWidth(t.shown(p.s), FS) + 8;
        }
      }
    }
    for (const m of r.marks) {
      const mx = x(m.at);
      const cy = y + 11;
      const as = assumedAttr(m.assumed);
      fg.push(`<path d="M${mx.toFixed(1)},${cy - 7} l7,7 l-7,7 l-7,-7 z" class="mk${m.bad ? " bad" : ""}${as.cls}"${as.attr}/>`);
      shapes.push({ x1: mx - 7, x2: mx + 7, y1: cy - 7, y2: cy + 7 });
      const w = inkWidth(t.shown(m.text), FS);
      if (mx + 11 + w <= W - 2) text(mx + 11, cy + 5, m.text, `mt${m.bad ? " bad" : ""}`);
      else text(mx - 11, cy + 5, m.text, `mt${m.bad ? " bad" : ""}`, FS, "end");
    }
    y += marksOnly ? markH + 8 : markH + 36;
  }
  const h = y + (axis.today !== undefined ? 24 : 4);

  // 目盛り: 4か月までは週の月曜、それより長ければ月の1日。字が前の字に重なるなら字だけ省く
  const monthly = span > 120;
  const grid: number[] = [];
  let lastEnd = Number.NEGATIVE_INFINITY;
  for (let d = axis.from; d <= axis.to; d++) {
    const date = dateOf(d);
    const on = monthly ? date.getUTCDate() === 1 : date.getUTCDay() === 1;
    if (!on) continue;
    const gx = x(d);
    grid.push(gx);
    const m = date.getUTCMonth() + 1;
    const lab = monthly ? (m === 1 || grid.length === 1 ? `${date.getUTCFullYear() % 100}/${m}` : `${m}月`) : `${m}/${date.getUTCDate()}`;
    if (gx + 3 > lastEnd + 6 && gx + 3 + inkWidth(lab, FS) <= W - 2) {
      text(gx + 3, 17, lab, "ax");
      lastEnd = gx + 3 + inkWidth(lab, FS);
    }
  }
  let todayX: number | undefined;
  if (axis.today !== undefined) {
    todayX = x(axis.today);
    const w = inkWidth("今日", FS);
    if (todayX + 4 + w <= W - 2) text(todayX + 4, h - 7, "今日", "todayt");
    else text(todayX - 4, h - 7, "今日", "todayt", FS, "end");
  }
  // 線は文字の位置が決まってから引き、文字の後ろに描く
  const avoid = [...inks, ...shapes];
  const back = grid.map((gx) => verticalLine(gx, 22, h, avoid, "grid"));
  if (todayX !== undefined) back.push(verticalLine(todayX, 22, h, avoid, "today"));
  return `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${t.plain(label)}">${back.join("")}${fg.join("")}</svg>`;
}

function bars(t: TextRender, title: string, unit: string, items: BarsItem[]): string {
  const max = Math.max(...items.map((i) => i.value));
  const fmt = new Intl.NumberFormat("ja-JP");
  const valueOf = (v: number) => `${fmt.format(v)}${unit === "" ? "" : ` ${unit}`}`;
  // いちばん長い値の字が右の端に収まるように、棒の全幅を決める
  const full = W - LW - 12 - Math.max(...items.map((i) => inkWidth(valueOf(i.value), FS)));
  const out = items.map((it, n) => {
    const y = 8 + n * 36;
    const ratio = max > 0 ? it.value / max : 0;
    const len = ratio * full;
    const value = valueOf(it.value);
    const as = assumedAttr(it.assumed);
    return [
      `<text x="0" y="${y + 17}" class="rl">${t.plain(it.label)}</text>`,
      len > 0 ? `<rect x="${LW}" y="${y}" width="${len.toFixed(1)}" height="24" rx="3" class="bar${it.pick ? " pick" : ""}${as.cls}"${as.attr} data-ratio="${ratio.toFixed(4)}"/>` : "",
      `<text x="${(LW + len + 8).toFixed(1)}" y="${y + 17}" class="bv">${t.plain(value)}</text>`,
    ].join("");
  });
  const h = 16 + items.length * 36;
  const legend = items.some((i) => i.assumed)
    ? `<p class="lg" data-legend><span class="lgi" data-legend="assumed"><span class="ls assumed"></span>${ASSUMED_LABEL}</span></p>`
    : "";
  return figure(t, `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${t.plain(title)}">${out.join("")}</svg>`, title, legend);
}

// ---- 部品: 図の札 ----

/** 札の幅。札を置く側は、この幅で字や線をよける */
const chipWidth = (t: TextRender, mark: string) => inkWidth(t.shown(mark), 12) + 12;

/** 図の中の印の札（説明の「論点の場所」）。字の幅に合わせた枠と字。x は札の中心 */
function markChip(t: TextRender, cx: number, y: number, mark: string): string {
  const w = chipWidth(t, mark);
  return `<g class="mchip" data-mark="${t.plain(mark)}"><rect x="${(cx - w / 2).toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="20" rx="4"/><text x="${cx.toFixed(1)}" y="${y + 14}" text-anchor="middle">${t.plain(mark)}</text></g>`;
}

// ---- 部品: 流れ ----

const CHANGE_LABEL: Record<Change, string> = { add: "足すもの", remove: "消すもの", modify: "変えるもの" };
const FLOW_GAP = 64;
// 箱の幅は、箱の数によらず5つ並ぶときの幅にする。変更の前と後を並べたとき、同じ位置の箱が上下でそろう
const FLOW_BW = (W - FLOW_GAP * 4) / 5;
const FLOW_BH = 56;
const FLOW_TOP = 28;

function flow(t: TextRender, b: FlowBlock): string {
  const svg: string[] = [];
  const cls = (base: string, change: Change | undefined) => (change === undefined ? base : `${base} ${change}`);
  const mark = (change: Change | undefined) => (change === undefined ? "" : ` data-change="${change}"`);
  const box = (x: number, y: number, n: FlowNode, role: "node" | "side") => {
    svg.push(`<rect x="${x.toFixed(1)}" y="${y}" width="${FLOW_BW.toFixed(1)}" height="${FLOW_BH}" rx="6" class="${cls("fb", n.change)}" data-flow-${role}${mark(n.change)}/>`);
    const cx = x + FLOW_BW / 2;
    svg.push(`<text x="${cx.toFixed(1)}" y="${n.sub === undefined ? y + 33 : y + 24}" text-anchor="middle" class="fl">${t.plain(n.label)}</text>`);
    if (n.sub !== undefined) svg.push(`<text x="${cx.toFixed(1)}" y="${y + 44}" text-anchor="middle" class="${cls("fs", n.change)}">${t.plain(n.sub)}</text>`);
  };
  const xOf = (i: number) => i * (FLOW_BW + FLOW_GAP);
  b.nodes.forEach((n, i) => {
    box(xOf(i), FLOW_TOP, n, "node");
    // 箱の札は箱の上の余白に置く。矢印の字は箱の間の上にあり、札の幅（12字）は箱の幅に収まるので重ならない
    if (n.mark !== undefined) svg.push(markChip(t, xOf(i) + FLOW_BW / 2, 4, n.mark));
  });
  const y = FLOW_TOP + FLOW_BH / 2;
  let edgeMarked = false;
  b.edges.forEach((e, i) => {
    const x1 = xOf(i) + FLOW_BW;
    const x2 = xOf(i + 1);
    const c = cls("fa", e.change);
    svg.push(`<line x1="${(x1 + 2).toFixed(1)}" y1="${y}" x2="${(x2 - 6).toFixed(1)}" y2="${y}" class="${c}" data-flow-edge${mark(e.change)}/><path d="M${(x2 - 2).toFixed(1)},${y} l-8,-5 v10 z" class="${c} head"/>`);
    // 矢印の字は箱の列の上に置く。矢印の間（64）より長い字も、箱の上の余白に収まる
    svg.push(`<text x="${((x1 + x2) / 2).toFixed(1)}" y="${FLOW_TOP - 9}" text-anchor="middle" class="${cls("ft", e.change)}">${t.plain(e.text)}</text>`);
    // 矢印の札は箱の列の下、矢印の間の中ほどに置く（上は矢印の字が使っている）
    if (e.mark !== undefined) {
      svg.push(markChip(t, (x1 + x2) / 2, FLOW_TOP + FLOW_BH + 4, e.mark));
      edgeMarked = true;
    }
  });
  let h = FLOW_TOP + FLOW_BH + (edgeMarked ? 32 : 8);
  if (b.side) {
    const x = xOf(b.side.at);
    const sy = FLOW_TOP + FLOW_BH + 56;
    box(x, sy, b.side, "side");
    // 枝の箱の上は矢印が通るので、札は箱の下に置く
    if (b.side.mark !== undefined) svg.push(markChip(t, x + FLOW_BW / 2, sy + FLOW_BH + 4, b.side.mark));
    const cx = x + FLOW_BW / 2;
    const c = cls("fa", b.side.change);
    svg.push(`<line x1="${cx.toFixed(1)}" y1="${FLOW_TOP + FLOW_BH + 2}" x2="${cx.toFixed(1)}" y2="${sy - 6}" class="${c}"/><path d="M${cx.toFixed(1)},${sy - 2} l-5,-8 h10 z" class="${c} head"/>`);
    // 矢印の字は矢印の右に置き、右の端を越えるなら左に置く
    const right = cx + 10 + inkWidth(t.shown(b.side.edge), 12) <= W - 2;
    svg.push(`<text x="${(right ? cx + 10 : cx - 10).toFixed(1)}" y="${FLOW_TOP + FLOW_BH + 33}"${right ? "" : ' text-anchor="end"'} class="${cls("ft", b.side.change)}">${t.plain(b.side.edge)}</text>`);
    h = sy + FLOW_BH + (b.side.mark === undefined ? 8 : 32);
  }
  const changes = new Set([...b.nodes, ...b.edges, ...(b.side ? [b.side] : [])].map((x) => x.change));
  const legend = CHANGES.filter((c) => changes.has(c))
    .map((c) => `<span class="lgi" data-legend="${c}"><span class="sw ${c}"></span>${CHANGE_LABEL[c]}</span>`)
    .join("");
  return figure(
    t,
    `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${t.plain(b.title)}">${svg.join("")}</svg>`,
    b.title,
    legend === "" ? "" : `<p class="lg" data-legend>${legend}</p>`,
  );
}

// ---- 部品: やりとり ----

const SEQ_HEAD = 40; // 相手の箱の高さ
const SEQ_STEP = 44; // 矢印1本の高さ
const MESSAGE_LABEL: Record<MessageKind, string> = { call: "呼び出し（実線）", return: "応答（点線、開いた矢じり）", async: "非同期（点線、塗った矢じり）" };

/** x1 から x2 への矢印1本。図と凡例の見本で同じ線と矢じりを使う。応答は開いた矢じり、ほかは塗った矢じり */
function messageArrow(x1: number, x2: number, y: number, kind: MessageKind): string {
  const dir = x2 > x1 ? 1 : -1;
  const tip = x2 - dir * 2;
  const head =
    kind === "return"
      ? `<path d="M${(tip - dir * 9).toFixed(1)},${y - 5} L${tip.toFixed(1)},${y} L${(tip - dir * 9).toFixed(1)},${y + 5}" class="sa open"/>`
      : `<path d="M${tip.toFixed(1)},${y} l${-dir * 9},-5 v10 z" class="sa head"/>`;
  return `<line x1="${x1.toFixed(1)}" y1="${y}" x2="${(tip - dir * 3).toFixed(1)}" y2="${y}" class="sa ${kind}"/>${head}`;
}

/** 相手を左から右へ並べ、矢印を書いた順に上から下へ描く。同期の呼び出しは実線、応答と非同期は点線 */
function sequence(t: TextRender, b: SequenceBlock): string {
  const col = W / b.actors.length;
  const bw = Math.min(col - 24, FLOW_BW);
  const cx = (i: number) => col * i + col / 2;
  const fg: string[] = [];
  const inks: Ink[] = [];
  b.actors.forEach((a, i) => {
    fg.push(`<rect x="${(cx(i) - bw / 2).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${SEQ_HEAD}" rx="6" class="fb" data-actor/>`);
    fg.push(`<text x="${cx(i).toFixed(1)}" y="25" text-anchor="middle" class="fl">${t.plain(a)}</text>`);
  });
  b.messages.forEach((m, k) => {
    const y = SEQ_HEAD + 30 + k * SEQ_STEP;
    const x1 = cx(m.from);
    const x2 = cx(m.to);
    fg.push(`<g data-message data-kind="${m.kind}">${messageArrow(x1, x2, y, m.kind)}</g>`);
    const mid = (x1 + x2) / 2;
    const w = inkWidth(t.shown(m.text), 12);
    fg.push(`<text x="${mid.toFixed(1)}" y="${y - 7}" text-anchor="middle" class="et">${t.plain(m.text)}</text>`);
    inks.push(inkAt(mid - w / 2, y - 7, w, 12));
    if (m.mark !== undefined) {
      const cw = chipWidth(t, m.mark);
      // 札は字の右に置く。図の右端を越えるときは字の左に置く
      const right = mid + w / 2 + 8 + cw / 2;
      const chipX = right + cw / 2 <= W - 2 ? right : mid - w / 2 - 8 - cw / 2;
      fg.push(markChip(t, chipX, y - 24, m.mark));
      inks.push({ x1: chipX - cw / 2, x2: chipX + cw / 2, y1: y - 24, y2: y - 4 });
    }
  });
  const h = SEQ_HEAD + 30 + (b.messages.length - 1) * SEQ_STEP + 20;
  // 生存線は字と札をよけて切る（timeline の目盛りと同じ）
  const lines = b.actors.map((_, i) => verticalLine(cx(i), SEQ_HEAD, h, inks, "life"));
  const kinds = new Set(b.messages.map((m) => m.kind));
  const legend = MESSAGE_KINDS
    .filter((k) => kinds.has(k))
    .map((k) => `<span class="lgi" data-legend="${k}"><svg class="lsv" viewBox="0 0 40 12" aria-hidden="true">${messageArrow(2, 38, 6, k)}</svg>${MESSAGE_LABEL[k]}</span>`)
    .join("");
  return figure(t, `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${t.plain(b.title)}">${lines.join("")}${fg.join("")}</svg>`, b.title, `<p class="lg" data-legend>${legend}</p>`);
}

// ---- 部品: 状態 ----

const ST_LEFT = 36; // 最初の状態を指す点の幅
const ST_BW = (W - ST_LEFT - FLOW_GAP * 4) / 5;
const ST_LEVEL = 26; // 遷移の線の段の高さ
// 箱と最初の段の間。外の段の足が内の段の線と交わる点を矢じりから離し、交わる線を矢と読み違えさせない
const ST_GAP = 26;

/** 状態を左から右へ並べ、前へ進む遷移を箱の上、戻る遷移を箱の下に、段を分けた折れ線で描く */
function state(t: TextRender, b: StateBlock): string {
  const xOf = (i: number) => ST_LEFT + i * (ST_BW + FLOW_GAP);
  // 箱ごと、上と下ごとに、線の出入りする位置を散らす
  const ports = new Map<string, number[]>();
  const portKey = (box: number, up: boolean) => `${box}:${up ? "u" : "d"}`;
  b.transitions.forEach((tr, n) => {
    const up = tr.to > tr.from;
    for (const box of [tr.from, tr.to]) {
      const k = portKey(box, up);
      ports.set(k, [...(ports.get(k) ?? []), n]);
    }
  });
  const portX = (box: number, up: boolean, n: number) => {
    const list = ports.get(portKey(box, up)) ?? [n];
    const order = list.filter((x, i) => list.indexOf(x) === i);
    const k = order.indexOf(n);
    return xOf(box) + ST_BW / 2 + (k - (order.length - 1) / 2) * 22;
  };
  type Route = { n: number; up: boolean; xa: number; xb: number; level: number };
  // 札は字の右に置く。字と札の幅が箱の間隔より広く、外の段の線の足をよけきれない遷移だけ、札を字の上（下の線では下）に積む
  const stacked = new Set<number>();
  const evW = (n: number) => inkWidth(t.shown(b.transitions[n]?.event ?? ""), 12);
  const labelW = (n: number) => {
    const mark = b.transitions[n]?.mark;
    if (mark === undefined) return evW(n);
    return stacked.has(n) ? Math.max(evW(n), chipWidth(t, mark)) : evW(n) + 8 + chipWidth(t, mark);
  };
  const routes: Route[] = b.transitions.map((tr, n) => {
    const up = tr.to > tr.from;
    return { n, up, xa: portX(tr.from, up, n), xb: portX(tr.to, up, n), level: 0 };
  });
  const labelX = new Map<number, number>();
  /** 片側（上か下）の段と字の位置を決め、よけきれなかった遷移を返す */
  const layout = (side: Route[]): number[] => {
    // 段は、短い遷移から順に、字も含めた横の幅が重ならない一番低い段に置く
    const span = (r: Route) => {
      const mid = (r.xa + r.xb) / 2;
      const lw = labelW(r.n);
      return { x1: Math.min(r.xa, r.xb, mid - lw / 2) - 6, x2: Math.max(r.xa, r.xb, mid + lw / 2) + 6 };
    };
    const taken: { x1: number; x2: number }[][] = [];
    for (const r of [...side].sort((p, q) => span(p).x2 - span(p).x1 - (span(q).x2 - span(q).x1))) {
      const sp = span(r);
      let level = 0;
      while ((taken[level] ?? []).some((o) => o.x1 < sp.x2 && sp.x1 < o.x2)) level++;
      taken[level] = [...(taken[level] ?? []), sp];
      r.level = level;
    }
    // 外の段の線の縦の足は内の段の高さを通るので、内の段の字はその足をよける。
    // 真ん中から始め、よけられなければ足の左右に寄せた位置のうち、真ん中に近いものを選ぶ
    const placed: { level: number; x1: number; x2: number }[] = [];
    const failed: number[] = [];
    for (const r of side) {
      const lw = labelW(r.n);
      const legs = side.filter((o) => o.level > r.level).flatMap((o) => [o.xa, o.xb]);
      const center = (r.xa + r.xb) / 2 - lw / 2;
      const fits = (tx: number) =>
        tx >= 2 &&
        tx + lw <= W - 2 &&
        legs.every((f) => f < tx - 4 || f > tx + lw + 4) &&
        placed.every((p) => p.level !== r.level || p.x2 + 8 < tx || tx + lw + 8 < p.x1);
      const candidates = [center, ...legs.flatMap((f) => [f + 6, f - 6 - lw])].sort((p, q) => Math.abs(p - center) - Math.abs(q - center));
      const tx = candidates.find(fits);
      if (tx === undefined) failed.push(r.n);
      placed.push({ level: r.level, x1: tx ?? center, x2: (tx ?? center) + lw });
      labelX.set(r.n, tx ?? center);
    }
    return failed;
  };
  for (const up of [true, false]) {
    const side = routes.filter((r) => r.up === up);
    const failed = layout(side).filter((n) => b.transitions[n]?.mark !== undefined);
    if (failed.length === 0) continue;
    for (const n of failed) stacked.add(n);
    layout(side);
  }
  // 札を積んだ遷移のある側は、段を札の分だけ高くする
  const levelH = (up: boolean) => (routes.some((r) => r.up === up && stacked.has(r.n)) ? ST_LEVEL + 24 : ST_LEVEL);
  const upLevels = Math.max(0, ...routes.filter((r) => r.up).map((r) => r.level + 1));
  const downLevels = Math.max(0, ...routes.filter((r) => !r.up).map((r) => r.level + 1));
  const top = ST_GAP - 2 + upLevels * levelH(true);
  const bottom = top + FLOW_BH;
  const h = bottom + ST_GAP - 2 + downLevels * levelH(false);
  const out: string[] = [];
  b.states.forEach((s, i) => {
    const x = xOf(i);
    const attr = `${i === 0 ? " data-initial" : ""}${s.final ? " data-final" : ""}`;
    out.push(`<rect x="${x.toFixed(1)}" y="${top}" width="${ST_BW.toFixed(1)}" height="${FLOW_BH}" rx="10" class="fb" data-state${attr}/>`);
    if (s.final) out.push(`<rect x="${(x + 4).toFixed(1)}" y="${top + 4}" width="${(ST_BW - 8).toFixed(1)}" height="${FLOW_BH - 8}" rx="7" class="fb"/>`);
    out.push(`<text x="${(x + ST_BW / 2).toFixed(1)}" y="${top + 33}" text-anchor="middle" class="fl">${t.plain(s.label)}</text>`);
  });
  // 最初の状態を指す点と矢印
  const cy = top + FLOW_BH / 2;
  out.push(`<circle cx="8" cy="${cy}" r="6" class="sa head"/><line x1="14" y1="${cy}" x2="${ST_LEFT - 8}" y2="${cy}" class="sa call"/><path d="M${ST_LEFT - 2},${cy} l-8,-5 v10 z" class="sa head"/>`);
  for (const r of routes) {
    const tr = b.transitions[r.n];
    if (tr === undefined) continue;
    const ly = r.up ? top - ST_GAP - r.level * levelH(true) : bottom + ST_GAP + r.level * levelH(false);
    const y0 = r.up ? top : bottom;
    const dir = r.up ? 1 : -1; // 矢じりは箱に向かう。上の線は下向き、下の線は上向き
    out.push(
      `<g data-transition><path d="M${r.xa.toFixed(1)},${y0} V${ly} H${r.xb.toFixed(1)} V${(y0 - dir * 8).toFixed(1)}" class="sa call" fill="none"/><path d="M${r.xb.toFixed(1)},${y0 - dir * 2} l-5,${-dir * 8} h10 z" class="sa head"/></g>`,
    );
    const tx = labelX.get(r.n) ?? (r.xa + r.xb) / 2 - labelW(r.n) / 2;
    // 字は線の上（上の線）か下（下の線）に置き、線と重ねない
    const base = r.up ? ly - 5 : ly + 15;
    out.push(`<text x="${tx.toFixed(1)}" y="${base}" class="et">${t.plain(tr.event)}</text>`);
    if (tr.mark !== undefined) {
      const cw = chipWidth(t, tr.mark);
      if (!stacked.has(r.n)) out.push(markChip(t, tx + evW(r.n) + 8 + cw / 2, base - 14, tr.mark));
      else out.push(markChip(t, tx + cw / 2, r.up ? base - 38 : base + 6, tr.mark));
    }
  }
  const legend = b.states.some((s) => s.final)
    ? `<p class="lg" data-legend><span class="lgi" data-legend="initial"><span class="ls init"></span>最初の状態</span><span class="lgi" data-legend="final"><span class="ls final"></span>終わりの状態</span></p>`
    : `<p class="lg" data-legend><span class="lgi" data-legend="initial"><span class="ls init"></span>最初の状態</span></p>`;
  return figure(t, `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${t.plain(b.title)}">${out.join("")}</svg>`, b.title, legend);
}

// ---- 部品: コードの囲み ----

/** text は装飾を読まずエスケープだけして出す。長い行は折り返さず横にスクロールする（字下げが崩れると読めないため）。
 *  スクロールする箱はキーボードでも動かせるように tabindex を付ける */
function codeblock(t: TextRender, b: CodeBlock): string {
  const lang = b.lang === undefined ? "" : `<span class="lang">${t.html(b.lang)}</span>`;
  return `<div class="cb" data-codeblock>${lang}<pre tabindex="0"><code>${escapeHtml(b.text)}</code></pre></div>`;
}

/** at は資料の中で一意な部品の名前（節の id と部品の番号） */
function block(t: TextRender, b: Block, sectionId: string, at: string): string {
  switch (b.type) {
    case "table":
      return table(t, b, sectionId);
    case "cards":
      return cards(t, b);
    case "checklist":
      return `<div class="tw"><table class="check"><tbody>${b.items
        .map((i) => `<tr><td class="boxc"><span class="box"></span></td><td class="cl">${t.html(i.label)}</td><td>${t.html(i.text)}</td></tr>`)
        .join("")}</tbody></table></div>`;
    case "qa":
      return `<div class="tw"><table class="qa"><tbody>${b.items
        .map((i) => `<tr><td>${t.html(i.q)}</td><td class="arrow">→</td><td>${t.html(i.a)}</td></tr>`)
        .join("")}</tbody></table></div>`;
    case "timeline":
      return figure(t, timeline(t, b.axis, b.rows, b.title), b.title, timeLegend(b.axis, b.rows));
    case "versus":
      return `<div class="vss">${b.items
        .map(
          (p) =>
            `<div class="vs${p.pick ? " pick" : ""}"${p.pick ? " data-pick" : ""}><div class="vh">${p.pick ? '<span class="pickt">推す</span>' : ""}<b>${t.html(p.title)}</b><span>${t.html(p.point)}</span></div>${figure(t, timeline(t, b.axis, p.rows, p.title), undefined)}</div>`,
        )
        .join("")}${timeLegend(b.axis, b.items.flatMap((p) => p.rows))}</div>`;
    case "decide":
      return decide(t, b, at);
    case "bars":
      return bars(t, b.title, b.unit, b.items);
    case "flow":
      return flow(t, b);
    case "sequence":
      return sequence(t, b);
    case "state":
      return state(t, b);
    case "codeblock":
      return codeblock(t, b);
    default:
      b satisfies never;
      return "";
  }
}

// ---- ページ ----

const DARK = "--bg:#121716;--surface:#1a201f;--fg:#e3e9e7;--muted:#9aa5a2;--line:#2e3836;--bar:#3a4644;--accent:#6cc3b8;--accent-soft:#1d3532;--ask:#f0a656;--bad:#f2867d;--good:#7fd18a;color-scheme:dark";
const CSS = `
:root{--bg:#f5f7f7;--surface:#fff;--fg:#18201f;--muted:#5b6461;--line:#d5dcda;--bar:#dfe5e3;--accent:#1f6f68;--accent-soft:#dcefec;--ask:#9a4d00;--bad:#b3261e;--good:#2e7d32;
--font:"Noto Sans JP","Hiragino Sans","Yu Gothic",Meiryo,sans-serif;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font);font-size:15px;line-height:1.6}
.wrap{padding:28px 24px 64px;display:flex;flex-direction:column;gap:28px}
header{display:flex;flex-direction:column;gap:10px}
h1{margin:0;font-size:1rem;color:var(--muted);font-weight:500}h2{margin:0;font-size:1.05rem;line-height:1.4}
.no{color:var(--accent);margin-right:6px}section{display:flex;flex-direction:column;gap:10px}
.lead{margin:0;font-size:1.15rem;font-weight:700}
.meta{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none;font-size:.82rem}
.meta li{background:var(--surface);border:1px solid var(--line);border-radius:999px;padding:2px 10px}.meta b{color:var(--muted);font-weight:500;margin-right:6px}
.src{color:var(--muted);font-size:.8rem;margin:0}
.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;background:var(--surface);border:1px solid var(--line);font-size:.9rem}
th,td{text-align:left;vertical-align:top;padding:7px 12px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:500;font-size:.82rem}
td:first-child{font-weight:700}
.pri{color:var(--bad);font-weight:700}
.st,.chip{display:inline-block;border:1px solid var(--accent);color:var(--accent);border-radius:4px;padding:0 6px;font-size:.8rem;font-weight:700;margin-right:6px;white-space:nowrap}
.chip{border-color:var(--bad);color:var(--bad)}
.legend .cnt{font-weight:700;color:var(--fg);margin-right:6px}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0;padding:0;list-style:none;font-size:.85rem;color:var(--muted)}
.cards{display:flex;flex-direction:column;gap:10px}
.cards.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));align-items:start}
.card{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:6px;padding:10px 14px}
.ct{font-weight:700;margin-bottom:4px}.card dl{display:grid;grid-template-columns:minmax(4em,max-content) 1fr;gap:2px 12px;margin:0;font-size:.9rem}.card dt{color:var(--muted)}.card dd{margin:0}
.cards.row .card dl{grid-template-columns:1fr;gap:0}.cards.row .card dt{font-size:.8rem;margin-top:6px}
.card ul{margin:0;padding-left:1.1em}
.check td{vertical-align:middle}.check .cl{white-space:nowrap;width:1%}.check .boxc{width:30px}
.check .box{display:block;width:14px;height:14px;border:2px solid var(--accent);border-radius:3px}
.qa .arrow{color:var(--muted);width:2em;text-align:center}
figure{margin:0;background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:12px}
figcaption{font-weight:700;font-size:.95rem;margin-bottom:6px}
svg{min-width:900px;width:100%;max-width:1600px;height:auto;font-family:var(--font);display:block}
.grid{stroke:var(--line)}.ax{font-size:${FS}px;fill:var(--muted)}.rl{font-size:14px;fill:var(--fg);font-weight:700}
.bar{fill:var(--bar)}.bar.mine,.bar.pick{fill:var(--accent-soft);stroke:var(--accent)}.bt,.bv{font-size:${FS}px;fill:var(--fg)}.ow{font-size:${FS}px;fill:var(--muted)}
.today{stroke:var(--ask);stroke-width:2}.todayt{font-size:${FS}px;fill:var(--ask)}
.mk{fill:var(--accent)}.mk.bad,.mt.bad{fill:var(--bad)}.mt{font-size:${FS}px;fill:var(--fg)}.tick{stroke:var(--accent);stroke-width:2}
.vss{display:flex;flex-direction:column;gap:10px}.vs{border:1px solid var(--line);border-radius:8px;padding:10px;background:var(--surface)}.vs figure{border:0;padding:4px 0 0}
.vs.pick{border:2px solid var(--accent)}.vh{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}.vh span{color:var(--muted);font-size:.9rem}
.vh .pickt,.opt .pickt{background:var(--accent);color:var(--surface);border-radius:4px;padding:0 6px;font-size:.78rem;font-weight:700}
.fb{fill:var(--surface);stroke:var(--muted)}.fb.add{stroke:var(--good);stroke-width:2.5}.fb.remove{stroke:var(--bad);stroke-width:2;stroke-dasharray:6 4}.fb.modify{stroke:var(--fg);stroke-width:3.5}
.fl{font-size:${FS}px;font-weight:700;fill:var(--fg)}.fs,.ft{font-size:12px;fill:var(--muted)}
.fa{stroke:var(--muted);stroke-width:1.5}.fa.head{fill:var(--muted);stroke:none}
.fa.add{stroke:var(--good);stroke-width:2}.fa.add.head{fill:var(--good);stroke:none}
.fa.modify{stroke:var(--fg);stroke-width:3.5}.fa.modify.head{fill:var(--fg);stroke:none}
.fa.remove{stroke:var(--bad);stroke-width:2;stroke-dasharray:6 4}.fa.remove.head{fill:var(--bad);stroke:none}
.fs.add,.ft.add{fill:var(--good);font-weight:700}.fs.remove,.ft.remove{fill:var(--bad);font-weight:700}.fs.modify,.ft.modify{fill:var(--fg);font-weight:700}
.lg{margin:8px 0 0;font-size:.82rem;color:var(--muted);display:flex;gap:18px}.lgi{display:flex;align-items:center;gap:6px}
.ls{display:inline-block}.ls.mark,.ls.bad{width:10px;height:10px;margin:0 2px;transform:rotate(45deg);background:var(--accent)}.ls.bad{background:var(--bad)}
.ls.tick{width:2px;height:8px;background:var(--accent)}.ls.mine{width:20px;height:12px;border-radius:3px;background:var(--accent-soft);border:1px solid var(--accent)}.ls.today{width:2px;height:14px;background:var(--ask)}
.sw{display:inline-block;width:20px;height:12px;border:2px solid;border-radius:3px}.sw.add{border-color:var(--good)}.sw.remove{border-color:var(--bad);border-style:dashed}.sw.modify{border-color:var(--fg);border-width:3.5px}
.terms{display:grid;grid-template-columns:max-content 1fr;gap:2px 14px;margin:0;padding:8px 12px;background:var(--surface);border:1px solid var(--line);border-radius:6px;font-size:.88rem}.terms dt{font-weight:700}.terms dd{margin:0}
.decide td{vertical-align:middle}.decide .opts{display:flex;flex-wrap:wrap;gap:6px 18px}.opt{display:inline-flex;align-items:center;gap:6px;cursor:pointer}.opt input{accent-color:var(--accent);width:16px;height:16px;margin:0}.opt[data-pick]{font-weight:700}.dact{display:flex;gap:12px;align-items:center;margin-top:8px;font-size:.88rem;color:var(--muted)}.dact button{font:inherit;font-weight:700;color:var(--surface);background:var(--accent);border:0;border-radius:6px;padding:6px 14px;cursor:pointer}.dcd textarea{display:block;width:100%;margin-top:8px;font:inherit;font-size:.88rem;color:var(--fg);background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:8px}.dcd textarea[hidden]{display:none}.decide .due{white-space:nowrap;width:1%;color:var(--ask);font-weight:700}
.cqa{list-style:none;padding-left:0!important}.cqa li{margin:2px 0}.cqa .arrow{color:var(--muted);margin:0 6px}
.bar.assumed{fill:none;stroke:var(--muted);stroke-width:1.5;stroke-dasharray:5 4}.bar.mine.assumed,.bar.pick.assumed{fill:none;stroke:var(--accent)}.mk.assumed{fill:var(--surface);stroke:var(--accent);stroke-width:2;stroke-dasharray:3 2}
.mchip rect{fill:var(--surface);stroke:var(--bad);stroke-width:1.5}.mchip text{font-size:12px;font-weight:700;fill:var(--bad)}
.sa{stroke:var(--fg);stroke-width:1.5}.sa.head{fill:var(--fg);stroke:none}.sa.open{fill:none}.sa.return,.sa.async{stroke-dasharray:6 4}.life{stroke:var(--line);stroke-width:1.5}.et{font-size:12px;fill:var(--fg)}
.ls.assumed{width:20px;height:12px;border:1.5px dashed var(--muted);border-radius:3px}.lg svg.lsv{min-width:0;width:40px;height:12px;display:inline-block;overflow:visible}
.ls.init{width:10px;height:10px;border-radius:50%;background:var(--fg)}.ls.final{width:20px;height:12px;border:3px double var(--muted);border-radius:4px}
section.key{background:var(--accent-soft);border-radius:10px;padding:14px 16px}section.key h2{font-size:1.2rem}
a{color:var(--accent)}code{font-size:.85em}.src code{font-size:1em}
.cb{background:var(--surface);border:1px solid var(--line);border-radius:6px;min-width:0}.cb .lang{display:block;padding:6px 14px 0;font-size:.78rem;color:var(--muted)}
.cb pre{margin:0;padding:8px 14px 10px;overflow-x:auto;font-size:.86rem;line-height:1.5;tab-size:4}.cb code{font-size:1em;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Noto Sans Mono CJK JP",monospace;color:var(--fg)}
`;

export function renderHtml(doc: Doc): string {
  const t = texter(headsOf(doc.sections));
  // 冒頭の欄（読み手、範囲、時点）を先に、meta の自由な欄を後に並べる
  const chips = [...frontOf(doc).map(([k, v]): [string, string] => [FRONT_LABEL[k], v]), ...doc.meta];
  const meta = chips.length > 0 ? `<ul class="meta">${chips.map(([k, v]) => `<li><b>${t.html(k)}</b>${t.html(v)}</li>`).join("")}</ul>` : "";
  const secs = doc.sections.map((s, i) => {
    const body = s.blocks.map((b, j) => block(t, b, s.id, `${s.id}-${j}`)).join("");
    const src = s.src === undefined ? "" : `<p class="src">${t.html(s.src)}</p>`;
    const key = s.key ? ' class="key" data-key' : "";
    return `<section id="${escapeHtml(s.id)}"${key}><h2><span class="no">${i + 1}</span>${t.html(s.head)}</h2>${body}${src}</section>`;
  });
  const src = doc.src === undefined ? "" : `<p class="src">${t.html(doc.src)}</p>`;
  const docTerms = termsOfDoc(doc);
  const termsHtml = docTerms === undefined ? "" : terms(t, docTerms);
  const hasDecide = doc.sections.some((s) => s.blocks.some((b) => b.type === "decide"));
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.plain(doc.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&display=swap">
<style>${CSS}</style></head><body><div class="wrap">
<header><h1>${t.html(doc.title)}</h1><p class="lead">${t.html(doc.lead)}</p>${meta}${termsHtml}${src}</header>
${secs.join("\n")}
</div>${hasDecide ? DECIDE_SCRIPT : ""}</body></html>
`;
}

// ---- CLI ----

export type Deps = {
  launch: () => Promise<Browser>;
  checkPage: typeof checkPage;
  out: (line: string) => void;
  err: (line: string) => void;
};

const defaultDeps: Deps = {
  // WHY channel: "chrome": Playwrightの版ごとのChromiumを落とさず、手元のChromeで描く（check-layout.ts と同じ）
  launch: () => chromium.launch({ channel: "chrome" }),
  checkPage,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
};

export async function main(argv: string[], deps: Deps = defaultDeps): Promise<number> {
  const [arg] = argv;
  if (arg === undefined) {
    deps.err("使い方: bun ~/.claude/skills/compose-doc/scripts/render.ts <資料>.json");
    return 2;
  }
  const src = resolve(arg);
  if (!existsSync(src)) {
    deps.err(`${src} が無い`);
    return 2;
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(src, "utf-8"));
  } catch (e) {
    deps.err(`${src} をJSONとして読めない: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const parsed = parseDoc(data);
  if (!parsed.ok) {
    deps.err(`${src}: データの誤りが${parsed.errors.length}件。HTMLは書いていない`);
    for (const e of parsed.errors) deps.err(`  ${e}`);
    return 1;
  }
  const out = join(dirname(src), `${basename(src, extname(src))}.html`);
  if (out === src) {
    deps.err(`${src} の拡張子が .html で、書くHTMLが入力を上書きする。拡張子を .json にする`);
    return 2;
  }
  writeFileSync(out, renderHtml(parsed.doc));
  deps.out(`${out} に書いた`);

  let browser: Browser;
  try {
    browser = await deps.launch();
  } catch (e) {
    deps.err(`Chromeを起動できず、検査していない。Google Chromeが入っているかを確かめる: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  try {
    const reports = await deps.checkPage(browser, out);
    deps.out(format(out, reports));
    return reports.length > 0 ? 1 : 0;
  } catch (e) {
    deps.err(`${out} を検査できなかった: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
