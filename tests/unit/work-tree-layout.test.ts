import { describe, expect, it } from 'vitest'
import type { WorkEdge, WorkNode, WorkNodeKind } from '../../shared/types/work-tree'
import { layoutWorkTree, NODE_SIZE, roundedPath } from '../../app/utils/work-tree-layout'

const node = (id: string, kind: WorkNodeKind = 'task'): WorkNode => ({
  id, kind, title: id, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, count: 1, status: null, tasks: 0, waiting: 0, links: [], url: null, route: null,
})
const edge = (source: string, target: string): WorkEdge => ({ id: `${source}->${target}`, source, target, kind: 'structure' })

describe('the work tree layout', () => {
  it('puts a child below its parent and gives every node a place', () => {
    const nodes = [node('a', 'card'), node('b'), node('c', 'pr')]
    const { positions } = layoutWorkTree(nodes, [edge('a', 'b'), edge('b', 'c')])
    expect([...positions.keys()].sort()).toEqual(['a', 'b', 'c'])
    expect(positions.get('b')!.y).toBeGreaterThan(positions.get('a')!.y)
    expect(positions.get('c')!.y).toBeGreaterThan(positions.get('b')!.y)
  })

  it('never lets two nodes overlap, also for many siblings and a shared child', () => {
    const nodes = [node('root', 'card'), ...Array.from({ length: 12 }, (_, i) => node(`t${i}`)), node('shared', 'pr')]
    const edges = [...nodes.filter(n => n.id.startsWith('t')).map(n => edge('root', n.id)), edge('t0', 'shared'), edge('t5', 'shared')]
    const { positions } = layoutWorkTree(nodes, edges)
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
    expect(layoutWorkTree([node('a')], [edge('a', 'missing')]).positions.size).toBe(1)
  })
})

describe('the routes of the edges', () => {
  const crosses = (a: { x: number, y: number }, b: { x: number, y: number }, box: { x: number, y: number, width: number, height: number }) => {
    // A segment crosses a box when any of its sampled points is inside it.
    for (let t = 0.02; t < 0.98; t += 0.02) {
      const x = a.x + (b.x - a.x) * t
      const y = a.y + (b.y - a.y) * t
      if (x > box.x + 1 && x < box.x + box.width - 1 && y > box.y + 1 && y < box.y + box.height - 1) return true
    }
    return false
  }

  it('never runs through a node that is not its source or target, also for an edge that skips a level', () => {
    // card -> a -> b -> c, and card -> c skips two levels, with siblings next to the way.
    const nodes = [node('card', 'card'), node('a'), node('b'), node('c', 'pr'), node('x'), node('y'), node('z')]
    const edges = [edge('card', 'a'), edge('a', 'b'), edge('b', 'c'), edge('card', 'c'), edge('card', 'x'), edge('x', 'y'), edge('y', 'z'), edge('card', 'z')]
    const { positions, routes } = layoutWorkTree(nodes, edges)
    for (const e of edges) {
      const route = routes.get(e.id)!
      expect(route.length, e.id).toBeGreaterThanOrEqual(2)
      for (const other of nodes.filter(n => n.id !== e.source && n.id !== e.target)) {
        const box = { ...positions.get(other.id)!, ...NODE_SIZE[other.kind] }
        for (let i = 0; i < route.length - 1; i++) expect(crosses(route[i]!, route[i + 1]!, box), `${e.id} through ${other.id}`).toBe(false)
      }
    }
  })

  it('draws a path with rounded corners from the first to the last point', () => {
    const d = roundedPath([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 40, y: 50 }, { x: 40, y: 100 }])
    expect(d.startsWith('M 0 0')).toBe(true)
    expect(d.endsWith('L 40 100')).toBe(true)
    expect(d.match(/Q/g)).toHaveLength(2)
    expect(roundedPath([{ x: 0, y: 0 }])).toBe('')
    expect(roundedPath([{ x: 0, y: 0 }, { x: 0, y: 20 }])).toBe('M 0 0 L 0 20')
  })
})
