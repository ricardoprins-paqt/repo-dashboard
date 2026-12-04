import { describe, expect, it } from 'vitest'
import type { WorkEdge, WorkNode } from '../../shared/types/work-tree'
import { base, tiedPrKeys } from '../../server/lib/work-boards'
import { applyWorkItems, dropOtherArea, pruneDoneThreads } from '../../server/lib/work-items'
import type { WorkItem } from '../../server/lib/work-items'

const item = (partial: Partial<WorkItem> & Pick<WorkItem, 'id' | 'type'>): WorkItem => ({
  key: partial.id, title: partial.id, reason: 'because', turn: 'you', state: 'open', openedAt: '2026-12-01T10:00:00Z', subject: null, parent: null, source: 'rule', proposed: false, hidden: false, ...partial,
})
const pr = (key: string, partial: Partial<WorkNode> = {}) => base({ id: `pr:${key}@b`, board: 'b', kind: 'pr', title: key, ...partial })
const edge = (source: string, target: string, kind: WorkEdge['kind'] = 'structure'): WorkEdge => ({ id: `${source}->${target}`, source, target, kind })

function board() {
  const lead = base({ id: 'group:b:blocks', board: 'b', kind: 'group', title: 'blocks', links: [{ label: 'Plan', url: 'https://example.com/plan', route: null }] })
  const repo = base({ id: 'repo:b:paqtcom/cibapp', board: 'b', kind: 'repo', title: 'cibapp' })
  const nodes = [lead, repo, pr('paqtdesign/paqt-ds#340', { done: { at: '2026-12-01T10:00:00Z', what: 'Merged', note: null } }), pr('paqtdesign/paqt-ds-blocks#70'), pr('paqtcom/cibapp#9'), pr('paqtdesign/paqt-ds#341')]
  const edges = [edge(lead.id, 'pr:paqtdesign/paqt-ds#340@b'), edge(lead.id, 'pr:paqtdesign/paqt-ds-blocks#70@b'), edge(repo.id, 'pr:paqtcom/cibapp#9@b'), edge(lead.id, 'pr:paqtdesign/paqt-ds#341@b')]
  return { nodes, edges, board: { prs: 4, waiting: 0 } }
}

describe('work items on the work tree', () => {
  it('keeps only PRs that have an open item, with their reason and turn, and drops a repo left empty', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({ id: 'W-1', type: 'review-requested', subject: 'paqtdesign/paqt-ds#341', reason: 'Jenny asked you', turn: 'you' }),
      item({ id: 'W-2', type: 'my-pr', subject: 'paqtdesign/paqt-ds-blocks#70', reason: 'Your PR', turn: 'other', waitingOn: 'CI' }),
    ])
    const ids = b.nodes.map(n => n.id)
    expect(ids).not.toContain('pr:paqtcom/cibapp#9@b')
    expect(ids).not.toContain('repo:b:paqtcom/cibapp')
    expect(ids).toContain('pr:paqtdesign/paqt-ds#340@b')
    const review = b.nodes.find(n => n.id === 'pr:paqtdesign/paqt-ds#341@b')!
    expect(review).toMatchObject({ reason: 'Jenny asked you', turn: 'you', waitsForYou: true, workItem: 'W-1' })
    expect(b.nodes.find(n => n.id === 'pr:paqtdesign/paqt-ds-blocks#70@b')).toMatchObject({ turn: 'other', waitingOn: 'CI', waitsForYou: false })
    expect(b.board).toMatchObject({ prs: 2, waiting: 1 })
  })

  it('does not show hidden, closed or proposed items as work, and shows a proposal with its control', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({ id: 'W-1', type: 'my-pr', subject: 'paqtdesign/paqt-ds#341', hidden: true }),
      item({ id: 'W-2', type: 'my-pr', subject: 'paqtdesign/paqt-ds-blocks#70', state: 'closed' }),
      item({ id: 'W-3', type: 'action', title: 'Send Arlon an email', proposed: true, source: 'ai', parent: { kind: 'topic', key: 'blocks' } }),
    ])
    expect(b.nodes.some(n => n.id === 'pr:paqtdesign/paqt-ds#341@b')).toBe(false)
    const proposal = b.nodes.find(n => n.id === 'witem:W-3@b')!
    expect(proposal).toMatchObject({ kind: 'item', proposed: true, waitsForYou: false, workItem: 'W-3' })
    expect(b.edges.some(e => e.source === 'group:b:blocks' && e.target === proposal.id)).toBe(true)
    expect(b.board.waiting).toBe(0)
  })

  it('draws a release between the merged PR and the PR that waits, and an update item under the PR', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({ id: 'W-5', type: 'my-pr', subject: 'paqtdesign/paqt-ds-blocks#70', turn: 'other', waitingOn: 'a release' }),
      item({ id: 'W-6', type: 'release', title: 'Release @paqtdesign/core', turn: 'you', release: { package: '@paqtdesign/core', repo: 'paqtdesign/paqt-ds', upstream: 'paqtdesign/paqt-ds#340', downstream: ['paqtdesign/paqt-ds-blocks#70'], mergedAt: '2026-12-01T10:00:00Z', releasedIn: null } }),
      item({ id: 'W-7', type: 'update-project', title: 'Update blocks', parent: { kind: 'pr', key: 'paqtdesign/paqt-ds-blocks#70' } }),
    ])
    const rel = b.nodes.find(n => n.kind === 'release')!
    expect(rel).toMatchObject({ title: 'Release @paqtdesign/core', waitsForYou: true })
    expect(b.edges.some(e => e.source === 'pr:paqtdesign/paqt-ds#340@b' && e.target === rel.id)).toBe(true)
    expect(b.edges.some(e => e.source === rel.id && e.target === 'pr:paqtdesign/paqt-ds-blocks#70@b' && e.kind === 'waits')).toBe(true)
    // The PR hangs under the release now, not also under the lead.
    expect(b.edges.filter(e => e.target === 'pr:paqtdesign/paqt-ds-blocks#70@b')).toHaveLength(1)
    expect(b.nodes.find(n => n.id === 'witem:W-7@b')).toBeDefined()
    expect(b.edges.some(e => e.source === 'pr:paqtdesign/paqt-ds-blocks#70@b' && e.target === 'witem:W-7@b')).toBe(true)
  })

  it('shows a follow-up review and a conflict as nodes of their own under their PR, with their titles', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({ id: 'W-9', type: 'review', subject: 'I-971', title: '#324 table fixes done: please look at the new stories', reason: 'Session 13 asks you to check (27 Nov)', parent: { kind: 'pr', key: 'paqtdesign/paqt-ds#341' } }),
      item({ id: 'W-10', type: 'conflict', subject: 'I-601', title: 'Conflict', parent: { kind: 'pr', key: 'paqtdesign/paqt-ds#341' } }),
    ])
    // The PR stays on the tree for its follow-ups, but its card does not carry their reason.
    const pr = b.nodes.find(n => n.id === 'pr:paqtdesign/paqt-ds#341@b')
    expect(pr).toBeDefined()
    expect(pr?.workItem).toBeUndefined()
    expect(b.nodes.find(n => n.id === 'witem:W-9@b')).toMatchObject({ title: '#324 table fixes done: please look at the new stories', reason: 'Session 13 asks you to check (27 Nov)' })
    expect(b.edges.some(e => e.source === 'pr:paqtdesign/paqt-ds#341@b' && e.target === 'witem:W-9@b')).toBe(true)
    expect(b.nodes.some(n => n.id === 'witem:W-10@b')).toBe(true)
  })

  it('draws a running task as a quiet node under its PR: nothing waits for him, the kind follows the type', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({ id: 'W-432', type: 'task', subject: 'T-257', title: 'ESLint config research', reason: 'Session 13 is working on this', turn: 'other', waitingOn: 'session 13', parent: { kind: 'pr', key: 'paqtdesign/paqt-ds#341' } }),
      item({ id: 'W-433', type: 'review', subject: 'I-971', title: 'Please look', parent: { kind: 'pr', key: 'paqtdesign/paqt-ds#341' } }),
    ])
    expect(b.nodes.find(n => n.id === 'witem:W-432@b')).toMatchObject({ status: 'running', waitsForYou: false, muted: true, subtitle: 'session 13 · in progress', route: '/inbox#task-257', workType: 'task', hideStamp: '' })
    expect(b.nodes.find(n => n.id === 'witem:W-433@b')).toMatchObject({ workType: 'review', waitsForYou: true })
    expect(b.edges.some(e => e.source === 'pr:paqtdesign/paqt-ds#341@b' && e.target === 'witem:W-432@b')).toBe(true)
  })

  it('keeps a finished decision under its topic, greyed with the answer and who gave it, and does not count it', () => {
    const b = board()
    applyWorkItems([b], board(), [
      item({
        id: 'W-428', type: 'decision', subject: 'I-1195', title: 'Prettier or Stylistic?', state: 'closed', turn: 'other', closedAt: '2026-12-04T12:37:24Z', closedReason: 'done 4 Dec',
        parent: { kind: 'topic', key: 'blocks' },
        outcome: { answer: 'Prettier (recommended)', answeredAt: '2026-12-04T12:35:47Z', answeredBy: 'ricardo', ended: 'done', endedAt: '2026-12-04T12:37:10Z', endedBy: 'session', note: 'acted on in the session' },
      }),
    ])
    const node = b.nodes.find(n => n.id === 'witem:W-428@b')
    expect(node).toMatchObject({ title: 'Prettier or Stylistic?', waitsForYou: false, done: { at: '2026-12-04T12:35:47Z', what: 'Answered', note: 'Prettier (recommended) · Ricardo' } })
    expect(b.board.waiting).toBe(0)
  })

  it('puts an item that hangs under nothing on the loose board', () => {
    const loose = board()
    loose.nodes = []
    loose.edges = []
    applyWorkItems([board()], loose, [item({ id: 'W-8', type: 'manual', title: 'Call the client' })])
    expect(loose.nodes.map(n => n.id)).toEqual(['witem:W-8@loose'])
    expect(loose.board.waiting).toBe(1)
  })
})

describe('threads that are completely done', () => {
  const done = { at: '2026-12-01T10:00:00Z', what: 'Merged', note: null }
  const item = (id: number, d: WorkNode['done']) => base({ id: `item:${id}@b`, board: 'b', kind: 'item', title: `I-${id}`, done: d })

  it('removes a merged PR thread without items and a repo left empty, but keeps answered items (and what they hang under) and open threads', () => {
    const repo = base({ id: 'repo:b:o/a', board: 'b', kind: 'repo', title: 'a' })
    const finished = pr('o/a#1', { done })
    const q1 = item(1, { at: done.at, what: 'Answered', note: 'yes' })
    const openRoot = pr('o/a#2', { done })
    const openQuestion = item(2, null)
    const lead = base({ id: 'group:b:t', board: 'b', kind: 'group', title: 'T' })
    const lone = pr('o/b#3', { done })
    const b = {
      nodes: [repo, finished, q1, lead, openRoot, openQuestion, lone],
      edges: [edge(repo.id, finished.id), edge(finished.id, q1.id), edge(lead.id, openRoot.id), edge(openRoot.id, openQuestion.id), edge(lead.id, lone.id)],
    }
    pruneDoneThreads(b)
    expect(b.nodes.map(n => n.id).sort()).toEqual([repo.id, finished.id, q1.id, lead.id, openQuestion.id, openRoot.id].sort())
    expect(b.nodes.some(n => n.id === lone.id)).toBe(false)
  })
})

describe('the lab and the other pages', () => {
  const inbox = (n: number) => base({ id: `item:${n}@b`, board: 'b', kind: 'item', title: `I-${n}` })
  const setup = () => {
    const lead = base({ id: 'group:b:x', board: 'b', kind: 'group', title: 'x', links: [{ label: 'Plan', url: 'https://example.com/plan', route: null }] })
    const nodes = [lead, inbox(1), inbox(2)]
    return { nodes, edges: [edge(lead.id, 'item:1@b'), edge(lead.id, 'item:2@b')], board: { prs: 0, waiting: 0 } }
  }

  it('drops an inbox item that a work item of the other area is about', () => {
    const b = setup()
    dropOtherArea([b], [item({ id: 'W-1', type: 'decision', subject: 'I-1' })])
    expect(b.nodes.map(n => n.id)).toEqual(['group:b:x', 'item:2@b'])
  })

  it('drops every inbox item without a work item on the Lab page', () => {
    const b = setup()
    dropOtherArea([b], [], true)
    expect(b.nodes.map(n => n.kind)).not.toContain('item')
  })
})

describe('PRs on no board', () => {
  it('counts a PR as tied whatever its state or place', () => {
    const open = base({ id: 'pr:a/b#1@x', board: 'x', kind: 'pr', title: 'open' })
    const done = base({ id: 'pr:a/b#2@y', board: 'y', kind: 'pr', title: 'merged', done: { at: '2026-12-01T10:00:00Z', what: 'Merged', note: null } })
    const lead = base({ id: 'group:x:g', board: 'x', kind: 'group', title: 'g' })
    expect([...tiedPrKeys([open, done, lead])]).toEqual(['a/b#1', 'a/b#2'])
  })
})
