/**
 * `POST /api/work-items` `{ subject?, title?, parent? }`: "Add to my work", a PR (key or URL), an item (I-n) or a free title.
 * Passed on to the status service, which owns the work items.
 */
export default defineEventHandler(async (event): Promise<unknown> => {
  assertLocalAction(event)
  const body = await readBody<Record<string, unknown>>(event)
  const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!subject && !title) throw createError({ statusCode: 400, statusMessage: 'A subject or a title is needed' })
  return await $fetch<unknown>(`${inboxApi()}/api/work-items`, {
    method: 'POST',
    body: { ...(subject ? { subject } : {}), ...(title ? { title } : {}), ...(body.parent ? { parent: body.parent } : {}) },
    headers: { 'X-LSS-Action': '1' },
    timeout: 15000,
  }).catch((e: { data?: { error?: string }, message: string }) => {
    throw createError({ statusCode: 502, statusMessage: e.data?.error ?? e.message })
  })
})
