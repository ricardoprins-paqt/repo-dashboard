import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { WorkPrInfo, WorkPrState } from '../../shared/types/work-tree.ts'
import { isBaseBranch } from './work-tree.ts'

const execFileAsync = promisify(execFile)

/** GitHub is asked at most this often for the same PRs. */
const TTL_MS = 120_000
const BATCH = 40

interface RawPr {
  number: number
  title: string
  body?: string | null
  url: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft: boolean
  baseRefName: string
  headRefName: string
  createdAt: string
  author: { login: string } | null
  reviewDecision: string | null
  reviewRequests: { nodes: Array<{ requestedReviewer: { __typename?: string, login?: string } | null }> }
}

const FIELDS = `number title body url state isDraft baseRefName headRefName createdAt reviewDecision author { login }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }`

/** The `data` of a `gh api graphql` answer, also when some aliases failed: gh then exits 1 but stdout still has the rest. */
export function parseGraphql<T>(stdout: string): T | null {
  try {
    return ((JSON.parse(stdout) as { data?: T | null }).data ?? null)
  }
  catch {
    return null
  }
}

async function graphql<T>(query: string): Promise<T | null> {
  try {
    const { stdout } = await execFileAsync('gh', ['api', 'graphql', '-f', `query=${query}`], {
      timeout: 45_000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    })
    return parseGraphql<T>(stdout)
  }
  catch (e) {
    return parseGraphql<T>((e as { stdout?: string }).stdout ?? '')
  }
}

/** Runs the tasks with at most `limit` at the same time. */
async function pool<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await run(items[next++]!)
  }))
}

const CONCURRENCY = 4

export function toInfo(repo: string, raw: RawPr, viewer: string | null): WorkPrInfo {
  const me = viewer?.toLowerCase() ?? null
  return {
    key: `${repo}#${raw.number}`,
    repo,
    number: raw.number,
    url: raw.url,
    title: raw.title,
    state: raw.state,
    isDraft: raw.isDraft,
    base: raw.baseRefName,
    head: raw.headRefName,
    author: raw.author?.login ?? null,
    reviewDecision: raw.reviewDecision,
    reviewRequested: me !== null && raw.reviewRequests.nodes.some(r => r.requestedReviewer?.__typename === 'User' && r.requestedReviewer.login?.toLowerCase() === me),
    createdAt: raw.createdAt,
    body: raw.body ?? '',
  }
}

const splitRepo = (repo: string) => repo.split('/') as [string, string]

const cache = new Map<string, { at: number, info: WorkPrInfo | null }>()
const parentCache = new Map<string, { at: number, info: WorkPrInfo | null }>()

export interface PrFetchResult {
  prs: Map<string, WorkPrInfo>
  /** Repos GitHub gave no answer for at all. */
  failedRepos: string[]
}

const inFlight = new Map<string, Promise<PrFetchResult>>()

/**
 * The PRs by key ("org/repo#123"): a few GraphQL queries per repo, repos in parallel, kept for two minutes. A PR that does not
 * exist (or is not allowed) is simply missing; it does not spoil the others in its query. The same request is shared while it runs.
 */
export function fetchPrs(keys: string[], viewer: string | null): Promise<PrFetchResult> {
  const id = [...keys].sort().join(',')
  const running = inFlight.get(id)
  if (running) return running
  const promise = loadPrs(keys, viewer).finally(() => inFlight.delete(id))
  inFlight.set(id, promise)
  return promise
}

async function loadPrs(keys: string[], viewer: string | null): Promise<PrFetchResult> {
  const prs = new Map<string, WorkPrInfo>()
  const failedRepos: string[] = []
  const missing: string[] = []
  for (const key of keys) {
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.info) prs.set(key, hit.info)
    }
    else missing.push(key)
  }
  const byRepo = new Map<string, number[]>()
  for (const key of missing) {
    const [repo, number] = key.split('#') as [string, string]
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(number)])
  }
  const batches: Array<{ repo: string, numbers: number[] }> = []
  for (const [repo, numbers] of byRepo) {
    for (let i = 0; i < numbers.length; i += BATCH) batches.push({ repo, numbers: numbers.slice(i, i + BATCH) })
  }
  await pool(batches, CONCURRENCY, async ({ repo, numbers }) => {
    const [owner, name] = splitRepo(repo)
    const aliases = numbers.map(n => `p${n}: pullRequest(number: ${n}) { ${FIELDS} }`).join('\n')
    const data = await graphql<{ repository: Record<string, RawPr | null> | null }>(`query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${aliases} } }`)
    if (!data?.repository) {
      // No answer for this repo: its PRs show with what the inbox knows, and it is asked again soon.
      if (!failedRepos.includes(repo)) failedRepos.push(repo)
      for (const n of numbers) cache.set(`${repo}#${n}`, { at: Date.now() - TTL_MS + 20_000, info: null })
      return
    }
    for (const n of numbers) {
      const raw = data.repository[`p${n}`] ?? null
      const info = raw ? toInfo(repo, raw, viewer) : null
      cache.set(`${repo}#${n}`, { at: Date.now(), info })
      if (info) prs.set(`${repo}#${n}`, info)
    }
  })
  return { prs, failedRepos }
}

/**
 * The open PRs whose branch other PRs are stacked on (their base is not a normal base branch), so a stacked PR hangs under the
 * PR it waits for, also when that PR is someone else's.
 */
export async function fetchStackParents(prs: Iterable<WorkPrInfo>, viewer: string | null): Promise<WorkPrInfo[]> {
  const wanted = new Map<string, { repo: string, branch: string }>()
  const known = new Set<string>()
  for (const pr of prs) known.add(`${pr.repo}:${pr.head}`)
  for (const pr of prs) {
    if (pr.state !== 'OPEN' || isBaseBranch(pr.base)) continue
    const k = `${pr.repo}:${pr.base}`
    if (!known.has(k)) wanted.set(k, { repo: pr.repo, branch: pr.base })
  }
  const out: WorkPrInfo[] = []
  const fresh: Array<[string, { repo: string, branch: string }]> = []
  for (const [k, w] of wanted) {
    const hit = parentCache.get(k)
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.info) out.push(hit.info)
    }
    else fresh.push([k, w])
  }
  const byRepo = new Map<string, Array<[string, string]>>()
  for (const [k, w] of fresh) byRepo.set(w.repo, [...(byRepo.get(w.repo) ?? []), [k, w.branch]])
  for (const [repo, list] of byRepo) {
    const [owner, name] = splitRepo(repo)
    const aliases = list.map(([, branch], i) => `h${i}: pullRequests(headRefName: ${JSON.stringify(branch)}, states: OPEN, first: 1) { nodes { ${FIELDS} } }`).join('\n')
    const data = await graphql<{ repository: Record<string, { nodes: RawPr[] }> | null }>(`query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${aliases} } }`)
    if (!data?.repository) {
      for (const [k] of list) parentCache.set(k, { at: Date.now() - TTL_MS + 20_000, info: null })
      continue
    }
    list.forEach(([k], i) => {
      const raw = data.repository?.[`h${i}`]?.nodes[0]
      const info = raw ? toInfo(repo, raw, viewer) : null
      parentCache.set(k, { at: Date.now(), info })
      if (info) out.push(info)
    })
  }
  return out
}

/** A PR found by a GitHub search. */
export interface Hit {
  repository: { nameWithOwner: string }
  number: number
  createdAt: string
  isDraft?: boolean
  author: { login: string, is_bot?: boolean } | null
}

/** One GitHub search: its cache key, the flags, search terms (a `-author:x` exclusion) and whether it looks at open PRs only. */
export interface SearchRequest { key: string, flags: string[], terms?: string[], any?: boolean, limit?: number }
export type SearchRunner = (request: SearchRequest) => Promise<Hit[]>

const SEARCH_TTL_MS = 180_000
/** Review requests older than this are left out: they are old noise. */
const REVIEW_MAX_AGE_MS = 90 * 24 * 3600_000
const OWN_OWNERS = ['paqtdesign', 'paqtcom', 'ricardoprins-paqt']

const searchCache = new Map<string, { at: number, hits: Hit[] }>()

/** The real search, through gh, kept for three minutes. */
export const ghSearch: SearchRunner = async ({ key, flags, terms = [], any = false, limit = 100 }) => {
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.hits
  try {
    const { stdout } = await execFileAsync('gh', ['search', 'prs', ...(any ? [] : ['--state', 'open']), ...flags, '--json', 'repository,number,createdAt,author,isDraft', '-L', String(limit), ...(terms.length ? ['--', ...terms] : [])], {
      timeout: 45_000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    })
    const hits = JSON.parse(stdout) as Hit[]
    searchCache.set(key, { at: Date.now(), hits })
    return hits
  }
  catch {
    // GitHub does not answer: keep what was found before, or nothing.
    return searchCache.get(key)?.hits ?? []
  }
}

const isBot = (h: Hit) => Boolean(h.author?.is_bot) || /\[bot\]$/.test(h.author?.login ?? '') || /^dependabot/.test(h.author?.login ?? '')
const keyOf = (h: Hit) => `${h.repository.nameWithOwner}#${h.number}`

export interface WorkSearch {
  /** Open non-draft PRs of colleagues that wait for Ricardo's review. */
  reviews: string[]
  /** PRs found because his review is requested; they only count when it is him asked, not a team (checked on the PR). */
  requested: string[]
  /** Open draft PRs of colleagues: not ready, shown quietly. */
  drafts: string[]
  /** His own open PRs. */
  mine: string[]
}

/**
 * What GitHub says, as PR keys, without bots:
 * - reviews: open non-draft PRs of colleagues in paqtdesign and in the followed repos (any organisation);
 * - requested: open PRs where his review is requested, not older than three months;
 * - drafts: open draft PRs of colleagues in those same places;
 * - mine: his own open PRs in his organisations.
 * A colleague PR in another repo only shows when his review is asked, or when its repo is followed. Searches are kept for three minutes.
 */
export async function searchWork(viewer: string | null, now = Date.now(), run: SearchRunner = ghSearch, followed: readonly string[] = []): Promise<WorkSearch> {
  const me = viewer?.toLowerCase() ?? null
  const notMe = me ? [`-author:${me}`] : []
  const followedRepos = [...new Set(followed)].sort()
  const [colleagues, drafts, requested, inFollowed, ...own] = await Promise.all([
    run({ key: 'colleagues', flags: ['--owner', 'paqtdesign', '--draft=false'], terms: notMe }),
    run({ key: 'colleague-drafts', flags: ['--owner', 'paqtdesign', '--draft=true'], terms: notMe }),
    run({ key: 'requested', flags: ['--review-requested', '@me'] }),
    followedRepos.length
      ? run({ key: `followed:${followedRepos.join(',')}`, flags: followedRepos.flatMap(repo => ['--repo', repo]), terms: notMe })
      : Promise.resolve([] as Hit[]),
    ...(me ? OWN_OWNERS.map(owner => run({ key: `own:${owner}`, flags: ['--owner', owner, '--author', me] })) : []),
  ])
  const colleague = (h: Hit) => !isBot(h) && h.author?.login.toLowerCase() !== me

  const reviewSet = new Set<string>()
  const draftSet = new Set<string>()
  for (const h of [...colleagues, ...inFollowed]) if (colleague(h) && !h.isDraft) reviewSet.add(keyOf(h))
  for (const h of [...drafts, ...inFollowed]) if (colleague(h) && h.isDraft) draftSet.add(keyOf(h))
  const requestedSet = new Set<string>()
  for (const h of requested) if (!isBot(h) && !h.isDraft && now - Date.parse(h.createdAt) < REVIEW_MAX_AGE_MS) requestedSet.add(keyOf(h))
  const mine = new Set<string>()
  for (const h of own.flat()) mine.add(keyOf(h))
  for (const key of [...reviewSet, ...draftSet, ...requestedSet]) mine.delete(key)
  return { reviews: [...reviewSet], requested: [...requestedSet], drafts: [...draftSet], mine: [...mine] }
}

let viewerCache: { at: number, login: string | null } | undefined

/** The signed-in GitHub user, asked once in ten minutes. */
export async function cachedViewer(fetchViewer: () => Promise<string | null>): Promise<string | null> {
  if (viewerCache && Date.now() - viewerCache.at < 600_000) return viewerCache.login
  const login = await fetchViewer()
  if (login) viewerCache = { at: Date.now(), login }
  return login
}

/**
 * The open PRs of repos, without bots, as PR keys: "org/repo|label" to keys (the label is part of the key when given, for the lab
 * loop's `lab`). One search per label for all its repos together (GitHub allows about 30 searches a minute), kept for three minutes.
 */
export async function searchRepoPrs(wanted: Array<{ repo: string, label?: string | undefined }>, run: SearchRunner = ghSearch): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const byLabel = new Map<string, Set<string>>()
  for (const w of wanted) byLabel.set(w.label ?? '', (byLabel.get(w.label ?? '') ?? new Set<string>()).add(w.repo))
  for (const [label, repos] of byLabel) {
    const list = [...repos].sort()
    const hits = await run({ key: `repos:${label}:${list.join(',')}`, flags: [...list.flatMap(repo => ['--repo', repo]), ...(label ? ['--label', label] : [])], limit: 300 })
    for (const repo of list) out.set(`${repo}|${label}`, [])
    for (const h of hits) if (!isBot(h)) out.get(`${h.repository.nameWithOwner}|${label}`)?.push(keyOf(h))
  }
  return out
}

interface RawReviewState {
  latestReviews: { nodes: Array<{ state: string }> } | null
  reviewThreads: { nodes: Array<{ isResolved: boolean }> } | null
  mergeStateStatus: string | null
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } }> } | null
}

const REVIEW_FIELDS = `mergeStateStatus latestReviews(first: 30) { nodes { state } } reviewThreads(first: 100) { nodes { isResolved } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`

/** GitHub's answer as the review state: approvals, unresolved comments, the checks and the merge state. */
export function toReviewState(raw: RawReviewState): WorkPrState {
  const rollup = raw.commits?.nodes[0]?.commit.statusCheckRollup?.state ?? null
  return {
    approvals: (raw.latestReviews?.nodes ?? []).filter(r => r.state === 'APPROVED').length,
    openComments: (raw.reviewThreads?.nodes ?? []).filter(t => !t.isResolved).length,
    checks: rollup === 'SUCCESS' ? 'success' : rollup === 'FAILURE' || rollup === 'ERROR' ? 'failure' : rollup === 'PENDING' || rollup === 'EXPECTED' ? 'pending' : null,
    mergeState: raw.mergeStateStatus,
  }
}

const reviewCache = new Map<string, { at: number, state: WorkPrState | null }>()

/**
 * The review state of open PRs by key, one GraphQL query per repo (batches of 40), kept for two minutes. A PR GitHub does not answer
 * for simply has none: its card shows what the status service knows.
 */
export async function fetchReviewStates(keys: string[]): Promise<Map<string, WorkPrState>> {
  const out = new Map<string, WorkPrState>()
  const missing: string[] = []
  for (const key of new Set(keys)) {
    const hit = reviewCache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.state) out.set(key, hit.state)
    }
    else missing.push(key)
  }
  const byRepo = new Map<string, number[]>()
  for (const key of missing) {
    const [repo, number] = key.split('#') as [string, string]
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(number)])
  }
  const batches: Array<{ repo: string, numbers: number[] }> = []
  for (const [repo, numbers] of byRepo) for (let i = 0; i < numbers.length; i += BATCH) batches.push({ repo, numbers: numbers.slice(i, i + BATCH) })
  await pool(batches, CONCURRENCY, async ({ repo, numbers }) => {
    const [owner, name] = splitRepo(repo)
    const aliases = numbers.map(n => `p${n}: pullRequest(number: ${n}) { ${REVIEW_FIELDS} }`).join('\n')
    const data = await graphql<{ repository: Record<string, RawReviewState | null> | null }>(`query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${aliases} } }`)
    for (const n of numbers) {
      const raw = data?.repository?.[`p${n}`] ?? null
      const state = raw ? toReviewState(raw) : null
      // No answer (SSO, rate limit): asked again in a short while.
      reviewCache.set(`${repo}#${n}`, { at: data?.repository ? Date.now() : Date.now() - TTL_MS + 20_000, state })
      if (state) out.set(`${repo}#${n}`, state)
    }
  })
  return out
}
