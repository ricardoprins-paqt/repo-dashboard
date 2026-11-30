import type { InboxItem, InboxTask } from '#shared/types/inbox'
import type { InboxGroup } from '#shared/types/inbox-groups'

export interface InboxEntry { item: InboxItem, task: InboxTask }

export interface InboxSection {
  group: InboxGroup
  entries: InboxEntry[]
}

/** Where items in no group go. */
export const OTHER_GROUP: InboxGroup = { id: 'other', title: 'Other', clear: 'Items no group claims yet: attach them to a group or close them.', byTask: [], byItem: [] }

/**
 * The open items that wait for Ricardo, per group, in the order of the groups. An item listed by a group (`byItem`) belongs to it,
 * whichever task it is on; else the group that lists its task (`byTask`); else "Other". Status notes (fyi) are not shown. A group
 * without items is left out; each section has the oldest item first.
 */
export function groupInbox(entries: InboxEntry[], groups: InboxGroup[]): InboxSection[] {
  const byItem = new Map<number, string>()
  const byTask = new Map<number, string>()
  for (const g of groups) {
    for (const id of g.byItem) if (!byItem.has(id)) byItem.set(id, g.id)
    for (const id of g.byTask) if (!byTask.has(id)) byTask.set(id, g.id)
  }
  const sections = new Map<string, InboxSection>(groups.map(g => [g.id, { group: g, entries: [] }]))
  const other: InboxSection = { group: OTHER_GROUP, entries: [] }
  for (const entry of entries) {
    if (entry.item.kind === 'fyi') continue
    const id = byItem.get(entry.item.id) ?? byTask.get(entry.task.id)
    const section = id ? sections.get(id) : undefined
    ;(section ?? other).entries.push(entry)
  }
  return [...sections.values(), other]
    .filter(s => s.entries.length > 0)
    .map(s => ({ ...s, entries: [...s.entries].sort((a, b) => a.item.created.localeCompare(b.item.created)) }))
}
