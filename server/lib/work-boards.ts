import type { WorkEdge, WorkEdgeKind, WorkNode, WorkPrInfo } from '../../shared/types/work-tree.ts'
import { isBaseBranch } from './work-tree.ts'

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
}

const shortRepo = (repo: string) => repo.split('/')[1] ?? repo

const base = (n: Pick<WorkNode, 'id' | 'kind' | 'title'> & Partial<WorkNode>): WorkNode => ({
  board: null, draft: null, review: null, subtitle: null, session: null, since: null, waitsForYou: false, critical: false, muted: false, external: false, items: [], sessions: [], status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...n,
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

  const open = (key: string) => {
    const info = input.prs.get(key)
    return info && info.state === 'OPEN' ? info : undefined
  }
  const add = (info: WorkPrInfo, external: boolean) => {
    const id = idOf(info.key)
    if (nodes.has(id)) return id
    const mine = me !== null && info.author?.toLowerCase() === me
    const changes = info.reviewDecision === 'CHANGES_REQUESTED'
    nodes.set(id, base({
      id,
      board: def.id,
      kind: 'pr',
      title: info.title,
      subtitle: `${shortRepo(info.repo)} #${info.number}${info.author ? ` · ${info.author}` : ''}`,
      since: info.createdAt,
      draft: info.isDraft,
      review: info.reviewDecision,
      muted: info.isDraft,
      external,
      // His own PR waits for him when changes are requested; a colleague's when his review is asked.
      waitsForYou: mine ? changes : info.reviewRequested,
      hideStamp: `${info.state}|${info.isDraft}|${info.reviewRequested}|${info.reviewDecision ?? ''}`,
      url: info.url,
      links: [{ label: `${shortRepo(info.repo)} #${info.number}`, url: info.url, route: null }],
    }))
    return id
  }

  for (const key of new Set(keys)) {
    const info = open(key)
    if (info) add(info, false)
  }

  // Branched from: the PR whose head is this PR's base, also one that is not on the board (then it is someone else's context).
  const byHead = new Map<string, WorkPrInfo>()
  for (const info of input.prs.values()) if (info.state === 'OPEN') byHead.set(`${info.repo}:${info.head}`, info)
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

  // Lead nodes: a PR without a parent hangs under the node of its repo.
  for (const n of [...nodes.values()]) {
    if (parentOf.has(n.id) || relied.has(n.id)) continue
    const repo = n.id.slice(3, n.id.lastIndexOf('@')).split('#')[0]!
    const repoId = `repo:${def.id}:${repo}`
    if (!nodes.has(repoId)) {
      nodes.set(repoId, base({ id: repoId, board: def.id, kind: 'repo', title: shortRepo(repo), subtitle: repo.split('/')[0] ?? null, status: 'repo', hideStamp: 'group', url: `https://github.com/${repo}/pulls` }))
    }
    edge(repoId, n.id, 'structure')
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
  // A repo without a PR left has nothing to show.
  for (const n of [...nodes.values()]) {
    if (n.kind === 'repo' && ![...edges.values()].some(e => e.source === n.id)) nodes.delete(n.id)
  }

  // Per repo: how many PRs and how many wait for Ricardo.
  for (const n of nodes.values()) {
    if (n.kind !== 'repo') continue
    const under = [...edges.values()].filter(e => e.source === n.id).map(e => nodes.get(e.target)!)
    const all = new Set<WorkNode>()
    const walk = (x: WorkNode) => {
      if (all.has(x)) return
      all.add(x)
      for (const e of edges.values()) if (e.source === x.id) walk(nodes.get(e.target)!)
    }
    for (const x of under) walk(x)
    n.prs = all.size
    n.waiting = [...all].filter(x => x.waitsForYou).length
  }

  return { nodes: [...nodes.values()].sort((a, b) => Number(a.kind === 'pr') - Number(b.kind === 'pr')), edges: [...edges.values()], hiddenIds }
}
