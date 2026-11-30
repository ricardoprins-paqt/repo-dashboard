import { describe, expect, it } from 'vitest'
import type { InboxItem, InboxTask } from '../../shared/types/inbox'
import type { InboxGroup } from '../../shared/types/inbox-groups'
import { groupInbox } from '../../app/utils/inbox-groups'
import { cleanInboxGroups, DEFAULT_INBOX_GROUPS } from '../../server/lib/inbox-groups'

const task = (id: number): InboxTask => ({ id } as InboxTask)
const item = (id: number, taskId: number, partial: Partial<InboxItem> = {}) => ({ item: { id, task_id: taskId, kind: 'decision', created: `2026-11-${String(10 + (id % 10)).padStart(2, '0')}T08:00:00Z`, ...partial } as InboxItem, task: task(taskId) })
const groups: InboxGroup[] = [
  { id: 'a', title: 'A', clear: 'Do a', byTask: [1], byItem: [50] },
  { id: 'b', title: 'B', clear: '', byTask: [2], byItem: [] },
]

describe('the inbox groups', () => {
  it('puts an item in the group that lists it, else in the group of its task, else in "Other"', () => {
    const sections = groupInbox([item(10, 1), item(11, 2), item(50, 2), item(60, 9)], groups)
    expect(sections.map(s => [s.group.id, s.entries.map(e => e.item.id)])).toEqual([['a', [10, 50]], ['b', [11]], ['other', [60]]])
  })

  it('leaves out status notes and empty groups, oldest first in each group', () => {
    const sections = groupInbox([item(12, 1), item(11, 1), item(13, 2, { kind: 'fyi' })], groups)
    expect(sections.map(s => s.group.id)).toEqual(['a'])
    expect(sections[0]!.entries.map(e => e.item.id)).toEqual([11, 12])
  })

  it('starts with groups that are all valid', () => {
    expect(cleanInboxGroups(DEFAULT_INBOX_GROUPS)).toHaveLength(DEFAULT_INBOX_GROUPS.length)
  })

  it('names what is wrong in a group', () => {
    expect(() => cleanInboxGroups([{ id: 'a', title: 'A', byTask: ['x'] }])).toThrow(/byTask/)
    expect(() => cleanInboxGroups([{ id: 'a', title: '' }])).toThrow(/title/)
    expect(() => cleanInboxGroups([{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }])).toThrow(/twice/)
    expect(cleanInboxGroups([{ id: 'a', title: ' A ', byItem: [3] }])).toEqual([{ id: 'a', title: 'A', clear: '', byTask: [], byItem: [3] }])
  })
})
