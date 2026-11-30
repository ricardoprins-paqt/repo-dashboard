import { setGroups } from '../../lib/work-tree-settings'
import type { WorkGroupDef } from '#shared/types/work-tree'

/** `POST /api/work-tree/groups` `{ groups }`: the topics, projects and features the work tree boards are built from. */
export default defineEventHandler(async (event): Promise<{ groups: WorkGroupDef[] }> => {
  assertLocalAction(event)
  const body = await readBody<{ groups?: unknown }>(event)
  try {
    return { groups: setGroups(body.groups).groups }
  }
  catch (e) {
    throw createError({ statusCode: 400, statusMessage: (e as Error).message })
  }
})
