/** The work tree page: everything Ricardo is working on as a graph. A child waits for its parent. */

export type WorkNodeKind = 'card' | 'task' | 'pr' | 'decision' | 'question' | 'review' | 'conflict'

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
  /** Draft PRs, parked cards and tasks and the like look quieter. */
  muted: boolean
  /** A PR of someone else, or one our work is stacked on without being ours. */
  external: boolean
  /** More than one item grouped into this node. */
  count: number
  /** A card: focused or parked; "reviews", "mine" and "repo" for the groups of GitHub PRs. A task: its status. */
  status: string | null
  /** A card: how many tasks are under it, and how many things under it wait for Ricardo. */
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

export interface WorkTreeResponse {
  available: boolean
  error?: string
  nodes: WorkNode[]
  edges: WorkEdge[]
  scope: WorkScope
  /** Parked tasks left out of the "active" scope that still wait for Ricardo (an open decision, question or review). */
  hiddenWaiting: number
  /** GitHub could not be asked: PRs show without titles and stacking. */
  githubError?: string
  followedRepos: string[]
  hidden: WorkHidden[]
  generatedAt: string
}
