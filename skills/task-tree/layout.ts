// xwb の tree の節を、文字が収まる大きさで並べ直す位置を求める。
// xwb template の tree は節の大きさが固定で、付箋の欄（題名と本文）を持つ節は文字があふれるため。

export type TreeNode = { id: string; sticky: boolean };
export type SetOp = { op: "set"; id: string; patch: Record<string, number> };

const COLUMN = 340;
const LEFT = 24;
const TOP_PAD = 88; // 題名の下から
const GAP = 20;
const GROUP_GAP = 24;

function size(node: TreeNode, depth: number): { w: number; h: number } {
	if (node.sticky) return { w: 300, h: 104 };
	return { w: depth === 0 ? 220 : 250, h: 72 };
}

// edges は親の id から子の id の並び。frame は tree を囲む枠の id と y。
export function layoutTree(
	nodes: Map<string, TreeNode>,
	edges: Map<string, string[]>,
	rootId: string,
	frame: { id: string; y: number },
): SetOp[] {
	const ops: SetOp[] = [];
	let y = frame.y + TOP_PAD;
	let maxDepth = 0;
	const place = (id: string, depth: number): number => {
		const node = nodes.get(id);
		if (!node) throw new Error(`節 ${id} が見つからない`);
		maxDepth = Math.max(maxDepth, depth);
		const { w, h } = size(node, depth);
		const x = LEFT + depth * COLUMN;
		const children = edges.get(id) ?? [];
		if (children.length === 0) {
			ops.push({ op: "set", id, patch: { x, y, w, h } });
			const center = y + h / 2;
			y += h + GAP;
			return center;
		}
		const centers = children.map((c) => place(c, depth + 1));
		y += GROUP_GAP;
		const first = centers[0] ?? 0;
		const last = centers[centers.length - 1] ?? 0;
		const center = (first + last) / 2;
		ops.push({ op: "set", id, patch: { x, y: Math.round(center - h / 2), w, h } });
		return center;
	};
	place(rootId, 0);
	ops.push({
		op: "set",
		id: frame.id,
		patch: { w: LEFT + maxDepth * COLUMN + 300 + LEFT, h: y - frame.y },
	});
	return ops;
}
