#!/usr/bin/env bun
// 論点の一覧（notes/issues.md）を読み、形を検査し、ほかの形の材料を出す。
//
//   bun ~/.claude/skills/issue-analysis/issues.ts check <issues.md>
//   bun ~/.claude/skills/issue-analysis/issues.ts json <issues.md>
//   bun ~/.claude/skills/issue-analysis/issues.ts meeting <issues.md> <YYYY-MM-DD>
//
// 形は SKILL.md の「論点の一覧の形」にある。この Markdown が論点の唯一の情報源で、HTMLの一覧、ボードの論点の木、
// 会議の資料の論点の表は、プロジェクトのスクリプトが json か meeting の出力から作る。
// WHY 1つに寄せる: プロジェクトごとに読み方を書くと、同じ一覧が出す先によって違って読まれる
//
// 終わりのコード: 0 は誤りなし。1 は形の誤りがある（全部を行番号つきで出す）か、meeting でその日付の「会議」の行がある論点が無い。
// 2 は引数の誤りかファイルが無い。
import { existsSync, readFileSync } from "node:fs";
import { LIMIT, textWidth } from "../compose-doc/scripts/doc";

export const STATUSES = ["案あり", "調べれば案が出せる", "情報待ち", "判断待ち", "決まった"] as const;
export type Status = (typeof STATUSES)[number];
const IMPORTANCES = ["高", "中", "低"] as const;
type Importance = (typeof IMPORTANCES)[number];
const GOALS = ["決める", "この方針で合意する", "候補を出す", "決める人と期限を決める"] as const;
type Goal = (typeof GOALS)[number];
const FIELDS = ["上", "状態", "重要度", "決める人", "期限", "選択肢", "推す案", "根拠", "しきい値", "崩す確認", "聞くこと", "次の一手", "調査", "会議"] as const;
export type Field = (typeof FIELDS)[number];

/** 状態ごとに要る欄。SKILL.md の欄の表の「要る論点」の写しで、表と食い違うと統合テストが落ちる。子を持つ論点には ALWAYS だけを求める */
export const ALWAYS: readonly Field[] = ["状態", "重要度", "決める人", "期限"];
export const REQUIRED: Record<Status, readonly Field[]> = {
  案あり: ["選択肢", "推す案", "根拠", "崩す確認", "次の一手"],
  調べれば案が出せる: ["次の一手"],
  情報待ち: ["聞くこと", "次の一手"],
  判断待ち: ["選択肢", "推す案", "根拠", "しきい値", "崩す確認", "次の一手"],
  決まった: ["推す案", "根拠"],
};

type Meeting = { date: string; goal: Goal };
type Issue = {
  id: string;
  title: string;
  /** 見出しの行番号（1から） */
  line: number;
  parent?: string;
  status: Status;
  importance: Importance;
  owner: string;
  due: string;
  options: string[];
  pick?: string;
  reason?: string;
  threshold?: string;
  falsifier?: string;
  ask?: string;
  next?: string;
  research?: string;
  meetings: Meeting[];
};
/** issues は木の順（根をファイルの順に、子を親の直後にファイルの順で並べた深さ優先） */
export type IssueList = { asOf?: string; issues: Issue[] };

export const isDate = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
};

type Raw = { id: string; title: string; line: number; fields: Map<Field, { value: string; line: number }>; meetings: { value: string; line: number }[] };

const oneOf = <T extends string>(xs: readonly T[], v: string): T | undefined => xs.find((x) => x === v);

export function parseIssues(md: string): { ok: true; list: IssueList } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const fail = (line: number, msg: string) => errors.push(`${line}: ${msg}`);
  const raws: Raw[] = [];
  let asOf: string | undefined;
  let sawTitle = false;

  md.split("\n").forEach((text, i) => {
    const line = i + 1;
    const s = text.trimEnd();
    if (s.trim() === "") return;
    const cur = raws.at(-1);
    if (!cur) {
      if (/^# \S/.test(s) && !sawTitle) {
        sawTitle = true;
        return;
      }
      const at = /^時点: (.+)$/.exec(s);
      if (at && asOf === undefined) {
        asOf = at[1];
        return;
      }
    }
    const head = /^## (\S+)(?: +(.*))?$/.exec(s);
    if (head) {
      const [, id = "", title = ""] = head;
      if (!/^[A-Za-z0-9-]+$/.test(id)) fail(line, `id「${id}」は英数字と - で書く`);
      if (title.trim() === "") fail(line, `論点「${id}」に題が無い。「## <id> <題>」で書く`);
      raws.push({ id, title: title.trim(), line, fields: new Map(), meetings: [] });
      return;
    }
    const item = /^- ([^:]+): ?(.*)$/.exec(s);
    if (item && cur) {
      const [, name = "", value = ""] = item;
      const field = oneOf(FIELDS, name.trim());
      if (!field) {
        fail(line, `知らない欄「${name.trim()}」（書ける欄: ${FIELDS.join("、")}）`);
        return;
      }
      if (value.trim() === "") {
        fail(line, `欄「${field}」の値が空`);
        return;
      }
      if (field === "会議") {
        cur.meetings.push({ value: value.trim(), line });
        return;
      }
      if (cur.fields.has(field)) {
        fail(line, `欄「${field}」を2回書いている（会議のほかは1回だけ）`);
        return;
      }
      cur.fields.set(field, { value: value.trim(), line });
      return;
    }
    fail(line, cur ? "欄の外の段落。「- 欄: 値」で書くか、長い説明は調査のファイルに書いてリンクする" : "最初の論点の前に書けるのは「# 題」と「時点: 」の行だけ");
  });

  const ids = new Map<string, Raw>();
  for (const r of raws) {
    const seen = ids.get(r.id);
    if (seen) fail(r.line, `id「${r.id}」が ${seen.line} 行目の論点と重なる`);
    else ids.set(r.id, r);
  }

  if (asOf === undefined) fail(1, "「時点: 」の行が無い。どの議事録まで写したかを、最初の論点より前に書く");

  // 子を持つ論点（木の枝）は下の論点を束ねる問いなので、状態ごとに要る欄を求めない
  const branches = new Set(raws.flatMap((r) => r.fields.get("上")?.value ?? []));

  const issues: Issue[] = raws.map((r) => {
    // 題は会議の論点の表（compose-doc の table）の欄にそのまま出るので、その欄の上限で止める
    const w = textWidth(r.title);
    if (w > LIMIT.cell) fail(r.line, `題が${w}字で、会議の論点の表の欄の上限${LIMIT.cell}字を超える。問いを縮める`);
    const get = (f: Field) => r.fields.get(f)?.value;
    const status = oneOf(STATUSES, get("状態") ?? "");
    const statusRaw = r.fields.get("状態");
    if (statusRaw && !status) fail(statusRaw.line, `状態「${statusRaw.value}」は決まりの外（${STATUSES.join("、")}のどれか）`);
    const importance = oneOf(IMPORTANCES, get("重要度") ?? "");
    const impRaw = r.fields.get("重要度");
    if (impRaw && !importance) fail(impRaw.line, `重要度「${impRaw.value}」は決まりの外（${IMPORTANCES.join("、")}のどれか）`);
    const dueRaw = r.fields.get("期限");
    if (dueRaw && !isDate(dueRaw.value)) fail(dueRaw.line, `期限「${dueRaw.value}」が実在する YYYY-MM-DD の日でない`);

    // 状態が読めないときは、どの状態でも要る欄だけを確かめる
    const required = [...ALWAYS, ...(status && !branches.has(r.id) ? REQUIRED[status] : [])];
    const missing = required.filter((f) => !r.fields.has(f));
    if (missing.length > 0) fail(r.line, `論点「${r.id}」に、${status ? `状態「${status}」で` : ""}要る欄が無い: ${missing.join("、")}`);

    const options = (get("選択肢") ?? "").split(" / ").map((o) => o.trim()).filter((o) => o !== "");
    const pickRaw = r.fields.get("推す案");
    if (pickRaw && r.fields.has("選択肢") && !options.includes(pickRaw.value)) {
      fail(pickRaw.line, `推す案「${pickRaw.value}」が選択肢（${options.join(" / ")}）に無い`);
    }

    const meetings = r.meetings.flatMap(({ value, line }): Meeting[] => {
      const m = /^(\S+) (.+)$/.exec(value);
      const date = m?.[1] ?? value;
      if (!isDate(date)) {
        fail(line, `会議の日付「${date}」が実在する YYYY-MM-DD の日でない。「会議: YYYY-MM-DD 今日のゴール」で書く`);
        return [];
      }
      const goal = oneOf(GOALS, (m?.[2] ?? "").trim());
      if (!goal) {
        fail(line, `今日のゴール「${(m?.[2] ?? "").trim()}」は決まりの外（${GOALS.join("、")}のどれか）`);
        return [];
      }
      return [{ date, goal }];
    });
    const dates = r.meetings.map((m) => /^\S+/.exec(m.value)?.[0] ?? "");
    r.meetings.forEach((m, i) => {
      if (dates.indexOf(dates[i] ?? "") !== i) fail(m.line, `会議「${dates[i]}」を2回書いている。同じ会議のゴールは1つにする`);
    });

    const parentRaw = r.fields.get("上");
    if (parentRaw && !ids.has(parentRaw.value)) fail(parentRaw.line, `上「${parentRaw.value}」の論点が無い`);

    // 状態と重要度が読めないときの代わりの値は、誤りがあるので parseIssues が返さない
    const issue: Issue = {
      id: r.id,
      title: r.title,
      line: r.line,
      status: status ?? "情報待ち",
      importance: importance ?? "低",
      owner: get("決める人") ?? "",
      due: get("期限") ?? "",
      options,
      meetings,
    };
    const parent = get("上");
    if (parent !== undefined) issue.parent = parent;
    const pick = get("推す案");
    if (pick !== undefined) issue.pick = pick;
    const reason = get("根拠");
    if (reason !== undefined) issue.reason = reason;
    const threshold = get("しきい値");
    if (threshold !== undefined) issue.threshold = threshold;
    const falsifier = get("崩す確認");
    if (falsifier !== undefined) issue.falsifier = falsifier;
    const ask = get("聞くこと");
    if (ask !== undefined) issue.ask = ask;
    const next = get("次の一手");
    if (next !== undefined) issue.next = next;
    const research = get("調査");
    if (research !== undefined) issue.research = research;
    return issue;
  });

  // 循環: 上をたどって自分に戻る論点。1つの輪は、その輪の最初の論点で1回だけ出す
  const parentOf = new Map(issues.map((x) => [x.id, x.parent]));
  const parentLine = new Map(raws.map((r) => [r.id, r.fields.get("上")?.line ?? r.line]));
  const reported = new Set<string>();
  for (const x of issues) {
    const path: string[] = [];
    let cur: string | undefined = x.id;
    while (cur !== undefined && !path.includes(cur)) {
      path.push(cur);
      cur = parentOf.get(cur);
    }
    if (cur === x.id && !reported.has(x.id)) {
      path.forEach((p) => reported.add(p));
      fail(parentLine.get(x.id) ?? x.line, `上をたどると循環する: ${[...path, x.id].join(" → ")}`);
    }
  }

  if (errors.length > 0) {
    // 行の順に並べる。行番号の数で比べる
    const lineOf = (e: string) => Number(e.slice(0, e.indexOf(":")));
    return { ok: false, errors: errors.sort((a, b) => lineOf(a) - lineOf(b)) };
  }
  const list: IssueList = { issues: treeOrder(issues) };
  if (asOf !== undefined) list.asOf = asOf;
  return { ok: true, list };
}

function treeOrder(issues: Issue[]): Issue[] {
  const children = new Map<string | undefined, Issue[]>();
  for (const x of issues) children.set(x.parent, [...(children.get(x.parent) ?? []), x]);
  const out: Issue[] = [];
  const walk = (parent: string | undefined) => {
    for (const x of children.get(parent) ?? []) {
      out.push(x);
      walk(x.id);
    }
  };
  walk(undefined);
  return out;
}

export function toJson(list: IssueList) {
  const depthOf = (x: Issue): number => {
    const parent = list.issues.find((p) => p.id === x.parent);
    return parent ? depthOf(parent) + 1 : 0;
  };
  const counts = Object.fromEntries(STATUSES.map((s) => [s, list.issues.filter((x) => x.status === s).length]));
  return {
    asOf: list.asOf ?? null,
    counts,
    issues: list.issues.map((x) => ({
      ...x,
      parent: x.parent ?? null,
      children: list.issues.filter((c) => c.parent === x.id).map((c) => c.id),
      depth: depthOf(x),
    })),
  };
}

/** compose-doc の render.ts が読む table のブロック。client-meeting-prep の論点の表にそのまま入れる */
export function meetingTable(list: IssueList, date: string) {
  const rows = list.issues.flatMap((x) => x.meetings.filter((m) => m.date === date).map((m) => [x.title, x.pick ?? "", m.goal]));
  return { type: "table", cols: ["論点", "推す案", "今日のゴール"], rows };
}

type Io = { out: (s: string) => void; err: (s: string) => void };
const USAGE = "使い方: bun ~/.claude/skills/issue-analysis/issues.ts check|json <issues.md> / meeting <issues.md> <YYYY-MM-DD>";

export function main(argv: string[], io: Io): number {
  const [cmd, file, date] = argv;
  const arity = cmd === "meeting" ? 3 : 2;
  if ((cmd !== "check" && cmd !== "json" && cmd !== "meeting") || argv.length !== arity || file === undefined) {
    io.err(USAGE);
    return 2;
  }
  if (cmd === "meeting" && (date === undefined || !isDate(date))) {
    io.err(`日付「${date ?? ""}」が実在する YYYY-MM-DD の日でない`);
    return 2;
  }
  if (!existsSync(file)) {
    io.err(`${file} が無い`);
    return 2;
  }
  const parsed = parseIssues(readFileSync(file, "utf-8"));
  if (!parsed.ok) {
    io.err(`${file}: 形の誤りが${parsed.errors.length}件`);
    for (const e of parsed.errors) io.err(`  ${file}:${e}`);
    return 1;
  }
  switch (cmd) {
    case "check":
      io.out(`${file}: 通過（論点${parsed.list.issues.length}件）`);
      return 0;
    case "json":
      io.out(JSON.stringify(toJson(parsed.list), null, 2));
      return 0;
    case "meeting": {
      const table = meetingTable(parsed.list, date ?? "");
      // 空の表は render.ts が通さない（table は行が1件以上要る）ので、ここで止める
      if (table.rows.length === 0) {
        io.err(`${file}: 「会議: ${date} …」の行がある論点が無い`);
        return 1;
      }
      io.out(JSON.stringify(table, null, 2));
      return 0;
    }
    default:
      cmd satisfies never;
      return 2;
  }
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2), { out: (s) => console.log(s), err: (s) => console.error(s) }));
}
