import { describe, expect, it } from 'vitest'
import type { InboxItem, InboxTask } from '../../shared/types/inbox'
import type { ApiBoard, ApiPr, ApiTopic, BoardDefinition } from '../../server/lib/work-graph'
import { buildBoardsFromGraph, selectPrs, toPrInfo } from '../../server/lib/work-graph'

const NOW = Date.parse('2026-11-30T12:00:00Z')
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString()

function apiPr(repo: string, number: number, partial: Partial<ApiPr> = {}): ApiPr {
  return {
    key: `${repo}#${number}`, repo, number, title: `PR ${number}`, url: `https://github.com/${repo}/pull/${number}`, author: 'ricardoprins-paqt', state: 'OPEN', draft: false, review_decision: null,
    review_requests: [], labels: [], base: 'develop', head: `feature/${number}`, created: day(5), merged_at: null, closed_at: null, ...partial,
  }
}
const board = (id: string, definition: BoardDefinition, partial: Partial<ApiBoard> = {}): ApiBoard => ({ id, title: id, description: '', definition, pinned: false, sort: 0, status: 'ready', error: null, created_by: 'ricardo', ...partial })
const topic = (id: string, partial: Partial<ApiTopic> = {}): ApiTopic => ({ id, title: id, hint: '', boards: [], repos: [], prs: [], docs: [], items: [], cards: [], label: null, ...partial })
const task = (id: number, items: Partial<InboxItem>[] = []): InboxTask => ({ id, title: `Task ${id}`, status: 'working', session: id, repo: null, branch: null, pr_url: null, links: [], items: items.map(i => ({ anchors: [], options: [], body: '', severity: 'normal', needs_you: true, created: day(3), updated: day(3), answered_at: null, answer: null, note: null, ...i })) } as unknown as InboxTask)
const me = 'ricardoprins-paqt'
const build = (boards: ApiBoard[], prs: ApiPr[], extra: { topics?: ApiTopic[], tasks?: InboxTask[] } = {}) =>
  buildBoardsFromGraph({ graph: { boards, topics: extra.topics ?? [], relations: [], prs, me }, tasks: extra.tasks ?? [], hidden: new Map(), now: NOW })

describe('the PRs of a board\'s rules', () => {
  const info = (p: ApiPr) => toPrInfo(p, me)
  it('selects by organisation, authors (@me), excluded authors and drafts, without bots', () => {
    const prs = [
      apiPr('paqtdesign/a', 1), apiPr('paqtdesign/a', 2, { author: 'jenny' }), apiPr('paqtdesign/a', 3, { author: 'dependabot[bot]' }),
      apiPr('other/b', 4), apiPr('paqtdesign/a', 5, { draft: true }),
    ].map(info)
    expect(selectPrs({ shape: 'pr-graph', include: { orgs: ['paqtdesign'], authors: ['@me'] } }, prs, me, 0)).toEqual(['paqtdesign/a#1', 'paqtdesign/a#5'])
    expect(selectPrs({ shape: 'pr-graph', include: { orgs: ['paqtdesign'], excludeAuthors: ['@me'] } }, prs, me, 0)).toEqual(['paqtdesign/a#2'])
    expect(selectPrs({ shape: 'pr-graph', include: { orgs: ['paqtdesign'], drafts: false } }, prs, me, 0)).toEqual(['paqtdesign/a#1', 'paqtdesign/a#2'])
  })

  it('looks where repos and orgs say, and narrows by label', () => {
    const prs = [apiPr('o/a', 1, { labels: ['lab'] }), apiPr('o/a', 2), apiPr('o/b', 3, { labels: ['lab'] })].map(info)
    expect(selectPrs({ shape: 'pr-graph', include: { repos: ['o/a'], labels: ['lab'] } }, prs, me, 0)).toEqual(['o/a#1'])
    expect(selectPrs({ shape: 'pr-graph', include: { labels: ['lab'] } }, prs, me, 0)).toEqual(['o/a#1', 'o/b#3'])
    expect(selectPrs({ shape: 'pr-graph', include: { repos: ['o/a'] }, exclude: { prs: ['o/a#2'] } }, prs, me, 0)).toEqual(['o/a#1'])
  })

  it('keeps PRs that finished inside the window, and no older ones', () => {
    const prs = [apiPr('o/a', 1, { state: 'MERGED', merged_at: day(3) }), apiPr('o/a', 2, { state: 'MERGED', merged_at: day(30) }), apiPr('o/a', 3, { state: 'CLOSED', closed_at: day(1) })].map(info)
    expect(selectPrs({ shape: 'pr-graph', include: { repos: ['o/a'] } }, prs, me, NOW - 14 * 86_400_000)).toEqual(['o/a#1', 'o/a#3'])
  })
})

describe('the boards from the database', () => {
  it('builds a pr-graph board with finished PRs greyed in their place, and counts only what is open', () => {
    const prs = [apiPr('o/a', 1, { head: 'feature/base', state: 'MERGED', merged_at: day(2), merged_by: 'jenny' }), apiPr('o/a', 2, { base: 'feature/base' })]
    const { boards } = build([board('mine', { shape: 'pr-graph', include: { repos: ['o/a'] } })], prs)
    const b = boards[0]!
    const merged = b.nodes.find(n => n.id === 'pr:o/a#1@mine')!
    expect(merged.done).toMatchObject({ what: 'Merged', note: 'by jenny' })
    expect(merged.waitsForYou).toBe(false)
    expect(b.edges.some(e => e.source === merged.id && e.target === 'pr:o/a#2@mine' && e.kind === 'stacked')).toBe(true)
    expect(b.board).toMatchObject({ prs: 1, status: 'ready' })
  })

  it('shows a board that is being built or failed without nodes, with its status and reason', () => {
    const { boards } = build([board('a', { shape: 'pr-graph' }, { status: 'building' }), board('b', { shape: 'pr-graph' }, { status: 'error', error: 'The AI gave no JSON' })], [apiPr('o/a', 1)])
    expect(boards.map(b => [b.board.status, b.nodes.length, b.board.error])).toEqual([['building', 0, null], ['error', 0, 'The AI gave no JSON']])
  })

  it('hangs the PRs of a topic under it and orders a chains board by the kind of work', () => {
    const prs = [apiPr('o/app', 1, { title: 'Frontend upgrade' }), apiPr('o/app', 2, { title: 'CI repair' }), apiPr('o/app', 3, { title: 'Backend upgrade' })]
    const { boards } = build([board('m', { shape: 'chains', include: { topics: ['app'] } })], prs, { topics: [topic('app', { repos: ['o/app'] })] })
    const e = boards[0]!.edges
    expect(e.some(x => x.source === 'group:m:app' && x.target === 'pr:o/app#2@m')).toBe(true)
    expect(e.some(x => x.source === 'pr:o/app#2@m' && x.target === 'pr:o/app#3@m')).toBe(true)
    expect(e.some(x => x.source === 'pr:o/app#3@m' && x.target === 'pr:o/app#1@m')).toBe(true)
  })

  it('takes the labelled PRs of a topic\'s repos for the lab loop', () => {
    const prs = [apiPr('o/ds', 1, { labels: ['lab'] }), apiPr('o/ds', 2)]
    const { boards } = build([board('lab', { shape: 'topics', include: { labels: ['lab'] } })], prs, { topics: [topic('lab-ds', { boards: ['lab'], repos: ['o/ds'], label: 'lab' })] })
    expect(boards[0]!.nodes.filter(n => n.kind === 'pr').map(n => n.id)).toEqual(['pr:o/ds#1@lab'])
  })

  it('lists open decisions first and answered ones greyed with the answer, for showDoneDays', () => {
    const t = task(1, [
      { id: 1, kind: 'decision', status: 'open', title: 'Open one' },
      { id: 2, kind: 'decision', status: 'answered', title: 'Answered', answer: 'Yes', answered_at: day(2) },
      { id: 3, kind: 'question', status: 'done', title: 'Too old', note: 'closed', updated: day(40), answered_at: day(40) },
    ])
    const { boards } = build([board('decisions', { shape: 'decisions', showDoneDays: 14 })], [], { tasks: [t] })
    const items = boards[0]!.nodes.filter(n => n.kind === 'item')
    expect(items.map(n => n.id)).toEqual(['item:1@decisions', 'item:2@decisions'])
    expect(items[1]!.done).toMatchObject({ what: 'Answered', note: 'Yes' })
    expect(items[1]!.items[0]!.done).toMatchObject({ text: 'Yes' })
    expect(boards[0]!.board.waiting).toBe(1)
  })

  it('lists the open PRs of Ricardo that no board shows under "Not tied"', () => {
    const { untied } = build([board('x', { shape: 'pr-graph', include: { repos: ['o/a'] } })], [apiPr('o/a', 1), apiPr('o/other', 2)])
    expect(untied.nodes.filter(n => n.kind === 'pr').map(n => n.attach)).toEqual(['o/other#2'])
  })
})
