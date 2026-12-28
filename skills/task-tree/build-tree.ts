// 使い方:
//   bun build-tree.ts <ボードのファイル> <tree の JSON のファイル>   初めて描く（template で節と矢印を作り、並べる）
//   bun build-tree.ts <ボードのファイル> <tree の id> [--after <節>=<兄弟>]…  並べ直す（ボードの今の節と矢印をそのまま使う）
//     --after: 足した節を、同じ親の兄弟のすぐ後に置く。渡さない節は、今のボードの上から順に並べる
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

const [board, source, ...rest] = process.argv.slice(2);
const USAGE = "使い方: bun build-tree.ts <ボードのファイル> <tree の JSON のファイル | tree の id [--after <節>=<兄弟>]…>";
if (!board || !source) {
	console.error(USAGE);
	process.exit(1);
}
// WHY --after: 兄弟の順は y 座標から読むので、xwb add --in で足した節は枠の上のほうに入り、先頭の兄弟になった。
// 置き場所が座標の副作用で決まり、狙った位置に入れるには y を手で書き換えるしかなかった（2026-12、retro cgcp34）
const after = new Map<string, string>();
for (let i = 0; i < rest.length; i += 2) {
	const [node, sibling] = (rest[i + 1] ?? "").split("=");
	if (rest[i] !== "--after" || !node || !sibling || source.endsWith(".json")) {
		console.error(USAGE);
		process.exit(1);
	}
	after.set(node, sibling);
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
const placed = new Set<string>();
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
	for (const [node, sibling] of after) {
		if (!children.includes(node) && !children.includes(sibling)) continue;
		if (!children.includes(node) || !children.includes(sibling) || node === sibling) {
			console.error(`--after ${node}=${sibling}: ${node} と ${sibling} は同じ親（${id}）の子でない`);
			process.exit(1);
		}
		children.splice(children.indexOf(node), 1);
		children.splice(children.indexOf(sibling) + 1, 0, node);
		placed.add(node);
	}
	if (children.length > 0) edges.set(id, children);
	for (const c of children) visit(c);
};
visit(rootId);
const unplaced = [...after.keys()].filter((n) => !placed.has(n));
if (unplaced.length > 0) {
	console.error(`--after の節が tree ${treeId} の中に無い: ${unplaced.join(", ")}`);
	process.exit(1);
}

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
