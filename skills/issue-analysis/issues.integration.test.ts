import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALWAYS, REQUIRED, type Status, STATUSES } from "./issues";

const script = join(import.meta.dir, "issues.ts");
const valid = join(import.meta.dir, "fixtures", "valid.md");
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "issue-analysis-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = (args: string[]) => {
  const p = Bun.spawnSync(["bun", script, ...args], { cwd: tmpdir(), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
};
const write = (name: string, body: string) => {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
};
const broken = () => write("broken.md", readFileSync(valid, "utf-8").replace("重要度: 高", "重要度: 最高").replace("期限: 2027-01-10", "期限: 2027-01-32"));

describe("check", () => {
  test("正しい一覧は0", () => {
    expect(run(["check", valid]).code).toBe(0);
  });

  // エージェントは例を写して書くので、例が check に落ちると、落ちる形が広がる
  test("SKILL.md の例は0", () => {
    const skill = readFileSync(join(import.meta.dir, "SKILL.md"), "utf-8");
    const example = /## 論点の一覧の形[\s\S]*?```markdown\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
    expect(run(["check", write("example.md", example)]).code).toBe(0);
  });

  test("誤りが2つあると1で、2つの行番号を出す", () => {
    const r = run(["check", broken()]);
    expect(r.code).toBe(1);
    expect(r.stderr.match(/broken\.md:\d+: /g)).toHaveLength(2);
  });
});

describe("json と meeting", () => {
  test("json は木の論点と件数を出す", () => {
    const r = run(["json", valid]);
    expect(r.code).toBe(0);
    const json = JSON.parse(r.stdout);
    expect(json.issues).toHaveLength(5);
    expect(json.counts).toEqual({ 案あり: 1, 調べれば案が出せる: 1, 情報待ち: 1, 判断待ち: 1, 決まった: 1 });
  });

  test("meeting は table のブロックを出す", () => {
    const r = run(["meeting", valid, "2026-12-08"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).type).toBe("table");
  });

  test.each([
    ["json", []],
    ["meeting", ["2026-12-08"]],
  ])("形の誤りがあると %s は1", (cmd, rest) => {
    const r = run([cmd, broken(), ...rest]);
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
  });
});

test.each([
  ["引数なし", []],
  ["無いファイル", ["check", "/nonexistent/issues.md"]],
])("%s は2", (_name, args) => {
  expect(run(args).code).toBe(2);
});

test("その日付の論点が無い meeting は1", () => {
  const r = run(["meeting", valid, "2030-01-01"]);
  expect(r.code).toBe(1);
  expect(r.stdout).toBe("");
});

test("見本の一覧は check を通る", () => {
  expect(run(["check", valid]).stderr).toBe("");
});

// REQUIRED と ALWAYS は SKILL.md の欄の表の「要る論点」の写し。表と食い違ったら落とす
test("状態ごとに要る欄は、SKILL.md の欄の表と同じ", () => {
  const skill = readFileSync(join(import.meta.dir, "SKILL.md"), "utf-8");
  const table = skill.slice(skill.indexOf("| 欄 | 書くこと | 要る論点 |"));
  const rows = table.split("\n").slice(2).filter((l) => l.startsWith("| ")).map((l) => l.split("|").map((c) => c.trim()));
  const expected = new Map<Status, Set<string>>(STATUSES.map((st) => [st, new Set()]));
  for (const [, names = "", , who = ""] of rows) {
    const fields = names.split("、").filter((f) => f !== "見出し");
    const statuses = who === "全部" ? STATUSES : who.endsWith("以外") ? STATUSES.filter((st) => !who.startsWith(st)) : STATUSES.filter((st) => who.includes(st));
    for (const st of statuses) for (const f of fields) expected.get(st)?.add(f);
  }
  for (const st of STATUSES) {
    expect([...(expected.get(st) ?? [])].sort()).toEqual([...ALWAYS, ...REQUIRED[st]].sort());
  }
});
