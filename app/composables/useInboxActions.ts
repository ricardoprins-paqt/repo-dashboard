/**
 * The actions on the inbox (`POST /api/inbox`): answer, close, snooze an item, pin a session, close a task. The inbox page and
 * the item slideover on the work tree both use this, so an answer does the same on either (the status service holds it in the
 * session's chat when that is where the session waits). `onDone` runs after each action that worked (reload the data).
 */
export function useInboxActions(onDone: () => unknown = () => {}) {
  const busy = ref(false)
  const actionError = ref<string | null>(null)
  async function act(body: Record<string, unknown>) {
    busy.value = true
    actionError.value = null
    try {
      await $fetch('/api/inbox', { method: 'POST', body, headers: { 'X-LSS-Action': '1' } })
      await onDone()
    }
    catch (e) {
      actionError.value = (e as Error).message
    }
    finally {
      busy.value = false
    }
  }
  return { busy, actionError, act }
}

/** Tomorrow 08:00, the time a snoozed item comes back. */
export function tomorrowMorning(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  return d.toISOString().replace(/\.\d+Z$/, 'Z')
}
