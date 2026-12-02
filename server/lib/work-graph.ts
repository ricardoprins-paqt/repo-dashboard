import type { InboxItem, InboxTask } from '../../shared/types/inbox.ts'
import type { WorkBoard, WorkEdge, WorkGroupDef, WorkNode, WorkPrInfo } from '../../shared/types/work-tree.ts'
import type { BoardDef, Relation } from './work-boards.ts'
import { buildDecisionsBoard, buildGroupBoard, buildPrBoard, buildUntiedBoard, repoHitKey } from './work-boards.ts'
import { UNTIED_BOARD } from './work-groups.ts'
import { waitingOf } from '../../shared/utils/work-waiting.ts'
import { cardOf, prKey, taskPrKeys } from './work-tree.ts'

/** The board as the status service keeps it (work-graph-api.md, section 5). */
export interface ApiBoard {
  id: string
  title: string
  description: string
  definition: BoardDefinition
  pinned: boolean
  sort: number
  status: 'building' | 'ready' | 'error'
  error: string | null
  created_by: string
}

export interface BoardDefinition {
  shape: 'pr-graph' | 'chains' | 'topics' | 'decisions' | 'list'
  include?: { repos?: string[], orgs?: string[], labels?: string[], authors?: string[], excludeAuthors?: string[], drafts?: boolean, prs?: string[], topics?: string[], itemKinds?: string[], docs?: Array<{ label: string, url: string }> }
  exclude?: { repos?: string[], prs?: string[], labels?: string[] }
  roots?: Array<{ key: string, title: string }>
  showDoneDays?: number
}

export interface ApiTopic {
  id: string
  title: string
  hint: string
  boards: string[]
  repos: string[]
  prs: string[]
  docs: Array<{ label: string, url: string }>
  items: number[]
  cards: number[]
  label: string | null
}

export interface ApiPr {
  key: string
  repo: string
  number: number
  title: string | null
  url: string | null
  author: string | null
  state: string | null
  draft: boolean | number | null
  review_decision: string | null
  review_requests: string[]
  labels: string[]
  base: string | null
  head: string | null
  created: string | null
  merged_at: string | null
  closed_at: string | null
  merged_by?: string | null
  approvals?: number | null
  open_comments?: number | null
  checks?: string | null
  merge_state?: string | null
}

export interface ApiRelation { id: number, from: string, to: string, kind: string, source: string }

export interface WorkGraphData {
  boards: ApiBoard[]
  topics: ApiTopic[]
  relations: ApiRelation[]
  prs: ApiPr[]
  me: string | null
}

export const DEFAULT_DONE_DAYS = 14

const PR_KEY = /^[\w.-]+\/[\w.-]+#\d+$/

/**
 * Where an item belongs, from what it says about itself (the status service's `about` and `topic`): a topic (its `topic`, or
 * `about: topic:<id>`) or a PR (`about: org/repo#n`). `about` a task or another item follows that one (a task by its own `about`
 * or PR, an item by its own fields), one step.
 */
export function itemPlace(item: InboxItem, byId: ReadonlyMap<number, InboxItem>, taskById: ReadonlyMap<number, InboxTask>, known?: PlaceContext): { topic?: string, pr?: string, board?: string } {
  const own = (i: InboxItem): { topic?: string, pr?: string, board?: string } => {
    const about = i.about ?? ''
    const topic = i.topic || (about.startsWith('topic:') ? about.slice(6) : '')
    const pr = PR_KEY.test(about) ? about : prOf(i, topic, known)
    return {
      ...(topic ? { topic } : {}),
      ...(pr ? { pr } : {}),
      ...(about.startsWith('board:') ? { board: about.slice(6) } : {}),
    }
  }
  const direct = own(item)
  if (direct.topic || direct.pr || direct.board) return direct
  const about = item.about ?? ''
  if (/^I-\d+$/.test(about)) {
    const other = byId.get(Number(about.slice(2)))
    return other && other.id !== item.id ? own(other) : {}
  }
  if (/^T-\d+$/.test(about)) {
    const task = taskById.get(Number(about.slice(2)))
    const pr = task ? taskPrKeys(task)[0] : undefined
    return pr ? { pr } : {}
  }
  return {}
}

/** What `itemPlace` needs to find a PR the item only names in its anchors or title: the PRs that exist, and the repos of a topic. */
export interface PlaceContext {
  prs: ReadonlySet<string>
  reposOf: (topic: string) => string[]
}

/** The PR an item is about when `about` does not say: its PR anchors, else "PR #260" or "repo#260" in the title (in the topic's repos). */
function prOf(item: InboxItem, topic: string, known?: PlaceContext): string | undefined {
  const anchored = (item.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url)).find((k): k is string => k !== null && (!known || known.prs.has(k)))
  if (anchored) return anchored
  if (!known) return undefined
  const named = /([\w.-]+\/[\w.-]+)#(\d+)/.exec(item.title)
  if (named && known.prs.has(`${named[1]}#${named[2]}`)) return `${named[1]}#${named[2]}`
  const number = /\b(?:PR|pull request)\s*#?(\d+)|(?:^|\s)#(\d+)\b/i.exec(item.title)
  const n = number?.[1] ?? number?.[2]
  if (!n) return undefined
  return known.reposOf(topic).map(r => `${r}#${n}`).find(k => known.prs.has(k))
}

/** A topic of the status service as the group a board is built from. */
export const toGroup = (t: ApiTopic): WorkGroupDef => ({
  id: t.id,
  boards: t.boards,
  title: t.title,
  ...(t.hint ? { hint: t.hint } : {}),
  repos: t.repos,
  ...(t.label ? { label: t.label } : {}),
  prs: t.prs,
  cards: t.cards,
  items: t.items,
  docs: t.docs,
})

/** A synced PR as the PR info the boards are built from. The login of a review request is compared with Ricardo's. */
export function toPrInfo(p: ApiPr, me: string | null): WorkPrInfo {
  const state = p.state === 'MERGED' || p.state === 'CLOSED' ? p.state : 'OPEN'
  return {
    key: p.key,
    repo: p.repo,
    number: p.number,
    url: p.url ?? `https://github.com/${p.repo}/pull/${p.number}`,
    title: p.title ?? `Pull request ${p.key}`,
    state,
    isDraft: Boolean(p.draft),
    base: p.base ?? '',
    head: p.head ?? '',
    author: p.author,
    reviewDecision: p.review_decision,
    reviewRequested: me !== null && p.review_requests.some(r => r.toLowerCase() === me.toLowerCase()),
    createdAt: p.created,
    doneAt: state === 'MERGED' ? p.merged_at : state === 'CLOSED' ? p.closed_at : null,
    mergedBy: p.merged_by ?? null,
    labels: p.labels,
    body: '',
    // The sync keeps approvals, unresolved comments, the checks and the merge state of open PRs (every five minutes).
    ...(state === 'OPEN' && typeof p.approvals === 'number'
      ? {
          reviewState: {
            approvals: p.approvals,
            openComments: p.open_comments ?? 0,
            checks: p.checks === 'SUCCESS' ? 'success' as const : p.checks === 'FAILURE' ? 'failure' as const : p.checks === 'PENDING' ? 'pending' as const : null,
            mergeState: p.merge_state ?? null,
          },
        }
      : {}),
  }
}

const resolveMe = (list: string[] | undefined, me: string | null) => (list ?? []).map(a => (a === '@me' ? (me ?? '') : a).toLowerCase())

/**
 * The PRs a `pr-graph` board's rules match: organisations, repos, labels, authors (`@me` is Ricardo), excluded authors, repos, PRs
 * and labels, drafts. Open PRs and those that finished inside the window.
 */
export function selectPrs(def: BoardDefinition, prs: Iterable<WorkPrInfo>, me: string | null, doneSince: number): string[] {
  const inc = def.include ?? {}
  const exc = def.exclude ?? {}
  const authors = resolveMe(inc.authors, me)
  const notAuthors = resolveMe(inc.excludeAuthors, me)
  const out: string[] = []
  for (const p of prs) {
    if (p.state !== 'OPEN' && !(p.doneAt && Date.parse(p.doneAt) >= doneSince)) continue
    const org = p.repo.split('/')[0] ?? ''
    // Repos, organisations and listed PRs say where to look (any of them); labels narrow it down (all PRs found must have one).
    const byRepo = inc.repos?.some(r => r.toLowerCase() === p.repo.toLowerCase()) ?? false
    const byOrg = inc.orgs?.some(o => o.toLowerCase() === org.toLowerCase()) ?? false
    const byKey = inc.prs?.includes(p.key) ?? false
    const scoped = Boolean(inc.repos?.length || inc.orgs?.length || inc.prs?.length)
    if (scoped && !(byRepo || byOrg || byKey)) continue
    if (inc.labels?.length && !inc.labels.some(l => p.labels?.includes(l))) continue
    if (/\[bot\]$|^dependabot/i.test(p.author ?? '')) continue
    if (authors.length && !authors.includes((p.author ?? '').toLowerCase())) continue
    if (notAuthors.includes((p.author ?? '').toLowerCase())) continue
    if (inc.drafts === false && p.isDraft) continue
    if (exc.repos?.some(r => r.toLowerCase() === p.repo.toLowerCase()) || exc.prs?.includes(p.key) || exc.labels?.some(l => p.labels?.includes(l))) continue
    out.push(p.key)
  }
  return out
}

export interface BuildInput {
  graph: WorkGraphData
  tasks: InboxTask[]
  hidden: ReadonlyMap<string, string>
  now?: number
}

export interface BuiltBoard {
  board: WorkBoard
  nodes: WorkNode[]
  edges: WorkEdge[]
  hiddenIds: string[]
}

/**
 * Every board of the status service as a graph, from its definition: `pr-graph` selects PRs by rules, `chains` and `topics` hang the
 * PRs of each topic under it (chains follow the kind of work), `decisions` lists the open decisions, `list` is a board of one
 * thing (a focus card). Finished PRs and items stay, greyed, for `showDoneDays`. A board that is still being built or failed has no
 * nodes and says so.
 */
export function buildBoardsFromGraph({ graph, tasks, hidden, now = Date.now() }: BuildInput): { boards: BuiltBoard[], tied: Set<string>, untied: BuiltBoard } {
  const me = graph.me
  const prs = new Map(graph.prs.map(p => [p.key, toPrInfo(p, me)]))
  const topics = graph.topics.map(toGroup)
  const relations: Relation[] = graph.relations.filter(r => r.kind === 'relies-on' || r.kind === 'builds-on').map(r => ({ from: r.from, to: r.to }))
  const conflicts = tasks.flatMap(t => (t.items ?? []).filter(i => i.kind === 'conflict' && i.status === 'open').map((i) => {
    const named = (i.anchors ?? []).filter(a => a.type === 'pr').map(a => a.url?.replace(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+).*$/, '$1#$2') ?? '')
    return named.length >= 2 ? [named[0]!, named[1]!] as [string, string] : null
  })).filter((c): c is [string, string] => c !== null)
  const cardPrs = new Map<number, string[]>()
  for (const t of tasks.filter(t => t.status !== 'done' && t.status !== 'dropped')) {
    const card = cardOf(t)
    if (card !== null) cardPrs.set(card, [...(cardPrs.get(card) ?? []), ...taskPrKeys(t)])
  }
  const items = new Map<number, InboxItem>(tasks.flatMap(t => (t.items ?? []).map(i => [i.id, i] as const)))
  // Items name their place themselves: a topic's rows and a PR's rows come from `topic` and `about`, besides what the topic lists.
  const taskById = new Map(tasks.map(t => [t.id, t]))
  const placeContext: PlaceContext = { prs: new Set(prs.keys()), reposOf: id => topics.find(t => t.id === id)?.repos ?? [] }
  const prItems = new Map<string, InboxItem[]>()
  const topicItems = new Map<string, number[]>()
  const onPr = new Set<number>()
  for (const item of items.values()) {
    const place = itemPlace(item, items, taskById, placeContext)
    // An item about a PR sits on that PR's node; only the others sit on the topic.
    if (place.pr && prs.has(place.pr)) {
      onPr.add(item.id)
      prItems.set(place.pr, [...(prItems.get(place.pr) ?? []), item])
    }
    else if (place.topic) topicItems.set(place.topic, [...(topicItems.get(place.topic) ?? []), item.id])
  }
  const withItems = (t: WorkGroupDef): WorkGroupDef => ({ ...t, items: [...new Set([...(t.items ?? []), ...(topicItems.get(t.id) ?? [])])].filter(id => !onPr.has(id)) })
  const topicsWithItems = topics.map(withItems)

  const built: BuiltBoard[] = graph.boards.map((b) => {
    const def: BoardDef = { id: b.id, title: b.title, hint: b.description }
    const shape = b.definition?.shape
    const doneSince = now - (b.definition?.showDoneDays ?? DEFAULT_DONE_DAYS) * 86_400_000
    const base = { prs, viewer: me, relations, conflicts, hidden, doneSince, prItems }
    let result: { nodes: WorkNode[], edges: WorkEdge[], hiddenIds?: string[] } = { nodes: [], edges: [] }
    if (b.status === 'ready') {
      if (shape === 'pr-graph') {
        result = buildPrBoard(def, selectPrs(b.definition, prs.values(), me, doneSince), base)
      }
      else if (shape === 'chains' || shape === 'topics' || shape === 'list') {
        const wanted = new Set(b.definition.include?.topics ?? [])
        const own = topicsWithItems.filter(t => t.boards.includes(b.id) || wanted.has(t.id)).map(t => ({ ...t, boards: [b.id] }))
        // A board of one thing (a focus card) has the card as its topic, with the documents of its roots.
        const cardId = /^card-(\d+)$/.exec(b.id)?.[1]
        const groups: WorkGroupDef[] = shape === 'list' && !own.length
          ? [{ id: b.id, boards: [b.id], title: b.title, ...(b.description ? { hint: b.description } : {}), cards: cardId ? [Number(cardId)] : [], docs: (b.definition.roots ?? []).filter(r => /^https:\/\//.test(r.key)).map(r => ({ label: r.title.replace(/^https:\/\/github\.com\//, ''), url: r.key })) }]
          : own
        // Repos named by labels only (the lab loop): the labelled PRs of the repos of its topics.
        const repoHits = new Map<string, string[]>()
        for (const g of groups) {
          for (const r of g.repos ?? []) {
            const label = g.label ?? b.definition.include?.labels?.[0]
            repoHits.set(repoHitKey(r, g.label), selectPrs({ shape: 'pr-graph', include: { repos: [r], ...(label ? { labels: [label] } : {}) } }, prs.values(), me, doneSince))
          }
        }
        result = buildGroupBoard(def, { ...base, groups, repoHits, cardPrs, items }, shape === 'chains')
      }
      else if (shape === 'decisions') {
        result = buildDecisionsBoard(def, tasks, topicsWithItems, prs, doneSince)
      }
    }
    const nodes = result.nodes
    const things = nodes.filter(n => (n.kind === 'pr' || n.kind === 'item') && n.done === null)
    const board: WorkBoard = {
      id: b.id,
      title: b.title,
      hint: b.description,
      description: b.description,
      pinned: b.pinned,
      status: b.status,
      error: b.error,
      createdBy: b.created_by,
      definition: b.definition as unknown as Record<string, unknown>,
      prs: things.filter(n => n.kind === 'pr' || shape === 'decisions').length,
      waiting: waitingOf(nodes.filter(n => n.done === null)),
    }
    return { board, nodes, edges: result.edges, hiddenIds: result.hiddenIds ?? [] }
  })

  const tied = new Set(built.flatMap(b => b.nodes.filter(n => n.kind === 'pr' && n.done === null).map(n => n.id.slice(3, n.id.lastIndexOf('@')))))
  const candidates = [...prs.values()].filter(p => p.state === 'OPEN' && (p.author?.toLowerCase() === me?.toLowerCase() || p.reviewRequested)).map(p => p.key)
  const u = buildUntiedBoard(UNTIED_BOARD, tasks, topicsWithItems, prs, tied, candidates, prItems)
  const untied: BuiltBoard = {
    board: { id: UNTIED_BOARD.id, title: UNTIED_BOARD.title, hint: UNTIED_BOARD.hint, prs: u.nodes.filter(n => n.kind === 'pr' || n.kind === 'item').length, waiting: u.nodes.filter(n => (n.kind === 'pr' || n.kind === 'item') && n.waitsForYou).length },
    nodes: u.nodes,
    edges: u.edges,
    hiddenIds: [],
  }
  return { boards: built, tied, untied }
}
