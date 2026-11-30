import type { InboxOverview } from '#shared/types/inbox'
import type { CardsResponse } from '#shared/types/focus'
import type { WorkBoard, WorkHidden, WorkNode, WorkEdge, WorkPrInfo, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import { fetchViewer } from '../lib/github'
import { buildWorkTree, prKey, taskPrKeys } from '../lib/work-tree'
import { buildPrBoard, MINE_BOARD, OTHERS_BOARD, PDS_ORG } from '../lib/work-boards'
import { cachedViewer, fetchPrs, fetchStackParents, searchWork } from '../lib/work-tree-prs'
import type { WorkSearch } from '../lib/work-tree-prs'
import { readSettings } from '../lib/work-tree-settings'

/**
 * `GET /api/work-tree` (`?scope=all` for every open task, default `active`): Ricardo's open work as a graph of cards, tasks, PRs
 * and the items that wait for him, from the status service and GitHub. A child waits for its parent. What he hid ("Not for me")
 * stays out while it is unchanged, and the followed repos decide which colleague PRs of other organisations show.
 */
export default defineEventHandler(async (event): Promise<WorkTreeResponse> => {
  const scope: WorkScope = getQuery(event).scope === 'all' ? 'all' : 'active'
  const generatedAt = new Date().toISOString()
  const settings = readSettings()
  try {
    const [inbox, cards] = await Promise.all([
      $fetch<InboxOverview>(`${inboxApi()}/api/inbox`, { timeout: 15000 }),
      $fetch<{ cards: CardsResponse['cards'] }>(`${inboxApi()}/api/cards`, { timeout: 15000 }),
    ])
    const tasks = inbox.tasks ?? []
    const hiddenStamps = new Map(Object.entries(settings.hidden).map(([id, h]) => [id, h.stamp]))
    const keys = [...new Set(tasks.filter(t => t.status !== 'done' && t.status !== 'dropped').flatMap(taskPrKeys))]
    let githubError: string | undefined
    const prs = new Map<string, WorkPrInfo>()
    let boardViewer: string | null = null
    let github: WorkSearch = { reviews: [], requested: [], drafts: [], mine: [] }
    try {
      const viewer = await cachedViewer(fetchViewer)
      boardViewer = viewer
      // GitHub as a second source: what waits for his review and his own open PRs, besides what the tasks mention.
      github = await searchWork(viewer, Date.now(), undefined, settings.followedRepos)
      const wanted = [...new Set([...keys, ...github.reviews, ...github.requested, ...github.drafts, ...github.mine])]
      const { prs: found, failedRepos } = await fetchPrs(wanted, viewer)
      for (const [k, v] of found) prs.set(k, v)
      for (const parent of await fetchStackParents(prs.values(), viewer)) prs.set(parent.key, parent)
      if (failedRepos.length) githubError = `No answer for ${failedRepos.join(', ')}.`
    }
    catch (e) {
      githubError = (e as Error).message
    }
    // The PR boards: his own and his colleagues' open PRs in paqtdesign.
    const inPds = (key: string) => key.startsWith(`${PDS_ORG}/`)
    const conflicts = tasks.flatMap(t => (t.items ?? []).filter(i => i.kind === 'conflict' && i.status === 'open').map((i) => {
      const named = (i.anchors ?? []).filter(a => a.type === 'pr').map(a => prKey(a.url)).filter((k): k is string => k !== null)
      return named.length >= 2 ? [named[0]!, named[1]!] as [string, string] : null
    })).filter((c): c is [string, string] => c !== null)
    const boardInput = { prs, viewer: boardViewer, relations: settings.relations, conflicts, hidden: hiddenStamps }
    const boardsBuilt = [
      { def: MINE_BOARD, ...buildPrBoard(MINE_BOARD, github.mine.filter(inPds), boardInput) },
      { def: OTHERS_BOARD, ...buildPrBoard(OTHERS_BOARD, [...github.reviews, ...github.drafts, ...github.requested].filter(inPds), boardInput) },
    ]
    const boards: WorkBoard[] = boardsBuilt.map(({ def, nodes }) => ({ id: def.id, title: def.title, hint: def.hint, prs: nodes.filter(n => n.kind === 'pr').length, waiting: nodes.filter(n => n.kind === 'pr' && n.waitsForYou).length }))
    const boardsHidden = boardsBuilt.flatMap(b => b.hiddenIds)
    const boardNodes: WorkNode[] = boardsBuilt.flatMap(b => b.nodes)
    const boardEdges: WorkEdge[] = boardsBuilt.flatMap(b => b.edges)
    const tree = buildWorkTree({ tasks, cards: cards.cards ?? [], prs, scope, github, hidden: hiddenStamps })
    const hidden: WorkHidden[] = [...tree.hiddenIds, ...boardsHidden].flatMap((id) => {
      const entry = settings.hidden[id]
      if (!entry) return []
      const { stamp: _stamp, ...rest } = entry
      return [rest]
    })
    const { hiddenIds: _ids, ...graph } = tree
    return { available: true, ...graph, nodes: [...boardNodes, ...graph.nodes], edges: [...boardEdges, ...graph.edges], boards, scope, ...(githubError ? { githubError } : {}), followedRepos: settings.followedRepos, hidden, generatedAt }
  }
  catch (e) {
    return { available: false, error: `The status service does not answer (${(e as Error).message})`, nodes: [], edges: [], boards: [], scope, hiddenWaiting: 0, followedRepos: settings.followedRepos, hidden: [], generatedAt }
  }
})
