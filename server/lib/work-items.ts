import type { WorkEdge, WorkNode } from '../../shared/types/work-tree.ts'
import { waitingOf } from '../../shared/utils/work-waiting.ts'
import { base } from './work-boards.ts'

/**
 * The work items of the status service (plans/repo-dashboard/work-items-api.md in pds-backlog): the things that need Ricardo, each
 * with a reason and whose turn it is. When the service has them, they decide what the work tree shows.
 */
export type WorkItemType = 'my-pr' | 'review-requested' | 'unresolved-comments' | 'decision' | 'question' | 'review' | 'conflict' | 'release' | 'update-project' | 'action' | 'manual' | 'task'

export interface WorkItem {
  id: string
  key: string
  type: WorkItemType
  title: string
  reason: string
  turn: 'you' | 'other'
  waitingOn?: string | null
  state: 'open' | 'closed'
  closedReason?: string | null
  openedAt: string
  closedAt?: string | null
  subject: string | null
  parent: { kind: 'pr' | 'topic' | 'item', key: string } | null
  url?: string | null
  source: 'rule' | 'manual' | 'ai'
  proposed: boolean
  hidden: boolean
  /** What happened to it: Ricardo's answer, or how its subject ended; null while nothing did. */
  outcome?: {
    answer?: string | null
    answeredAt?: string | null
    answeredBy?: string | null
    ended?: 'done' | 'obsolete' | 'merged' | 'closed' | null
    endedAt?: string | null
    endedBy?: string | null
    note?: string | null
  } | null
  release?: {
    package: string
    repo: string
    upstream: string
    downstream: string[]
    mergedAt: string
    releasedIn: string | null
  } | null
}

/** The items that are about a PR itself: the PR node carries their reason and turn. */
const PR_TYPES = new Set<WorkItemType>(['my-pr', 'review-requested', 'unresolved-comments'])
const PR_KEY = /^[\w.-]+\/[\w.-]+#\d+$/

/**
 * The PR whose node carries the item: only for the PR types. Items from the inbox (review, decision, question, conflict) are nodes of
 * their own under their PR, with their own title: folded into the PR card, a follow-up would only show as a reason on it.
 */
const prOfItem = (i: WorkItem): string | null => (PR_TYPES.has(i.type) ? i.subject : null)

/** The inbox types whose finished items stay on the tree with their outcome. */
const FINISHED_TYPES = new Set<WorkItemType>(['decision', 'question', 'review', 'conflict'])
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The finished mark of an item: Ricardo's answer and who gave it, or how it ended. */
function doneOf(i: WorkItem): NonNullable<WorkNode['done']> {
  const o = i.outcome ?? {}
  if (o.answer) return { at: o.answeredAt ?? i.closedAt ?? '', what: 'Answered', note: [o.answer, o.answeredBy ? capital(o.answeredBy) : null].filter(Boolean).join(' · ') }
  return { at: o.endedAt ?? i.closedAt ?? '', what: capital(o.ended ?? 'closed'), note: o.note ?? i.closedReason ?? null }
}

interface Board {
  nodes: WorkNode[]
  edges: WorkEdge[]
  board: { prs: number, waiting: number }
}

const prKeyOf = (n: WorkNode) => (n.kind === 'pr' ? n.id.slice(3, n.id.lastIndexOf('@')) : null)

/**
 * Puts the work items on the boards, in place. A PR without an open item is not on the tree (finished PRs stay, greyed, as before); the
 * rest carry the reason and turn of their items. Decisions, questions, actions and follow-ups become nodes under what they hang
 * under; AI proposals show with confirm and reject and never count; a release sits between the merged PR and each PR that waits.
 * `loose` is the board for what hangs under nothing.
 */
export function applyWorkItems(boards: Board[], loose: Board, items: WorkItem[]): void {
  const open = items.filter(i => i.state === 'open' && !i.hidden)
  const real = open.filter(i => !i.proposed)
  const finished = items.filter(i => i.state === 'closed' && !i.hidden && FINISHED_TYPES.has(i.type) && i.outcome)
  const byPr = new Map<string, WorkItem[]>()
  // A PR with an item of its own under it stays on the tree, even when no PR-type item is about the PR itself.
  const hasChildItems = new Set<string>()
  for (const i of real) {
    const key = prOfItem(i)
    if (key) byPr.set(key, [...(byPr.get(key) ?? []), i])
    else if (i.parent?.kind === 'pr') hasChildItems.add(i.parent.key)
  }

  for (const b of boards) {
    // PRs: reason and turn from their items, and out when nothing needs him.
    const gone = new Set<string>()
    for (const n of b.nodes) {
      const key = prKeyOf(n)
      if (!key || n.done) continue
      const mine = byPr.get(key) ?? []
      if (!mine.length) {
        if (!hasChildItems.has(key)) gone.add(n.id)
        continue
      }
      const you = mine.some(i => i.turn === 'you')
      const lead = mine.find(i => i.turn === (you ? 'you' : 'other')) ?? mine[0]!
      n.reason = [...new Set(mine.map(i => i.reason))].join('; ')
      n.turn = you ? 'you' : 'other'
      n.waitingOn = you ? null : (lead.waitingOn ?? null)
      n.workItem = lead.id
      n.hideStamp = n.hideStamp || 'workitem'
      n.waitsForYou = you
    }
    removeNodes(b, gone)

    const nodeOfKey = (kind: string, key: string): WorkNode | undefined => {
      if (kind === 'pr') return b.nodes.find(n => prKeyOf(n) === key)
      if (kind === 'topic') return b.nodes.find(n => n.kind === 'group' && n.id.endsWith(`:${key}`))
      return b.nodes.find(n => n.id === `item:${key.replace(/^I-/, '')}@${n.board}`)
    }
    const has = (id: string) => b.nodes.some(n => n.id === id)
    const board = b.nodes.find(n => n.board)?.board ?? null

    // Everything that is not a PR: a node under what it hangs under.
    for (const i of [...real, ...open.filter(x => x.proposed)]) {
      if (prOfItem(i) || i.type === 'release') continue
      const inboxNode = i.subject && /^I-\d+$/.test(i.subject) ? b.nodes.find(n => n.kind === 'item' && n.id.startsWith(`item:${i.subject!.slice(2)}@`)) : undefined
      if (inboxNode) {
        annotate(inboxNode, i)
        continue
      }
      const parent = i.parent ? nodeOfKey(i.parent.kind, i.parent.key) : undefined
      if (!parent) continue
      const id = `witem:${i.id}@${board}`
      if (has(id)) continue
      b.nodes.push(itemNode(id, board, i))
      b.edges.push({ id: `${parent.id}->${id}`, source: parent.id, target: id, kind: 'structure' })
    }

    // Finished inbox items stay where they were, greyed, with the answer or how they ended; they never count as waiting.
    for (const i of finished) {
      const inboxNode = i.subject && /^I-\d+$/.test(i.subject) ? b.nodes.find(n => n.kind === 'item' && n.id.startsWith(`item:${i.subject!.slice(2)}@`)) : undefined
      const done = doneOf(i)
      if (inboxNode) {
        inboxNode.done = done
        inboxNode.waitsForYou = false
        continue
      }
      const parent = i.parent ? nodeOfKey(i.parent.kind, i.parent.key) : undefined
      const id = `witem:${i.id}@${board}`
      if (!parent || has(id)) continue
      const node = itemNode(id, board, i)
      node.done = done
      node.waitsForYou = false
      node.hideStamp = ''
      b.nodes.push(node)
      b.edges.push({ id: `${parent.id}->${id}`, source: parent.id, target: id, kind: 'structure' })
    }

    // Releases: between the merged PR and each PR that waits for it.
    for (const r of real.filter(x => x.type === 'release' && x.release)) {
      const rel = r.release!
      const downs = rel.downstream.map(k => b.nodes.find(n => prKeyOf(n) === k)).filter((n): n is WorkNode => n !== undefined)
      if (!downs.length) continue
      const id = `release:${r.id}@${board}`
      if (has(id)) continue
      const up = b.nodes.find(n => prKeyOf(n) === rel.upstream)
      b.nodes.push(base({
        id,
        board,
        kind: 'release',
        title: `Release ${rel.package}`,
        subtitle: `${rel.upstream.split('/').pop()} is merged, not released`,
        since: rel.mergedAt,
        waitsForYou: r.turn === 'you',
        reason: r.reason,
        turn: r.turn,
        waitingOn: r.waitingOn ?? null,
        workItem: r.id,
        hideStamp: 'workitem',
        url: r.url ?? null,
        links: [{ label: rel.upstream, url: `https://github.com/${rel.upstream.replace('#', '/pull/')}`, route: null }],
      }))
      const [first] = downs
      const parents = b.edges.filter(e => e.target === first!.id && e.kind === 'structure')
      if (up) b.edges.push({ id: `${up.id}->${id}`, source: up.id, target: id, kind: 'structure' })
      else for (const p of parents) b.edges.push({ id: `${p.source}->${id}`, source: p.source, target: id, kind: 'structure' })
      for (const d of downs) {
        b.edges = b.edges.filter(e => !(e.target === d.id && e.kind === 'structure'))
        b.edges.push({ id: `${id}->${d.id}`, source: id, target: d.id, kind: 'waits' })
      }
    }

    recount(b)
  }

  // Items under nothing the boards have: on their own, so they are not lost.
  const placed = new Set(boards.flatMap(b => b.nodes.map(n => n.workItem).filter(Boolean)))
  for (const i of open) {
    if (placed.has(i.id) || prOfItem(i) || i.type === 'release' || (i.parent && i.parent.kind !== 'topic' && PR_KEY.test(i.parent.key))) continue
    if (loose.nodes.some(n => n.workItem === i.id)) continue
    loose.nodes.push(itemNode(`witem:${i.id}@loose`, 'untied', i))
  }
  recount(loose)
}

function annotate(n: WorkNode, i: WorkItem) {
  n.reason = i.reason
  n.turn = i.turn
  n.waitingOn = i.turn === 'other' ? (i.waitingOn ?? null) : null
  n.workItem = i.id
  n.workType = i.type
  n.hideStamp = 'workitem'
  n.proposed = i.proposed
  n.waitsForYou = i.turn === 'you' && !i.proposed
}

function itemNode(id: string, board: string | null, i: WorkItem): WorkNode {
  const n = base({
    id,
    board,
    kind: 'item',
    title: i.title,
    subtitle: i.subject,
    since: i.openedAt,
    url: i.url ?? null,
    links: i.url ? [{ label: i.subject ?? 'Open', url: i.url, route: null }] : [],
  })
  annotate(n, i)
  if (i.type === 'task') {
    // A task a session is working on right now: a quiet node, nothing for Ricardo to do. Its title opens the task on the inbox.
    n.status = 'running'
    n.muted = true
    n.waitsForYou = false
    n.turn = null
    n.waitingOn = null
    n.reason = null
    n.hideStamp = ''
    n.subtitle = `${i.waitingOn ?? 'a session'} · in progress`
    n.route = i.subject ? `/inbox#task-${i.subject.replace(/^T-/, '')}` : null
    n.links = []
  }
  return n
}

/**
 * The Lab page and the other pages split the work items by `area`. An inbox item that is only a node of the board (no work
 * item of this area matched it) goes when a work item of the other area is about it: it belongs to the other page. On the
 * Lab page (`labOnly`) every such inbox item goes: only lab work items belong there.
 */
export function dropOtherArea(boards: Board[], otherArea: WorkItem[], labOnly = false): void {
  const subjects = new Set(otherArea.filter(i => i.state === 'open' && i.subject).map(i => i.subject!))
  for (const b of boards) {
    const gone = new Set(b.nodes.filter((n) => {
      const inbox = n.kind === 'item' ? /^item:(\d+)@/.exec(n.id) : null
      return inbox !== null && !n.workItem && (labOnly || subjects.has(`I-${inbox[1]}`))
    }).map(n => n.id))
    if (gone.size) removeNodes(b, gone)
  }
}

/** Takes out every project and repo node that has nothing under it (the Lab page shows only what its lab items hang on). */
export function dropEmptyGroups(b: Board): void {
  const empty = new Set(b.nodes.filter(n => (n.kind === 'group' || n.kind === 'repo') && !b.edges.some(e => e.source === n.id)).map(n => n.id))
  if (!empty.size) return
  b.nodes = b.nodes.filter(n => !empty.has(n.id))
  b.edges = b.edges.filter(e => !empty.has(e.target))
  dropEmptyGroups(b)
}

/** Takes nodes out; what hung under a PR that goes hangs on its parent, as with "Not for me". */
function removeNodes(b: Board, gone: Set<string>) {
  for (const id of gone) {
    for (const parent of b.edges.filter(e => e.target === id && !gone.has(e.source))) {
      for (const child of b.edges.filter(e => e.source === id && !gone.has(e.target))) {
        if (!b.edges.some(e => e.source === parent.source && e.target === child.target)) {
          b.edges.push({ id: `${parent.source}->${child.target}`, source: parent.source, target: child.target, kind: child.kind })
        }
      }
    }
  }
  b.nodes = b.nodes.filter(n => !gone.has(n.id))
  b.edges = b.edges.filter(e => !gone.has(e.source) && !gone.has(e.target))
  // A repo or a project that holds nothing relevant any more disappears.
  for (let again = true; again;) {
    again = false
    for (const n of b.nodes) {
      if ((n.kind === 'repo' || (n.kind === 'group' && !n.links.some(l => l.url && !l.url.endsWith('/pulls')))) && !b.edges.some(e => e.source === n.id)) {
        b.nodes = b.nodes.filter(x => x.id !== n.id)
        b.edges = b.edges.filter(e => e.target !== n.id)
        again = true
      }
    }
  }
}

/** The counts of the leads and of the board, the one way (`waitingOf`). */
function recount(b: Board) {
  for (const n of b.nodes) {
    if (n.kind !== 'repo' && n.kind !== 'group') continue
    const seen = new Set<string>()
    const walk = (id: string) => {
      for (const e of b.edges) {
        if (e.source === id && !seen.has(e.target)) {
          seen.add(e.target)
          walk(e.target)
        }
      }
    }
    walk(n.id)
    const under = b.nodes.filter(x => seen.has(x.id))
    n.prs = under.filter(x => x.kind === 'pr').length
    n.waiting = waitingOf([n, ...under])
  }
  const things = b.nodes.filter(n => (n.kind === 'pr' || n.kind === 'item') && n.done === null)
  b.board.prs = things.filter(n => n.kind === 'pr').length
  b.board.waiting = waitingOf(b.nodes.filter(n => n.done === null))
}

/**
 * Takes out the threads that are completely done: a finished node (a merged or closed PR) with nothing open below it, however deep,
 * and no answered or closed item (those stay in place for `showDoneDays`, greyed, with the answer). Nothing is left to act on, so it only adds noise. A node with an open thing below it stays, and so do
 * leads (a topic or a repo), except a repo left without anything.
 */
export function pruneDoneThreads(b: { nodes: WorkNode[], edges: WorkEdge[] }): void {
  const out = new Map<string, string[]>()
  for (const e of b.edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target])
  const byId = new Map(b.nodes.map(n => [n.id, n]))
  const memo = new Map<string, boolean>()
  /** True when the node is finished and everything below it is too. */
  const finished = (id: string, path: Set<string>): boolean => {
    const known = memo.get(id)
    if (known !== undefined) return known
    const n = byId.get(id)
    // An item he answered or closed stays, greyed, with its answer, for the days the board shows finished work; so does what it hangs under.
    if (!n || n.done === null || n.kind === 'item' || path.has(id)) return false
    path.add(id)
    const result = (out.get(id) ?? []).every(t => finished(t, path))
    path.delete(id)
    memo.set(id, result)
    return result
  }
  const gone = new Set(b.nodes.filter(n => finished(n.id, new Set())).map(n => n.id))
  if (!gone.size) return
  b.nodes = b.nodes.filter(n => !gone.has(n.id))
  b.edges = b.edges.filter(e => !gone.has(e.source) && !gone.has(e.target))
  for (let again = true; again;) {
    again = false
    for (const n of b.nodes) {
      if (n.kind === 'repo' && !b.edges.some(e => e.source === n.id)) {
        b.nodes = b.nodes.filter(x => x.id !== n.id)
        b.edges = b.edges.filter(e => e.target !== n.id)
        again = true
      }
    }
  }
}
