/**
 * `POST /api/work-boards` with `{ action, ... }`: Ricardo's changes to the boards, passed on to the status service:
 * - `create` `{ title, description, links? }`: the AI writes the board definition from the description (the board shows "building")
 * - `refine` `{ id, text }`: the AI changes the definition by a sentence
 * - `patch` `{ id, title?, description?, pinned?, sort?, definition? }`: direct edits; a definition that is not valid is an error that says where
 * - `delete` `{ id }`
 * - `retry` `{ job }`: runs a failed job again
 */
export default defineEventHandler(async (event) => {
  assertLocalAction(event)
  const body = await readBody<Record<string, unknown>>(event)
  const call = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, payload?: Record<string, unknown>) => {
    try {
      return await $fetch(`${inboxApi()}${path}`, { method, body: payload, headers: { 'X-LSS-Action': '1' }, timeout: 20000 })
    }
    catch (e) {
      const data = (e as { data?: { error?: string, errors?: string[] } }).data
      throw createError({ statusCode: 400, statusMessage: data?.errors?.length ? data.errors.join('; ') : (data?.error ?? (e as Error).message) })
    }
  }
  const id = String(body.id ?? '')
  const known = /^[\w-]{1,80}$/
  switch (body.action) {
    case 'create': {
      const title = String(body.title ?? '').trim()
      if (!title) throw createError({ statusCode: 400, statusMessage: 'A board needs a title' })
      const links = Array.isArray(body.links) ? body.links.map(String).filter(l => /^https:\/\//.test(l)) : []
      return await call('POST', '/api/boards/ai', { title, description: String(body.description ?? ''), links })
    }
    case 'refine':
      if (!known.test(id) || !String(body.text ?? '').trim()) throw createError({ statusCode: 400, statusMessage: 'Say what to change' })
      return await call('POST', `/api/boards/${id}/refine`, { text: String(body.text).trim() })
    case 'patch': {
      if (!known.test(id)) throw createError({ statusCode: 400, statusMessage: 'Unknown board' })
      const { action: _action, id: _id, ...fields } = body
      const allowed = ['title', 'description', 'pinned', 'sort', 'definition']
      return await call('PATCH', `/api/boards/${id}`, Object.fromEntries(Object.entries(fields).filter(([k]) => allowed.includes(k))))
    }
    case 'delete':
      if (!known.test(id)) throw createError({ statusCode: 400, statusMessage: 'Unknown board' })
      return await call('DELETE', `/api/boards/${id}`)
    case 'retry':
      if (!Number.isInteger(Number(body.job))) throw createError({ statusCode: 400, statusMessage: 'Unknown job' })
      return await call('POST', `/api/jobs/${Number(body.job)}/retry`, {})
    default:
      throw createError({ statusCode: 400, statusMessage: 'Unknown action' })
  }
})
