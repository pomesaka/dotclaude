import { expect, test } from "bun:test";
import { layoutTree, type TreeNode } from "./layout";

const e = (...xs: [string, string[]][]) => xs;
const n = (id: string, sticky = false): [string, TreeNode] => [id, { id, sticky }];

test.each([
	{
		name: "葉は上から順に積み、親は子の真ん中に置く",
		nodes: [n("t-1"), n("t-2", true), n("t-3", true)],
		edges: e(["t-1", ["t-2", "t-3"]]),
		want: { "t-2": { x: 364, y: 188 }, "t-3": { x: 364, y: 312 }, "t-1": { x: 24, y: 266 } },
	},
	{
		name: "鎖は深さごとに右へずれる",
		nodes: [n("t-1"), n("t-2"), n("t-3", true)],
		edges: e(["t-1", ["t-2"]], ["t-2", ["t-3"]]),
		want: { "t-3": { x: 704, y: 188 }, "t-2": { x: 364, y: 204 }, "t-1": { x: 24, y: 204 } },
	},
])("$name", ({ nodes, edges, want }) => {
	const ops = layoutTree(new Map(nodes), new Map(edges), "t-1", { id: "t", y: 100 });
	for (const [id, pos] of Object.entries(want)) {
		const op = ops.find((o) => o.id === id);
		expect({ x: op?.patch.x, y: op?.patch.y }).toEqual(pos);
	}
});
