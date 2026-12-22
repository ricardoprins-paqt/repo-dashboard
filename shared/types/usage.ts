/** Token usage per week, as the status service gives it (lss-tools proxy/status/usage.py, `GET /api/usage`). */
export interface UsageTotals {
  calls: number
  /** Dollars at Anthropic's list price; the plan is a subscription, so this only weighs usage. */
  cost: number
  output: number
  input: number
  cacheWrite: number
  cacheRead: number
  /** The average prompt per call, in tokens. */
  context: number
  subagentCost: number
  /** Calls of a model without a known price: not in `cost`. */
  unpriced: number
}

/** `previousCost`: what the same group cost in the whole week before. */
export type UsageGroup<T> = T & UsageTotals & { previousCost: number }

export type UsageSession = UsageGroup<{ session: number | 'tools' }>
export type UsageModel = UsageGroup<{ model: string }>
export type UsageRole = UsageGroup<{ role: 'session' | 'subagents' | 'tools' }>
export type UsageWork = UsageGroup<{
  kind: 'task' | 'conversation' | 'tools'
  id: number | string | null
  title: string
  status: string | null
  sessions: number[]
}>

export interface UsageView {
  week: string
  from: string
  to: string
  current: boolean
  syncedAt: string | null
  firstCallAt: string | null
  total: UsageTotals
  /** The week before, up to the same moment in the week. */
  previous: UsageTotals
  previousWeek: UsageTotals
  days: (UsageTotals & { date: string })[]
  sessions: UsageSession[]
  work: UsageWork[]
  models: UsageModel[]
  roles: UsageRole[]
  weeks: { week: string, calls: number, cost: number }[]
  /** The plan's weekly limit (all models) over time. */
  plan: { at: string, percent: number, resetsAt: string | null }[]
  /** The assistant's weekly analyses (Markdown files), newest first. */
  reports: string[]
}

export interface UsageResponse {
  available: boolean
  error?: string
  view: UsageView | null
}
