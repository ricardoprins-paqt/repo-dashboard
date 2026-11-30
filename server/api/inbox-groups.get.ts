import type { InboxGroup } from '#shared/types/inbox-groups'
import { readSettings } from '../lib/work-tree-settings'

/** `GET /api/inbox-groups`: how the inbox page groups the open items (the data file next to the work tree's). */
export default defineEventHandler((): { groups: InboxGroup[] } => ({ groups: readSettings().inboxGroups }))
