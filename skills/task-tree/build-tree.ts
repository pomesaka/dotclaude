// 使い方:
//   bun build-tree.ts <ボードのファイル> <tree の JSON のファイル>   初めて描く（template で節と矢印を作り、並べる）
//   bun build-tree.ts <ボードのファイル> <tree の id>                並べ直す（ボードの今の節と矢印をそのまま使う）
// tree の JSON は xwb template の tree の形（kind, id, title, x, y, root）。
//
// 描いた後の元はボードだけにする。tree の JSON を残して直し続けると、ボードを直接直した分（xwb set、ブラウザでの直し）と
// 食い違い、描き直したときに消えた（2026-12-04）。並べ直しでは要素を消さず、位置と大きさだけを当てるので、
// 節の id、コメントの結び付き、ブラウザの畳みは残る。親子は矢印の from と to から読むので、xwb add で足した付箋と矢印も木に入る。
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { layoutTree, type SetOp, type TreeNode } from "./layout";

const XWB = join(homedir(), "github.com/pomesaka/xwhiteboard/bin/xwb");

function xwb(args: string[], stdin?: string): string {
	const r = Bun.spawnSync([XWB, ...args], { stdin: stdin === undefined ? "ignore" : Buffer.from(stdin) });
	const err = r.stderr.toString();
	if (r.exitCode !== 0) {
		console.error(`xwb ${args[0]} が失敗した: ${err}`);
		process.exit(1);
	}
	if (err) console.error(err.trimEnd());
	return r.stdout.toString();
}

type Element = { id: string; type?: string; title?: string | null; x?: number; y?: number; from?: string; to?: string };
function list(board: string): Element[] {
	const parsed: unknown = JSON.parse(xwb(["ls", board]));
	if (typeof parsed !== "object" || parsed === null || !("elements" in parsed) || !Array.isArray(parsed.elements)) {
		console.error("xwb ls の出力に elements が無い");
		process.exit(1);
	}
	return parsed.elements;
}

const [board, source] = process.argv.slice(2);
if (!board || !source) {
	console.error("使い方: bun build-tree.ts <ボードのファイル> <tree の JSON のファイル | tree の id>");
	process.exit(1);
}

let treeId: string;
if (source.endsWith(".json")) {
	if (!existsSync(source)) {
		console.error(`${source} が無い`);
		process.exit(1);
	}
	const spec: { id: string; x: number; y: number } = JSON.parse(readFileSync(source, "utf8"));
	if (typeof spec.id !== "string" || typeof spec.y !== "number" || typeof spec.x !== "number") {
		console.error("tree の JSON に id と x と y を書く");
		process.exit(1);
	}
	if (list(board).some((e) => e.id === spec.id)) {
		console.error(`${spec.id} はもうボードにある。直すときはボードを直して、bun build-tree.ts ${board} ${spec.id} で並べ直す`);
		process.exit(1);
	}
	xwb(["apply", board, "-"], JSON.stringify([{ op: "template", ...spec }]));
	// template は重なりを避けて枠を下へずらすことがあるので、指定の x と y へ戻す（中身も一緒に動く）
	xwb(["set", board, spec.id, JSON.stringify({ x: spec.x, y: spec.y })]);
	treeId = spec.id;
} else {
	treeId = source;
}

// 並べ直す。根（<id>-1）から矢印をたどって節と親子を読み、兄弟は今のボードの上から順に並べる
const els = list(board);
const byId = new Map(els.map((e) => [e.id, e]));
const frame = byId.get(treeId);
const rootId = `${treeId}-1`;
if (!frame || !byId.has(rootId)) {
	console.error(`${board} に tree ${treeId}（枠 ${treeId} と根 ${rootId}）が無い`);
	process.exit(1);
}
const arrows = els.filter((e) => e.type === "arrow" && e.from && e.to);
const nodes = new Map<string, TreeNode>();
const edges = new Map<string, string[]>();
const visit = (id: string) => {
	if (nodes.has(id)) {
		console.error(`矢印が ${id} に2回入る。木は節を共有できない`);
		process.exit(1);
	}
	const e = byId.get(id);
	nodes.set(id, { id, sticky: Boolean(e?.title) });
	const children = arrows
		.filter((a) => a.from === id)
		.map((a) => byId.get(a.to ?? ""))
		.filter((c): c is Element => c !== undefined && c.type === "shape")
		.sort((a, b) => (a.y ?? 0) - (b.y ?? 0))
		.map((c) => c.id);
	if (children.length > 0) edges.set(id, children);
	for (const c of children) visit(c);
};
visit(rootId);

const ops: SetOp[] = layoutTree(nodes, edges, rootId, { id: treeId, y: frame.y ?? 0 });
// xwb は動かした節が、まだ動かしていない節と重なると押し出すので、位置がそろうまで当て直す
const off = () => {
	const now = new Map(list(board).map((e) => [e.id, e.y]));
	return ops.filter((o) => o.patch.y !== undefined && now.get(o.id) !== o.patch.y).map((o) => o.id);
};
for (let i = 0; i < 4; i++) {
	xwb(["apply", board, "-"], JSON.stringify(ops));
	if (off().length === 0) break;
}
const stray = off();
if (stray.length > 0) console.error(`位置がそろわなかった節: ${stray.join(", ")}。xwb shot で見て直す`);
console.log(`${treeId}: 節 ${nodes.size} 個を並べた`);
const check = xwb(["check", board, "--style"]).trim();
console.log(check === "[]" ? "xwb check --style: 指摘なし" : `xwb check --style:\n${check}`);
