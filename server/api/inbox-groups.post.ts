import type { InboxGroup } from '#shared/types/inbox-groups'
import { setInboxGroups } from '../lib/work-tree-settings'

/** `POST /api/inbox-groups` `{ groups }`: replaces the grouping; a group that is not well formed is an error that says where. */
export default defineEventHandler(async (event): Promise<{ groups: InboxGroup[] }> => {
  assertLocalAction(event)
  const body = await readBody<{ groups?: unknown }>(event)
  try {
    return { groups: setInboxGroups(body.groups).inboxGroups }
  }
  catch (e) {
    throw createError({ statusCode: 400, statusMessage: (e as Error).message })
  }
})
