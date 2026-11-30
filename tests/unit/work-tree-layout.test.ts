import { describe, expect, it } from 'vitest'
import type { WorkEdge, WorkNode, WorkNodeKind } from '../../shared/types/work-tree'
import { layoutWorkTree, NODE_SIZE } from '../../app/utils/work-tree-layout'

const node = (id: string, kind: WorkNodeKind = 'task'): WorkNode => ({
  id, kind, title: id, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, count: 1, status: null, tasks: 0, waiting: 0, links: [], url: null, route: null,
})
const edge = (source: string, target: string): WorkEdge => ({ id: `${source}->${target}`, source, target, kind: 'structure' })

describe('the work tree layout', () => {
  it('puts a child below its parent and gives every node a place', () => {
    const nodes = [node('a', 'card'), node('b'), node('c', 'pr')]
    const positions = layoutWorkTree(nodes, [edge('a', 'b'), edge('b', 'c')])
    expect([...positions.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(positions.get('b')!.y).toBeGreaterThan(positions.get('a')!.y)
    expect(positions.get('c')!.y).toBeGreaterThan(positions.get('b')!.y)
  })

  it('never lets two nodes overlap, also for many siblings and a shared child', () => {
    const nodes = [node('root', 'card'), ...Array.from({ length: 12 }, (_, i) => node(`t${i}`)), node('shared', 'pr')]
    const edges = [...nodes.filter(n => n.id.startsWith('t')).map(n => edge('root', n.id)), edge('t0', 'shared'), edge('t5', 'shared')]
    const positions = layoutWorkTree(nodes, edges)
    const boxes = nodes.map(n => ({ ...positions.get(n.id)!, ...NODE_SIZE[n.kind] }))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!
        const b = boxes[j]!
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
        expect(apart, `${nodes[i]!.id} and ${nodes[j]!.id}`).toBe(true)
      }
    }
  })

  it('ignores an edge to a node that is not there', () => {
    expect(layoutWorkTree([node('a')], [edge('a', 'missing')]).size).toBe(1)
  })
})
