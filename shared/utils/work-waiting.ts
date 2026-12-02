import type { WorkNode } from '../types/work-tree.ts'

/**
 * How many things wait for Ricardo in these nodes, counted one way everywhere (the node's line, the board and the sidebar badge):
 * an open PR node counts once and so does an open decision or question node; leads (topics, repos) count nothing themselves.
 * Finished PRs and answered items do not count.
 */
export function waitingOf(nodes: Iterable<WorkNode>): number {
  let sum = 0
  for (const n of nodes) {
    if (n.kind === 'pr' || n.kind === 'item') sum += n.waitsForYou && n.done === null ? 1 : 0
  }
  return sum
}
