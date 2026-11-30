import { cleanGroups } from '../../lib/work-groups'
import { setGroups } from '../../lib/work-tree-settings'
import type { WorkGroupDef } from '#shared/types/work-tree'

/**
 * `POST /api/work-tree/groups` `{ groups }`: the topics, projects and features the work tree boards are built from. They live in the
 * status service (topics); without it (an older service) they are kept in the data file.
 */
export default defineEventHandler(async (event): Promise<{ groups: WorkGroupDef[] }> => {
  assertLocalAction(event)
  const body = await readBody<{ groups?: unknown }>(event)
  let groups: WorkGroupDef[]
  try {
    groups = cleanGroups(body.groups)
  }
  catch (e) {
    throw createError({ statusCode: 400, statusMessage: (e as Error).message })
  }
  const api = inboxApi()
  const existing = await $fetch<{ topics: Array<{ id: string }> }>(`${api}/api/topics`, { timeout: 15000 }).catch(() => null)
  if (!existing) return { groups: setGroups(groups).groups }
  const known = new Set(existing.topics.map(t => t.id))
  const send = async (method: 'POST' | 'PATCH', path: string, topic: WorkGroupDef) => {
    const { id, boards, title, hint, repos, prs, docs, items, cards, label } = topic
    try {
      await $fetch(`${api}${path}`, { method, body: { ...(method === 'POST' ? { id } : {}), title, hint: hint ?? '', boards, repos: repos ?? [], prs: prs ?? [], docs: docs ?? [], items: items ?? [], cards: cards ?? [], ...(label ? { label } : {}) }, headers: { 'X-LSS-Action': '1' }, timeout: 15000 })
    }
    catch (e) {
      const data = (e as { data?: { error?: string } }).data
      throw createError({ statusCode: 400, statusMessage: `${id}: ${data?.error ?? (e as Error).message}` })
    }
  }
  // Topics are added and changed; one that is left out of the list stays (it is deleted where it is managed).
  for (const topic of groups) await (known.has(topic.id) ? send('PATCH', `/api/topics/${topic.id}`, topic) : send('POST', '/api/topics', topic))
  return { groups }
})
