import dagre from '@dagrejs/dagre'
import type { WorkEdge, WorkNode, WorkNodeKind } from '#shared/types/work-tree'

/** A node's size on the canvas, by kind; Vue Flow draws the real node at this size. */
export const NODE_SIZE: Record<WorkNodeKind, { width: number, height: number }> = {
  card: { width: 280, height: 128 },
  task: { width: 280, height: 128 },
  pr: { width: 280, height: 128 },
  decision: { width: 280, height: 134 },
  question: { width: 280, height: 134 },
  review: { width: 280, height: 134 },
  conflict: { width: 280, height: 134 },
}

export interface Position { x: number, y: number }

export interface WorkLayout {
  /** The top-left corner of each node, which is what Vue Flow wants. */
  positions: Map<string, Position>
  /** The route of each edge (by edge id) as points from the source to the target, drawn around the nodes in between. */
  routes: Map<string, Position[]>
}

/**
 * Places the nodes top to bottom: what must happen first at the top, what waits for it below, nothing overlapping. The edges
 * come with their own route: dagre sends a long edge through free space between the nodes, so a line never crosses a node.
 */
export function layoutWorkTree(nodes: WorkNode[], edges: WorkEdge[]): WorkLayout {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'TB', nodesep: 36, ranksep: 90, edgesep: 24, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) graph.setNode(n.id, { ...NODE_SIZE[n.kind] })
  for (const e of edges) if (graph.hasNode(e.source) && graph.hasNode(e.target)) graph.setEdge(e.source, e.target)
  dagre.layout(graph)
  const positions = new Map<string, Position>()
  for (const n of nodes) {
    const placed = graph.node(n.id)
    const size = NODE_SIZE[n.kind]
    positions.set(n.id, { x: Math.round(placed.x - size.width / 2), y: Math.round(placed.y - size.height / 2) })
  }
  const routes = new Map<string, Position[]>()
  for (const e of edges) {
    if (!graph.hasNode(e.source) || !graph.hasNode(e.target)) continue
    const points = (graph.edge(e.source, e.target) as { points?: Position[] } | undefined)?.points
    if (points?.length) routes.set(e.id, points.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })))
  }
  return { positions, routes }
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
