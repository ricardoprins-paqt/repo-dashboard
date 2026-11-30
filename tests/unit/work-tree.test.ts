import { describe, expect, it } from 'vitest'
import type { InboxItem, InboxTask } from '../../shared/types/inbox'
import type { WorkPrInfo } from '../../shared/types/work-tree'
import { buildWorkTree, cardOf, prKey, taskPrKeys } from '../../server/lib/work-tree'
import { parseGraphql, searchWork, toInfo } from '../../server/lib/work-tree-prs'
import type { Hit, SearchRequest } from '../../server/lib/work-tree-prs'

let n = 0
function item(partial: Partial<InboxItem> & Pick<InboxItem, 'kind'>): InboxItem {
  n += 1
  return {
    id: 1000 + n, task_id: 1, title: `Item ${n}`, body: '', options: [], anchors: [], status: 'open', answer: null, answered_at: null, backlog: false,
    delivered_at: null, delivered_to: null, snooze_until: null, note: null, source: 'cli', needs_you: true, severity: 'normal', card_id: null,
    created: '2026-11-30T08:00:00Z', updated: '2026-11-30T08:00:00Z', ...partial,
  } as InboxItem
}
function task(id: number, partial: Partial<InboxTask> = {}): InboxTask {
  return {
    id, title: `Task ${id}`, asked: '', status: 'working', session: id, conversation: null, repo: null, branch: null, pr_url: null, links: [], handoff: '',
    next: '', short: '', source: 'hook', needs_you: 0, created: '2026-11-29T08:00:00Z', updated: '2026-11-30T08:00:00Z', summarized_at: null, closed_note: null,
    items: [], attachments: [], ...partial,
  }
}
function pr(number: number, partial: Partial<WorkPrInfo> = {}): WorkPrInfo {
  return {
    key: `acme/app#${number}`, repo: 'acme/app', number, url: `https://github.com/acme/app/pull/${number}`, title: `PR ${number}`, state: 'OPEN', isDraft: false,
    base: 'develop', head: `feature/${number}`, author: 'ricardo', reviewDecision: null, reviewRequested: false, createdAt: '2026-11-28T08:00:00Z', ...partial,
  }
}
const url = (number: number) => `https://github.com/acme/app/pull/${number}`
const prs = (...list: WorkPrInfo[]) => new Map(list.map(p => [p.key, p]))
const ids = (nodes: Array<{ id: string }>) => nodes.map(x => x.id)
const hasEdge = (edges: Array<{ source: string, target: string }>, source: string, target: string) => edges.some(e => e.source === source && e.target === target)

describe('PR keys', () => {
  it('reads org/repo#number from a PR URL', () => {
    expect(prKey('https://github.com/acme/app/pull/12')).toBe('acme/app#12')
    expect(prKey('https://github.com/acme/app/pull/12/files')).toBe('acme/app#12')
    expect(prKey('https://example.com/acme/app/pull/12')).toBeNull()
    expect(prKey(null)).toBeNull()
  })

  it('collects the PRs of a task from its PR, its links and the anchors of its items', () => {
    const t = task(1, {
      pr_url: url(1),
      links: [{ label: 'PR 2', url: url(2) }, { label: 'docs', url: 'https://example.com' }],
      items: [item({ kind: 'review', anchors: [{ type: 'pr', url: url(3) }, { type: 'branch', name: 'x' }] })],
    })
    expect(taskPrKeys(t).sort()).toEqual(['acme/app#1', 'acme/app#2', 'acme/app#3'])
  })
})

describe('the work tree', () => {
  it('puts tasks under their card in the cards order and the rest under "Not on a card"', () => {
    const a = task(1, { items: [item({ kind: 'fyi', card_id: 7 })] })
    const b = task(2)
    const { nodes, edges } = buildWorkTree({
      tasks: [b, a],
      cards: [{ id: 8, title: 'Second', status: 'focused', position: 2, updated: '' }, { id: 7, title: 'First', status: 'focused', position: 1, updated: '' }],
      prs: new Map(),
    })
    expect(ids(nodes).filter(i => i.startsWith('card:'))).toEqual(['card:7', 'card:8', 'card:none'])
    expect(hasEdge(edges, 'card:7', 'task:1')).toBe(true)
    expect(hasEdge(edges, 'card:none', 'task:2')).toBe(true)
  })

  it('leaves out done and dropped tasks, merged and closed PRs and answered items', () => {
    const { nodes } = buildWorkTree({
      tasks: [
        task(1, { status: 'done' }),
        task(2, { status: 'dropped' }),
        task(3, { pr_url: url(30), links: [{ label: '', url: url(31) }], items: [item({ kind: 'decision', status: 'answered' }), item({ kind: 'question', needs_you: false })] }),
      ],
      cards: [],
      prs: prs(pr(30, { state: 'MERGED' }), pr(31)),
    })
    expect(ids(nodes)).toEqual(['card:none', 'task:3', 'pr:acme/app#31'])
  })

  it('hangs a stacked PR under the PR it is stacked on, also when that PR is not ours', () => {
    const { nodes, edges } = buildWorkTree({
      tasks: [task(1, { pr_url: url(2) })],
      cards: [],
      prs: prs(pr(1, { head: 'feature/base', author: 'colleague' }), pr(2, { base: 'feature/base' })),
    })
    expect(hasEdge(edges, 'pr:acme/app#1', 'pr:acme/app#2')).toBe(true)
    expect(edges.find(e => e.source === 'pr:acme/app#1')?.kind).toBe('stacked')
    expect(nodes.find(x => x.id === 'pr:acme/app#1')?.external).toBe(true)
  })

  it('does not stack a PR on a normal base branch, and hangs the task under the base of a stack it owns', () => {
    const { edges } = buildWorkTree({
      tasks: [task(1, { pr_url: url(1), links: [{ label: '', url: url(2) }] })],
      cards: [],
      prs: prs(pr(1, { head: 'feature/a' }), pr(2, { head: 'feature/b', base: 'feature/a' })),
    })
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, 'pr:acme/app#1', 'pr:acme/app#2')).toBe(true)
    // The second PR reaches the task through the first one.
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#2')).toBe(false)
  })

  it('hangs a task under the decision or question it waits for, and marks it as waiting for Ricardo', () => {
    const decision = item({ kind: 'decision', title: 'Which one?' })
    const { nodes, edges } = buildWorkTree({ tasks: [task(1, { items: [decision] })], cards: [], prs: new Map() })
    const d = nodes.find(x => x.id === `item:${decision.id}`)!
    expect(d).toMatchObject({ kind: 'decision', waitsForYou: true, route: `/inbox#I-${decision.id}` })
    expect(hasEdge(edges, 'card:none', d.id)).toBe(true)
    expect(hasEdge(edges, d.id, 'task:1')).toBe(true)
    expect(hasEdge(edges, 'card:none', 'task:1')).toBe(false)
  })

  it('hangs the PRs of a review under the review, and marks critical items', () => {
    const review = item({ kind: 'review', severity: 'critical', anchors: [{ type: 'pr', url: url(5) }] })
    const { nodes, edges } = buildWorkTree({ tasks: [task(1, { items: [review] })], cards: [], prs: prs(pr(5)) })
    expect(hasEdge(edges, 'task:1', `item:${review.id}`)).toBe(true)
    expect(hasEdge(edges, `item:${review.id}`, 'pr:acme/app#5')).toBe(true)
    expect(nodes.find(x => x.id === `item:${review.id}`)?.critical).toBe(true)
    expect(nodes.find(x => x.id === 'pr:acme/app#5')?.waitsForYou).toBe(true)
  })

  it('links the two PRs a conflict names', () => {
    const conflict = item({ kind: 'conflict', anchors: [{ type: 'pr', url: url(7) }, { type: 'pr', url: url(8) }] })
    const { nodes, edges } = buildWorkTree({ tasks: [task(1, { items: [conflict] })], cards: [], prs: prs(pr(7), pr(8)) })
    expect(nodes.find(x => x.id === `item:${conflict.id}`)?.kind).toBe('conflict')
    const links = edges.filter(e => e.source === `item:${conflict.id}`)
    expect(links.map(e => e.target).sort()).toEqual(['pr:acme/app#7', 'pr:acme/app#8'])
    expect(links.every(e => e.kind === 'conflict')).toBe(true)
  })

  it('marks a PR Ricardo is asked to review on GitHub', () => {
    const { nodes } = buildWorkTree({ tasks: [task(1, { pr_url: url(9) })], cards: [], prs: prs(pr(9, { reviewRequested: true, isDraft: true })) })
    expect(nodes.find(x => x.id === 'pr:acme/app#9')).toMatchObject({ waitsForYou: true, muted: true })
  })

  it('keeps three open items apart and groups four or more, with mixed kinds hanging the task under the group when one is a decision', () => {
    const three = Array.from({ length: 3 }, () => item({ kind: 'decision' }))
    expect(buildWorkTree({ tasks: [task(1, { items: three })], cards: [], prs: new Map() }).nodes.filter(x => x.kind === 'decision')).toHaveLength(3)
    const mixed = [item({ kind: 'review' }), item({ kind: 'review' }), item({ kind: 'review' }), item({ kind: 'decision' })]
    const { nodes, edges } = buildWorkTree({ tasks: [task(2, { items: mixed })], cards: [], prs: new Map() })
    expect(nodes.find(x => x.id === 'items:2')?.kind).toBe('decision')
    expect(hasEdge(edges, 'items:2', 'task:2')).toBe(true)
  })

  it('groups many open items of a task into one node', () => {
    const many = Array.from({ length: 4 }, () => item({ kind: 'decision' }))
    const { nodes } = buildWorkTree({ tasks: [task(1, { items: many })], cards: [], prs: new Map() })
    expect(nodes.filter(x => x.kind === 'decision')).toHaveLength(1)
    expect(nodes.find(x => x.id === 'items:1')).toMatchObject({ count: 4, title: '4 items wait for you', waitsForYou: true })
  })

  it('shows parked tasks only in the "all" scope, unless they are on a focused card', () => {
    const parked = task(1, { status: 'parked' })
    const parkedAsking = task(2, { status: 'parked', items: [item({ kind: 'question' })] })
    const parkedOnCard = task(3, { status: 'parked', items: [item({ kind: 'fyi', card_id: 4 })] })
    const working = task(5)
    const cards = [{ id: 4, title: 'Focused', status: 'focused' as const, position: 1, updated: '' }]
    const taskIds = (scope: 'active' | 'all') => ids(buildWorkTree({ tasks: [parked, parkedAsking, parkedOnCard, working], cards, prs: new Map(), scope }).nodes).filter(i => i.startsWith('task:')).sort()
    expect(taskIds('active')).toEqual(['task:3', 'task:5'])
    expect(taskIds('all')).toEqual(['task:1', 'task:2', 'task:3', 'task:5'])
  })

  it('counts the parked tasks the active scope leaves out that still wait for Ricardo', () => {
    const tasks = [task(1, { status: 'parked', items: [item({ kind: 'question' })] }), task(2, { status: 'parked' }), task(3)]
    expect(buildWorkTree({ tasks, cards: [], prs: new Map() }).hiddenWaiting).toBe(1)
    expect(buildWorkTree({ tasks, cards: [], prs: new Map(), scope: 'all' }).hiddenWaiting).toBe(0)
  })

  it('has no edge to a node that is not there and no duplicate edges', () => {
    const shared = item({ kind: 'review', anchors: [{ type: 'pr', url: url(1) }, { type: 'pr', url: url(404) }] })
    const { nodes, edges } = buildWorkTree({
      tasks: [task(1, { pr_url: url(1), items: [shared] }), task(2, { pr_url: url(1) })],
      cards: [],
      prs: prs(pr(1), pr(404, { state: 'CLOSED' })),
    })
    const known = new Set(ids(nodes))
    expect(edges.every(e => known.has(e.source) && known.has(e.target))).toBe(true)
    expect(new Set(edges.map(e => e.id)).size).toBe(edges.length)
  })
})

describe('the card of a task', () => {
  it('is the card most of its items belong to, the first one on a tie, and none without items on a card', () => {
    expect(cardOf(task(1, { items: [item({ kind: 'fyi', card_id: 2 }), item({ kind: 'fyi', card_id: 3 }), item({ kind: 'fyi', card_id: 3 })] }))).toBe(3)
    expect(cardOf(task(1, { items: [item({ kind: 'fyi', card_id: 2 }), item({ kind: 'fyi', card_id: 3 })] }))).toBe(2)
    expect(cardOf(task(1, { items: [item({ kind: 'fyi' })] }))).toBeNull()
  })
})

describe('what GitHub says about a PR', () => {
  const raw = {
    number: 5, title: 'T', url: url(5), state: 'OPEN' as const, isDraft: false, baseRefName: 'develop', headRefName: 'feature/x', createdAt: '2026-11-01T00:00:00Z', reviewDecision: null,
    author: { login: 'jenny' },
    reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'Team', login: 'ricardo' } }, { requestedReviewer: { __typename: 'User', login: 'Ricardo' } }] },
  }

  it('knows Ricardo is asked for a review only when he is the requested user, whatever the case', () => {
    expect(toInfo('acme/app', raw, 'ricardo').reviewRequested).toBe(true)
    expect(toInfo('acme/app', { ...raw, reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'Team', login: 'ricardo' } }] } }, 'ricardo').reviewRequested).toBe(false)
    expect(toInfo('acme/app', raw, null).reviewRequested).toBe(false)
    expect(toInfo('acme/app', raw, 'ricardo')).toMatchObject({ key: 'acme/app#5', base: 'develop', head: 'feature/x', author: 'jenny' })
  })

  it('keeps the data of a partial answer (gh exits 1 when one alias fails) and gives none for an answer without data', () => {
    const partial = JSON.stringify({ data: { repository: { p1: { number: 1 }, p2: null } }, errors: [{ message: 'Could not resolve' }] })
    expect(parseGraphql<{ repository: Record<string, unknown> }>(partial)?.repository).toEqual({ p1: { number: 1 }, p2: null })
    expect(parseGraphql(JSON.stringify({ errors: [{ message: 'nope' }] }))).toBeNull()
    expect(parseGraphql('not json')).toBeNull()
    expect(parseGraphql('')).toBeNull()
  })
})

describe('PR keys of odd URLs', () => {
  it('does not read a number from a URL with a hash in the repo name', () => {
    expect(prKey('https://github.com/a/b#x/pull/1')).toBeNull()
  })
})

describe('links and counts on the nodes', () => {
  it('keeps a focused card without open work, and leaves out a parked card without any', () => {
    const cards = [{ id: 1, title: 'Focused', status: 'focused' as const, position: 1, updated: '' }, { id: 2, title: 'Parked', status: 'parked' as const, position: 2, updated: '' }]
    const { nodes } = buildWorkTree({ tasks: [], cards, prs: new Map() })
    expect(ids(nodes)).toEqual(['card:1'])
    expect(nodes[0]).toMatchObject({ tasks: 0, waiting: 0, status: 'focused' })
  })

  it('gives a card its status, what is under it and what waits for Ricardo, and its own links', () => {
    const decision = item({ kind: 'decision', card_id: 7 })
    const { nodes } = buildWorkTree({
      tasks: [task(1, { items: [decision] }), task(2, { items: [item({ kind: 'fyi', card_id: 7 })] })],
      cards: [{ id: 7, title: 'Card', status: 'focused', position: 1, updated: '', links: [{ label: 'Plan', url: 'https://example.com/plan' }] }],
      prs: new Map(),
    })
    const card = nodes.find(x => x.id === 'card:7')!
    expect(card).toMatchObject({ status: 'focused', tasks: 2, waiting: 1 })
    expect(card.links).toEqual([{ label: 'On the focus page', url: null, route: '/focus' }, { label: 'Plan', url: 'https://example.com/plan', route: null }])
  })

  it('counts "Not on a card" too', () => {
    const { nodes } = buildWorkTree({ tasks: [task(1)], cards: [], prs: new Map() })
    expect(nodes.find(x => x.id === 'card:none')).toMatchObject({ tasks: 1, waiting: 0, status: 'none' })
  })

  it('links a task to itself and its PRs, an item to itself, its task and its PRs, and a PR to itself, its tasks and its items', () => {
    const review = item({ kind: 'review', anchors: [{ type: 'pr', url: url(5) }] })
    const { nodes } = buildWorkTree({ tasks: [task(1, { pr_url: url(5), links: [{ label: 'Plan', url: 'https://example.com/plan' }], items: [review] })], cards: [], prs: prs(pr(5)) })
    const labels = (id: string) => nodes.find(x => x.id === id)!.links.map(l => l.label)
    expect(labels('task:1')).toEqual(['T-1', 'app #5', 'Plan'])
    expect(labels(`item:${review.id}`)).toEqual([`I-${review.id}`, 'T-1', 'app #5'])
    expect(labels('pr:acme/app#5')).toEqual(['app #5', 'T-1', `I-${review.id}`])
    expect(nodes.find(x => x.id === 'pr:acme/app#5')!.links[0]).toMatchObject({ url: url(5), route: null })
    expect(nodes.find(x => x.id === 'task:1')!.links[0]).toMatchObject({ url: null, route: '/inbox#task-1' })
  })

  it('lists the first items of a group, each with its own link', () => {
    const many = Array.from({ length: 6 }, () => item({ kind: 'decision' }))
    const { nodes } = buildWorkTree({ tasks: [task(1, { items: many })], cards: [], prs: new Map() })
    const group = nodes.find(x => x.id === 'items:1')!
    expect(group.links.slice(0, 4).map(l => l.route)).toEqual(many.slice(0, 4).map(i => `/inbox#I-${i.id}`))
  })
})

describe('edges drawn twice', () => {
  it('leaves out the "belongs to" edge to a PR that already hangs under a child of the same task (#261 under #260)', () => {
    const { edges } = buildWorkTree({
      tasks: [task(1, { pr_url: url(260), links: [{ label: '', url: url(261) }] })],
      cards: [],
      prs: prs(pr(260, { head: 'feature/260' }), pr(261, { head: 'feature/261', base: 'feature/260' })),
    })
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#260')).toBe(true)
    expect(hasEdge(edges, 'pr:acme/app#260', 'pr:acme/app#261')).toBe(true)
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#261')).toBe(false)
  })

  it('leaves out a PR edge that a review on the way already covers, and keeps every edge that says something', () => {
    const review = item({ kind: 'review', anchors: [{ type: 'pr', url: url(5) }] })
    const { edges } = buildWorkTree({ tasks: [task(1, { pr_url: url(5), items: [review] })], cards: [], prs: prs(pr(5)) })
    expect(hasEdge(edges, 'task:1', `item:${review.id}`)).toBe(true)
    expect(hasEdge(edges, `item:${review.id}`, 'pr:acme/app#5')).toBe(true)
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#5')).toBe(false)
    const conflict = item({ kind: 'conflict', anchors: [{ type: 'pr', url: url(7) }, { type: 'pr', url: url(8) }] })
    const both = buildWorkTree({ tasks: [task(2, { pr_url: url(7), items: [conflict] })], cards: [], prs: prs(pr(7), pr(8)) })
    expect(both.edges.filter(e => e.kind === 'conflict')).toHaveLength(2)
  })
})

describe('GitHub as a second source', () => {
  const repoPr = (number: number, partial: Partial<WorkPrInfo> = {}) => pr(number, { author: 'jenny', ...partial })

  it('puts the PRs that wait for Ricardo under "Reviews for you", per repo, with the Waits for you mark', () => {
    const { nodes, edges } = buildWorkTree({
      tasks: [],
      cards: [],
      prs: prs(repoPr(1), repoPr(2, { repo: 'acme/other', key: 'acme/other#2', url: 'https://github.com/acme/other/pull/2' })),
      github: { reviews: ['acme/app#1', 'acme/other#2'], mine: [] },
    })
    expect(nodes.find(x => x.id === 'reviews')).toMatchObject({ kind: 'card', title: 'Reviews for you', status: 'reviews', prs: 2, waiting: 2 })
    expect(hasEdge(edges, 'reviews', 'reviews:acme/app')).toBe(true)
    expect(hasEdge(edges, 'reviews:acme/app', 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, 'reviews:acme/other', 'pr:acme/other#2')).toBe(true)
    expect(nodes.find(x => x.id === 'pr:acme/app#1')).toMatchObject({ waitsForYou: true, external: true })
  })

  it('marks a PR a task already mentions instead of adding it twice, and leaves out merged and unknown PRs', () => {
    const { nodes } = buildWorkTree({
      tasks: [task(1, { pr_url: url(1) })],
      cards: [],
      prs: prs(repoPr(1), repoPr(2, { state: 'MERGED' })),
      github: { reviews: ['acme/app#1', 'acme/app#2', 'acme/app#3'], mine: [] },
    })
    expect(nodes.filter(x => x.id === 'pr:acme/app#1')).toHaveLength(1)
    expect(nodes.find(x => x.id === 'pr:acme/app#1')?.waitsForYou).toBe(true)
    expect(ids(nodes)).not.toContain('pr:acme/app#2')
    expect(ids(nodes)).not.toContain('pr:acme/app#3')
    expect(ids(nodes)).not.toContain('reviews')
  })

  it('hangs an own PR under the task whose repo and branch it has, and puts the others under "Your other open PRs"', () => {
    const { nodes, edges } = buildWorkTree({
      tasks: [task(1, { repo: 'acme/app', branch: 'feature/mine' })],
      cards: [],
      prs: prs(pr(1, { head: 'feature/mine' }), pr(2, { head: 'feature/other', isDraft: true })),
      github: { reviews: [], mine: ['acme/app#1', 'acme/app#2'] },
    })
    expect(hasEdge(edges, 'task:1', 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, 'mine:acme/app', 'pr:acme/app#2')).toBe(true)
    expect(nodes.find(x => x.id === 'mine')).toMatchObject({ title: 'Your other open PRs', prs: 1, waiting: 0 })
    expect(nodes.find(x => x.id === 'pr:acme/app#2')).toMatchObject({ waitsForYou: false, muted: true })
    // The short repo name of a task matches too.
    const short = buildWorkTree({ tasks: [task(2, { repo: 'app', branch: 'feature/mine' })], cards: [], prs: prs(pr(1, { head: 'feature/mine' })), github: { reviews: [], mine: ['acme/app#1'] } })
    expect(hasEdge(short.edges, 'task:2', 'pr:acme/app#1')).toBe(true)
  })

  it('puts the PRs of many repos in one group instead of one node per repo', () => {
    const list = Array.from({ length: 6 }, (_, i) => pr(10 + i, { repo: `acme/r${i}`, key: `acme/r${i}#${10 + i}`, url: `https://github.com/acme/r${i}/pull/${10 + i}` }))
    const { nodes, edges } = buildWorkTree({ tasks: [], cards: [], prs: prs(...list), github: { reviews: [], mine: list.map(l => l.key) } })
    expect(nodes.some(x => x.status === 'repo')).toBe(false)
    expect(list.every(l => hasEdge(edges, 'mine', `pr:${l.key}`))).toBe(true)
    expect(nodes.find(x => x.id === 'mine')).toMatchObject({ prs: 6 })
  })

  it('keeps the roots in order: cards, reviews, own PRs, not on a card', () => {
    const { nodes } = buildWorkTree({
      tasks: [task(1)],
      cards: [{ id: 3, title: 'C', status: 'focused', position: 1, updated: '' }],
      prs: prs(pr(1), pr(2)),
      github: { reviews: ['acme/app#1'], mine: ['acme/app#2'] },
    })
    expect(ids(nodes).filter(i => ['card:3', 'reviews', 'mine', 'card:none'].includes(i))).toEqual(['card:3', 'reviews', 'mine', 'card:none'])
  })
})

describe('colleague drafts', () => {
  it('sit muted in one group of the reviews view, without the "waits for you" mark, and are not counted as waiting', () => {
    const drafts = Array.from({ length: 3 }, (_, i) => pr(40 + i, { isDraft: true, author: 'jenny' }))
    const { nodes, edges } = buildWorkTree({ tasks: [], cards: [], prs: prs(...drafts, pr(50, { author: 'jenny' })), github: { reviews: ['acme/app#50'], drafts: drafts.map(d => d.key), mine: [] } })
    expect(nodes.find(x => x.id === 'reviews:drafts')).toMatchObject({ title: 'Colleague drafts (not ready)', muted: true, prs: 3, waiting: 0 })
    expect(hasEdge(edges, 'reviews', 'reviews:drafts')).toBe(true)
    for (const d of drafts) {
      expect(hasEdge(edges, 'reviews:drafts', `pr:${d.key}`)).toBe(true)
      expect(nodes.find(x => x.id === `pr:${d.key}`)).toMatchObject({ waitsForYou: false, muted: true, external: true })
    }
    expect(nodes.find(x => x.id === 'reviews')).toMatchObject({ prs: 4, waiting: 1 })
  })

  it('makes the reviews view out of drafts alone, and leaves out merged ones', () => {
    const { nodes } = buildWorkTree({ tasks: [], cards: [], prs: prs(pr(1, { isDraft: true }), pr(2, { isDraft: true, state: 'CLOSED' })), github: { reviews: [], drafts: ['acme/app#1', 'acme/app#2'], mine: [] } })
    expect(ids(nodes)).toContain('reviews')
    expect(ids(nodes)).toContain('pr:acme/app#1')
    expect(ids(nodes)).not.toContain('pr:acme/app#2')
  })
})

describe('what the GitHub searches become', () => {
  const NOW = Date.parse('2026-11-30T12:00:00Z')
  const hit = (repo: string, number: number, login: string, extra: Partial<Hit> = {}): Hit => ({ repository: { nameWithOwner: repo }, number, createdAt: '2026-11-20T00:00:00Z', isDraft: false, author: { login }, ...extra })
  const searches: SearchRequest[] = []
  const run = (answers: Record<string, Hit[]>) => async (request: SearchRequest) => {
    searches.push(request)
    return answers[request.key] ?? []
  }
  const FOLLOWED = ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture']

  it('sorts colleagues into reviews and drafts, leaves out bots, and takes the followed repos from the list, not from what he did', async () => {
    searches.length = 0
    const result = await searchWork('ricardo', NOW, run({
      'colleagues': [hit('paqtdesign/paqt-ds', 1, 'jenny'), hit('paqtdesign/paqt-ds', 2, 'dependabot[bot]', { author: { login: 'dependabot[bot]', is_bot: true } })],
      'colleague-drafts': [hit('paqtdesign/paqt-ds', 3, 'jenny', { isDraft: true })],
      'followed:paqtcom/architecture,paqtcom/temp-maintenance-crew': [
        hit('paqtcom/temp-maintenance-crew', 19, 'arlon'),
        hit('paqtcom/temp-maintenance-crew', 20, 'arlon', { isDraft: true }),
        hit('paqtcom/architecture', 2, 'jorick'),
        hit('paqtcom/architecture', 9, 'renovate[bot]', { author: { login: 'renovate[bot]', is_bot: true } }),
      ],
      'own:paqtdesign': [hit('paqtdesign/paqt-ds', 30, 'ricardo', { isDraft: true })],
    }), FOLLOWED)
    expect(result.reviews.sort()).toEqual(['paqtcom/architecture#2', 'paqtcom/temp-maintenance-crew#19', 'paqtdesign/paqt-ds#1'])
    expect(result.drafts.sort()).toEqual(['paqtcom/temp-maintenance-crew#20', 'paqtdesign/paqt-ds#3'])
    expect(result.mine).toEqual(['paqtdesign/paqt-ds#30'])
    const followed = searches.find(r => r.key.startsWith('followed:'))!
    expect(followed.flags).toEqual(['--repo', 'paqtcom/architecture', '--repo', 'paqtcom/temp-maintenance-crew'])
    expect(followed.terms).toEqual(['-author:ricardo'])
    // Nothing is asked about what he commented on or reviewed any more.
    expect(searches.some(r => /commented|reviewed|opened|involves/.test(r.key))).toBe(false)
  })

  it('lists review requests apart (they are only checked on the PR), leaves out bots, drafts and old ones', async () => {
    const result = await searchWork('ricardo', NOW, run({
      requested: [hit('paqtcom/sybapp', 4, 'jospape'), hit('paqtcom/sybapp', 5, 'jospape', { createdAt: '2026-05-01T00:00:00Z' }), hit('paqtcom/sybapp', 6, 'dependabot[bot]'), hit('paqtcom/sybapp', 7, 'jospape', { isDraft: true })],
    }), FOLLOWED)
    expect(result.requested).toEqual(['paqtcom/sybapp#4'])
    expect(result.reviews).toEqual([])
  })

  it('does not search the followed repos when there are none, and never lists his own PR as a colleague\'s', async () => {
    searches.length = 0
    const result = await searchWork('ricardo', NOW, run({ colleagues: [hit('paqtdesign/paqt-ds', 1, 'Ricardo')] }), [])
    expect(searches.some(r => r.key.startsWith('followed:'))).toBe(false)
    expect(result.reviews).toEqual([])
  })
})

describe('what shows of the review requests', () => {
  const requested = (number: number, byUser: boolean) => pr(number, { author: 'jospape', repo: 'paqtcom/sybapp', key: `paqtcom/sybapp#${number}`, url: `https://github.com/paqtcom/sybapp/pull/${number}`, reviewRequested: byUser })

  it('shows a PR when it is him who is asked to review, and leaves it out when only a team is', () => {
    const { nodes } = buildWorkTree({ tasks: [], cards: [], prs: prs(requested(1, true), requested(2, false)), github: { reviews: [], requested: ['paqtcom/sybapp#1', 'paqtcom/sybapp#2'], mine: [] } })
    expect(ids(nodes)).toContain('pr:paqtcom/sybapp#1')
    expect(ids(nodes)).not.toContain('pr:paqtcom/sybapp#2')
    expect(nodes.find(x => x.id === 'pr:paqtcom/sybapp#1')?.waitsForYou).toBe(true)
  })
})

describe('"Not for me"', () => {
  const pr1 = pr(1, { author: 'jenny' })
  const base = { tasks: [], cards: [], prs: prs(pr1), github: { reviews: [pr1.key], mine: [] } }
  const stampOf = (): string => buildWorkTree(base).nodes.find(x => x.id === 'pr:acme/app#1')!.hideStamp

  it('hides a PR while it is unchanged, and lists it as hidden', () => {
    const stamp = stampOf()
    expect(stamp).not.toBe('')
    const hidden = buildWorkTree({ ...base, hidden: new Map([['pr:acme/app#1', stamp]]) })
    expect(ids(hidden.nodes)).not.toContain('pr:acme/app#1')
    expect(hidden.hiddenIds).toEqual(['pr:acme/app#1'])
    // Its group has no PR left to show.
    expect(hidden.edges.some(e => e.target === 'pr:acme/app#1')).toBe(false)
  })

  it('shows it again by itself when it changes: a new review request, a new state', () => {
    const stamp = stampOf()
    const asked = buildWorkTree({ ...base, prs: prs({ ...pr1, reviewRequested: true }), hidden: new Map([['pr:acme/app#1', stamp]]) })
    expect(ids(asked.nodes)).toContain('pr:acme/app#1')
    expect(asked.hiddenIds).toEqual([])
    const approved = buildWorkTree({ ...base, prs: prs({ ...pr1, reviewDecision: 'APPROVED' }), hidden: new Map([['pr:acme/app#1', stamp]]) })
    expect(ids(approved.nodes)).toContain('pr:acme/app#1')
  })

  it('hides a repo group with the PRs only it leads to, and an item without its task', () => {
    const second = pr(2, { author: 'jenny', repo: 'acme/other', key: 'acme/other#2', url: 'https://github.com/acme/other/pull/2' })
    const both = { ...base, prs: prs(pr1, second), github: { reviews: [pr1.key, second.key], mine: [] } }
    const group = buildWorkTree(both).nodes.find(x => x.id === 'reviews:acme/app')!
    expect(group.hideStamp).toBe('group')
    const hidden = buildWorkTree({ ...both, hidden: new Map([[group.id, 'group']]) })
    expect(ids(hidden.nodes)).not.toContain('reviews:acme/app')
    expect(ids(hidden.nodes)).not.toContain('pr:acme/app#1')
    expect(ids(hidden.nodes)).toContain('pr:acme/other#2')

    const decision = item({ kind: 'decision' })
    const withItem = { tasks: [task(1, { items: [decision] })], cards: [], prs: new Map<string, WorkPrInfo>() }
    const itemId = `item:${decision.id}`
    const itemStamp = buildWorkTree(withItem).nodes.find(x => x.id === itemId)!.hideStamp
    const without = buildWorkTree({ ...withItem, hidden: new Map([[itemId, itemStamp]]) })
    expect(ids(without.nodes)).not.toContain(itemId)
    expect(ids(without.nodes)).toContain('task:1')
    expect(hasEdge(without.edges, 'card:none', 'task:1')).toBe(true)
  })

  it('cannot hide a card or a task', () => {
    const { nodes } = buildWorkTree({ tasks: [task(1)], cards: [{ id: 3, title: 'C', status: 'focused', position: 1, updated: '' }], prs: new Map() })
    expect(nodes.filter(x => x.kind === 'card' || x.kind === 'task').every(x => x.hideStamp === '')).toBe(true)
  })
})
