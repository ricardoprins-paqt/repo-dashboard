import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { WorkPrInfo } from '../../shared/types/work-tree.ts'
import { isBaseBranch } from './work-tree.ts'

const execFileAsync = promisify(execFile)

/** GitHub is asked at most this often for the same PRs. */
const TTL_MS = 120_000
const BATCH = 40

interface RawPr {
  number: number
  title: string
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

const FIELDS = `number title url state isDraft baseRefName headRefName createdAt reviewDecision author { login }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }`

async function graphql<T>(query: string): Promise<T> {
  const { stdout } = await execFileAsync('gh', ['api', 'graphql', '-f', `query=${query}`], {
    timeout: 45_000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
  })
  return (JSON.parse(stdout) as { data: T }).data
}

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
  }
}

const splitRepo = (repo: string) => repo.split('/') as [string, string]

const cache = new Map<string, { at: number, info: WorkPrInfo | null }>()
const parentCache = new Map<string, { at: number, info: WorkPrInfo | null }>()

/** The PRs by key ("org/repo#123"), a batch of GraphQL queries per repo, kept for two minutes. */
export async function fetchPrs(keys: string[], viewer: string | null): Promise<Map<string, WorkPrInfo>> {
  const out = new Map<string, WorkPrInfo>()
  const missing: string[] = []
  for (const key of keys) {
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.info) out.set(key, hit.info)
    }
    else missing.push(key)
  }
  const byRepo = new Map<string, number[]>()
  for (const key of missing) {
    const [repo, number] = key.split('#') as [string, string]
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(number)])
  }
  for (const [repo, numbers] of byRepo) {
    const [owner, name] = splitRepo(repo)
    for (let i = 0; i < numbers.length; i += BATCH) {
      const chunk = numbers.slice(i, i + BATCH)
      const aliases = chunk.map(n => `p${n}: pullRequest(number: ${n}) { ${FIELDS} }`).join('\n')
      const query = `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${aliases} } }`
      try {
        const data = await graphql<{ repository: Record<string, RawPr | null> | null }>(query)
        for (const n of chunk) {
          const raw = data.repository?.[`p${n}`] ?? null
          const key = `${repo}#${n}`
          const info = raw ? toInfo(repo, raw, viewer) : null
          cache.set(key, { at: Date.now(), info })
          if (info) out.set(key, info)
        }
      }
      catch {
        // GitHub did not answer for this repo: its PRs show with what the inbox knows.
        for (const n of chunk) cache.set(`${repo}#${n}`, { at: Date.now() - TTL_MS + 20_000, info: null })
      }
    }
  }
  return out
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
    try {
      const data = await graphql<{ repository: Record<string, { nodes: RawPr[] }> | null }>(`query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${aliases} } }`)
      list.forEach(([k], i) => {
        const raw = data.repository?.[`h${i}`]?.nodes[0]
        const info = raw ? toInfo(repo, raw, viewer) : null
        parentCache.set(k, { at: Date.now(), info })
        if (info) out.push(info)
      })
    }
    catch {
      for (const [k] of list) parentCache.set(k, { at: Date.now() - TTL_MS + 20_000, info: null })
    }
  }
  return out
}
