import type { InboxOverview } from '#shared/types/inbox'
import type { CardsResponse } from '#shared/types/focus'
import type { WorkHidden, WorkPrInfo, WorkScope, WorkTreeResponse } from '#shared/types/work-tree'
import { fetchViewer } from '../lib/github'
import { buildWorkTree, taskPrKeys } from '../lib/work-tree'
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
    const keys = [...new Set(tasks.filter(t => t.status !== 'done' && t.status !== 'dropped').flatMap(taskPrKeys))]
    let githubError: string | undefined
    const prs = new Map<string, WorkPrInfo>()
    let github: WorkSearch = { reviews: [], requested: [], drafts: [], mine: [] }
    try {
      const viewer = await cachedViewer(fetchViewer)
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
    const hiddenStamps = new Map(Object.entries(settings.hidden).map(([id, h]) => [id, h.stamp]))
    const tree = buildWorkTree({ tasks, cards: cards.cards ?? [], prs, scope, github, hidden: hiddenStamps })
    const hidden: WorkHidden[] = tree.hiddenIds.flatMap((id) => {
      const entry = settings.hidden[id]
      if (!entry) return []
      const { stamp: _stamp, ...rest } = entry
      return [rest]
    })
    const { hiddenIds: _ids, ...graph } = tree
    return { available: true, ...graph, scope, ...(githubError ? { githubError } : {}), followedRepos: settings.followedRepos, hidden, generatedAt }
  }
  catch (e) {
    return { available: false, error: `The status service does not answer (${(e as Error).message})`, nodes: [], edges: [], scope, hiddenWaiting: 0, followedRepos: settings.followedRepos, hidden: [], generatedAt }
  }
})
