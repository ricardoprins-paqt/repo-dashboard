import { describe, expect, it } from 'vitest'
import type { InboxItem, InboxTask } from '../../shared/types/inbox'
import type { WorkGroupDef, WorkPrInfo } from '../../shared/types/work-tree'
import { buildDecisionsBoard, buildGroupBoard, buildPrBoard, buildUntiedBoard, MINE_BOARD, OTHERS_BOARD, reliesOn, repoHitKey } from '../../server/lib/work-boards'
import { cleanGroups, DECISIONS_BOARD, DEFAULT_GROUPS, GROUP_BOARDS, UNTIED_BOARD } from '../../server/lib/work-groups'

function pr(repo: string, number: number, partial: Partial<WorkPrInfo> = {}): WorkPrInfo {
  return {
    key: `${repo}#${number}`, repo, number, url: `https://github.com/${repo}/pull/${number}`, title: `PR ${number}`, state: 'OPEN', isDraft: false,
    base: 'develop', head: `feature/${number}`, author: 'ricardo', reviewDecision: null, reviewRequested: false, createdAt: '2026-11-28T08:00:00Z', body: '', ...partial,
  }
}
const prs = (...list: WorkPrInfo[]) => new Map(list.map(p => [p.key, p]))
const id = (key: string, board = MINE_BOARD.id) => `pr:${key}@${board}`
const has = (edges: Array<{ source: string, target: string, kind: string }>, source: string, target: string, kind?: string) => edges.some(e => e.source === source && e.target === target && (!kind || e.kind === kind))

describe('what a PR relies on, from its description', () => {
  const info = (body: string) => ({ key: 'paqtdesign/token-forge#9', repo: 'paqtdesign/token-forge', body })

  it('reads links, org/repo#n and #n after a phrase like "Depends on"', () => {
    expect(reliesOn(info('Depends on https://github.com/paqtdesign/paqt-ds/pull/321 and #5'))).toEqual(['paqtdesign/paqt-ds#321', 'paqtdesign/token-forge#5'])
    expect(reliesOn(info('Needs paqtdesign/paqt-ds#12.\nRequires #3'))).toEqual(['paqtdesign/paqt-ds#12', 'paqtdesign/token-forge#3'])
    expect(reliesOn(info('Builds on #4; merge after #6'))).toEqual(['paqtdesign/token-forge#4', 'paqtdesign/token-forge#6'])
  })

  it('does not read a link without such a phrase, nor the PR itself', () => {
    expect(reliesOn(info('See https://github.com/paqtdesign/paqt-ds/pull/321 for background'))).toEqual([])
    expect(reliesOn(info('Needs #9'))).toEqual([])
    expect(reliesOn(info(''))).toEqual([])
  })
})

describe('a PR board', () => {
  const viewer = 'ricardo'

  it('puts the PRs of a repo under a node for the repo, with draft and ready kept apart', () => {
    const a = pr('paqtdesign/paqt-ds', 1)
    const b = pr('paqtdesign/paqt-ds', 2, { isDraft: true })
    const c = pr('paqtdesign/token-forge', 3)
    const { nodes, edges } = buildPrBoard(MINE_BOARD, [a.key, b.key, c.key], { prs: prs(a, b, c), viewer })
    expect(nodes.filter(n => n.kind === 'repo').map(n => n.title).sort()).toEqual(['paqt-ds', 'token-forge'])
    expect(has(edges, 'repo:mine-pds:paqtdesign/paqt-ds', id(a.key))).toBe(true)
    expect(nodes.find(n => n.id === id(a.key))).toMatchObject({ draft: false, muted: false, board: 'mine-pds' })
    expect(nodes.find(n => n.id === id(b.key))).toMatchObject({ draft: true, muted: true })
    expect(nodes.find(n => n.id === 'repo:mine-pds:paqtdesign/paqt-ds')).toMatchObject({ prs: 2 })
  })

  it('hangs a PR under the PR it is branched from with a solid edge, also when that PR is not on the board', () => {
    const parent = pr('paqtdesign/paqt-ds', 1, { head: 'feature/base', author: 'jenny' })
    const child = pr('paqtdesign/paqt-ds', 2, { base: 'feature/base' })
    const { nodes, edges } = buildPrBoard(MINE_BOARD, [child.key], { prs: prs(parent, child), viewer })
    expect(has(edges, id(parent.key), id(child.key), 'stacked')).toBe(true)
    expect(has(edges, 'repo:mine-pds:paqtdesign/paqt-ds', id(parent.key))).toBe(true)
    expect(has(edges, 'repo:mine-pds:paqtdesign/paqt-ds', id(child.key))).toBe(false)
    expect(nodes.find(n => n.id === id(parent.key))!.external).toBe(true)
  })

  it('draws a dashed edge for a PR that relies on another, also across repos, from the data file, the description or a conflict', () => {
    const lib = pr('paqtdesign/paqt-ds', 1)
    const forge = pr('paqtdesign/token-forge', 2, { body: 'Needs paqtdesign/paqt-ds#1' })
    const blocks = pr('paqtdesign/paqt-ds-blocks', 3)
    const docs = pr('paqtdesign/paqt-ds-docs', 4)
    const { edges, nodes } = buildPrBoard(MINE_BOARD, [lib.key, forge.key, blocks.key, docs.key], {
      prs: prs(lib, forge, blocks, docs),
      viewer,
      relations: [{ from: blocks.key, to: lib.key }],
      conflicts: [[lib.key, docs.key]],
    })
    expect(has(edges, id(lib.key), id(forge.key), 'waits')).toBe(true)
    expect(has(edges, id(lib.key), id(blocks.key), 'waits')).toBe(true)
    expect(has(edges, id(lib.key), id(docs.key), 'waits')).toBe(true)
    // A PR that relies on another is not a lead node.
    expect(has(edges, 'repo:mine-pds:paqtdesign/token-forge', id(forge.key))).toBe(false)
    expect(nodes.some(n => n.id === 'repo:mine-pds:paqtdesign/token-forge')).toBe(false)
  })

  it('ignores a relation to a PR that is not on the board', () => {
    const forge = pr('paqtdesign/token-forge', 2, { body: 'Needs paqtdesign/paqt-ds#1' })
    const { edges } = buildPrBoard(MINE_BOARD, [forge.key], { prs: prs(forge), viewer })
    expect(edges.some(e => e.kind === 'waits')).toBe(false)
  })

  it('marks what waits for Ricardo: changes requested on his PR, a requested review on a colleague\'s', () => {
    const mine = pr('paqtdesign/paqt-ds', 1, { reviewDecision: 'CHANGES_REQUESTED' })
    const theirs = pr('paqtdesign/paqt-ds', 2, { author: 'jenny', reviewRequested: true })
    const other = pr('paqtdesign/paqt-ds', 3, { author: 'jenny' })
    const { nodes } = buildPrBoard(OTHERS_BOARD, [mine.key, theirs.key, other.key], { prs: prs(mine, theirs, other), viewer })
    const waits = (key: string) => nodes.find(n => n.id === id(key, 'others-pds'))!.waitsForYou
    expect(waits(mine.key)).toBe(true)
    expect(waits(theirs.key)).toBe(true)
    expect(waits(other.key)).toBe(false)
    expect(nodes.find(n => n.kind === 'repo')!.waiting).toBe(2)
  })

  it('leaves out merged PRs and hides what "Not for me" hid while it is unchanged', () => {
    const open = pr('paqtdesign/paqt-ds', 1)
    const merged = pr('paqtdesign/paqt-ds', 2, { state: 'MERGED' })
    const first = buildPrBoard(MINE_BOARD, [open.key, merged.key], { prs: prs(open, merged), viewer })
    expect(first.nodes.some(n => n.id === id(merged.key))).toBe(false)
    const stamp = first.nodes.find(n => n.id === id(open.key))!.hideStamp
    const hidden = buildPrBoard(MINE_BOARD, [open.key], { prs: prs(open), viewer, hidden: new Map([[id(open.key), stamp]]) })
    expect(hidden.nodes).toEqual([])
    expect(hidden.hiddenIds).toEqual([id(open.key)])
  })
})

let seq = 0
function item(partial: Partial<InboxItem> = {}): InboxItem {
  seq += 1
  return {
    id: 2000 + seq, task_id: 1, kind: 'decision', title: `Item ${seq}`, body: '', options: [], anchors: [], status: 'open', answer: null, answered_at: null, backlog: false,
    delivered_at: null, delivered_to: null, snooze_until: null, note: null, source: 'cli', needs_you: true, severity: 'normal', card_id: null,
    created: `2026-11-${String(10 + seq).padStart(2, '0')}T08:00:00Z`, updated: '2026-11-30T08:00:00Z', ...partial,
  } as InboxItem
}
function task(id: number, partial: Partial<InboxTask> = {}): InboxTask {
  return {
    id, title: `Task ${id}`, asked: '', status: 'working', session: id, conversation: null, repo: null, branch: null, pr_url: null, links: [], handoff: '',
    next: '', short: '', source: 'hook', needs_you: 0, created: '2026-11-29T08:00:00Z', updated: '2026-11-30T08:00:00Z', summarized_at: null, closed_note: null,
    items: [], attachments: [], ...partial,
  }
}

describe('a board of topics and projects', () => {
  const def = GROUP_BOARDS.find(b => b.id === 'maintenance')!
  const group = (id: string, partial: Partial<WorkGroupDef> = {}): WorkGroupDef => ({ id, boards: ['maintenance'], title: id, ...partial })
  const base = { viewer: 'ricardo', repoHits: new Map<string, string[]>(), cardPrs: new Map<number, string[]>(), items: new Map<number, InboxItem>() }

  it('hangs the PRs of a project\'s repos, listed PRs and the PRs of a card under their lead, the first lead that claims a PR wins', () => {
    const a = pr('acme/pkmapp', 1)
    const b = pr('acme/other', 2)
    const c = pr('acme/third', 3)
    const { nodes, edges } = buildGroupBoard(def, {
      ...base,
      prs: prs(a, b, c),
      groups: [group('pk', { repos: ['acme/pkmapp'] }), group('mixed', { repos: ['acme/pkmapp'], prs: [b.key], cards: [7] }), group('other-board', { boards: ['lab'], prs: [c.key] })],
      repoHits: new Map([[repoHitKey('acme/pkmapp'), [a.key]]]),
      cardPrs: new Map([[7, [b.key, a.key]]]),
    })
    expect(nodes.filter(n => n.kind === 'group').map(n => n.id).sort()).toEqual(['group:maintenance:mixed', 'group:maintenance:pk'])
    expect(edges.some(e => e.source === 'group:maintenance:pk' && e.target === id(a.key, 'maintenance'))).toBe(true)
    expect(edges.some(e => e.source === 'group:maintenance:mixed' && e.target === id(b.key, 'maintenance'))).toBe(true)
    expect(nodes.some(n => n.id === id(c.key, 'maintenance'))).toBe(false)
  })

  it('orders the PRs of a project by the kind of work, and shows a lead with documents and decisions even without PRs', () => {
    const ci = pr('acme/pkmapp', 1, { title: 'chore: CI repair' })
    const front = pr('acme/pkmapp', 2, { title: 'Frontend upgrade' })
    const back = pr('acme/pkmapp', 3, { title: 'Backend upgrade' })
    const decision = item({ severity: 'critical' })
    const { nodes, edges } = buildGroupBoard(def, {
      ...base,
      prs: prs(front, ci, back),
      items: new Map([[decision.id, decision]]),
      groups: [group('pk', { prs: [front.key, ci.key, back.key], docs: [{ label: 'Plan', url: 'https://example.com/plan' }] }), group('empty', { items: [decision.id] })],
    }, true)
    const m = (k: string) => id(k, 'maintenance')
    expect(edges.some(e => e.source === 'group:maintenance:pk' && e.target === m(ci.key))).toBe(true)
    expect(edges.some(e => e.source === m(ci.key) && e.target === m(back.key))).toBe(true)
    expect(edges.some(e => e.source === m(back.key) && e.target === m(front.key))).toBe(true)
    expect(nodes.find(n => n.id === 'group:maintenance:pk')!.links).toMatchObject([{ label: 'Plan', url: 'https://example.com/plan' }])
    // The decision is a node of its own under the lead; the lead keeps only its title and the count.
    expect(nodes.find(n => n.id === 'group:maintenance:empty')).toMatchObject({ waiting: 1, items: [] })
    expect(nodes.find(n => n.id === `item:${decision.id}@maintenance`)).toMatchObject({ kind: 'item', waitsForYou: true, critical: true })
    expect(edges.some(e => e.source === 'group:maintenance:empty' && e.target === `item:${decision.id}@maintenance`)).toBe(true)
  })

  it('puts the parent of a stack under the lead of its child', () => {
    const parent = pr('acme/pkmapp', 1, { head: 'feature/base', author: 'jenny' })
    const child = pr('acme/pkmapp', 2, { base: 'feature/base' })
    const { edges, nodes } = buildGroupBoard(def, { ...base, prs: prs(parent, child), groups: [group('pk', { prs: [child.key] })] })
    expect(edges.some(e => e.source === 'group:maintenance:pk' && e.target === id(parent.key, 'maintenance'))).toBe(true)
    expect(nodes.some(n => n.kind === 'repo')).toBe(false)
  })
})

describe('the board of decisions', () => {
  it('has one lead per topic or repo with the open decisions and questions oldest first, each linked to what it blocks', () => {
    const named = item({ title: 'Which size?', anchors: [{ type: 'pr', url: 'https://github.com/paqtdesign/paqt-ds/pull/325' }] })
    const listed = item({ kind: 'question', title: 'Listed one' })
    const inRepo = item({ title: 'Repo one' })
    const fyi = item({ kind: 'fyi' })
    const answered = item({ status: 'answered' })
    const tasks = [task(1, { title: 'Do the thing', items: [named, fyi, answered] }), task(2, { repo: 'acme/app', items: [inRepo, listed] })]
    const groups: WorkGroupDef[] = [{ id: 'vue-native', boards: ['vue-native'], title: 'Vue-native', prs: ['paqtdesign/paqt-ds#325'] }, { id: 'topic', boards: ['pds-research'], title: 'Topic', items: [listed.id] }]
    const { nodes, edges } = buildDecisionsBoard(DECISIONS_BOARD, tasks, groups, prs(pr('paqtdesign/paqt-ds', 325)))
    expect(nodes.filter(n => n.kind === 'item').map(n => n.route)).toEqual([`/inbox#I-${named.id}`, `/inbox#I-${listed.id}`, `/inbox#I-${inRepo.id}`])
    expect(edges.some(e => e.source === 'group:decisions:vue-native' && e.target === `item:${named.id}@decisions`)).toBe(true)
    expect(edges.some(e => e.source === 'group:decisions:topic' && e.target === `item:${listed.id}@decisions`)).toBe(true)
    expect(edges.some(e => e.source === 'repo:decisions:acme/app' && e.target === `item:${inRepo.id}@decisions`)).toBe(true)
    const links = nodes.find(n => n.id === `item:${named.id}@decisions`)!.links
    expect(links.map(l => l.label)).toEqual([`I-${named.id}`, 'Blocks: Do the thing', 'paqt-ds#325'])
    expect(links[1]).toMatchObject({ route: '/inbox#task-1' })
  })
})

describe('the data file of topics and projects', () => {
  it('starts with groups that are all valid and belong to existing boards', () => {
    expect(cleanGroups(DEFAULT_GROUPS)).toHaveLength(DEFAULT_GROUPS.length)
    const boards = new Set(GROUP_BOARDS.map(b => b.id))
    for (const g of DEFAULT_GROUPS) for (const b of g.boards) expect(boards.has(b), `${g.id}: ${b}`).toBe(true)
  })

  it('names what is wrong instead of dropping a group quietly', () => {
    expect(() => cleanGroups([{ id: 'a', boards: ['x'], title: 'A', prs: ['not a key'] }])).toThrow(/prs/)
    expect(() => cleanGroups([{ id: 'a', boards: [], title: 'A' }])).toThrow(/board/)
    expect(() => cleanGroups([{ id: 'a', boards: ['x'], title: 'A' }, { id: 'a', boards: ['x'], title: 'B' }])).toThrow(/twice/)
    expect(() => cleanGroups([{ id: 'a', boards: ['x'], title: 'A', docs: [{ label: 'x', url: 'javascript:1' }] }])).toThrow(/docs/)
    expect(cleanGroups([{ id: 'a', boards: ['x'], title: ' A ', repos: ['o/r'], cards: [3] }])[0]).toMatchObject({ title: 'A', repos: ['o/r'], cards: [3] })
  })
})

describe('what is tied to no work', () => {
  it('lists open items no topic lists and no PR on a board belongs to, and open PRs on no board, each with what to attach', () => {
    const tiedPr = pr('acme/app', 1)
    const loosePr = pr('acme/other', 2)
    const free = item({ title: 'Free', body: 'Why', options: ['A', 'B'] })
    const listed = item({ title: 'Listed' })
    const onBoard = item({ title: 'On a board', anchors: [{ type: 'pr', url: tiedPr.url }] })
    const viaTask = item({ title: 'Task has a PR on a board' })
    const fyi = item({ kind: 'fyi' })
    const tasks = [task(1, { items: [free, listed, fyi] }), task(2, { pr_url: tiedPr.url, items: [viaTask] }), task(3, { items: [onBoard] })]
    const groups: WorkGroupDef[] = [{ id: 't', boards: ['x'], title: 'T', items: [listed.id] }]
    const { nodes, edges } = buildUntiedBoard(UNTIED_BOARD, tasks, groups, prs(tiedPr, loosePr), new Set([tiedPr.key]), [tiedPr.key, loosePr.key])
    expect(nodes.filter(n => n.kind === 'item').map(n => n.attach)).toEqual([`I-${free.id}`])
    expect(nodes.find(n => n.kind === 'item')!.items).toMatchObject([{ id: free.id, options: ['A', 'B'], body: 'Why' }])
    expect(nodes.filter(n => n.kind === 'pr').map(n => n.attach)).toEqual([loosePr.key])
    expect(edges).toHaveLength(2)
  })

  it('has no leads when there is nothing', () => {
    expect(buildUntiedBoard(UNTIED_BOARD, [], [], new Map(), new Set(), [])).toEqual({ nodes: [], edges: [] })
  })
})
