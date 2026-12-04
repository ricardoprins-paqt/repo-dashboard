/**
 * The work tree page: everything Ricardo is working on as a graph, project first: a card leads to the repos its work touches,
 * and a repo to its PRs in the order the work goes. Inbox items and tasks are not nodes: they show on the PR or repo they are about.
 */

export type WorkNodeKind = 'card' | 'repo' | 'pr' | 'group' | 'item' | 'release'

/** An open item that waits for Ricardo, shown as a row on the PR, repo or card it is about. */
export interface WorkNodeItem {
  id: number
  kind: 'decision' | 'question' | 'review' | 'conflict' | 'fyi'
  title: string
  critical: boolean
  /** When it was created, and whether it waits for Ricardo (open and his turn). */
  created: string
  waits: boolean
  /** What the session wrote about it, and the answers it offers; shown when the row is opened. */
  body: string
  options: string[]
  /** An item that is finished stays on its node, greyed: when, and the answer or the closing note. */
  done: { at: string, text: string } | null
  /** Opens the item on the inbox. */
  route: string
}

/** A task (a Claude session) that works on the PR, repo or card, shown as a line on it. */
export interface WorkNodeSession {
  id: number
  session: number | null
  status: string
  title: string
  route: string
}

/** A visible link on a node: to the dashboard (route) or to GitHub or another site (url). */
export interface WorkLink {
  label: string
  /** Opens in a new tab. */
  url: string | null
  /** Opens inside the dashboard. */
  route: string | null
}

export interface WorkNode {
  id: string
  /** The board the node belongs to (a PR board), or null in the card views. */
  board: string | null
  kind: WorkNodeKind
  title: string
  /** A second line: the session, the repo and number of a PR, the number of items of a group. */
  subtitle: string | null
  /** The Claude session of a task or of the item's task. */
  session: number | null
  /** When it was created (items, PRs) or last changed (tasks), for its age. */
  since: string | null
  /** Ricardo has to act: an open decision, question or review, or a PR that wants his review. */
  waitsForYou: boolean
  critical: boolean
  /** A finished node (a merged or closed PR, an answered item) stays greyed in its place: when and what happened. */
  done: { at: string, what: string, note: string | null } | null
  /** An open PR: how far it is from merged, at a glance. */
  merge: WorkPrMerge | null
  /** What "Attach to a topic" attaches: an item ("I-123") or a PR ("org/repo#12"); null when the node is already tied. */
  attach: string | null
  /** A PR: a draft (not ready) or ready for review; null for other nodes. Drafts look clearly different. */
  draft: boolean | null
  /** A PR: GitHub's review decision (APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED) or null. */
  review: string | null
  /** Draft PRs, parked cards and tasks and the like look quieter. */
  muted: boolean
  /** A PR of someone else, or one our work is stacked on without being ours. */
  external: boolean
  /** The open items about this node that wait for Ricardo, and the tasks that work on it. */
  items: WorkNodeItem[]
  sessions: WorkNodeSession[]
  /** A card: focused or parked, or "reviews" and "mine" for the groups of GitHub PRs. A repo: "repo". */
  status: string | null
  /** A card or repo: how many tasks and PRs are under it, and how many things under it wait for Ricardo. */
  tasks: number
  prs: number
  waiting: number
  /** Set by the page: how many of its children are folded away (and whether they are unfolded now). */
  folded: number
  unfolded: boolean
  /** Opaque: changes when the thing changes state (a PR's review request, an item's update); "" = cannot be hidden. */
  hideStamp: string
  /** Everything the node refers to: the item, the task, the PRs, the card's own links. */
  links: WorkLink[]
  /** Why it is on the tree ("mine", "review for me", "follow-up of #261", ...) and whose turn it is; set from the work items. */
  reason?: string | null
  turn?: 'you' | 'other' | null
  /** Turn is 'other': who or what the item waits on (a login, CI, a release). */
  waitingOn?: string | null
  /** The work item behind the node ("W-42"): "Not for me", confirm and reject act on it. */
  workItem?: string | null
  /** The type of that work item (review, decision, question, conflict, task, ...): the kind label of the node follows it. */
  workType?: string | null
  /** The AI proposed this item from text: Ricardo confirms or rejects it with one click. */
  proposed?: boolean
  /** Opens in a new tab (a PR). */
  url: string | null
  /** Opens inside the dashboard (an item or a task on the inbox). */
  route: string | null
}

export type WorkEdgeKind = 'structure' | 'waits' | 'stacked' | 'conflict'

export interface WorkEdge {
  id: string
  /** What has to happen first. */
  source: string
  /** What waits for it. */
  target: string
  kind: WorkEdgeKind
}

/** Where an open PR stands before it can be merged. */
export interface WorkPrMerge {
  approvals: number
  /** Review comments that are not resolved. */
  openComments: number
  ready: boolean
  /** Why it is not ready ("draft", "conflicts", "checks failing", "needs approval", ...), null when ready. */
  blocker: string | null
}

/** What GitHub says about the review of an open PR. */
export interface WorkPrState {
  approvals: number
  openComments: number
  /** The combined result of the checks on the last commit. */
  checks: 'success' | 'failure' | 'pending' | null
  /** GitHub's mergeStateStatus: CLEAN, DIRTY (conflicts), BEHIND, BLOCKED, UNSTABLE, HAS_HOOKS, DRAFT or UNKNOWN. */
  mergeState: string | null
}

/** What GitHub says about a PR. */
export interface WorkPrInfo {
  /** "org/repo#123". */
  key: string
  repo: string
  number: number
  url: string
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft: boolean
  base: string
  head: string
  author: string | null
  reviewDecision: string | null
  /** Ricardo is asked for a review. */
  reviewRequested: boolean
  createdAt: string | null
  /** When it was merged or closed, for a PR that is not open. */
  doneAt?: string | null
  mergedBy?: string | null
  labels?: string[]
  /** Approvals, unresolved comments, checks and merge state, when asked for. */
  reviewState?: WorkPrState
  /** The description of the PR, to find the PRs it relies on. */
  body: string
}

export type WorkScope = 'active' | 'all'

/** What "Not for me" hid, and still hides: it comes back by itself when the thing changes (its hideStamp). */
export interface WorkHidden {
  id: string
  kind: WorkNodeKind | 'repo'
  title: string
  url: string | null
  route: string | null
  hiddenAt: string
}

export interface WorkSettings {
  /** Repos ("org/repo") whose colleague PRs always show, besides the ones that ask for his review. */
  followedRepos: string[]
}

/**
 * A lead node of a board that is not a repo: a research topic, a client project, a feature. What belongs to it is listed here
 * (the data file of the dashboard, editable from the page) or found by GitHub (the repos, with a base branch for the lab loop).
 */
export interface WorkGroupDef {
  id: string
  /** The boards it is a lead node on. */
  boards: string[]
  title: string
  /** One line: what it is. */
  hint?: string
  /** Every open PR of these repos ("org/repo") belongs to it, only those with this label when `label` is given (the lab loop's `lab`). */
  repos?: string[]
  label?: string
  /** PRs ("org/repo#123"). */
  prs?: string[]
  /** Focus cards (their numbers): the PRs of their tasks belong to it. */
  cards?: number[]
  /** Inbox items (their numbers) that are open decisions or questions about it. */
  items?: number[]
  docs?: Array<{ label: string, url: string }>
}

/** A board: a graph of PRs (or of what belongs together) that answers one question. */
export interface WorkBoard {
  id: string
  title: string
  /** One line on what the board shows. */
  hint: string
  /** Ricardo's own text (a board made by hand or by the AI). */
  description?: string
  pinned?: boolean
  /** `building` while the AI writes the definition, `error` with `error` when it failed. */
  status?: 'building' | 'ready' | 'error'
  error?: string | null
  createdBy?: string
  /** The rules (the board definition), shown and edited as JSON. */
  definition?: Record<string, unknown>
  /** PRs on it, and how many of them wait for Ricardo. */
  prs: number
  waiting: number
}

export interface WorkTreeResponse {
  available: boolean
  error?: string
  nodes: WorkNode[]
  edges: WorkEdge[]
  boards: WorkBoard[]
  /** Where the boards come from: the status service's database, or (when it has none) the data file. */
  source?: 'database' | 'file'
  /** Ricardo's GitHub login. */
  me?: string | null
  /** What the topic and project boards are built from (the data file). */
  groups: WorkGroupDef[]
  scope: WorkScope
  /** Parked tasks left out of the "active" scope that still wait for Ricardo (an open decision, question or review). */
  hiddenWaiting: number
  /** GitHub could not be asked: PRs show without titles and stacking. */
  githubError?: string
  followedRepos: string[]
  hidden: WorkHidden[]
  generatedAt: string
}

/** One line of the "What changed" timeline. */
export interface WorkEventLine {
  id: number
  ts: string
  /** What it is about: a PR ("org/repo#1"), an item ("I-5"), a task ("T-3"), a board or a topic. */
  subject: string
  kind: string
  who: string
  title: string
  /** The answer, the closing note or the reason, when there is one. */
  detail: string | null
  /** Written afterwards from older data (the exact time is not known). */
  backfill: boolean
}
