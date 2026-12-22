import type { UsageRole, UsageSession, UsageView } from '#shared/types/usage'

export interface UsageBar {
  key: string
  label: string
  value: number
  text: string
  to?: string
  current?: boolean
}

/** $0.42, $42, $1,084: cents only where they matter. */
export const formatCost = (n: number) => `$${n.toLocaleString('en-US', n > 0 && n < 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`

/** 950, 12k, 3.1M tokens. */
export function formatTokens(n: number) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  return n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n)
}

export const share = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0)

/** claude-opus-5-6 → Opus 5.6 */
export function modelLabel(id: string) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id)
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}

export const sessionLabel = (session: UsageSession['session']) => (session === 'tools' ? 'Background tools' : `Session ${session}`)
export const roleLabel = (role: UsageRole['role']) => ({ session: 'Sessions themselves', subagents: 'Subagents', tools: 'Background tools' })[role]

/** "23% more than", "8% less than" or "the same as" the other amount; null when there is nothing to compare with. */
export function comparison(now: number, before: number) {
  if (!before) return null
  const change = Math.round((now / before - 1) * 100)
  return change === 0 ? 'the same as' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than`
}

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' })
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const LOCAL_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' })
export const formatDay = (date: string) => DATE.format(new Date(date))

export const dayBars = (view: UsageView): UsageBar[] =>
  view.days.map(d => ({ key: d.date, label: DAY.format(new Date(d.date)), value: d.cost, text: formatCost(d.cost) }))

export const weekBars = (view: UsageView): UsageBar[] =>
  view.weeks.map(w => ({ key: w.week, label: w.week.slice(5), value: w.cost, text: formatCost(w.cost), to: `/usage?week=${w.week}`, current: w.week === view.week }))

/** How full the plan's weekly limit was, per day: the highest value measured that day. */
export function planBars(view: UsageView): UsageBar[] {
  return view.days.map((d) => {
    const measured = view.plan.filter(p => LOCAL_DATE.format(new Date(p.at)) === d.date).map(p => p.percent)
    const top = measured.length ? Math.max(...measured) : null
    return { key: d.date, label: DAY.format(new Date(d.date)), value: top ?? 0, text: top === null ? '–' : `${top}%` }
  })
}

/** The weeks around this one that have data. */
export function neighbours(view: UsageView) {
  const i = view.weeks.findIndex(w => w.week === view.week)
  return { previous: view.weeks[i - 1]?.week ?? null, next: i >= 0 ? view.weeks[i + 1]?.week ?? null : null }
}
