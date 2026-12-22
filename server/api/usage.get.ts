import type { UsageResponse, UsageView } from '#shared/types/usage'

/** `GET /api/usage?week=2026-W52`: token usage of one week (default: this week), from the status service. */
export default defineEventHandler(async (event): Promise<UsageResponse> => {
  const { week } = getQuery(event)
  try {
    const view = await $fetch<UsageView>(`${inboxApi()}/api/usage`, { query: week ? { week: String(week) } : {}, timeout: 15000 })
    return { available: true, view }
  }
  catch (e) {
    const { data, message } = e as { data?: { error?: string }, message: string }
    return { available: false, error: data?.error ?? `The status service does not answer (${message})`, view: null }
  }
})
