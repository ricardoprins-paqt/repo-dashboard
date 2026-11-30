import { unhide } from '../../lib/work-tree-settings'

/** `POST /api/work-tree/unhide` `{ id }`: shows a node again that "Not for me" hid. */
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  assertLocalAction(event)
  const body = await readBody<{ id?: unknown }>(event)
  if (typeof body.id !== 'string' || !body.id) throw createError({ statusCode: 400, statusMessage: 'id is required' })
  unhide(body.id)
  return { ok: true }
})
