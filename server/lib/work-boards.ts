import type { WorkEdge, WorkEdgeKind, WorkNode, WorkPrInfo, WorkGroupDef, WorkLink } from '../../shared/types/work-tree.ts'
import type { InboxItem, InboxTask } from '../../shared/types/inbox.ts'
import { waitingOf } from '../../shared/utils/work-waiting.ts'
import { isBaseBranch, itemDone, itemRow, prKey, taskPrKeys, workRank } from './work-tree.ts'

/** The PR boards Ricardo asked for: a graph of PRs that answers one question. */
export interface BoardDef {
  id: string
  title: string
  hint: string
}

export const PDS_ORG = 'paqtdesign'
export const MINE_BOARD: BoardDef = { id: 'mine-pds', title: 'My paqtdesign PRs', hint: 'Your open PRs in paqtdesign, drafts and ready ones' }
export const OTHERS_BOARD: BoardDef = { id: 'others-pds', title: 'Others\' paqtdesign PRs', hint: 'Open PRs of colleagues in paqtdesign, drafts muted' }

/** What one PR relies on: "A relies on B" means B comes first. */
export interface Relation {
  from: string
  to: string
}

const REF = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)|([\w.-]+\/[\w.-]+)#(\d+)|#(\d+)/g
const KEYWORD = /\b(?:depends on|depend on|needs|requires|builds on|blocked by|relies on|after)\b[^\n]{0,200}/gi

/**
 * The PRs a PR says it relies on in its description: after a phrase like "Depends on", "Needs", "Requires", "Builds on" or
 * "after", on the same line, a link, `org/repo#123` or `#123` (the same repo). A link without such a phrase is not a dependency.
 */
export function reliesOn(info: Pick<WorkPrInfo, 'key' | 'repo' | 'body'>): string[] {
  const keys = new Set<string>()
  for (const line of info.body.matchAll(KEYWORD)) {
    for (const ref of line[0].matchAll(REF)) {
      const key = ref[1] ? `${ref[1]}#${ref[2]}` : ref[3] ? `${ref[3]}#${ref[4]}` : `${info.repo}#${ref[5]}`
      if (key !== info.key) keys.add(key)
    }
  }
  return [...keys]
}

export interface BoardInput {
  prs: Map<string, WorkPrInfo>
  viewer: string | null
  /** Recorded relations (the data file), first source of "relies on". */
  relations?: Relation[]
  /** Pairs of PRs an inbox conflict item names, the last source. */
  conflicts?: Array<[string, string]>
  /** What "Not for me" hid, by node id, with the hideStamp it had then. */
  hidden?: ReadonlyMap<string, string>
  /** Open and recently finished items by the PR they are about (`about: org/repo#n`): rows on the PR's node. */
  prItems?: ReadonlyMap<string, InboxItem[]>
  /** Finished work stays, greyed, when it finished after this time (epoch ms): merged and closed PRs, answered items. */
  doneSince?: number
  /** Lead nodes that are not repos (topics, projects): made by the caller; `leadOf` says which one a PR hangs under. */
  leads?: WorkNode[]
  leadOf?: (key: string) => string | undefined
  /** Within a lead, PRs without a parent follow the kind of work: CI repair, backend, frontend, evidence. */
  orderByWork?: boolean
}

/**
 * Where an open PR stands before it can be merged: approvals, unresolved comments, and whether it is ready (not a draft, approved,
 * checks green, merge state clean) or the first reason it is not. Null when GitHub was not asked.
 */
export function mergeState(info: WorkPrInfo): WorkNode['merge'] {
  const s = info.reviewState
  if (!s || info.state !== 'OPEN') return null
  let blocker: string | null = null
  if (info.isDraft) blocker = 'draft'
  else if (info.reviewDecision === 'CHANGES_REQUESTED') blocker = 'changes requested'
  else if (s.mergeState === 'DIRTY') blocker = 'conflicts'
  else if (s.checks === 'failure') blocker = 'checks failing'
  else if (s.checks === 'pending') blocker = 'checks running'
  else if (info.reviewDecision !== 'APPROVED') blocker = 'needs approval'
  else if (s.mergeState === 'BEHIND') blocker = 'behind its base'
  else if (s.mergeState !== 'CLEAN') blocker = s.mergeState === 'BLOCKED' ? 'blocked' : 'not clean'
  return { approvals: s.approvals, openComments: s.openComments, ready: blocker === null, blocker }
}

const shortRepo = (repo: string) => repo.split('/')[1] ?? repo

export const base = (n: Pick<WorkNode, 'id' | 'kind' | 'title'> & Partial<WorkNode>): WorkNode => ({
  board: null, attach: null, merge: null, done: null, draft: null, review: null, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, items: [], sessions: [], status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...n,
})

/**
 * One PR board. Each PR is a node; a PR whose base branch is another open PR's head hangs under it with a solid "branched from"
 * edge (also when that PR is not on the board); a PR that relies on another PR on the board (recorded, in the description, or
 * named by a conflict item) gets a dashed edge from it. PRs without a parent are lead nodes, under a node per repo.
 */
export function buildPrBoard(def: BoardDef, keys: string[], input: BoardInput): { nodes: WorkNode[], edges: WorkEdge[], hiddenIds: string[] } {
  const me = input.viewer?.toLowerCase() ?? null
  const nodes = new Map<string, WorkNode>()
  const edges = new Map<string, WorkEdge>()
  const idOf = (key: string) => `pr:${key}@${def.id}`
  const edge = (source: string, target: string, kind: WorkEdgeKind) => {
    const id = `${source}->${target}`
    if (source !== target && !edges.has(id) && !edges.has(`${target}->${source}`)) edges.set(id, { id, source, target, kind })
  }

  const doneSince = input.doneSince ?? Number.POSITIVE_INFINITY
  /** A PR that is open, or that finished inside the window (it stays, greyed, in its place in the chain). */
  const visible = (info: WorkPrInfo | undefined) => info !== undefined && (info.state === 'OPEN' || (info.doneAt != null && Date.parse(info.doneAt) >= doneSince))
  const open = (key: string) => {
    const info = input.prs.get(key)
    return visible(info) ? info : undefined
  }
  const add = (info: WorkPrInfo, external: boolean) => {
    const id = idOf(info.key)
    if (nodes.has(id)) return id
    const mine = me !== null && info.author?.toLowerCase() === me
    const changes = info.reviewDecision === 'CHANGES_REQUESTED'
    const rows = (input.prItems?.get(info.key) ?? []).filter((i) => {
      if (i.status === 'open') return true
      const d = itemDone(i)
      return d !== null && Date.parse(d.at) >= doneSince
    })
    // Only a review waits on the PR itself; a decision or question is a node of its own under the PR and counts there.
    const waitingRows = rows.filter(i => i.status === 'open' && i.needs_you && i.kind === 'review')
    nodes.set(id, base({
      id,
      board: def.id,
      kind: 'pr',
      title: info.title,
      subtitle: `${shortRepo(info.repo)} #${info.number}${info.author ? ` · ${info.author}` : ''}`,
      since: info.createdAt,
      draft: info.isDraft,
      review: info.reviewDecision,
      muted: info.isDraft && info.state === 'OPEN',
      external,
      merge: mergeState(info),
      done: info.state === 'OPEN' ? null : { at: info.doneAt ?? '', what: info.state === 'MERGED' ? 'Merged' : 'Closed', note: info.state === 'MERGED' && info.mergedBy ? `by ${info.mergedBy}` : null },
      // His own PR waits for him when changes are requested; a colleague's when his review is asked.
      // A plain review item is not a node: the PR already says it waits for him, and the card links the item. The rest become nodes below.
      items: rows.filter(i => i.kind !== 'review').map(itemRow),
      critical: waitingRows.some(i => i.severity === 'critical'),
      waitsForYou: info.state !== 'OPEN' ? false : waitingRows.length > 0 || (mine ? changes : info.reviewRequested),
      hideStamp: `${info.state}|${info.isDraft}|${info.reviewRequested}|${info.reviewDecision ?? ''}`,
      url: info.url,
      links: [
        { label: `${shortRepo(info.repo)} #${info.number}`, url: info.url, route: null },
        ...waitingRows.map((i): WorkLink => ({ label: `I-${i.id}`, url: null, route: `/inbox#I-${i.id}` })),
      ],
    }))
    return id
  }

  for (const lead of input.leads ?? []) nodes.set(lead.id, lead)
  for (const key of new Set(keys)) {
    const info = open(key)
    if (info) add(info, false)
  }

  // Branched from: the PR whose head is this PR's base, also one that is not on the board (then it is someone else's context).
  const byHead = new Map<string, WorkPrInfo>()
  for (const info of input.prs.values()) if (visible(info)) byHead.set(`${info.repo}:${info.head}`, info)
  const parentOf = new Map<string, string>()
  for (const id of [...nodes.keys()]) {
    const info = input.prs.get(id.slice(3, id.lastIndexOf('@')))
    if (!info || isBaseBranch(info.base)) continue
    let child = info
    const seen = new Set<string>([info.key])
    for (let parent = byHead.get(`${child.repo}:${child.base}`); parent && !seen.has(parent.key); parent = isBaseBranch(child.base) ? undefined : byHead.get(`${child.repo}:${child.base}`)) {
      seen.add(parent.key)
      edge(add(parent, true), idOf(child.key), 'stacked')
      parentOf.set(idOf(child.key), idOf(parent.key))
      child = parent
    }
  }

  // Relies on: recorded relations first, then the description, then a conflict item; only between PRs on the board.
  const relied = new Set<string>()
  const relation = (from: string, to: string) => {
    const a = idOf(from)
    const b = idOf(to)
    if (!nodes.has(a) || !nodes.has(b) || a === b || parentOf.get(a) === b || parentOf.get(b) === a) return
    edge(b, a, 'waits')
    relied.add(a)
  }
  for (const r of input.relations ?? []) relation(r.from, r.to)
  for (const id of [...nodes.keys()]) {
    const info = input.prs.get(id.slice(3, id.lastIndexOf('@')))
    if (info) for (const to of reliesOn(info)) relation(info.key, to)
  }
  for (const [a, b] of input.conflicts ?? []) relation(b, a)

  // Lead nodes: a PR without a parent hangs under its lead (a topic or project) or else under the node of its repo. With
  // `orderByWork`, the PRs of one lead follow the kind of work: CI repair, then backend, frontend and evidence.
  const leadIdOf = (n: WorkNode): string => {
    const key = n.id.slice(3, n.id.lastIndexOf('@'))
    const lead = input.leadOf?.(key)
    if (lead && nodes.has(lead)) return lead
    // A PR nobody claims (a stack parent) goes with the PR that is branched from it.
    const child = [...edges.values()].find(e => e.source === n.id && e.kind === 'stacked')
    if (child && nodes.has(child.target) && input.leads?.length) return leadIdOf(nodes.get(child.target)!)
    const repo = key.split('#')[0]!
    const repoId = `repo:${def.id}:${repo}`
    if (!nodes.has(repoId)) {
      nodes.set(repoId, base({ id: repoId, board: def.id, kind: 'repo', title: shortRepo(repo), subtitle: repo.split('/')[0] ?? null, status: 'repo', hideStamp: 'group', url: `https://github.com/${repo}/pulls` }))
    }
    return repoId
  }
  const leadless = [...nodes.values()].filter(n => n.kind === 'pr' && !parentOf.has(n.id) && !relied.has(n.id))
  const byLead = new Map<string, WorkNode[]>()
  for (const n of leadless) byLead.set(leadIdOf(n), [...(byLead.get(leadIdOf(n)) ?? []), n])
  for (const [lead, list] of byLead) {
    const rank = (n: WorkNode) => (input.orderByWork ? workRank(input.prs.get(n.id.slice(3, n.id.lastIndexOf('@')))) : null)
    const ranked = list.filter(n => rank(n) !== null).sort((a, b) => rank(a)! - rank(b)! || (a.since ?? '').localeCompare(b.since ?? ''))
    const chain = new Set(ranked.map(rank)).size >= 2
    for (const n of list) {
      const r = rank(n)
      const before = chain && r !== null ? ranked.filter(x => rank(x)! < r).at(-1) : undefined
      edge(before ? before.id : lead, n.id, 'structure')
    }
  }

  // "Not for me": hidden PRs and repos stay out while they have the stamp they had when hidden; what hung under them hangs on.
  const gone = new Set<string>()
  for (const [id, stamp] of input.hidden ?? []) {
    const n = nodes.get(id)
    if (n && n.hideStamp !== '' && n.hideStamp === stamp) gone.add(id)
  }
  const hiddenIds = [...gone]
  for (const id of gone) {
    if (nodes.get(id)!.kind === 'pr') {
      for (const parent of [...edges.values()].filter(e => e.target === id)) for (const child of [...edges.values()].filter(e => e.source === id)) edge(parent.source, child.target, child.kind)
    }
  }
  for (const n of nodes.values()) {
    if (n.kind !== 'pr' || gone.has(n.id)) continue
    const incoming = [...edges.values()].filter(e => e.target === n.id)
    if (incoming.length && incoming.every(e => gone.has(e.source))) gone.add(n.id)
  }
  for (const id of gone) nodes.delete(id)
  for (const e of [...edges.values()]) if (gone.has(e.source) || gone.has(e.target)) edges.delete(e.id)
  // A repo without a PR left has nothing to show (a topic or project stays: it has its documents and decisions).
  for (const n of [...nodes.values()]) {
    if (n.kind === 'repo' && ![...edges.values()].some(e => e.source === n.id)) nodes.delete(n.id)
  }

  // An open decision or question is a node of its own under what it is about (a PR, or the lead when it is about no PR); the nodes
  // that held it as rows keep only their title and count. Answered ones stay greyed with the answer, as finished PRs do.
  for (const holder of [...nodes.values()]) {
    if (holder.kind === 'item' || !holder.items.length) continue
    for (const row of holder.items) {
      const id = `item:${row.id}@${def.id}`
      if (nodes.has(id)) continue
      nodes.set(id, base({
        id,
        board: def.id,
        kind: 'item',
        title: row.title,
        subtitle: `${row.kind === 'question' ? 'Question' : row.kind === 'conflict' ? 'Conflict' : row.kind === 'review' ? 'Review' : 'Decision'} I-${row.id}`,
        since: row.created,
        waitsForYou: row.done === null && row.waits,
        critical: row.done === null && row.critical,
        done: row.done ? { at: row.done.at, what: row.kind === 'decision' || row.kind === 'question' ? 'Answered' : 'Closed', note: row.done.text } : null,
        items: [row],
        route: row.route,
        links: [{ label: `I-${row.id}`, url: null, route: row.route }],
      }))
      edge(holder.id, id, 'structure')
    }
    holder.items = []
  }

  // Per repo: how many PRs and how many wait for Ricardo.
  for (const n of nodes.values()) {
    if (n.kind !== 'repo' && n.kind !== 'group') continue
    const under = [...edges.values()].filter(e => e.source === n.id).map(e => nodes.get(e.target)!)
    const all = new Set<WorkNode>()
    const walk = (x: WorkNode) => {
      if (all.has(x)) return
      all.add(x)
      for (const e of edges.values()) if (e.source === x.id) walk(nodes.get(e.target)!)
    }
    for (const x of under) walk(x)
    n.prs = [...all].filter(x => x.kind === 'pr').length
    n.waiting = waitingOf([n, ...all])
  }

  return { nodes: [...nodes.values()].sort((a, b) => Number(a.kind === 'pr') - Number(b.kind === 'pr')), edges: [...edges.values()], hiddenIds }
}

/** A topic or project as a lead node: its documents as links, its open decisions as rows. */
function leadNode(def: BoardDef, group: WorkGroupDef, items: Map<number, InboxItem>, doneSince = Number.POSITIVE_INFINITY): WorkNode {
  const recent = (i: InboxItem) => {
    const d = itemDone(i)
    return d !== null && Date.parse(d.at) >= doneSince
  }
  const rows = (group.items ?? []).map(id => items.get(id)).filter((i): i is InboxItem => i !== undefined && (i.status === 'open' || recent(i)))
  return base({
    id: `group:${def.id}:${group.id}`,
    board: def.id,
    kind: 'group',
    title: group.title,
    subtitle: group.hint ?? null,
    status: 'topic',
    hideStamp: 'group',
    items: rows.map(itemRow),
    links: [
      ...(group.docs ?? []).map((d): WorkLink => ({ label: d.label, url: d.url, route: null })),
      ...(group.repos ?? []).map((r): WorkLink => ({ label: r.split('/')[1] ?? r, url: `https://github.com/${r}/pulls`, route: null })),
    ],
  })
}

export interface GroupBoardInput extends Omit<BoardInput, 'leads' | 'leadOf'> {
  groups: WorkGroupDef[]
  /** Open PRs found per repo (and label): "org/repo|label" to PR keys. */
  repoHits: Map<string, string[]>
  /** The PRs of the open tasks of each focus card. */
  cardPrs: Map<number, string[]>
  /** Open inbox items by number, for the decisions shown on a lead. */
  items: Map<number, InboxItem>
}

/** The search key for the PRs of a repo, with a label when the group names one. */
export const repoHitKey = (repo: string, label?: string) => `${repo}|${label ?? ''}`

/**
 * A board whose lead nodes are topics, projects or features: what belongs to each is in the data file (PRs, repos, the base branch of
 * the lab loop, the tasks of a focus card). A PR belongs to the first lead that claims it; PRs nobody claims are not on the board.
 */
export function buildGroupBoard(def: BoardDef, input: GroupBoardInput, orderByWork = false): ReturnType<typeof buildPrBoard> {
  const groups = input.groups.filter(g => g.boards.includes(def.id))
  const owner = new Map<string, string>()
  for (const g of groups) {
    const keys = [...(g.prs ?? []), ...(g.repos ?? []).flatMap(r => input.repoHits.get(repoHitKey(r, g.label)) ?? []), ...(g.cards ?? []).flatMap(c => input.cardPrs.get(c) ?? [])]
    for (const key of keys) if (!owner.has(key)) owner.set(key, `group:${def.id}:${g.id}`)
  }
  const result = buildPrBoard(def, [...owner.keys()], { ...input, leads: groups.map(g => leadNode(def, g, input.items, input.doneSince)), leadOf: key => owner.get(key), orderByWork })
  return result
}

/**
 * The board of open decisions and questions: one lead per topic or repo, the items under it oldest first, each linked to the task and
 * the PRs it blocks. An item belongs to the topic that lists it, else to the topic of a PR it names, else to the repo of its task.
 */
export function buildDecisionsBoard(def: BoardDef, tasks: InboxTask[], groups: WorkGroupDef[], prs: Map<string, WorkPrInfo>, doneSince = Number.POSITIVE_INFINITY): { nodes: WorkNode[], edges: WorkEdge[] } {
  const nodes = new Map<string, WorkNode>()
  const edges: WorkEdge[] = []
  const rows = tasks.filter(t => t.status !== 'done' && t.status !== 'dropped').flatMap(task => (task.items ?? [])
    .filter((i) => {
      if (i.kind !== 'decision' && i.kind !== 'question') return false
      if (i.status === 'open') return i.needs_you
      const done = itemDone(i)
      return done !== null && Date.parse(done.at) >= doneSince
    })
    .map(item => ({ task, item })))
    // What waits comes first, oldest first; what is done follows, the latest first.
    .sort((a, b) => Number(a.item.status !== 'open') - Number(b.item.status !== 'open') || (a.item.status === 'open' ? a.item.created.localeCompare(b.item.created) : (itemDone(b.item)!.at).localeCompare(itemDone(a.item)!.at)))
  const topicOfPr = (key: string): WorkGroupDef | undefined => groups.find(g => (g.prs ?? []).includes(key) || (g.repos ?? []).includes(key.split('#')[0]!))
  for (const { task, item } of rows) {
    const named = [...new Set([...(item.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url)), item.about && /^[\w.-]+\/[\w.-]+#\d+$/.test(item.about) ? item.about : null].filter((k): k is string => k !== null))]
    const topic = groups.find(g => (g.items ?? []).includes(item.id)) ?? named.map(topicOfPr).find(Boolean)
    const repo = task.repo ?? named[0]?.split('#')[0] ?? null
    const lead = topic ? { id: `group:${def.id}:${topic.id}`, title: topic.title, hint: topic.hint ?? null } : repo ? { id: `repo:${def.id}:${repo}`, title: repo.split('/').pop() ?? repo, hint: null } : { id: `group:${def.id}:other`, title: 'Other', hint: null }
    if (!nodes.has(lead.id)) nodes.set(lead.id, base({ id: lead.id, board: def.id, kind: 'group', title: lead.title, subtitle: lead.hint, status: 'topic', hideStamp: 'group' }))
    const id = `item:${item.id}@${def.id}`
    const blocks = [...new Set([...named, ...taskPrKeys(task)])].filter(k => (prs.get(k)?.state ?? 'OPEN') === 'OPEN').slice(0, 4)
    nodes.set(id, base({
      id,
      board: def.id,
      kind: 'item',
      title: item.title,
      subtitle: `${item.kind === 'question' ? 'Question' : 'Decision'} I-${item.id}${task.session ? ` · session ${task.session}` : ''}`,
      since: item.created,
      waitsForYou: item.status === 'open',
      critical: item.status === 'open' && item.severity === 'critical',
      done: itemDone(item) ? { at: itemDone(item)!.at, what: item.status === 'answered' ? 'Answered' : 'Closed', note: itemDone(item)!.text } : null,
      items: [itemRow(item)],
      route: `/inbox#I-${item.id}`,
      links: [
        { label: `I-${item.id}`, url: null, route: `/inbox#I-${item.id}` },
        { label: `Blocks: ${task.title.slice(0, 40)}`, url: null, route: `/inbox#task-${task.id}` },
        ...blocks.map((k): WorkLink => ({ label: `${k.split('/')[1] ?? k}`, url: prs.get(k)?.url ?? `https://github.com/${k.split('#')[0]}/pull/${k.split('#')[1]}`, route: null })),
      ],
    }))
    edges.push({ id: `${lead.id}->${id}`, source: lead.id, target: id, kind: 'structure' })
  }
  for (const n of nodes.values()) {
    if (n.kind !== 'group') continue
    const mine = edges.filter(e => e.source === n.id).map(e => nodes.get(e.target)!)
    n.prs = mine.length
    n.waiting = mine.length
  }
  return { nodes: [...nodes.values()].sort((a, b) => Number(a.kind === 'item') - Number(b.kind === 'item')), edges }
}

/**
 * What no board shows: open items that wait for Ricardo and are listed by no topic, name no PR on a board and belong to a task without
 * a PR on a board; and open PRs (his, his review requests, colleagues' in followed repos) that are on no board. Each carries what
 * "attach to a topic" needs (`attach`), so nothing disappears without a place.
 */
/**
 * The PRs some board draws as a PR node, finished or not, in a chain or as a child: "PRs on no board" lists the other open PRs only.
 * One calculation for the work tree built from the database and for the data-file fallback.
 */
export function tiedPrKeys(nodes: Iterable<WorkNode>): Set<string> {
  const tied = new Set<string>()
  for (const n of nodes) if (n.kind === 'pr') tied.add(n.id.slice(3, n.id.lastIndexOf('@')))
  return tied
}

export function buildUntiedBoard(def: BoardDef, tasks: InboxTask[], groups: WorkGroupDef[], prs: Map<string, WorkPrInfo>, tiedPrs: ReadonlySet<string>, candidatePrs: string[], prItems: ReadonlyMap<string, InboxItem[]> = new Map()): { nodes: WorkNode[], edges: WorkEdge[] } {
  // An item about a PR that is on a board shows on that PR.
  const onBoardPr = new Set([...prItems].filter(([key]) => tiedPrs.has(key)).flatMap(([, list]) => list.map(i => i.id)))
  const nodes: WorkNode[] = []
  const edges: WorkEdge[] = []
  const listed = new Set(groups.flatMap(g => g.items ?? []))
  const lead = (id: string, title: string, hint: string) => {
    const n = base({ id: `group:${def.id}:${id}`, board: def.id, kind: 'group', title, subtitle: hint, status: 'topic', hideStamp: 'group' })
    nodes.push(n)
    return n
  }
  const itemsLead = lead('items', 'Items without a topic', 'They name no PR on a board and no topic lists them')
  const prsLead = lead('prs', 'PRs on no board', 'Open PRs no board or topic claims')
  const rows = tasks.filter(t => t.status !== 'done' && t.status !== 'dropped').flatMap(task => (task.items ?? [])
    .filter(i => i.status === 'open' && i.kind !== 'fyi' && i.needs_you && !listed.has(i.id) && !onBoardPr.has(i.id))
    .filter((i) => {
      const named = (i.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url))
      return ![...named, ...taskPrKeys(task)].some(k => k !== null && tiedPrs.has(k))
    })
    .map(item => ({ task, item })))
    .sort((a, b) => a.item.created.localeCompare(b.item.created))
  for (const { task, item } of rows) {
    const id = `item:${item.id}@${def.id}`
    nodes.push(base({
      id,
      board: def.id,
      kind: 'item',
      title: item.title,
      subtitle: `${item.kind[0]!.toUpperCase()}${item.kind.slice(1)} I-${item.id}${task.session ? ` · session ${task.session}` : ''}`,
      since: item.created,
      waitsForYou: true,
      critical: item.severity === 'critical',
      attach: `I-${item.id}`,
      items: [itemRow(item)],
      route: `/inbox#I-${item.id}`,
      links: [{ label: `I-${item.id}`, url: null, route: `/inbox#I-${item.id}` }, { label: `T-${task.id}`, url: null, route: `/inbox#task-${task.id}` }],
    }))
    edges.push({ id: `${itemsLead.id}->${id}`, source: itemsLead.id, target: id, kind: 'structure' })
  }
  for (const key of new Set(candidatePrs)) {
    const info = prs.get(key)
    if (!info || info.state !== 'OPEN' || tiedPrs.has(key)) continue
    const id = `pr:${key}@${def.id}`
    nodes.push(base({
      id,
      board: def.id,
      kind: 'pr',
      title: info.title,
      subtitle: `${shortRepo(info.repo)} #${info.number}${info.author ? ` · ${info.author}` : ''}`,
      since: info.createdAt,
      draft: info.isDraft,
      review: info.reviewDecision,
      muted: info.isDraft,
      waitsForYou: info.reviewRequested,
      attach: key,
      url: info.url,
      links: [{ label: `${shortRepo(info.repo)} #${info.number}`, url: info.url, route: null }],
    }))
    edges.push({ id: `${prsLead.id}->${id}`, source: prsLead.id, target: id, kind: 'structure' })
  }
  for (const n of [itemsLead, prsLead]) {
    const kids = edges.filter(e => e.source === n.id).map(e => nodes.find(x => x.id === e.target)!)
    n.prs = kids.length
    n.waiting = kids.filter(k => k.waitsForYou).length
  }
  // A lead without anything under it is not shown.
  const keep = new Set(edges.map(e => e.source))
  return { nodes: nodes.filter(n => n.kind !== 'group' || keep.has(n.id)), edges }
}
