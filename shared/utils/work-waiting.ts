import type { WorkNode } from '../types/work-tree.ts'

/**
 * How many things wait for Ricardo in these nodes, counted one way everywhere (the node's line, the board and the sidebar badge):
 * an open PR or decision node counts once, a lead (topic or repo) counts its own open rows. Finished rows and PRs do not count.
 */
export function waitingOf(nodes: Iterable<WorkNode>): number {
  let sum = 0
  for (const n of nodes) {
    if (n.kind === 'pr' || n.kind === 'item') sum += n.waitsForYou && n.done === null ? 1 : 0
    else if (n.kind === 'group' || n.kind === 'repo') sum += n.items.filter(i => i.done === null).length
  }
  return sum
}
