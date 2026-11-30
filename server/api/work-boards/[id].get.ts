/** `GET /api/work-boards/:id`: a board's last jobs (the AI's work on it), to say why it failed and which job to run again. */
export default defineEventHandler(async (event): Promise<{ jobs: Array<{ id: number, kind: string, status: string, error: string | null, cost: number | null, created: string, finished: string | null }> }> => {
  const id = getRouterParam(event, 'id') ?? ''
  if (!/^[\w-]{1,80}$/.test(id)) throw createError({ statusCode: 400, statusMessage: 'Unknown board' })
  try {
    const res = await $fetch<{ jobs?: Array<{ id: number, kind: string, status: string, error: string | null, cost: number | null, created: string, finished: string | null }> }>(`${inboxApi()}/api/boards/${id}`, { timeout: 15000 })
    return { jobs: res.jobs ?? [] }
  }
  catch (e) {
    throw createError({ statusCode: 502, statusMessage: `The status service does not answer (${(e as Error).message})` })
  }
})
