import { hide } from '../../lib/work-tree-settings'

/**
 * `POST /api/work-tree/hide` `{ id, stamp, kind, title, url, route }`: "Not for me" on a node of the work tree. It stays hidden
 * while the node has the same stamp, and shows again by itself when the thing changes (a new review request, a new state).
 */
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  assertLocalAction(event)
  const body = await readBody<{ id?: unknown, stamp?: unknown, kind?: unknown, title?: unknown, url?: unknown, route?: unknown }>(event)
  if (typeof body.id !== 'string' || typeof body.stamp !== 'string' || typeof body.title !== 'string' || typeof body.kind !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'id, stamp, kind and title are required' })
  }
  try {
    hide({
      id: body.id,
      stamp: body.stamp,
      kind: body.kind as 'pr',
      title: body.title,
      url: typeof body.url === 'string' ? body.url : null,
      route: typeof body.route === 'string' ? body.route : null,
    })
  }
  catch (e) {
    throw createError({ statusCode: 400, statusMessage: (e as Error).message })
  }
  return { ok: true }
})
