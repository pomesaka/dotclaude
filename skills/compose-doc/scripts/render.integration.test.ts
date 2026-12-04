import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright-core";
import { checkPage } from "./check-layout";
import { type Doc, parseDoc } from "./doc";
import { answerText, copyStatus, type Deps, main, renderHtml } from "./render";

const fixtures = join(import.meta.dir, "fixtures", "render");
const docOf = (input: unknown): Doc => {
  const r = parseDoc(input);
  if (!r.ok) throw new Error(r.errors.join("\n"));
  return r.doc;
};
const script = join(import.meta.dir, "render.ts");
let browser: Browser;
let dir: string;
// WHY 待ち時間: 既定の5秒では、機械が混んでいると Chrome の起動が間に合わずに全部が落ちた（2026-12-05）
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  dir = mkdtempSync(join(tmpdir(), "compose-doc-render-"));
}, 60_000);
afterAll(async () => {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
});

// sample.json は部品と任意の欄を全部使った見本、limits.json は全部の欄を上限ちょうどにした見本
describe("見本で check-layout の指摘が0件", () => {
  test.each(["sample.json", "limits.json"])(
    "%s",
    async (name) => {
      const parsed = parseDoc(JSON.parse(readFileSync(join(fixtures, name), "utf-8")));
      if (!parsed.ok) throw new Error(parsed.errors.join("\n"));
      const out = join(dir, name.replace(/\.json$/, ".html"));
      writeFileSync(out, renderHtml(parsed.doc));
      const reports = await checkPage(browser, out);
      expect(reports.map((r) => `${r.finding.check} ${r.finding.where} ${r.finding.detail}`)).toEqual([]);
    },
    60_000,
  );
});

const run = (args: string[]) => {
  const p = Bun.spawnSync(["bun", script, ...args], { cwd: tmpdir(), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
};

describe("CLI", () => {
  test(
    "別の cwd から絶対パスで呼ぶと、同じ場所に同じ名前の .html を書いて0で終わる",
    () => {
      const src = join(dir, "cli.json");
      copyFileSync(join(fixtures, "sample.json"), src);
      const r = run([src]);
      expect(r.code).toBe(0);
      expect(existsSync(join(dir, "cli.html"))).toBe(true);
    },
    60_000,
  );

  test("データに誤りが2つあると、HTMLを書かず、2つの位置を出して1で終わる", () => {
    const src = join(dir, "bad.json");
    writeFileSync(
      src,
      JSON.stringify({
        title: "題",
        lead: "結",
        sections: [{ head: "聞くこと", blocks: [{ type: "chart" }, { type: "table", cols: ["a", "b"], rows: [["x"]] }] }],
      }),
    );
    const r = run([src]);
    expect(r.code).toBe(1);
    expect(existsSync(join(dir, "bad.html"))).toBe(false);
    expect(r.stderr).toContain("sections[0]「聞くこと」.blocks[0]");
    expect(r.stderr).toContain("sections[0]「聞くこと」.blocks[1](table).rows[0]");
  });

  test.each([
    ["無いファイル", ["/nonexistent/x.json"]],
    ["引数なし", []],
  ])("%s は2で終わる", (_name, args) => {
    expect(run(args).code).toBe(2);
  });

  test("拡張子が .html の入力は上書きせずに2で終わる", () => {
    const src = join(dir, "in.html");
    copyFileSync(join(fixtures, "sample.json"), src);
    const before = readFileSync(src, "utf-8");
    expect(run([src]).code).toBe(2);
    expect(readFileSync(src, "utf-8")).toBe(before);
  });

  test("壊れた JSON は2で終わる", () => {
    const src = join(dir, "broken.json");
    writeFileSync(src, "{");
    expect(run([src]).code).toBe(2);
  });
});

describe("main の検査とChromeの起動", () => {
  const quiet = { out: () => {}, err: () => {} };
  const src = () => {
    const p = join(dir, "main.json");
    copyFileSync(join(fixtures, "sample.json"), p);
    return p;
  };
  const fakeBrowser = (): Promise<Browser> => browser.browserType().launch({ channel: "chrome" });

  test("検査の指摘があれば1", async () => {
    const deps: Deps = {
      ...quiet,
      launch: fakeBrowser,
      checkPage: async () => [{ finding: { check: "重なり", where: "svg", text: "", detail: "" }, views: [] }],
    };
    expect(await main([src()], deps)).toBe(1);
  }, 30_000);

  test("Chrome が起動しなければ2", async () => {
    const deps: Deps = {
      ...quiet,
      launch: () => Promise.reject(new Error("no chrome")),
      checkPage,
    };
    expect(await main([src()], deps)).toBe(2);
  });
});

describe("decide の回答をコピー", () => {
  // WHY writeText を差し替えて渡った字を見る。本物のクリップボードは権限を許す設定が要り、file:// での効き方は確かめていない（2026-12-05）
  const CLIPBOARD = {
    ok: "window.__copied=null;Object.defineProperty(navigator,'clipboard',{value:{writeText:(t)=>{window.__copied=t;return Promise.resolve()}}})",
    reject: "Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>Promise.reject(new Error('denied'))}})",
    none: "Object.defineProperty(navigator,'clipboard',{value:undefined})",
  };
  const dec = (qs: [string, string[]][]) => ({ type: "decide", items: qs.map(([q, options]) => ({ q, options, pick: options[0] })) });
  const docJson = {
    kind: "script",
    title: "`移行`の判断",
    lead: "結論",
    sections: [
      { id: "a", head: "部品A", blocks: [dec([["方式", ["段階", "一括"]], ["日", ["月", "火"]]])] },
      { id: "b", head: "部品B", blocks: [dec([["方式", ["段階", "一括"]], ["`期限`", ["今週", "来週"]]])] },
    ],
  };
  const open = async (init: string) => {
    const out = join(dir, "decide.html");
    writeFileSync(out, renderHtml(docOf(docJson)));
    const page = await browser.newPage();
    await page.addInitScript(init);
    await page.goto(`file://${out}`);
    return page;
  };

  test("押した部品の問いだけが、見える字でクリップボードに入る。ほかの部品の選択は変わらない", async () => {
    const page = await open(CLIPBOARD.ok);
    const a = page.locator("#a [data-decide-block]");
    const b = page.locator("#b [data-decide-block]");
    await a.locator('input[value="一括"]').check();
    await b.locator('input[value="一括"]').check();
    await b.locator('input[value="段階"]').check();
    expect(await a.locator('input[value="一括"]').isChecked()).toBe(true);
    await b.locator("[data-copy]").click();
    await page.waitForFunction("window.__copied !== null");
    expect(await page.evaluate("window.__copied")).toBe(answerText("移行の判断", [{ q: "方式", picked: "段階" }, { q: "期限", picked: null }]));
    expect(await b.locator("[data-status-line]").textContent()).toBe(copyStatus(true, 1));
    expect(await b.locator("[data-fallback]").isHidden()).toBe(true);
    expect(await a.locator("[data-status-line]").textContent()).toBe("");
    await page.close();
  }, 30_000);

  test.each([
    ["clipboard が無い", CLIPBOARD.none],
    ["writeText が失敗する", CLIPBOARD.reject],
  ])("%s と、欄にテキストを出して全部を選び、失敗の文を出す", async (_, init) => {
    const page = await open(init);
    const a = page.locator("#a [data-decide-block]");
    await a.locator('input[value="段階"]').check();
    await a.locator('input[value="火"]').check();
    await a.locator("[data-copy]").click();
    const fb = a.locator("[data-fallback]");
    await fb.waitFor({ state: "visible" });
    const want = answerText("移行の判断", [{ q: "方式", picked: "段階" }, { q: "日", picked: "火" }]);
    expect(await fb.inputValue()).toBe(want);
    expect(await fb.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, want.length]);
    expect(await a.locator("[data-status-line]").textContent()).toBe(copyStatus(false, 0));
    await page.close();
  }, 30_000);
});

// WHY 答えの形と状態の行の文は、render.ts と explain の question.html（render.ts を通さないページ用）の2か所に書かれている。
// question.html は1つのファイルで配る部品なので render.ts から読み込めない。ここで同じ選び方の結果を突き合わせ、片方だけ変わると落とす
describe("explain の question.html と答えの形がそろう", () => {
  const questionHtml = join(import.meta.dir, "..", "..", "explain", "question.html");
  const CLIPBOARD_OK = "window.__copied=null;Object.defineProperty(navigator,'clipboard',{value:{writeText:(t)=>{window.__copied=t;return Promise.resolve()}}})";
  const CLIPBOARD_NONE = "Object.defineProperty(navigator,'clipboard',{value:undefined})";
  const open = async (init: string) => {
    const page = await browser.newPage();
    await page.addInitScript(init);
    await page.goto(`file://${questionHtml}`);
    const block = page.locator(".q-block");
    const pageName = (await block.getAttribute("data-page")) ?? "";
    const q = block.locator(".q").first();
    const key = (await q.getAttribute("data-key")) ?? "";
    return { page, block, pageName, q, key };
  };

  test.each([
    ["答えた", true],
    ["答えていない", false],
  ])("%s問いをコピーした字と状態の行が、answerText と copyStatus に一致する", async (_, answer) => {
    const { page, block, pageName, q, key } = await open(CLIPBOARD_OK);
    let picked: string | null = null;
    if (answer) {
      await block.locator('[role="tab"]').first().click();
      const radio = q.locator("input[type=radio]").first();
      await radio.check();
      picked = await radio.getAttribute("value");
    }
    await block.locator(".q-copy").click();
    await page.waitForFunction("window.__copied !== null");
    expect(await page.evaluate("window.__copied")).toBe(answerText(pageName, [{ q: key, picked }]));
    expect(await block.locator(".q-status").textContent()).toBe(copyStatus(true, answer ? 0 : 1));
    await page.close();
  }, 30_000);

  test("コピーできないときの文が copyStatus に一致する", async () => {
    const { page, block } = await open(CLIPBOARD_NONE);
    await block.locator(".q-copy").click();
    await block.locator(".q-fallback").waitFor({ state: "visible" });
    expect(await block.locator(".q-status").textContent()).toBe(copyStatus(false, 1));
    await page.close();
  }, 30_000);
});
