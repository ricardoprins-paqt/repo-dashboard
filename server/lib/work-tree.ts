import type { InboxItem, InboxTask } from '../../shared/types/inbox.ts'
import type { Card } from '../../shared/types/focus.ts'
import type { WorkEdge, WorkEdgeKind, WorkLink, WorkNode, WorkNodeKind, WorkPrInfo, WorkScope } from '../../shared/types/work-tree.ts'

/** A task with this many open items or more shows them as one node. */
export const GROUP_ITEMS_FROM = 4

const PR_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/

/** "org/repo#123" for a PR URL, or null. */
export function prKey(url: string | null | undefined): string | null {
  const m = PR_URL.exec(url ?? '')
  return m ? `${m[1]}#${m[2]}` : null
}

/** The PRs a task mentions: its own PR, its links and the PR anchors of its items. */
export function taskPrKeys(task: InboxTask): string[] {
  const keys = new Set<string>()
  const add = (url: string | null | undefined) => {
    const key = prKey(url)
    if (key) keys.add(key)
  }
  add(task.pr_url)
  for (const link of task.links ?? []) add(link.url)
  for (const item of task.items ?? []) for (const a of item.anchors ?? []) if (a.type === 'pr') add(a.url)
  return [...keys]
}

/** Open items that wait for Ricardo: not FYIs, and either his turn or critical. */
export function waitingItems(task: InboxTask): InboxItem[] {
  return (task.items ?? []).filter(i => i.status === 'open' && i.kind !== 'fyi' && (i.needs_you || i.severity === 'critical'))
}

const isOpenTask = (t: InboxTask) => t.status !== 'done' && t.status !== 'dropped'

/** The card most of the task's items belong to, or null. */
export function cardOf(task: InboxTask): number | null {
  const counts = new Map<number, number>()
  for (const item of task.items ?? []) if (item.card_id) counts.set(item.card_id, (counts.get(item.card_id) ?? 0) + 1)
  let best: number | null = null
  let most = 0
  for (const [id, n] of counts) {
    if (n > most) {
      best = id
      most = n
    }
  }
  return best
}

/** "repo #12" for a PR key. */
const prLabel = (key: string) => `${key.split('#')[0]!.split('/')[1] ?? key} #${key.split('#')[1]}`
const prLink = (key: string, info?: WorkPrInfo): WorkLink => ({ label: prLabel(key), url: info?.url ?? `https://github.com/${key.split('#')[0]}/pull/${key.split('#')[1]}`, route: null })
const itemLink = (id: number): WorkLink => ({ label: `I-${id}`, url: null, route: `/inbox#I-${id}` })
const taskLink = (id: number): WorkLink => ({ label: `T-${id}`, url: null, route: `/inbox#task-${id}` })

const DEFAULT_BRANCHES = new Set(['main', 'master', 'develop', 'stage', 'staging', 'production', 'lab/main', 'next'])

/** Whether a branch is one a PR normally targets, so a PR on it is not stacked on another PR. */
export const isBaseBranch = (name: string) => DEFAULT_BRANCHES.has(name)

export interface WorkTreeInput {
  tasks: InboxTask[]
  cards: Array<Pick<Card, 'id' | 'title' | 'status' | 'position' | 'updated'> & { links?: Card['links'] }>
  /** What GitHub says, by "org/repo#123"; PRs missing here show with what the inbox knows. */
  prs: Map<string, WorkPrInfo>
  scope?: WorkScope
  /**
   * Open PRs from GitHub that no task has to mention: what waits for Ricardo's review (colleagues', or asked of him) and his own
   * open PRs. Each key is in `prs`.
   */
  github?: { reviews: string[], requested?: string[], drafts?: string[], mine: string[] }
  /** What "Not for me" hid, by node id, with the hideStamp it had then: still hidden while the node has the same stamp. */
  hidden?: ReadonlyMap<string, string>
}

const kindOfItem = (item: InboxItem): WorkNodeKind => (item.kind === 'fyi' ? 'question' : item.kind)
const asksQuestion = (item: InboxItem) => item.kind === 'decision' || item.kind === 'question'

/**
 * The graph: top level the cards (in Ricardo's order) and "Not on a card", under them what waits for what. A child waits for its
 * parent: a stacked PR under the PR it is stacked on, a task under the decision or question it waits for, the PRs of a review
 * under the review, and the two PRs of a conflict under it. Merged and closed PRs, done tasks and answered items are gone.
 */
export function buildWorkTree(input: WorkTreeInput): { nodes: WorkNode[], edges: WorkEdge[], hiddenWaiting: number, hiddenIds: string[] } {
  const scope = input.scope ?? 'active'
  const nodes = new Map<string, WorkNode>()
  const edges = new Map<string, WorkEdge>()
  const cardById = new Map(input.cards.map(c => [c.id, c]))
  const focusedCards = new Set(input.cards.filter(c => c.status === 'focused').map(c => c.id))

  const edge = (source: string, target: string, kind: WorkEdgeKind) => {
    if (source === target) return
    const id = `${source}->${target}`
    if (!edges.has(id)) edges.set(id, { id, source, target, kind })
  }
  const node = (n: WorkNode) => {
    const old = nodes.get(n.id)
    if (!old) nodes.set(n.id, n)
    return nodes.get(n.id)!
  }
  const base = (n: Pick<WorkNode, 'id' | 'kind' | 'title'> & Partial<WorkNode>): WorkNode => ({
    subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, count: 1, status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...n,
  })

  // Which tasks are in the picture.
  const tasks = input.tasks.filter(isOpenTask).filter((t) => {
    if (scope === 'all') return true
    const card = cardOf(t)
    return t.status === 'working' || t.status === 'waiting' || t.status === 'ready' || (card !== null && focusedCards.has(card))
  })
  // Tasks the scope leaves out that still wait for Ricardo, so the page can say so.
  const hiddenWaiting = scope === 'all' ? 0 : input.tasks.filter(t => isOpenTask(t) && !tasks.includes(t) && waitingItems(t).length > 0).length

  // PRs that are still open (a PR GitHub does not know is kept as open).
  const prOpen = (key: string) => (input.prs.get(key)?.state ?? 'OPEN') === 'OPEN'

  // The items that wait for Ricardo, per PR, to mark the PR.
  const reviewOfPr = new Set<string>()
  const ensureCard = (card: WorkTreeInput['cards'][number]): string => {
    node(base({
      id: `card:${card.id}`,
      kind: 'card',
      title: card.title,
      since: card.updated,
      status: card.status,
      muted: card.status !== 'focused',
      route: '/focus',
      links: [{ label: 'On the focus page', url: null, route: '/focus' }, ...(card.links ?? []).filter(l => l.url).map(l => ({ label: l.label || l.url, url: l.url, route: null }))],
    }))
    return `card:${card.id}`
  }
  const cardNodeFor = (task: InboxTask): string => {
    const id = cardOf(task)
    const card = id !== null ? cardById.get(id) : undefined
    return card ? ensureCard(card) : 'card:none'
  }

  // Who refers to a PR: the tasks that mention it and the items about it.
  const prTasks = new Map<string, Set<number>>()
  const prItems = new Map<string, Set<number>>()
  const mention = (map: Map<string, Set<number>>, key: string, id: number) => map.set(key, (map.get(key) ?? new Set<number>()).add(id))

  const prNode = (key: string, external: boolean): string => {
    const info = input.prs.get(key)
    const id = `pr:${key}`
    const [repo, number] = key.split('#') as [string, string]
    node(base({
      id,
      kind: 'pr',
      title: info?.title ?? `Pull request ${key}`,
      subtitle: `${repo.split('/')[1] ?? repo} #${number}${info?.author ? ` · ${info.author}` : ''}`,
      since: info?.createdAt ?? null,
      muted: info?.isDraft ?? false,
      external,
      hideStamp: `${info?.state ?? '?'}|${info?.isDraft ?? '?'}|${info?.reviewRequested ?? '?'}|${info?.reviewDecision ?? ''}`,
      url: info?.url ?? `https://github.com/${repo}/pull/${number}`,
    }))
    return id
  }

  for (const task of tasks) {
    const taskId = `task:${task.id}`
    const items = waitingItems(task)
    const grouped = items.length >= GROUP_ITEMS_FROM
    node(base({
      id: taskId,
      kind: 'task',
      title: task.title,
      subtitle: `${task.session ? `Session ${task.session} · ` : ''}${task.status}`,
      session: task.session,
      since: task.updated,
      muted: task.status === 'parked',
      status: task.status,
      route: `/inbox#task-${task.id}`,
      links: [
        taskLink(task.id),
        ...taskPrKeys(task).filter(prOpen).slice(0, 4).map(k => prLink(k, input.prs.get(k))),
        ...(task.links ?? []).filter(l => l.url && !prKey(l.url)).slice(0, 2).map(l => ({ label: l.label || l.url, url: l.url, route: null })),
      ],
    }))
    const card = cardNodeFor(task)

    // The PRs of the task.
    const keys = taskPrKeys(task).filter(prOpen)
    for (const key of keys) {
      prNode(key, false)
      mention(prTasks, key, task.id)
      edge(taskId, `pr:${key}`, 'structure')
    }

    // The items that wait for Ricardo.
    const waits: string[] = []
    const make = (list: InboxItem[], id: string, count: number) => {
      const first = list[0]!
      const critical = list.some(i => i.severity === 'critical')
      const kind: WorkNodeKind = list.find(asksQuestion) ? kindOfItem(list.find(asksQuestion)!) : kindOfItem(first)
      node(base({
        id,
        kind,
        title: count > 1 ? `${count} items wait for you` : first.title,
        subtitle: count > 1 ? `Session ${task.session ?? '?'}` : `I-${first.id}${task.session ? ` · session ${task.session}` : ''}`,
        session: task.session,
        since: list.reduce((a, i) => (i.created < a ? i.created : a), first.created),
        waitsForYou: true,
        critical,
        count,
        hideStamp: list.map(i => `${i.id}:${i.status}:${i.updated}`).join(','),
        route: `/inbox#I-${first.id}`,
        links: [
          ...list.slice(0, 4).map(i => itemLink(i.id)),
          taskLink(task.id),
          ...[...new Set(list.flatMap(i => (i.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url)).filter((k): k is string => k !== null && prOpen(k))))].slice(0, 4).map(k => prLink(k, input.prs.get(k))),
        ],
      }))
      // The PRs the items are about.
      for (const item of list) {
        for (const a of item.anchors ?? []) {
          const key = a.type === 'pr' ? prKey(a.url) : null
          if (!key || !prOpen(key)) continue
          prNode(key, false)
          mention(prItems, key, item.id)
          const nodeKind = kindOfItem(item)
          if (nodeKind === 'review') reviewOfPr.add(key)
          edge(id, `pr:${key}`, item.kind === 'conflict' ? 'conflict' : 'waits')
        }
      }
    }
    if (grouped) {
      const id = `items:${task.id}`
      make(items, id, items.length)
      waits.push(id)
    }
    else {
      for (const item of items) {
        const id = `item:${item.id}`
        make([item], id, 1)
        waits.push(id)
      }
    }

    // A task that waits for a decision or a question hangs under it; the other items hang under the task.
    const blocking = waits.filter((id) => {
      const n = nodes.get(id)!
      return n.kind === 'decision' || n.kind === 'question'
    })
    if (blocking.length) {
      for (const id of blocking) {
        edge(card, id, 'structure')
        edge(id, taskId, 'waits')
      }
    }
    else {
      edge(card, taskId, 'structure')
    }
    for (const id of waits) if (!blocking.includes(id)) edge(taskId, id, 'structure')
  }

  // GitHub as a second source: PRs that wait for Ricardo's review and his own open PRs that no task mentions. A PR hangs under the
  // task whose branch it is (same repo and branch); the others go under "Reviews for you" or "Your other open PRs", per repo.
  const branchTask = new Map<string, string>()
  for (const task of tasks) {
    if (task.repo && task.branch) {
      branchTask.set(`${task.repo.includes('/') ? task.repo : ''}|${task.repo.split('/').pop()}|${task.branch}`, `task:${task.id}`)
    }
  }
  const taskOfBranch = (info: WorkPrInfo): string | undefined => {
    const short = info.repo.split('/')[1] ?? info.repo
    return branchTask.get(`${info.repo}|${short}|${info.head}`) ?? branchTask.get(`|${short}|${info.head}`)
  }
  /** Per repo while there are few repos; with many repos the PRs sit in one group (each says its repo), so the row stays short. */
  const PER_REPO_UP_TO = 4
  const placeGithub = (keys: string[], root: { id: string, title: string, status: 'reviews' | 'mine' }) => {
    const loose: WorkPrInfo[] = []
    for (const key of keys) {
      const info = input.prs.get(key)
      if (!info || info.state !== 'OPEN') continue
      const own = nodes.has(`pr:${key}`)
      const id = prNode(key, root.status === 'reviews')
      if (root.status === 'reviews') nodes.get(id)!.waitsForYou = true
      if (own) continue
      const task = taskOfBranch(info)
      if (task && nodes.has(task)) edge(task, id, 'structure')
      else loose.push(info)
    }
    if (!loose.length) return
    node(base({ id: root.id, kind: 'card', title: root.title, status: root.status, muted: root.status === 'mine', route: null }))
    const repos = [...new Set(loose.map(i => i.repo))]
    for (const info of loose) {
      const id = `pr:${info.key}`
      if (repos.length > PER_REPO_UP_TO) {
        edge(root.id, id, 'structure')
        continue
      }
      const repoId = `${root.id}:${info.repo}`
      node(base({ id: repoId, kind: 'card', title: info.repo.split('/')[1] ?? info.repo, subtitle: info.repo.split('/')[0] ?? null, status: 'repo', muted: root.status === 'mine', hideStamp: 'group' }))
      edge(root.id, repoId, 'structure')
      edge(repoId, id, 'structure')
    }
  }
  // Colleagues' drafts are not ready: they sit quietly in one group of the reviews view, without the "waits for you" mark.
  const placeDrafts = (keys: string[]) => {
    const drafts = keys.filter(k => input.prs.get(k)?.state === 'OPEN' && !nodes.has(`pr:${k}`))
    if (!drafts.length) return
    node(base({ id: 'reviews', kind: 'card', title: 'Reviews for you', status: 'reviews' }))
    node(base({ id: 'reviews:drafts', kind: 'card', title: 'Colleague drafts (not ready)', status: 'repo', muted: true, hideStamp: 'group' }))
    edge('reviews', 'reviews:drafts', 'structure')
    for (const key of drafts) edge('reviews:drafts', prNode(key, true), 'structure')
  }
  placeDrafts(input.github?.drafts ?? [])
  // A review request counts when it is him who is asked, not a team.
  const explicit = (input.github?.requested ?? []).filter(k => input.prs.get(k)?.reviewRequested)
  placeGithub([...new Set([...(input.github?.reviews ?? []), ...explicit])], { id: 'reviews', title: 'Reviews for you', status: 'reviews' })
  placeGithub(input.github?.mine ?? [], { id: 'mine', title: 'Your other open PRs', status: 'mine' })

  // A PR stacked on another PR hangs under it, also when that PR is not ours.
  const byHead = new Map<string, WorkPrInfo>()
  for (const info of input.prs.values()) if (info.state === 'OPEN') byHead.set(`${info.repo}:${info.head}`, info)
  for (const id of [...nodes.keys()].filter(k => k.startsWith('pr:'))) {
    const info = input.prs.get(id.slice(3))
    if (!info || isBaseBranch(info.base)) continue
    const parent = byHead.get(`${info.repo}:${info.base}`)
    if (!parent || parent.key === info.key) continue
    const parentId = prNode(parent.key, !nodes.has(`pr:${parent.key}`) || nodes.get(`pr:${parent.key}`)!.external)
    edge(parentId, id, 'stacked')
    // The task reaches this PR through its parent when the parent is the task's own PR too.
    for (const e of [...edges.values()]) {
      if (e.target === id && e.kind === 'structure' && e.source.startsWith('task:') && edges.has(`${e.source}->${parentId}`)) edges.delete(e.id)
    }
  }

  // The links of a PR: itself, the tasks that mention it and the items about it.
  for (const [id, n] of nodes) {
    if (n.kind !== 'pr') continue
    const key = id.slice(3)
    n.links = [prLink(key, input.prs.get(key)), ...[...(prTasks.get(key) ?? [])].slice(0, 3).map(taskLink), ...[...(prItems.get(key) ?? [])].slice(0, 3).map(itemLink)]
  }

  // Ricardo has to review: asked on GitHub, or an open review item names the PR.
  for (const [id, n] of nodes) {
    if (n.kind !== 'pr') continue
    const info = input.prs.get(id.slice(3))
    if (info?.reviewRequested || reviewOfPr.has(id.slice(3))) n.waitsForYou = true
  }

  // "Not for me": what Ricardo hid stays out while it has the stamp it had then. An item or a PR goes alone (what hung under it
  // hangs under its parents now); a group of PRs takes the PRs only it leads to.
  const hiddenIds: string[] = []
  const gone = new Set<string>()
  const hiddenNow = [...(input.hidden ?? new Map<string, string>())].filter(([id, stamp]) => {
    const n = nodes.get(id)
    return n !== undefined && n.hideStamp !== '' && n.hideStamp === stamp
  }).map(([id]) => id)
  for (const id of hiddenNow.filter(i => nodes.get(i)!.kind !== 'card')) {
    const all = [...edges.values()]
    for (const parent of all.filter(e => e.target === id)) for (const child of all.filter(e => e.source === id)) edge(parent.source, child.target, child.kind)
    gone.add(id)
  }
  for (const id of hiddenNow.filter(i => nodes.get(i)!.kind === 'card')) {
    gone.add(id)
    let grew = true
    while (grew) {
      grew = false
      for (const n of nodes.values()) {
        if (gone.has(n.id)) continue
        const incoming = [...edges.values()].filter(e => e.target === n.id)
        // Only the hidden group led to it.
        if (incoming.length && incoming.every(e => gone.has(e.source)) && n.kind !== 'card') {
          gone.add(n.id)
          grew = true
        }
      }
    }
  }
  for (const id of hiddenNow) hiddenIds.push(id)
  if (gone.size) {
    for (const id of gone) nodes.delete(id)
    for (const e of [...edges.values()]) if (gone.has(e.source) || gone.has(e.target)) edges.delete(e.id)
  }

  // Every focused card has a place, also when nothing is open under it.
  for (const card of input.cards) if (card.status === 'focused') ensureCard(card)

  // What is under each card: its tasks, and how many things under it wait for Ricardo.
  const below = (from: string) => {
    const seen = new Set<string>()
    const queue = [from]
    while (queue.length) {
      const id = queue.shift()!
      for (const e of edges.values()) {
        if (e.source === id && !seen.has(e.target)) {
          seen.add(e.target)
          queue.push(e.target)
        }
      }
    }
    return [...seen].map(id => nodes.get(id)).filter((n): n is WorkNode => n !== undefined)
  }
  const countFor = (cardNode: WorkNode) => {
    const under = below(cardNode.id)
    cardNode.tasks = under.filter(n => n.kind === 'task').length
    cardNode.prs = under.filter(n => n.kind === 'pr').length
    cardNode.waiting = under.filter(n => n.waitsForYou).length
  }
  for (const n of nodes.values()) if (n.kind === 'card') countFor(n)

  // The tops: the cards in Ricardo's order, then "Not on a card".
  const roots: WorkNode[] = []
  for (const card of [...input.cards].sort((a, b) => a.position - b.position)) {
    const n = nodes.get(`card:${card.id}`)
    if (n) roots.push(n)
  }
  for (const id of ['reviews', 'mine']) {
    const n = nodes.get(id)
    if (n) roots.push(n)
  }
  if ([...edges.values()].some(e => e.source === 'card:none')) {
    const none = base({ id: 'card:none', kind: 'card', title: 'Not on a card', muted: true, status: 'none', route: '/focus' })
    countFor(none)
    roots.push(none)
  }
  const rootIds = new Set(roots.map(n => n.id))
  const rest = [...nodes.values()].filter(n => !rootIds.has(n.id))
  const ordered = [...roots, ...rest]
  // A dependency drawn twice is noise: when a node already hangs under a child of X (#261 under #260 under the task), the
  // plain "belongs to" edge X -> node is left out. Edges that say something (waits, stacked, conflict) always stay.
  const outgoing = new Map<string, string[]>()
  for (const e of edges.values()) outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e.target])
  const reachableWithout = (from: string, to: string, skip: string): boolean => {
    const seen = new Set<string>()
    const queue = [from]
    while (queue.length) {
      const id = queue.shift()!
      for (const next of outgoing.get(id) ?? []) {
        if (`${id}->${next}` === skip || seen.has(next)) continue
        if (next === to) return true
        seen.add(next)
        queue.push(next)
      }
    }
    return false
  }
  for (const e of [...edges.values()]) {
    if (e.kind === 'structure' && reachableWithout(e.source, e.target, e.id)) {
      edges.delete(e.id)
      outgoing.set(e.source, (outgoing.get(e.source) ?? []).filter(t => t !== e.target))
    }
  }

  // Drop edges to nodes that are not there.
  const ids = new Set(ordered.map(n => n.id))
  return { nodes: ordered, edges: [...edges.values()].filter(e => ids.has(e.source) && ids.has(e.target)), hiddenWaiting, hiddenIds }
}
