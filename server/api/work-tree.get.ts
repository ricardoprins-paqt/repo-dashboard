import type { InboxOverview } from '#shared/types/inbox'
import type { CardsResponse } from '#shared/types/focus'
import type { WorkBoard, WorkHidden, WorkNode, WorkEdge, WorkPrInfo, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import { fetchViewer } from '../lib/github'
import { buildWorkTree, cardOf, prKey, taskPrKeys } from '../lib/work-tree'
import { buildDecisionsBoard, buildGroupBoard, buildPrBoard, buildUntiedBoard, tiedPrKeys, MINE_BOARD, OTHERS_BOARD, PDS_ORG } from '../lib/work-boards'
import { DECISIONS_BOARD, GROUP_BOARDS, UNTIED_BOARD } from '../lib/work-groups'
import { cachedViewer, fetchPrs, fetchStackParents, searchRepoPrs, searchWork } from '../lib/work-tree-prs'
import type { WorkSearch } from '../lib/work-tree-prs'
import { readSettings } from '../lib/work-tree-settings'
import { buildBoardsFromGraph, toGroup } from '../lib/work-graph'
import { applyWorkItems, dropEmptyGroups, dropOtherArea, pruneDoneThreads } from '../lib/work-items'
import type { WorkItem } from '../lib/work-items'
import type { ApiBoard, ApiPr, ApiRelation, ApiTopic } from '../lib/work-graph'

/**
 * `GET /api/work-tree` (`?scope=all` for every open task, default `active`; `?area=lab|main`, default `main`): Ricardo's open work as a graph of cards, tasks, PRs
 * and the items that wait for him, from the status service and GitHub. A child waits for its parent. What he hid ("Not for me")
 * stays out while it is unchanged, and the followed repos decide which colleague PRs of other organisations show.
 */
export default defineEventHandler(async (event): Promise<WorkTreeResponse> => {
  const scope: WorkScope = getQuery(event).scope === 'all' ? 'all' : 'active'
  // `?area=lab` is the Lab page (only lab work items), the default `main` is every other page (no lab items).
  const area = getQuery(event).area === 'lab' ? 'lab' : 'main'
  const generatedAt = new Date().toISOString()
  const settings = readSettings()
  try {
    const [inbox, cards] = await Promise.all([
      $fetch<InboxOverview>(`${inboxApi()}/api/inbox`, { timeout: 15000 }),
      $fetch<{ cards: CardsResponse['cards'] }>(`${inboxApi()}/api/cards`, { timeout: 15000 }),
    ])
    const tasks = inbox.tasks ?? []
    const hiddenStamps = new Map(Object.entries(settings.hidden).map(([id, h]) => [id, h.stamp]))
    // The boards live in the status service's database; without them (an older service) the data file and GitHub are the source.
    const api = inboxApi()
    const fromDb = await Promise.all([
      $fetch<{ boards: ApiBoard[], me: string | null }>(`${api}/api/boards`, { timeout: 15000 }),
      $fetch<{ topics: ApiTopic[] }>(`${api}/api/topics`, { timeout: 15000 }),
      $fetch<{ relations: ApiRelation[] }>(`${api}/api/relations`, { timeout: 15000 }),
      $fetch<{ prs: ApiPr[], sync?: { errors?: Record<string, string> } }>(`${api}/api/prs`, { timeout: 30000 }),
    ]).catch(() => null)
    if (fromDb) {
      const [boardsRes, topicsRes, relationsRes, prsRes] = fromDb
      const built = buildBoardsFromGraph({ graph: { boards: boardsRes.boards, topics: topicsRes.topics, relations: relationsRes.relations, prs: prsRes.prs, me: boardsRes.me }, tasks, hidden: hiddenStamps })
      // The work items of the status service decide what is on the tree, when it has them (an older service has none).
      const [wanted, proposed] = await Promise.all([
        $fetch<{ items: WorkItem[] }>(`${api}/api/work-items?area=${area}&state=all&since=${encodeURIComponent(new Date(Date.now() - 14 * 86_400_000).toISOString())}`, { timeout: 15000 }),
        $fetch<{ items: WorkItem[] }>(`${api}/api/work-items?proposed=1&area=${area}`, { timeout: 15000 }).catch(() => ({ items: [] as WorkItem[] })),
      ]).catch(() => null) ?? [null, null]
      if (wanted) {
        applyWorkItems([...built.boards, built.untied], built.untied, [...wanted.items, ...(proposed?.items ?? []).filter(p => !wanted.items.some(w => w.id === p.id))])
        // The inbox items of the other area (lab or not) are on the other page.
        const other = await $fetch<{ items: WorkItem[] }>(`${api}/api/work-items?area=${area === 'lab' ? 'main' : 'lab'}`, { timeout: 15000 }).catch(() => null)
        if (other) dropOtherArea([...built.boards, built.untied], other.items, area === 'lab')
      }
      // A thread that is completely done (merged PR, its questions answered) has nothing left to act on: it is not shown.
      for (const b of [...built.boards, built.untied]) pruneDoneThreads(b)
      // The Lab page holds lab work items only: a project or repo with nothing of them under it, and a board without any, is left out.
      if (area === 'lab') {
        for (const b of [...built.boards, built.untied]) dropEmptyGroups(b)
        built.boards = built.boards.filter(b => b.nodes.some(n => n.kind === 'pr' || n.kind === 'item'))
      }
      // A card board without a PR is not worth a place in the list.
      const all = [...built.boards.filter(b => b.board.prs > 0 || b.board.status !== 'ready' || b.board.pinned || b.board.createdBy !== 'seed'), ...(built.untied.nodes.length ? [built.untied] : [])]
      const hiddenIds = all.flatMap(b => b.hiddenIds)
      const hiddenDb: WorkHidden[] = hiddenIds.flatMap((id) => {
        const entry = settings.hidden[id]
        if (!entry) return []
        const { stamp: _stamp, ...rest } = entry
        return [rest]
      })
      const syncErrors = Object.entries(prsRes.sync?.errors ?? {}).map(([repo, message]) => `${repo}: ${message}`)
      return {
        available: true,
        source: 'database',
        me: boardsRes.me,
        nodes: all.flatMap(b => b.nodes),
        edges: all.flatMap(b => b.edges),
        boards: all.map(b => b.board),
        groups: topicsRes.topics.map(toGroup),
        scope,
        hiddenWaiting: 0,
        ...(syncErrors.length ? { githubError: syncErrors.join('; ') } : {}),
        followedRepos: settings.followedRepos,
        hidden: hiddenDb,
        generatedAt,
      }
    }
    const keys = [...new Set(tasks.filter(t => t.status !== 'done' && t.status !== 'dropped').flatMap(taskPrKeys))]
    let githubError: string | undefined
    const prs = new Map<string, WorkPrInfo>()
    let boardViewer: string | null = null
    let repoHits = new Map<string, string[]>()
    let github: WorkSearch = { reviews: [], requested: [], drafts: [], mine: [] }
    try {
      const viewer = await cachedViewer(fetchViewer)
      boardViewer = viewer
      // GitHub as a second source: what waits for his review and his own open PRs, besides what the tasks mention.
      github = await searchWork(viewer, Date.now(), undefined, settings.followedRepos)
      repoHits = await searchRepoPrs(settings.groups.filter(g => g.boards.some(b => GROUP_BOARDS.some(d => d.id === b))).flatMap(g => (g.repos ?? []).map(repo => ({ repo, label: g.label }))))
      const groupKeys = [...settings.groups.flatMap(g => g.prs ?? []), ...[...repoHits.values()].flat()]
      const wanted = [...new Set([...keys, ...groupKeys, ...github.reviews, ...github.requested, ...github.drafts, ...github.mine])]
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
    const cardPrs = new Map<number, string[]>()
    for (const t of tasks.filter(t => t.status !== 'done' && t.status !== 'dropped')) {
      const card = cardOf(t)
      if (card !== null) cardPrs.set(card, [...(cardPrs.get(card) ?? []), ...taskPrKeys(t)])
    }
    const items = new Map(tasks.flatMap(t => (t.items ?? []).map(i => [i.id, i] as const)))
    for (const def of GROUP_BOARDS) {
      boardsBuilt.push({ def, ...buildGroupBoard(def, { ...boardInput, groups: settings.groups, repoHits, cardPrs, items }, def.id === 'maintenance') })
    }
    boardsBuilt.push({ def: DECISIONS_BOARD, ...buildDecisionsBoard(DECISIONS_BOARD, tasks, settings.groups, prs), hiddenIds: [] })
    const tied = tiedPrKeys(boardsBuilt.flatMap(b => b.nodes))
    const candidates = [...github.mine, ...github.reviews, ...github.requested, ...github.drafts]
    boardsBuilt.push({ def: UNTIED_BOARD, ...buildUntiedBoard(UNTIED_BOARD, tasks, settings.groups, prs, tied, candidates), hiddenIds: [] })
    const boards: WorkBoard[] = boardsBuilt.filter(b => b.def.id !== UNTIED_BOARD.id || b.nodes.length > 0).map(({ def, nodes }) => ({ id: def.id, title: def.title, hint: def.hint, prs: nodes.filter(n => n.kind === 'pr' || n.kind === 'item').length, waiting: nodes.filter(n => (n.kind === 'pr' || n.kind === 'item') && n.waitsForYou).length }))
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
    return { available: true, ...graph, nodes: [...boardNodes, ...graph.nodes], edges: [...boardEdges, ...graph.edges], boards, groups: settings.groups, scope, ...(githubError ? { githubError } : {}), followedRepos: settings.followedRepos, hidden, generatedAt }
  }
  catch (e) {
    return { available: false, error: `The status service does not answer (${(e as Error).message})`, nodes: [], edges: [], boards: [], groups: settings.groups, scope, hiddenWaiting: 0, followedRepos: settings.followedRepos, hidden: [], generatedAt }
  }
})
