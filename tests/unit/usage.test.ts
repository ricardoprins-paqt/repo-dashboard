import { describe, expect, it } from 'vitest'
import type { UsageView } from '../../shared/types/usage'
import { comparison, formatCost, formatTokens, modelLabel, neighbours, planBars, weekBars } from '../../app/utils/usage'

const view = {
  week: '2026-W51',
  weeks: [{ week: '2026-W50', calls: 1, cost: 5 }, { week: '2026-W51', calls: 1, cost: 1084.4 }, { week: '2026-W52', calls: 1, cost: 0 }],
  days: [{ date: '2026-12-14' }, { date: '2026-12-15' }],
  plan: [{ at: '2026-12-14T09:00:00Z', percent: 20 }, { at: '2026-12-14T10:00:00Z', percent: 26 }, { at: '2026-12-14T23:30:00Z', percent: 30 }],
} as unknown as UsageView

describe('usage page', () => {
  it('writes amounts, tokens and models short', () => {
    expect([0, 0.419, 42.4, 1084.4].map(formatCost)).toEqual(['$0', '$0.42', '$42', '$1,084'])
    expect([950, 12_400, 3_119_741].map(formatTokens)).toEqual(['950', '12k', '3.1M'])
    expect(['claude-opus-5-6', 'claude-fable-5', 'other'].map(modelLabel)).toEqual(['Opus 5.6', 'Fable 5', 'other'])
  })

  it('compares with the week before in words', () => {
    expect(comparison(123, 100)).toBe('23% more than')
    expect(comparison(92, 100)).toBe('8% less than')
    expect(comparison(100, 100)).toBe('the same as')
    expect(comparison(5, 0)).toBeNull()
  })

  it('shows the highest limit measured per Amsterdam day', () => {
    expect(planBars(view).map(b => b.text)).toEqual(['26%', '30%'])
    expect(planBars({ ...view, plan: [] }).map(b => b.text)).toEqual(['–', '–'])
  })

  it('links the weeks and marks the one shown', () => {
    expect(weekBars(view).map(b => [b.label, b.to, b.current])).toEqual([['W50', '/usage?week=2026-W50', false], ['W51', '/usage?week=2026-W51', true], ['W52', '/usage?week=2026-W52', false]])
    expect(neighbours(view)).toEqual({ previous: '2026-W50', next: '2026-W52' })
  })
})
