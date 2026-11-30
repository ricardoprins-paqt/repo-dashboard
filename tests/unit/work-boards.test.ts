import { describe, expect, it } from 'vitest'
import type { WorkPrInfo } from '../../shared/types/work-tree'
import { buildPrBoard, MINE_BOARD, OTHERS_BOARD, reliesOn } from '../../server/lib/work-boards'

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
