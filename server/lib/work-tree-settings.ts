import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { WorkGroupDef, WorkHidden } from '../../shared/types/work-tree.ts'
import { cleanInboxGroups, DEFAULT_INBOX_GROUPS } from './inbox-groups.ts'
import { cleanGroups, DEFAULT_GROUPS } from './work-groups.ts'
import type { InboxGroup } from '../../shared/types/inbox-groups.ts'

/**
 * What the work tree page remembers for Ricardo, the same on every device: the repos whose colleague PRs always show, and what he
 * hid with "Not for me". A JSON file in the dashboard's data folder (next to the CI history).
 */
export const DEFAULT_FOLLOWED_REPOS = ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture']

const MAX_FOLLOWED = 50
const MAX_HIDDEN = 500

export interface HiddenEntry extends WorkHidden {
  /** The node's hideStamp when it was hidden: when it differs now, the thing changed and shows again. */
  stamp: string
}

/** A recorded relation between two PRs: `from` relies on `to` (both "org/repo#123"), also across repos. */
export interface PrRelation {
  from: string
  to: string
}

export interface StoredSettings {
  followedRepos: string[]
  hidden: Record<string, HiddenEntry>
  relations: PrRelation[]
  /** Topics, projects and features the boards are built from; the starting list until the file has its own. */
  groups: WorkGroupDef[]
  /** How the inbox page groups the open items. */
  inboxGroups: InboxGroup[]
}

export function settingsPath(): string {
  const state = process.env.XDG_STATE_HOME || join(homedir(), '.local/state')
  return process.env.REPO_DASHBOARD_WORK_TREE_FILE || join(state, 'repo-dashboard', 'work-tree.json')
}

const REPO = /^[\w.-]+\/[\w.-]+$/

/** A list of "org/repo", trimmed, without duplicates and anything else; throws on a value that is not a repo. */
export function cleanRepos(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('followedRepos must be a list')
  const out: string[] = []
  for (const raw of value) {
    const repo = String(raw).trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '')
    if (!REPO.test(repo)) throw new Error(`"${String(raw)}" is not a repo (use org/repo)`)
    if (!out.some(r => r.toLowerCase() === repo.toLowerCase())) out.push(repo)
  }
  if (out.length > MAX_FOLLOWED) throw new Error(`At most ${MAX_FOLLOWED} repos`)
  return out
}

const PR_KEY = /^[\w.-]+\/[\w.-]+#\d+$/

/** The recorded relations that are well formed; anything else in the file is ignored. */
export function cleanRelations(value: unknown): PrRelation[] {
  if (!Array.isArray(value)) return []
  return value.filter((r): r is PrRelation => typeof r?.from === 'string' && typeof r?.to === 'string' && PR_KEY.test(r.from) && PR_KEY.test(r.to) && r.from !== r.to)
}

/** Groups from the file: those that are well formed, so one typo does not empty every board. */
function cleanGroupsLoose(value: unknown[]): WorkGroupDef[] {
  return value.flatMap((g) => {
    try {
      return cleanGroups([g])
    }
    catch {
      return []
    }
  })
}

function cleanInboxGroupsLoose(value: unknown[]): InboxGroup[] {
  return value.flatMap((g) => {
    try {
      return cleanInboxGroups([g])
    }
    catch {
      return []
    }
  })
}

export function readSettings(file = settingsPath()): StoredSettings {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<StoredSettings>
    return {
      followedRepos: Array.isArray(raw.followedRepos) ? cleanRepos(raw.followedRepos) : [...DEFAULT_FOLLOWED_REPOS],
      hidden: raw.hidden && typeof raw.hidden === 'object' ? raw.hidden : {},
      relations: cleanRelations(raw.relations),
      groups: Array.isArray(raw.groups) ? cleanGroupsLoose(raw.groups) : DEFAULT_GROUPS,
      inboxGroups: Array.isArray(raw.inboxGroups) ? cleanInboxGroupsLoose(raw.inboxGroups) : DEFAULT_INBOX_GROUPS,
    }
  }
  catch {
    // No file yet, or one that cannot be read: the defaults, and the next change writes a fresh file.
    return { followedRepos: [...DEFAULT_FOLLOWED_REPOS], hidden: {}, relations: [], groups: DEFAULT_GROUPS, inboxGroups: DEFAULT_INBOX_GROUPS }
  }
}

/** Written to a temporary file and renamed, so a reader never sees half a file. */
export function writeSettings(settings: StoredSettings, file = settingsPath()): void {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`)
  renameSync(temp, file)
}

export function setFollowedRepos(repos: unknown, file = settingsPath()): StoredSettings {
  const settings = { ...readSettings(file), followedRepos: cleanRepos(repos) }
  writeSettings(settings, file)
  return settings
}

export function setGroups(groups: unknown, file = settingsPath()): StoredSettings {
  const settings = { ...readSettings(file), groups: cleanGroups(groups) }
  writeSettings(settings, file)
  return settings
}

export function setInboxGroups(groups: unknown, file = settingsPath()): StoredSettings {
  const settings = { ...readSettings(file), inboxGroups: cleanInboxGroups(groups) }
  writeSettings(settings, file)
  return settings
}

export function hide(entry: Omit<HiddenEntry, 'hiddenAt'>, file = settingsPath(), now = new Date()): StoredSettings {
  if (!entry.id || entry.id.length > 300 || entry.stamp.length > 300) throw new Error('Not something that can be hidden')
  const settings = readSettings(file)
  const hidden = { ...settings.hidden, [entry.id]: { ...entry, title: entry.title.slice(0, 300), hiddenAt: now.toISOString() } }
  // The oldest go first when there are too many.
  const keep = Object.entries(hidden).sort(([, a], [, b]) => b.hiddenAt.localeCompare(a.hiddenAt)).slice(0, MAX_HIDDEN)
  const next = { ...settings, hidden: Object.fromEntries(keep) }
  writeSettings(next, file)
  return next
}

export function unhide(id: string, file = settingsPath()): StoredSettings {
  const settings = readSettings(file)
  const { [id]: _gone, ...rest } = settings.hidden
  const next = { ...settings, hidden: rest }
  writeSettings(next, file)
  return next
}
