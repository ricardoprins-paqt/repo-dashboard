import dagre from '@dagrejs/dagre'
import type { WorkEdge, WorkNode, WorkNodeKind } from '#shared/types/work-tree'

/** A node's size on the canvas, by kind; Vue Flow draws the real node at this size. */
export const NODE_SIZE: Record<WorkNodeKind, { width: number, height: number }> = {
  card: { width: 280, height: 128 },
  repo: { width: 280, height: 96 },
  pr: { width: 280, height: 128 },
  group: { width: 280, height: 110 },
  item: { width: 280, height: 128 },
  release: { width: 280, height: 112 },
}

export interface Size { width: number, height: number }

/**
 * A first guess of a node's size from its text: the title wraps at about 34 characters (three lines at most) and the links wrap
 * three to a line. The page measures the real size once the node is drawn and lays out again with it.
 */
export function estimateSize(n: WorkNode): Size {
  const min = NODE_SIZE[n.kind]
  const titleLines = Math.min(3, Math.max(1, Math.ceil(n.title.length / 34)))
  const linkRows = Math.ceil(n.links.length / 3)
  const merge = n.merge && !n.done ? 16 : 0
  const rows = merge + Math.min(3, n.items.length) * 32 + (n.items.length > 3 ? 16 : 0) + Math.min(3, n.sessions.length) * 16
  const extra = (titleLines - 2) * 16 + Math.max(0, linkRows - 1) * 16 + (n.kind !== 'pr' ? 16 : 0) + rows
  return { width: min.width, height: Math.max(min.height, min.height + extra) }
}

export interface Position { x: number, y: number }

/** A parent with many leaf children: the leaves sit in a grid inside a box under it, not in one long row. */
export interface LayoutGroup {
  id: string
  parent: string
  x: number
  y: number
  width: number
  height: number
  /** All the leaves, the ones that are drawn (`shown`) and how many are folded away. */
  total: number
  hidden: number
  /** What the leaves are: "pull requests", "items", "nodes". */
  noun: string
  /** How many of them wait for Ricardo. */
  waiting: number
  expanded: boolean
}

export interface WorkLayout {
  /** The top-left corner of each node, which is what Vue Flow wants. */
  positions: Map<string, Position>
  /** The route of each edge (by edge id) as points from the source to the target, drawn around the nodes in between. */
  routes: Map<string, Position[]>
  groups: LayoutGroup[]
  /** Leaves folded away in a group: not drawn. */
  hidden: Set<string>
  /** The edges to draw: a grouped parent has one edge to its box, not one per leaf. */
  edges: WorkEdge[]
  /** The size each node was laid out with. */
  sizes: Map<string, Size>
}

/** A parent with at least this many leaf children gets a grid. */
export const GROUP_FROM = 6
const COLUMNS = 4
/** A grid shows this many rows until it is unfolded. */
const FOLDED_ROWS = 2
const CELL_GAP = 16
const BOX_PAD = 12
const BOX_HEADER = 36
const BOX_FOOTER = 40

export const groupId = (parent: string) => `group:${parent}`

function nounOf(leaves: WorkNode[]): string {
  const kinds = new Set(leaves.map(n => n.kind))
  if (kinds.size === 1 && kinds.has('pr')) return 'pull requests'
  if (kinds.size === 1 && kinds.has('repo')) return 'repos'
  return 'nodes'
}

/** What waits for Ricardo first, then the oldest. */
function byAttention(a: WorkNode, b: WorkNode): number {
  if (a.waitsForYou !== b.waitsForYou) return a.waitsForYou ? -1 : 1
  return (a.since ?? '9999').localeCompare(b.since ?? '9999')
}

/**
 * Places the nodes top to bottom: what must happen first at the top, what waits for it below, nothing overlapping. The edges
 * come with their own route: dagre sends a long edge through free space between the nodes, so a line never crosses a node.
 * A parent with many leaf children (`GROUP_FROM` or more, each hanging under that parent only) gets them in a grid of four
 * columns inside one box, ordered by what waits for Ricardo and then by age, so a row never gets long; the grid shows two rows
 * until it is unfolded (`expanded` has the group ids).
 */
export function layoutWorkTree(nodes: WorkNode[], edges: WorkEdge[], expanded: ReadonlySet<string> = new Set(), measured: ReadonlyMap<string, Size> = new Map()): WorkLayout {
  const sizeOf = (n: WorkNode): Size => measured.get(n.id) ?? estimateSize(n)
  const byId = new Map(nodes.map(n => [n.id, n]))
  const valid = edges.filter(e => byId.has(e.source) && byId.has(e.target))
  const outgoing = new Map<string, WorkEdge[]>()
  const incoming = new Map<string, WorkEdge[]>()
  for (const e of valid) {
    outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e])
    incoming.set(e.target, [...(incoming.get(e.target) ?? []), e])
  }

  // The leaves that can be grouped under their parent.
  const leavesOf = new Map<string, WorkNode[]>()
  for (const n of nodes) {
    const parents = incoming.get(n.id) ?? []
    if (n.kind === 'card' || outgoing.has(n.id) || parents.length !== 1) continue
    const parent = parents[0]!.source
    leavesOf.set(parent, [...(leavesOf.get(parent) ?? []), n])
  }
  const grouped = new Map<string, WorkNode[]>()
  for (const [parent, leaves] of leavesOf) if (leaves.length >= GROUP_FROM) grouped.set(parent, [...leaves].sort(byAttention))

  const inGroup = new Set([...grouped.values()].flat().map(n => n.id))
  const sizes = new Map<string, { width: number, height: number }>()
  const boxes: Array<LayoutGroup & { leaves: WorkNode[], cell: { width: number, height: number }, edgeKind: WorkEdge['kind'] }> = []
  for (const [parent, leaves] of grouped) {
    const id = groupId(parent)
    const isOpen = expanded.has(id)
    const foldedAt = COLUMNS * FOLDED_ROWS
    const shown = isOpen || leaves.length <= foldedAt ? leaves : leaves.slice(0, foldedAt)
    const cell = { width: Math.max(...leaves.map(n => sizeOf(n).width)), height: Math.max(...leaves.map(n => sizeOf(n).height)) }
    const columns = Math.min(COLUMNS, shown.length)
    const rows = Math.ceil(shown.length / columns)
    const foldable = leaves.length > foldedAt
    const width = BOX_PAD * 2 + columns * cell.width + (columns - 1) * CELL_GAP
    const height = BOX_HEADER + BOX_PAD + rows * cell.height + (rows - 1) * CELL_GAP + BOX_PAD + (foldable ? BOX_FOOTER : 0)
    const kinds = new Set((outgoing.get(parent) ?? []).filter(e => leaves.some(l => l.id === e.target)).map(e => e.kind))
    sizes.set(id, { width, height })
    boxes.push({
      id, parent, x: 0, y: 0, width, height, total: leaves.length, hidden: leaves.length - shown.length, noun: nounOf(leaves),
      waiting: leaves.filter(l => l.waitsForYou).length, expanded: isOpen, leaves: shown, cell, edgeKind: kinds.size === 1 ? [...kinds][0]! : 'structure',
    })
  }

  // The edges to draw and lay out: the leaves' edges become one edge to their box.
  const drawn: WorkEdge[] = valid.filter(e => !inGroup.has(e.target))
  for (const box of boxes) drawn.push({ id: `${box.parent}->${box.id}`, source: box.parent, target: box.id, kind: box.edgeKind })

  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'TB', nodesep: 36, ranksep: 90, edgesep: 24, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) if (!inGroup.has(n.id)) graph.setNode(n.id, { ...sizeOf(n) })
  for (const box of boxes) graph.setNode(box.id, { ...sizes.get(box.id)! })
  for (const e of drawn) graph.setEdge(e.source, e.target)
  dagre.layout(graph)

  const positions = new Map<string, Position>()
  for (const n of nodes) {
    if (inGroup.has(n.id)) continue
    const placed = graph.node(n.id)
    const size = sizeOf(n)
    positions.set(n.id, { x: Math.round(placed.x - size.width / 2), y: Math.round(placed.y - size.height / 2) })
  }
  const hidden = new Set<string>()
  for (const box of boxes) {
    const placed = graph.node(box.id)
    box.x = Math.round(placed.x - box.width / 2)
    box.y = Math.round(placed.y - box.height / 2)
    const columns = Math.min(COLUMNS, box.leaves.length)
    box.leaves.forEach((leaf, i) => {
      positions.set(leaf.id, {
        x: box.x + BOX_PAD + (i % columns) * (box.cell.width + CELL_GAP),
        y: box.y + BOX_HEADER + BOX_PAD + Math.floor(i / columns) * (box.cell.height + CELL_GAP),
      })
    })
    for (const leaf of grouped.get(box.parent)!) if (!box.leaves.includes(leaf)) hidden.add(leaf.id)
  }

  const routes = new Map<string, Position[]>()
  for (const e of drawn) {
    const points = (graph.edge(e.source, e.target) as { points?: Position[] } | undefined)?.points
    if (points?.length) routes.set(e.id, points.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })))
  }
  const groups: LayoutGroup[] = boxes.map(({ leaves: _leaves, cell: _cell, edgeKind: _kind, ...rest }) => rest)
  const nodeSizes = new Map(nodes.map(n => [n.id, sizeOf(n)]))
  return { positions, routes, groups, hidden, edges: drawn, sizes: nodeSizes }
}

/** An SVG path through the points with rounded corners. */
export function roundedPath(points: Position[], radius = 10): string {
  if (points.length < 2) return ''
  const first = points[0]!
  let d = `M ${first.x} ${first.y}`
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1]!
    const corner = points[i]!
    const after = points[i + 1]!
    const lengthBefore = Math.hypot(corner.x - before.x, corner.y - before.y)
    const lengthAfter = Math.hypot(after.x - corner.x, after.y - corner.y)
    const r = Math.min(radius, lengthBefore / 2, lengthAfter / 2)
    if (r < 1) {
      d += ` L ${corner.x} ${corner.y}`
      continue
    }
    const start = { x: corner.x + ((before.x - corner.x) / lengthBefore) * r, y: corner.y + ((before.y - corner.y) / lengthBefore) * r }
    const end = { x: corner.x + ((after.x - corner.x) / lengthAfter) * r, y: corner.y + ((after.y - corner.y) / lengthAfter) * r }
    d += ` L ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${corner.x} ${corner.y} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`
  }
  const last = points[points.length - 1]!
  return `${d} L ${last.x} ${last.y}`
}

/** A parent with more children that have children of their own than this folds the others away. */
export const FOLD_FROM = 12

/**
 * Folds the branches of a parent with many children (a card with thirty tasks): the first `FOLD_FROM` stay, what waits for Ricardo
 * first and then the oldest, the rest is hidden with everything only they lead to. The parent says how many are folded; a parent
 * in `unfolded` shows all. Leaves are not folded here: they sit in a grid.
 */
export function foldWideParents(nodes: WorkNode[], edges: WorkEdge[], unfolded: ReadonlySet<string> = new Set()): { nodes: WorkNode[], edges: WorkEdge[] } {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const outgoing = new Map<string, WorkEdge[]>()
  const incoming = new Map<string, WorkEdge[]>()
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue
    outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e])
    incoming.set(e.target, [...(incoming.get(e.target) ?? []), e])
  }
  const removed = new Set<string>()
  const patched = new Map<string, WorkNode>()
  for (const n of nodes) {
    const branches = (outgoing.get(n.id) ?? []).map(e => byId.get(e.target)!).filter(c => outgoing.has(c.id))
    if (branches.length <= FOLD_FROM) continue
    if (unfolded.has(n.id)) {
      patched.set(n.id, { ...n, unfolded: true })
      continue
    }
    const cut = [...branches].sort(byAttention).slice(FOLD_FROM)
    // What only the folded branches lead to goes with them.
    const gone = new Set(cut.map(c => c.id))
    let grew = true
    while (grew) {
      grew = false
      for (const [id, ins] of incoming) {
        if (gone.has(id) || id === n.id) continue
        if (ins.length && ins.every(e => gone.has(e.source))) {
          gone.add(id)
          grew = true
        }
      }
    }
    for (const id of gone) removed.add(id)
    patched.set(n.id, { ...n, folded: cut.length })
  }
  const kept = nodes.filter(n => !removed.has(n.id)).map(n => patched.get(n.id) ?? n)
  return { nodes: kept, edges: edges.filter(e => !removed.has(e.source) && !removed.has(e.target)) }
}
