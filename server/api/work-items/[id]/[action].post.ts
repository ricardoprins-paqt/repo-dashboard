const ACTIONS = new Set(['hide', 'unhide', 'confirm', 'reject', 'close'])

/**
 * `POST /api/work-items/:id/:action` with `hide` ("Not for me"), `unhide`, `confirm` or `reject` (an AI proposal) and `close`
 * (manual and action items), `{ note? }`. Passed on to the status service, which checks that the action fits the item's state.
 */
export default defineEventHandler(async (event): Promise<unknown> => {
  assertLocalAction(event)
  const id = getRouterParam(event, 'id') ?? ''
  const action = getRouterParam(event, 'action') ?? ''
  if (!/^W-\d+$/.test(id) || !ACTIONS.has(action)) throw createError({ statusCode: 400, statusMessage: 'Unknown work item or action' })
  const body = await readBody<{ note?: unknown }>(event).catch(() => ({} as { note?: unknown }))
  return await $fetch<unknown>(`${inboxApi()}/api/work-items/${id}/${action}`, {
    method: 'POST',
    body: typeof body?.note === 'string' ? { note: body.note } : {},
    headers: { 'X-LSS-Action': '1' },
    timeout: 15000,
  }).catch((e: { statusCode?: number, data?: { error?: string }, message: string }) => {
    throw createError({ statusCode: e.statusCode === 409 || e.statusCode === 404 ? e.statusCode : 502, statusMessage: e.data?.error ?? e.message })
  })
})
