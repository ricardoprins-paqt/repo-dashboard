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

/**
 * Places the nodes top to bottom: what must happen first at the top, what waits for it below, nothing overlapping. The result is
 * the top-left corner of each node, which is what Vue Flow wants.
 */
export function layoutWorkTree(nodes: WorkNode[], edges: WorkEdge[]): Map<string, Position> {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'TB', nodesep: 24, ranksep: 70, marginx: 20, marginy: 20 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) graph.setNode(n.id, { ...NODE_SIZE[n.kind] })
  for (const e of edges) if (graph.hasNode(e.source) && graph.hasNode(e.target)) graph.setEdge(e.source, e.target)
  dagre.layout(graph)
  const out = new Map<string, Position>()
  for (const n of nodes) {
    const placed = graph.node(n.id)
    const size = NODE_SIZE[n.kind]
    out.set(n.id, { x: Math.round(placed.x - size.width / 2), y: Math.round(placed.y - size.height / 2) })
  }
  return out
}
