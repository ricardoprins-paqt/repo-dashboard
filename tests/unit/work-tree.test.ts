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
    base: 'develop', head: `feature/${number}`, author: 'ricardo', reviewDecision: null, reviewRequested: false, createdAt: '2026-11-28T08:00:00Z', body: '', ...partial,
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

const card = (id: number, title = `Card ${id}`, position = id) => ({ id, title, status: 'focused' as const, position, updated: '' })
const repoId = (parent: string, repo = 'acme/app') => `repo:${parent}:${repo}`

describe('the work tree: card, repo, PRs', () => {
  it('puts the repos of a card under it, its PRs under each repo, in the cards order, and the rest under "Not on a card"', () => {
    const a = task(1, { pr_url: url(1), items: [item({ kind: 'fyi', card_id: 7 })] })
    const b = task(2, { pr_url: url(2) })
    const { nodes, edges } = buildWorkTree({ tasks: [b, a], cards: [card(8, 'Second', 2), card(7, 'First', 1)], prs: prs(pr(1), pr(2)) })
    expect(ids(nodes).filter(i => i.startsWith('card:'))).toEqual(['card:7', 'card:8', 'card:none'])
    expect(hasEdge(edges, 'card:7', repoId('card:7'))).toBe(true)
    expect(hasEdge(edges, repoId('card:7'), 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#2')).toBe(true)
    expect(nodes.some(x => x.id.startsWith('task:') || x.id.startsWith('item:'))).toBe(false)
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
    expect(ids(nodes)).toEqual(['card:none', repoId('card:none'), 'pr:acme/app#31'])
    expect(nodes.find(x => x.id === 'pr:acme/app#31')!.items).toEqual([])
  })

  it('shows an item as a row on the PR it names, and marks that PR as waiting', () => {
    const decision = item({ kind: 'decision', title: 'Which one?', severity: 'critical', anchors: [{ type: 'pr', url: url(5) }] })
    const { nodes } = buildWorkTree({ tasks: [task(1, { items: [decision] })], cards: [], prs: prs(pr(5)) })
    const p = nodes.find(x => x.id === 'pr:acme/app#5')!
    expect(p).toMatchObject({ waitsForYou: true, critical: true })
    expect(p.items).toEqual([{ id: decision.id, kind: 'decision', title: 'Which one?', critical: true, created: decision.created, waits: true, body: '', options: [], done: null, route: `/inbox#I-${decision.id}` }])
    expect(nodes.find(x => x.id === repoId('card:none'))).toMatchObject({ waiting: 1, items: [] })
  })

  it('puts an item without a PR on the repo of its task, and without a repo on the card', () => {
    const onRepo = item({ kind: 'question' })
    const onCard = item({ kind: 'decision', card_id: 7 })
    const { nodes } = buildWorkTree({
      tasks: [task(1, { repo: 'acme/app', items: [onRepo] }), task(2, { items: [onCard] })],
      cards: [card(7)],
      prs: prs(pr(1)),
    })
    expect(nodes.find(x => x.id === repoId('card:none'))).toMatchObject({ waitsForYou: true, items: [{ id: onRepo.id }] })
    expect(nodes.find(x => x.id === 'card:7')).toMatchObject({ waitsForYou: true, items: [{ id: onCard.id }], waiting: 1 })
  })

  it('shows a task as a line on its PR, else on its repo, else on the card; it is never a node', () => {
    const { nodes } = buildWorkTree({
      tasks: [task(1, { pr_url: url(1), branch: 'feature/1' }), task(2, { repo: 'acme/app' }), task(3)],
      cards: [],
      prs: prs(pr(1)),
    })
    expect(nodes.find(x => x.id === 'pr:acme/app#1')!.sessions).toMatchObject([{ id: 1, session: 1, status: 'working', route: '/inbox#task-1' }])
    expect(nodes.find(x => x.id === repoId('card:none'))!.sessions).toMatchObject([{ id: 2 }])
    expect(nodes.find(x => x.id === 'card:none')!.sessions).toMatchObject([{ id: 3 }])
    expect(nodes.find(x => x.id === 'card:none')!.tasks).toBe(3)
  })

  it('shows parked tasks only in the "all" scope, unless they are on a focused card', () => {
    const parked = task(1, { status: 'parked', pr_url: url(1) })
    const onCard = task(2, { status: 'parked', pr_url: url(2), items: [item({ kind: 'fyi', card_id: 7 })] })
    const input = { tasks: [parked, onCard], cards: [card(7)], prs: prs(pr(1), pr(2)) }
    expect(ids(buildWorkTree(input).nodes)).not.toContain('pr:acme/app#1')
    expect(ids(buildWorkTree(input).nodes)).toContain('pr:acme/app#2')
    expect(ids(buildWorkTree({ ...input, scope: 'all' }).nodes)).toContain('pr:acme/app#1')
  })
})

describe('the repos in the links of a card', () => {
  it('shows a repo of a card link under the card, with the open PRs of Ricardo in it', () => {
    const own = pr(1, { head: 'feature/own' })
    const { edges, nodes } = buildWorkTree({
      tasks: [],
      cards: [{ ...card(7), links: [{ label: 'Repo', url: 'https://github.com/acme/app' }, { label: 'Doc', url: 'https://example.com' }] }],
      prs: prs(own),
      github: { reviews: [], mine: [own.key] },
    })
    expect(hasEdge(edges, 'card:7', repoId('card:7'))).toBe(true)
    expect(hasEdge(edges, repoId('card:7'), 'pr:acme/app#1')).toBe(true)
    expect(ids(nodes)).not.toContain('mine')
  })
})

describe('the order of the PRs of a repo', () => {
  const chain = (list: WorkPrInfo[], extra: Partial<Parameters<typeof buildWorkTree>[0]> = {}) => {
    const t = task(1, { pr_url: list[0]!.url, links: list.slice(1).map(p => ({ label: '', url: p.url })) })
    return buildWorkTree({ tasks: [t], cards: [], prs: prs(...list), ...extra }).edges
  }

  it('follows the stack: a PR under the PR it builds on, also when that PR is not ours', () => {
    const { nodes, edges } = buildWorkTree({
      tasks: [task(1, { pr_url: url(2) })],
      cards: [],
      prs: prs(pr(1, { head: 'feature/base', author: 'colleague' }), pr(2, { base: 'feature/base' })),
    })
    expect(edges.find(e => e.target === 'pr:acme/app#2')).toMatchObject({ source: 'pr:acme/app#1', kind: 'stacked' })
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#1')).toBe(true)
    expect(nodes.find(x => x.id === 'pr:acme/app#1')?.external).toBe(true)
  })

  it('does not stack a PR on a normal base branch', () => {
    const edges = chain([pr(1, { head: 'feature/a' }), pr(2, { head: 'feature/b' })])
    expect(edges.some(e => e.kind === 'stacked')).toBe(false)
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#2')).toBe(true)
  })

  it('follows the kind of work when nothing is stacked: CI repair, backend, frontend', () => {
    const edges = chain([pr(1, { title: 'Frontend: new form' }), pr(2, { title: 'CI repair for the build' }), pr(3, { title: 'Backend: API for forms' })])
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#2')).toBe(true)
    expect(hasEdge(edges, 'pr:acme/app#2', 'pr:acme/app#3')).toBe(true)
    expect(hasEdge(edges, 'pr:acme/app#3', 'pr:acme/app#1')).toBe(true)
  })

  it('puts PRs side by side under the repo when neither the stack nor the kind says an order', () => {
    const edges = chain([pr(1, { title: 'Tidy' }), pr(2, { title: 'Docs words' }), pr(3, { title: 'Frontend only' })])
    expect(edges.filter(e => e.source === repoId('card:none')).map(e => e.target).sort()).toEqual(['pr:acme/app#1', 'pr:acme/app#2', 'pr:acme/app#3'])
  })
})

describe('what a conflict or a wait between PRs looks like', () => {
  it('links the two PRs a conflict names with a conflict edge, and the item is a row on the first', () => {
    const c = item({ kind: 'conflict', anchors: [{ type: 'pr', url: url(1) }, { type: 'pr', url: url(2) }] })
    const { nodes, edges } = buildWorkTree({ tasks: [task(1, { items: [c] })], cards: [], prs: prs(pr(1), pr(2)) })
    expect(edges.find(e => e.kind === 'conflict')).toMatchObject({ source: 'pr:acme/app#1', target: 'pr:acme/app#2' })
    expect(nodes.find(x => x.id === 'pr:acme/app#1')!.items).toMatchObject([{ kind: 'conflict' }])
  })

  it('does not count what lies behind a conflict edge as part of the card', () => {
    const other = pr(2, { repo: 'acme/other', key: 'acme/other#2', url: 'https://github.com/acme/other/pull/2' })
    const c2 = item({ kind: 'conflict', anchors: [{ type: 'pr', url: url(1) }, { type: 'pr', url: other.url }] })
    const { nodes } = buildWorkTree({ tasks: [task(1, { items: [c2] })], cards: [], prs: prs(pr(1), other) })
    expect(nodes.find(x => x.id === 'card:none')!.prs).toBe(2)
  })
})

describe('GitHub as a second source', () => {
  const colleague = pr(1, { author: 'jenny' })

  it('puts the PRs that wait for Ricardo under "Reviews for you", per repo, with the Waits for you mark', () => {
    const other = pr(2, { author: 'jenny', repo: 'acme/other', key: 'acme/other#2', url: 'https://github.com/acme/other/pull/2' })
    const { nodes, edges } = buildWorkTree({ tasks: [], cards: [], prs: prs(colleague, other), github: { reviews: [colleague.key, other.key], mine: [] } })
    expect(hasEdge(edges, 'reviews', repoId('reviews'))).toBe(true)
    expect(hasEdge(edges, repoId('reviews'), 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, repoId('reviews', 'acme/other'), 'pr:acme/other#2')).toBe(true)
    expect(nodes.find(x => x.id === 'pr:acme/app#1')).toMatchObject({ waitsForYou: true, external: true })
    expect(nodes.find(x => x.id === 'reviews')).toMatchObject({ waiting: 2, prs: 2 })
  })

  it('marks a PR a task already mentions instead of adding it twice, and leaves out merged and unknown PRs', () => {
    const { nodes } = buildWorkTree({
      tasks: [task(1, { pr_url: colleague.url })],
      cards: [],
      prs: prs(colleague, pr(3, { state: 'MERGED' })),
      github: { reviews: [colleague.key, 'acme/app#3', 'acme/app#99'], mine: [] },
    })
    expect(nodes.filter(x => x.id === 'pr:acme/app#1')).toHaveLength(1)
    expect(ids(nodes)).not.toContain('reviews')
    expect(ids(nodes)).not.toContain('pr:acme/app#3')
  })

  it('hangs an own PR under the repo of the task whose repo and branch it has, and puts the others under "Your other open PRs"', () => {
    const own = pr(1, { head: 'feature/own' })
    const loose = pr(2)
    const { edges } = buildWorkTree({ tasks: [task(1, { repo: 'acme/app', branch: 'feature/own' })], cards: [card(7)], prs: prs(own, loose), github: { reviews: [], mine: [own.key, loose.key] } })
    expect(hasEdge(edges, repoId('card:none'), 'pr:acme/app#1')).toBe(true)
    expect(hasEdge(edges, repoId('mine'), 'pr:acme/app#2')).toBe(true)
  })

  it('sits colleagues\' drafts quietly under their repo in the reviews view, without the "waits for you" mark', () => {
    const draft = pr(5, { author: 'jenny', isDraft: true })
    const { nodes } = buildWorkTree({ tasks: [], cards: [], prs: prs(colleague, draft), github: { reviews: [colleague.key], drafts: [draft.key], mine: [] } })
    expect(nodes.find(x => x.id === 'pr:acme/app#5')).toMatchObject({ waitsForYou: false, muted: true, external: true })
    expect(nodes.find(x => x.id === 'reviews')!.waiting).toBe(1)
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

  it('hides a repo with the PRs only it leads to', () => {
    const second = pr(2, { author: 'jenny', repo: 'acme/other', key: 'acme/other#2', url: 'https://github.com/acme/other/pull/2' })
    const both = { ...base, prs: prs(pr1, second), github: { reviews: [pr1.key, second.key], mine: [] } }
    const group = buildWorkTree(both).nodes.find(x => x.id === repoId('reviews'))!
    expect(group.hideStamp).toBe('group')
    const hidden = buildWorkTree({ ...both, hidden: new Map([[group.id, 'group']]) })
    expect(ids(hidden.nodes)).not.toContain(group.id)
    expect(ids(hidden.nodes)).not.toContain('pr:acme/app#1')
    expect(ids(hidden.nodes)).toContain('pr:acme/other#2')
  })

  it('cannot hide a card', () => {
    const { nodes } = buildWorkTree({ tasks: [task(1)], cards: [card(3)], prs: new Map() })
    expect(nodes.filter(x => x.kind === 'card').every(x => x.hideStamp === '')).toBe(true)
  })
})
