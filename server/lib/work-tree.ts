import type { InboxItem, InboxTask } from '../../shared/types/inbox.ts'
import type { Card } from '../../shared/types/focus.ts'
import type { WorkEdge, WorkEdgeKind, WorkLink, WorkNode, WorkNodeItem, WorkPrInfo, WorkScope } from '../../shared/types/work-tree.ts'

const GITHUB_REPO = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/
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

/**
 * The order the work goes in, by what a PR is about: CI repair, then backend, then frontend, then evidence. Null when the title
 * and branch say nothing; such PRs sit beside the others.
 */
/** When and how an item that is not open ended: the answer, or the closing note. */
export function itemDone(item: InboxItem): { at: string, text: string } | null {
  if (item.status === 'open' || item.status === 'snoozed') return null
  return { at: item.answered_at ?? item.updated, text: item.answer ?? item.note ?? 'Closed' }
}

/** An item as a row on the node it is about; the page can answer it there while it is open. */
export function itemRow(item: InboxItem): WorkNodeItem {
  return { id: item.id, kind: item.kind, title: item.title, critical: item.severity === 'critical', created: item.created, waits: item.status === 'open' && item.needs_you, body: item.body.slice(0, 1500), options: item.options, done: itemDone(item), route: `/inbox#I-${item.id}` }
}

export function workRank(info: Pick<WorkPrInfo, 'title' | 'head'> | undefined): number | null {
  const text = `${info?.title ?? ''} ${info?.head ?? ''}`.toLowerCase()
  if (/\b(ci|pipeline|workflows?|lint|ci-repair)\b/.test(text)) return 0
  if (/\b(backend|back-end|api|server|migrations?|database|db)\b/.test(text)) return 1
  if (/\b(frontend|front-end|ui|vue|components?|styles?|css|pages?)\b/.test(text)) return 2
  if (/\b(evidence|videos?|screenshots?|reports?)\b/.test(text)) return 3
  return null
}

const isGroup = (n: WorkNode) => n.kind === 'card' || n.kind === 'repo'
const toRow = itemRow

/**
 * The graph, project first: the cards in Ricardo's order (and "Reviews for you", "Your other open PRs", "Not on a card"), under a
 * card the repos its work touches, under a repo its PRs in the order the work goes (the stack, else the kind of work). Inbox items
 * are rows on the PR or repo they are about, tasks are lines on the PR or repo they work on, and a conflict between PRs is an edge.
 * Merged and closed PRs, done tasks and answered items are gone.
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
    if (!nodes.has(n.id)) nodes.set(n.id, n)
    return nodes.get(n.id)!
  }
  const base = (n: Pick<WorkNode, 'id' | 'kind' | 'title'> & Partial<WorkNode>): WorkNode => ({
    board: null, attach: null, merge: null, done: null, draft: null, review: null, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, items: [], sessions: [], status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...n,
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
  const repoOfKey = (key: string) => key.split('#')[0]!
  const shortToFull = new Map<string, string>()
  for (const info of input.prs.values()) shortToFull.set(info.repo.split('/')[1] ?? info.repo, info.repo)
  const fullRepo = (repo: string | null | undefined): string | null => (!repo ? null : repo.includes('/') ? repo : (shortToFull.get(repo) ?? repo))

  const cardOfRepo = new Map<string, string>()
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
    // A GitHub repo in the card's links is a project of the card, also while it has no PR of its own yet.
    for (const link of card.links ?? []) {
      const repo = GITHUB_REPO.exec(link.url ?? '')?.[1]
      if (!repo) continue
      repoNode(`card:${card.id}`, repo)
      if (!cardOfRepo.has(repo)) cardOfRepo.set(repo, `card:${card.id}`)
    }
    return `card:${card.id}`
  }
  const cardNodeFor = (task: InboxTask): string => {
    const id = cardOf(task)
    const card = id !== null ? cardById.get(id) : undefined
    if (card) return ensureCard(card)
    node(base({ id: 'card:none', kind: 'card', title: 'Not on a card', muted: true, status: 'none', route: '/focus' }))
    return 'card:none'
  }

  /** The PRs of each repo node, in the order they were found; the chain is built from them at the end. */
  const prsOfRepo = new Map<string, Set<string>>()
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
      links: [prLink(key, info)],
    }))
    return id
  }
  const repoNode = (parent: string, repo: string, muted = false): string => {
    const id = `repo:${parent}:${repo}`
    const [org, name] = repo.includes('/') ? repo.split('/') as [string, string] : ['', repo]
    node(base({
      id,
      kind: 'repo',
      title: name,
      subtitle: org || null,
      status: 'repo',
      muted,
      hideStamp: 'group',
      url: org ? `https://github.com/${repo}/pulls` : null,
    }))
    edge(parent, id, 'structure')
    if (!prsOfRepo.has(id)) prsOfRepo.set(id, new Set())
    return id
  }
  /** The PR hangs under the repo node, which orders its PRs later. */
  const placePr = (repoId: string, key: string, external: boolean): string => {
    const id = prNode(key, external)
    prsOfRepo.get(repoId)!.add(key)
    return id
  }
  const addItem = (nodeId: string, item: InboxItem) => {
    const n = nodes.get(nodeId)!
    if (!n.items.some(i => i.id === item.id)) n.items.push(toRow(item))
    if (item.severity === 'critical') n.critical = true
  }
  const addSession = (nodeId: string, task: InboxTask) => {
    const n = nodes.get(nodeId)!
    if (!n.sessions.some(t => t.id === task.id)) n.sessions.push({ id: task.id, session: task.session, status: task.status, title: task.title, route: `/inbox#task-${task.id}` })
  }
  const taskCard = new Map<number, string>()

  for (const card of input.cards) if (card.status === 'focused') ensureCard(card)

  for (const task of tasks) {
    const card = cardNodeFor(task)
    taskCard.set(task.id, card)
    const items = waitingItems(task)
    const keys = taskPrKeys(task).filter(prOpen)
    const taskRepo = fullRepo(task.repo) ?? (keys[0] ? repoOfKey(keys[0]) : null)

    // The PRs of the task, under their repo.
    for (const key of keys) placePr(repoNode(card, repoOfKey(key)), key, false)

    // The task is a line on the PR of its branch, else on its only PR, else on its repo, else on the card.
    const branchPr = task.branch ? keys.find(k => input.prs.get(k)?.head === task.branch) : undefined
    const target = branchPr ?? (keys.length === 1 ? keys[0] : undefined)
    addSession(target ? `pr:${target}` : taskRepo ? repoNode(card, taskRepo) : card, task)

    // Each item that waits for Ricardo is a row on the PR it names, else on the repo of its task, else on the card.
    for (const item of items) {
      const named = [...new Set((item.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url)).filter((k): k is string => k !== null && prOpen(k)))]
      for (const key of named) placePr(repoNode(card, repoOfKey(key)), key, false)
      if (named[0]) {
        addItem(`pr:${named[0]}`, item)
        nodes.get(`pr:${named[0]}`)!.waitsForYou = true
        // A conflict between two PRs, or an item that waits for a PR in another repo: a dashed edge between the PRs.
        if (named[1]) edge(`pr:${named[0]}`, `pr:${named[1]}`, item.kind === 'conflict' ? 'conflict' : 'waits')
      }
      else {
        const home = taskRepo ? repoNode(card, taskRepo) : card
        addItem(home, item)
        nodes.get(home)!.waitsForYou = true
      }
    }
  }

  // GitHub as a second source: PRs that wait for Ricardo's review and his own open PRs that no task mentions. A PR goes under the repo
  // of the task whose branch it is (same repo and branch); the others under "Reviews for you" or "Your other open PRs", per repo.
  const branchTask = new Map<string, InboxTask>()
  for (const task of tasks) {
    if (task.repo && task.branch) branchTask.set(`${fullRepo(task.repo)}|${task.branch}`, task)
  }
  const placeGithub = (keys: string[], root: { id: string, title: string, status: 'reviews' | 'mine' }, ready = true) => {
    for (const key of keys) {
      const info = input.prs.get(key)
      if (!info || info.state !== 'OPEN' || nodes.has(`pr:${key}`)) continue
      const task = branchTask.get(`${info.repo}|${info.head}`)
      const card = (task ? taskCard.get(task.id) : undefined) ?? cardOfRepo.get(info.repo)
      if (card) {
        placePr(repoNode(card, info.repo), key, false)
        continue
      }
      node(base({ id: root.id, kind: 'card', title: root.title, status: root.status, muted: root.status === 'mine', route: null }))
      const id = placePr(repoNode(root.id, info.repo, root.status === 'mine'), key, root.status === 'reviews')
      if (root.status === 'reviews' && ready) nodes.get(id)!.waitsForYou = true
    }
  }
  // Colleagues' drafts are not ready: they sit quietly under their repo, without the "waits for you" mark.
  placeGithub((input.github?.drafts ?? []).filter(k => input.prs.get(k)?.state === 'OPEN'), { id: 'reviews', title: 'Reviews for you', status: 'reviews' }, false)
  // A review request counts when it is him who is asked, not a team.
  const explicit = (input.github?.requested ?? []).filter(k => input.prs.get(k)?.reviewRequested)
  placeGithub([...new Set([...(input.github?.reviews ?? []), ...explicit])], { id: 'reviews', title: 'Reviews for you', status: 'reviews' })
  placeGithub(input.github?.mine ?? [], { id: 'mine', title: 'Your other open PRs', status: 'mine' })

  // Ricardo has to review: asked on GitHub.
  for (const n of nodes.values()) if (n.kind === 'pr' && input.prs.get(n.id.slice(3))?.reviewRequested) n.waitsForYou = true

  // The PRs of each repo as a chain. The stack decides (PR B's base is PR A's head, also when A is not ours); then the kind of work
  // (CI repair, backend, frontend, evidence), when there are at least two kinds; the rest sit side by side under the repo.
  const byHead = new Map<string, WorkPrInfo>()
  for (const info of input.prs.values()) if (info.state === 'OPEN') byHead.set(`${info.repo}:${info.head}`, info)
  const stackParent = (key: string): WorkPrInfo | undefined => {
    const info = input.prs.get(key)
    if (!info || isBaseBranch(info.base)) return undefined
    const parent = byHead.get(`${info.repo}:${info.base}`)
    return parent && parent.key !== key ? parent : undefined
  }
  for (const [repoId, set] of prsOfRepo) {
    for (const key of set) {
      const seen = new Set<string>()
      let parent = stackParent(key)
      while (parent && !seen.has(parent.key)) {
        seen.add(parent.key)
        if (!set.has(parent.key)) placePr(repoId, parent.key, !nodes.has(`pr:${parent.key}`) || nodes.get(`pr:${parent.key}`)!.external)
        parent = stackParent(parent.key)
      }
    }
    const order = [...set].sort((a, b) => {
      const ra = workRank(input.prs.get(a)) ?? 9
      const rb = workRank(input.prs.get(b)) ?? 9
      return ra - rb || (input.prs.get(a)?.createdAt ?? '').localeCompare(input.prs.get(b)?.createdAt ?? '') || a.localeCompare(b)
    })
    const ranked = order.filter(k => workRank(input.prs.get(k)) !== null)
    const byKind = new Set(ranked.map(k => workRank(input.prs.get(k)))).size >= 2
    for (const key of order) {
      const parent = stackParent(key)
      if (parent && set.has(parent.key)) {
        edge(`pr:${parent.key}`, `pr:${key}`, 'stacked')
        continue
      }
      const rank = workRank(input.prs.get(key))
      const before = byKind && rank !== null ? ranked.filter(k => (workRank(input.prs.get(k)) ?? 9) < rank).at(-1) : undefined
      edge(before ? `pr:${before}` : repoId, `pr:${key}`, 'structure')
    }
  }

  // "Not for me": what Ricardo hid stays out while it has the stamp it had then. A PR goes alone (what hung under it hangs under its
  // parents now); a repo takes the PRs only it leads to.
  const hiddenIds: string[] = []
  const gone = new Set<string>()
  const hiddenNow = [...(input.hidden ?? new Map<string, string>())].filter(([id, stamp]) => {
    const n = nodes.get(id)
    return n !== undefined && n.hideStamp !== '' && n.hideStamp === stamp
  }).map(([id]) => id)
  for (const id of hiddenNow.filter(i => !isGroup(nodes.get(i)!))) {
    const all = [...edges.values()]
    for (const parent of all.filter(e => e.target === id)) for (const child of all.filter(e => e.source === id)) edge(parent.source, child.target, child.kind)
    gone.add(id)
  }
  for (const id of hiddenNow.filter(i => isGroup(nodes.get(i)!))) {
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

  // What is under each card and repo: its tasks and PRs, and how many things under it wait for Ricardo (a PR once, however many
  // items it has; an item on the node itself).
  const below = (from: string) => {
    const seen = new Set<string>()
    const queue = [from]
    while (queue.length) {
      const id = queue.shift()!
      for (const e of edges.values()) {
        if (e.source === id && e.kind !== 'waits' && e.kind !== 'conflict' && !seen.has(e.target)) {
          seen.add(e.target)
          queue.push(e.target)
        }
      }
    }
    return [...seen].map(id => nodes.get(id)).filter((n): n is WorkNode => n !== undefined)
  }
  const countFor = (group: WorkNode) => {
    const under = below(group.id)
    const all = [group, ...under]
    group.tasks = new Set(all.flatMap(n => n.sessions.map(t => t.id))).size
    group.prs = under.filter(n => n.kind === 'pr').length
    group.waiting = group.items.length + under.filter(n => (n.kind === 'pr' && n.waitsForYou) || (n.kind === 'repo' && n.items.length > 0)).reduce((sum, n) => sum + (n.kind === 'pr' ? 1 : n.items.length), 0)
  }
  for (const n of nodes.values()) if (isGroup(n)) countFor(n)

  // The tops: the cards in Ricardo's order, then the GitHub groups, then "Not on a card".
  const roots: WorkNode[] = []
  for (const card of [...input.cards].sort((a, b) => a.position - b.position)) {
    const n = nodes.get(`card:${card.id}`)
    if (n) roots.push(n)
  }
  for (const id of ['reviews', 'mine']) {
    const n = nodes.get(id)
    if (n) roots.push(n)
  }
  const none = nodes.get('card:none')
  if (none) {
    countFor(none)
    roots.push(none)
  }
  const rootIds = new Set(roots.map(n => n.id))
  const rest = [...nodes.values()].filter(n => !rootIds.has(n.id))
  const ordered = [...roots, ...rest]
  // A dependency drawn twice is noise: when a node already hangs under a child of X, the plain "belongs to" edge X -> node is left
  // out. Edges that say something (waits, stacked, conflict) always stay.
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
