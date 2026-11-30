import type { InboxGroup } from '../../shared/types/inbox-groups.ts'

/** The grouping the inbox page starts with (the assistant's seed of 30 Nov 2026), until the data file has its own. */
export const DEFAULT_INBOX_GROUPS: InboxGroup[] = [
  { id: 'vue-native', title: 'Vue-native migration (#325)', clear: 'One sitting with the Lit vs Vue comparison page (I-1001).', byTask: [231], byItem: [] },
  { id: 'vue-native-experiments', title: 'Earlier Vue-native and UI SDK experiments', clear: 'Mostly replaced by #325: close the experiments.', byTask: [168, 169, 170, 171, 177, 178, 179, 180, 181], byItem: [] },
  { id: 'lit-bugs', title: 'Bugs in the current (Lit) components', clear: 'The 21 choices (I-1034) and PRs #337-#340 fix many of the critical ones.', byTask: [236, 149, 183, 186, 122, 201], byItem: [219, 672, 675, 730, 653, 1028, 995] },
  { id: 'lab-loop', title: 'Lab loop: proposals and lab PRs', clear: 'Per lab PR: keep, rebase or close; many are from October.', byTask: [7, 8, 10, 11, 12, 18, 20, 22, 26, 31, 34, 37, 38, 40, 41, 47], byItem: [] },
  { id: 'agent-bridge', title: 'Agent bridge', clear: 'Decide the scope (I-797) first.', byTask: [172, 188, 192, 200], byItem: [706] },
  { id: 'maintenance', title: 'Maintenance crew and client upgrades', clear: 'Review the upgrade PRs per project.', byTask: [93, 94, 118, 146, 194, 198], byItem: [] },
  { id: 'research', title: 'Research and proofs of concept', clear: 'One decision per research: continue, park or stop.', byTask: [6, 9, 72, 73, 87, 124, 147, 148, 153, 156, 232, 216], byItem: [492] },
  { id: 'paqt-ds-prs', title: 'Colleagues\' PRs and current paqt-ds PRs', clear: 'Review in the walkthrough.', byTask: [81, 82, 196, 199, 225, 234, 235, 237], byItem: [] },
  { id: 'tooling', title: 'Your tooling and setup', clear: 'Mostly session 1\'s questions and paqt-ws bugs.', byTask: [13, 14, 17, 52, 57, 212, 223], byItem: [] },
  { id: 'news-aggregator', title: 'News aggregator', clear: 'Approve the 9 choices (I-410).', byTask: [58], byItem: [] },
  { id: 'cleanup', title: 'Clean-up: delete branches, folders, tokens', clear: 'One \'yes, delete these\' settles the group.', byTask: [], byItem: [703, 985, 552, 587, 631, 689, 1008, 975, 1044, 754, 1010] },
]

const ID = /^[\w-]{1,60}$/

/** The groups from a request: a typo is an error that says where, so a group is never dropped quietly. */
export function cleanInboxGroups(value: unknown): InboxGroup[] {
  if (!Array.isArray(value)) throw new Error('groups must be a list')
  const numbers = (v: unknown, id: string, what: string): number[] => {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.some(x => !Number.isInteger(x) || x < 1)) throw new Error(`${id}: ${what} must be a list of numbers`)
    return v as number[]
  }
  const seen = new Set<string>()
  return value.map((raw, i) => {
    const g = raw as Partial<InboxGroup>
    if (!g || typeof g.id !== 'string' || !ID.test(g.id)) throw new Error(`Group ${i + 1}: the id must be letters, digits and dashes`)
    if (seen.has(g.id)) throw new Error(`Group "${g.id}" is listed twice`)
    seen.add(g.id)
    if (typeof g.title !== 'string' || !g.title.trim()) throw new Error(`Group "${g.id}": a title is needed`)
    return { id: g.id, title: g.title.trim().slice(0, 120), clear: typeof g.clear === 'string' ? g.clear.slice(0, 200) : '', byTask: numbers(g.byTask, g.id, 'byTask'), byItem: numbers(g.byItem, g.id, 'byItem') }
  })
}
