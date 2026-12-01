import { describe, expect, it } from 'vitest'
import type { WorkEdge, WorkNode, WorkNodeKind } from '../../shared/types/work-tree'
import { estimateSize, foldWideParents, FOLD_FROM, groupId, GROUP_FROM, layoutWorkTree, roundedPath } from '../../app/utils/work-tree-layout'

const node = (id: string, kind: WorkNodeKind = 'repo'): WorkNode => ({
  id, kind, title: id, board: null, attach: null, merge: null, done: null, draft: null, review: null, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, items: [], sessions: [], status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null,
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
    const { positions } = layoutWorkTree(nodes, edges, new Set([groupId('root')]))
    const boxes = nodes.map(n => ({ ...positions.get(n.id)!, ...estimateSize(n) }))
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
        const box = { ...positions.get(other.id)!, ...estimateSize(other) }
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

describe('a parent with many leaves', () => {
  const leaves = (n: number, over: Partial<WorkNode> = {}) => Array.from({ length: n }, (_, i) => ({ ...node(`leaf${i}`, 'pr'), since: `2026-11-${String(10 + (i % 9)).padStart(2, '0')}T00:00:00Z`, ...over }))
  const under = (parent: string, list: WorkNode[]) => list.map(l => edge(parent, l.id))
  const box = (layout: ReturnType<typeof layoutWorkTree>, parent: string) => layout.groups.find(g => g.id === groupId(parent))!

  it(`puts ${GROUP_FROM} or more leaves in a grid of four columns under one box and draws one edge to it`, () => {
    const list = leaves(GROUP_FROM + 2)
    const layout = layoutWorkTree([node('t'), ...list], under('t', list), new Set([groupId('t')]))
    const b = box(layout, 't')
    expect(b).toMatchObject({ parent: 't', total: GROUP_FROM + 2, hidden: 0, noun: 'pull requests', expanded: true })
    expect(layout.edges.map(e => e.id)).toEqual([`t->${groupId('t')}`])
    const xs = new Set(list.map(l => layout.positions.get(l.id)!.x))
    expect(xs.size).toBe(4)
    for (const l of list) {
      const p = layout.positions.get(l.id)!
      expect(p.x).toBeGreaterThanOrEqual(b.x)
      expect(p.x + estimateSize(list[0]!).width).toBeLessThanOrEqual(b.x + b.width)
      expect(p.y).toBeGreaterThanOrEqual(b.y)
      expect(p.y + estimateSize(list[0]!).height).toBeLessThanOrEqual(b.y + b.height)
    }
    expect(layout.routes.has(`t->${groupId('t')}`)).toBe(true)
  })

  it('keeps fewer leaves in the normal layout', () => {
    const list = leaves(GROUP_FROM - 1)
    const layout = layoutWorkTree([node('t'), ...list], under('t', list))
    expect(layout.groups).toEqual([])
    expect(layout.edges).toHaveLength(GROUP_FROM - 1)
  })

  it('leaves out children that have children, and children with a second parent', () => {
    const list = leaves(GROUP_FROM + 3)
    const parent2 = node('t2')
    const nodes = [node('t'), parent2, ...list, node('deep')]
    const edges = [...under('t', list), edge('t', 'deep'), edge('deep', 'leaf0'), edge('t2', 'leaf1')]
    const layout = layoutWorkTree(nodes, edges)
    // leaf0 has a second parent now ("deep"), leaf1 too ("t2"), and "deep" has a child.
    expect(layout.groups[0]?.total).toBe(GROUP_FROM + 1)
    expect(layout.positions.has('leaf0')).toBe(true)
    expect(layout.edges.some(e => e.target === 'leaf0')).toBe(true)
    expect(layout.edges.some(e => e.source === 't2' && e.target === 'leaf1')).toBe(true)
  })

  it('shows two rows until it is unfolded, with what waits for Ricardo first and then the oldest', () => {
    const list = leaves(12).map((l, i) => (i === 11 ? { ...l, waitsForYou: true, since: '2026-12-31T00:00:00Z' } : l))
    const folded = layoutWorkTree([node('t'), ...list], under('t', list))
    expect(box(folded, 't')).toMatchObject({ total: 12, hidden: 4, expanded: false, waiting: 1 })
    expect(folded.hidden.size).toBe(4)
    // The one that waits comes first although it is the newest.
    const first = folded.positions.get('leaf11')!
    expect([...folded.positions.entries()].filter(([id]) => id.startsWith('leaf')).every(([, p]) => p.y > first.y || (p.y === first.y && p.x >= first.x))).toBe(true)
    // The oldest of the rest follow it, so the newest of those are the ones folded away.
    const sinceOf = (id: string) => list.find(l => l.id === id)!.since!
    const newestHidden = [...folded.hidden].map(sinceOf).sort().at(-1)!
    const oldestShown = list.filter(l => !folded.hidden.has(l.id) && l.id !== 'leaf11').map(l => l.since!).sort().at(-1)!
    expect(newestHidden >= oldestShown).toBe(true)

    const open = layoutWorkTree([node('t'), ...list], under('t', list), new Set([groupId('t')]))
    expect(open.hidden.size).toBe(0)
    expect(box(open, 't').height).toBeGreaterThan(box(folded, 't').height - 1)
  })

  it('never lets the boxes, the leaves and the other nodes overlap', () => {
    const a = leaves(9)
    const b = leaves(7).map(l => ({ ...l, id: `b${l.id}` }))
    const nodes = [node('card', 'card'), node('t1'), node('t2'), ...a, ...b]
    const edges = [edge('card', 't1'), edge('card', 't2'), ...under('t1', a), ...under('t2', b)]
    const layout = layoutWorkTree(nodes, edges, new Set([groupId('t1'), groupId('t2')]))
    const rects = [
      ...layout.groups.map(g => ({ id: g.id, x: g.x, y: g.y, width: g.width, height: g.height })),
      ...nodes.filter(n => !n.id.startsWith('leaf') && !n.id.startsWith('bleaf')).map(n => ({ id: n.id, ...layout.positions.get(n.id)!, ...estimateSize(n) })),
    ]
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const p = rects[i]!
        const q = rects[j]!
        const apart = p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y
        expect(apart, `${p.id} and ${q.id}`).toBe(true)
      }
    }
    // A grid is as wide as four columns, so a view stays about as wide as a laptop screen.
    expect(Math.max(...layout.groups.map(g => g.width))).toBeLessThan(1400)
  })
})

describe('the size of a node', () => {
  it('grows with a long title and many links, up to three lines of title', () => {
    const plain = node('a')
    const long = { ...node('b'), title: 'x'.repeat(200), links: Array.from({ length: 9 }, (_, i) => ({ label: `L${i}`, url: null, route: '/x' })) }
    expect(estimateSize(long).height).toBeGreaterThan(estimateSize(plain).height)
    expect(estimateSize({ ...plain, title: 'x'.repeat(500) }).height).toBe(estimateSize({ ...plain, title: 'x'.repeat(100) }).height)
  })

  it('lays out with the measured size, so a node that grew pushes its children down instead of overlapping them', () => {
    const nodes = [node('a'), node('b')]
    const small = layoutWorkTree(nodes, [edge('a', 'b')]).positions
    const grown = layoutWorkTree(nodes, [edge('a', 'b')], new Set(), new Map([['a', { width: 280, height: 400 }]])).positions
    expect(grown.get('b')!.y - grown.get('a')!.y).toBeGreaterThanOrEqual(400)
    expect(grown.get('b')!.y - grown.get('a')!.y).toBeGreaterThan(small.get('b')!.y - small.get('a')!.y)
  })
})

describe('folding a parent with many branches', () => {
  // card -> 15 tasks, each with one PR below it; task t14 is the newest, t0 waits for Ricardo.
  const tasks = Array.from({ length: FOLD_FROM + 3 }, (_, i) => ({ ...node(`t${i}`), since: `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00Z`, waitsForYou: i === 5 }))
  const prsBelow = tasks.map((t, i) => node(`p${i}`, 'pr'))
  const all = [node('card', 'card'), ...tasks, ...prsBelow]
  const edges = [...tasks.map(t => edge('card', t.id)), ...tasks.map((t, i) => edge(t.id, `p${i}`))]

  it('keeps twelve branches, what waits for Ricardo first and then the oldest, and says how many are folded', () => {
    const folded = foldWideParents(all, edges)
    const ids = folded.nodes.map(n => n.id)
    expect(ids).toContain('t5')
    expect(ids).toContain('t0')
    expect(ids).not.toContain('t14')
    expect(folded.nodes.filter(n => n.id.startsWith('t'))).toHaveLength(FOLD_FROM)
    expect(folded.nodes.find(n => n.id === 'card')).toMatchObject({ folded: 3, unfolded: false })
  })

  it('takes with the folded branches what only they lead to, and no edge to a node that is gone', () => {
    const folded = foldWideParents(all, edges)
    const ids = new Set(folded.nodes.map(n => n.id))
    expect(ids.has('p14')).toBe(false)
    expect(ids.has('p0')).toBe(true)
    expect(folded.edges.every(e => ids.has(e.source) && ids.has(e.target))).toBe(true)
  })

  it('keeps a node that a branch that stays also leads to', () => {
    const shared = node('shared', 'pr')
    const withShared = foldWideParents([...all, shared], [...edges, edge('t14', 'shared'), edge('t0', 'shared')])
    expect(withShared.nodes.some(n => n.id === 'shared')).toBe(true)
  })

  it('shows everything once the parent is unfolded, and leaves a small parent alone', () => {
    const open = foldWideParents(all, edges, new Set(['card']))
    expect(open.nodes).toHaveLength(all.length)
    expect(open.nodes.find(n => n.id === 'card')).toMatchObject({ folded: 0, unfolded: true })
    const few = foldWideParents(all.slice(0, 4), edges.slice(0, 2))
    expect(few.nodes.find(n => n.id === 'card')).toMatchObject({ folded: 0, unfolded: false })
  })
})
