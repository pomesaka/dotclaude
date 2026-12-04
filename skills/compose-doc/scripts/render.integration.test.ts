import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright-core";
import { checkPage } from "./check-layout";
import { parseDoc } from "./doc";
import { type Deps, main, renderHtml } from "./render";

const fixtures = join(import.meta.dir, "fixtures", "render");
const script = join(import.meta.dir, "render.ts");
let browser: Browser;
let dir: string;
beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome" });
  dir = mkdtempSync(join(tmpdir(), "compose-doc-render-"));
});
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
