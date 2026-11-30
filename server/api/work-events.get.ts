import type { WorkEventLine } from '#shared/types/work-tree'

/**
 * `GET /api/work-events?board=&limit=`: what changed, newest first, one line per event with who did it and why: the history the
 * status service keeps (items answered and closed, tasks, PRs opened, merged and closed, boards and relations).
 */
export default defineEventHandler(async (event): Promise<{ events: WorkEventLine[] }> => {
  const query = getQuery(event)
  const params = new URLSearchParams()
  if (typeof query.board === 'string' && /^[\w-]{1,80}$/.test(query.board)) params.set('board', query.board)
  // What happened to work, not the bookkeeping of relations found.
  params.set('kinds', 'pr.opened,pr.ready,pr.draft,pr.review_requested,pr.approved,pr.changes_requested,pr.merged,pr.closed,item.added,item.answered,item.closed,task.status,board.created,board.changed,board.deleted')
  params.set('limit', String(Math.min(Math.max(Number(query.limit) || 100, 1), 500)))
  try {
    const res = await $fetch<{ events: Array<{ id: number, ts: string, subject: string, kind: string, actor: string | null, data: Record<string, unknown> }> }>(`${inboxApi()}/api/events?${params}`, { timeout: 15000 })
    return {
      events: res.events.map(e => ({
        id: e.id,
        ts: e.ts,
        subject: e.subject,
        kind: e.kind,
        who: String(e.data?.who ?? e.actor ?? 'unknown'),
        title: String(e.data?.title ?? ''),
        // Why: the answer, the closing note or the reason of a status change.
        detail: ['answer', 'note', 'option'].map(k => e.data?.[k]).filter((v): v is string => typeof v === 'string' && v !== '').join(' · ') || null,
        backfill: e.data?.backfill === true,
      })),
    }
  }
  catch (e) {
    throw createError({ statusCode: 502, statusMessage: `The status service does not answer (${(e as Error).message})` })
  }
})
