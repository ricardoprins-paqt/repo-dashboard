import type { WorkGroupDef } from '../../shared/types/work-tree.ts'
import type { BoardDef } from './work-boards.ts'

/** The boards built from groups (topics, projects, features): the lead nodes come from the data file. */
export const GROUP_BOARDS: BoardDef[] = [
  { id: 'maintenance', title: 'Maintenance crew', hint: 'Client projects with their PR chain: CI repair, backend, frontend, evidence' },
  { id: 'vue-research', title: 'Vue/Nuxt research', hint: 'The code-quality research and the Vue design patterns' },
  { id: 'lab', title: 'Lab loop', hint: 'Open lab PRs (label lab) in paqt-ds, blocks, docs and token-forge' },
  { id: 'pds-research', title: 'paqtdesign research', hint: 'One lead per topic, with its PRs, reports and open decisions' },
  { id: 'vue-native', title: 'Vue-native migration', hint: 'paqt-ds #325 and what belongs to it' },
  { id: 'agent-bridge', title: 'Agent bridge', hint: 'The agent bridge in paqt-ds and the healthcare demo' },
  { id: 'outside', title: 'Outside paqtdesign', hint: 'ADRs, repo-dashboard and news-aggregator' },
]

/** The board of open decisions: built from the inbox, grouped per topic or repo. */
export const DECISIONS_BOARD: BoardDef = { id: 'decisions', title: 'Decisions for you', hint: 'Your open decisions and questions, oldest first, with what they block' }

/** The list of open items and PRs that belong to no board or topic yet, with a way to attach each. */
export const UNTIED_BOARD: BoardDef = { id: 'untied', title: 'Not tied to any work', hint: 'Open items and PRs that no board or topic claims yet' }

const BACKLOG = 'https://github.com/ricardoprins-paqt/pds-backlog/blob/main'
const doc = (label: string, path: string) => ({ label, url: `${BACKLOG}/${path}` })

/**
 * What the boards start with, until the data file has its own list. Found in the plans and reports of pds-backlog, the focus cards
 * and the PRs we know; the list is edited from the page and kept up to date by the assistant.
 */
export const DEFAULT_GROUPS: WorkGroupDef[] = [
  { id: 'pkmapp', boards: ['maintenance'], title: 'pkmapp', repos: ['paqtcom/pkmapp'] },
  { id: 'cibapp', boards: ['maintenance'], title: 'cibapp', repos: ['paqtcom/cibapp'] },
  { id: 'proapp', boards: ['maintenance'], title: 'proapp', repos: ['paqtcom/proapp'], docs: [doc('proapp update plan', 'plans/proapp-update')] },
  { id: 'fscapp', boards: ['maintenance'], title: 'fscapp', repos: ['paqtcom/fscapp'] },
  { id: 'temp-maintenance-crew', boards: ['maintenance'], title: 'temp-maintenance-crew', hint: 'The skills of the maintenance crew', repos: ['paqtcom/temp-maintenance-crew'] },

  {
    id: 'code-quality', boards: ['vue-research'], title: 'Code quality for Vue/Nuxt', hint: 'Research ways to improve Vue/Nuxt code (C-11)', cards: [11], prs: ['paqtdesign/skills#3', 'paqtdesign/skills#4'],
    docs: [doc('Plan', 'plans/ai-code-quality-poc/plan.md'), doc('Report', 'plans/ai-code-quality-poc/report.md'), doc('Decisions', 'plans/ai-code-quality-poc/decisions.md')],
  },
  { id: 'vue-design-patterns', boards: ['vue-research'], title: 'vue-design-patterns', hint: 'The Vue design patterns repo', repos: ['ricardoprins-paqt/vue-design-patterns'], docs: [doc('Review', 'plans/vue-design-patterns-review.md')] },

  { id: 'lab-paqt-ds', boards: ['lab'], title: 'paqt-ds lab', repos: ['paqtdesign/paqt-ds'], label: 'lab' },
  { id: 'lab-blocks', boards: ['lab'], title: 'paqt-ds-blocks lab', repos: ['paqtdesign/paqt-ds-blocks'], label: 'lab' },
  { id: 'lab-docs', boards: ['lab'], title: 'paqt-ds-docs lab', repos: ['paqtdesign/paqt-ds-docs'], label: 'lab' },
  { id: 'lab-token-forge', boards: ['lab'], title: 'token-forge lab', repos: ['paqtdesign/token-forge'], label: 'lab' },

  { id: 'charts', boards: ['pds-research'], title: 'Charts', hint: 'TanStack Charts and Apache ECharts', prs: ['paqtdesign/paqt-ds#170'] },
  {
    id: 'ai-components', boards: ['pds-research'], title: 'AI components', hint: 'paqt-ai: chat and assistant blocks',
    prs: ['paqtdesign/paqt-ds-blocks#46', 'paqtdesign/paqt-ds#201', 'paqtdesign/paqt-ds#203', 'paqtdesign/paqt-ds#290'],
    docs: [doc('paqt-ai plan', 'plans/paqt-ai'), doc('Vue patterns for AI', 'plans/vue-patterns-for-ai.md')],
  },
  {
    id: 'table', boards: ['pds-research'], title: 'Table', hint: 'pds-table and the table landscape', prs: ['paqtdesign/paqt-ds#182', 'paqtdesign/paqt-ds#308', 'paqtdesign/paqt-ds#324', 'paqtdesign/paqt-ds-blocks#48'],
    docs: [doc('Table landscape', 'reports/table-landscape.md'), doc('pds-table plan', 'plans/pds-table')],
  },
  { id: 'openapi', boards: ['pds-research'], title: 'OpenAPI / nuxt-api', hint: 'API changes end to end', prs: ['paqtdesign/skills#4'], repos: ['ricardoprins-paqt/openapi-nuxt-poc'], docs: [doc('OpenAPI Nuxt POC', 'plans/openapi-nuxt-poc.md')] },
  {
    id: 'agent-bridge', boards: ['pds-research', 'agent-bridge'], title: 'Agent bridge', hint: 'A stable contract so agents can operate PDS pages',
    prs: ['paqtdesign/paqt-ds#298', 'paqtdesign/paqt-ds#299', 'paqtdesign/paqt-ds#312', 'paqtdesign/paqt-ds#282', 'paqtdesign/paqt-ds#284', 'paqtdesign/paqt-ds#288', 'paqtdesign/paqt-ds-demo-healthcare#31'],
    docs: [doc('Brief', 'plans/agent-bridge/brief.md'), doc('Healthcare brief', 'plans/agent-bridge/brief-healthcare.md')],
  },
  {
    id: 'vue-native', boards: ['pds-research', 'vue-native'], title: 'Vue-native / UI SDK', hint: 'One core with framework-free building blocks',
    prs: ['paqtdesign/paqt-ds#325', 'paqtdesign/paqt-ds#281', 'paqtdesign/paqt-ds#283', 'paqtdesign/paqt-ds#285', 'paqtdesign/paqt-ds#291', 'paqtdesign/paqt-ds#293'],
    docs: [doc('UI SDK comparison', 'plans/agent-bridge/ui-sdk-comparison.md'), doc('UI SDK lessons', 'reports/ui-sdk-lessons.md')],
  },
  { id: 'ui-skills', boards: ['pds-research'], title: 'UI skills', hint: 'UI design skills compared and applied', prs: ['paqtdesign/token-forge#31'] },
  {
    id: 'themes', boards: ['pds-research'], title: 'Themes', hint: 'The themes package and Token Forge',
    prs: ['paqtdesign/token-forge#50', 'paqtdesign/token-forge#25', 'paqtdesign/token-forge#26', 'paqtdesign/paqt-ds-blocks#68', 'paqtdesign/paqt-ds-blocks#64'],
    docs: [doc('Central themes plan', 'plans/central-themes/plan.md'), doc('One way to theme', 'plans/central-themes/one-way-to-theme.md')],
  },

  { id: 'adrs', boards: ['outside'], title: 'ADRs', hint: 'Architecture decision records', repos: ['paqtcom/architecture'] },
  { id: 'repo-dashboard', boards: ['outside'], title: 'repo-dashboard', repos: ['ricardoprins-paqt/repo-dashboard'] },
  { id: 'news-aggregator', boards: ['outside'], title: 'news-aggregator', repos: ['ricardoprins-paqt/news-aggregator'] },
]

const KEY = /^[\w.-]+\/[\w.-]+#\d+$/
const REPO = /^[\w.-]+\/[\w.-]+$/
const ID = /^[\w-]{1,60}$/

/** The groups from the data file: anything that is not well formed is an error the page shows, so a typo never goes unnoticed. */
export function cleanGroups(value: unknown): WorkGroupDef[] {
  if (!Array.isArray(value)) throw new Error('groups must be a list')
  const strings = (v: unknown, what: string, ok: (s: string) => boolean): string[] => {
    if (v === undefined) return []
    if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || !ok(x))) throw new Error(`${what} must be a list of valid values`)
    return v as string[]
  }
  const seen = new Set<string>()
  return value.map((raw, i) => {
    const g = raw as Partial<WorkGroupDef>
    if (!g || typeof g.id !== 'string' || !ID.test(g.id)) throw new Error(`Group ${i + 1}: the id must be letters, digits and dashes`)
    if (seen.has(g.id)) throw new Error(`Group "${g.id}" is listed twice`)
    seen.add(g.id)
    if (typeof g.title !== 'string' || !g.title.trim()) throw new Error(`Group "${g.id}": a title is needed`)
    const boards = strings(g.boards, `${g.id}: boards`, s => ID.test(s))
    if (!boards.length) throw new Error(`Group "${g.id}": name at least one board`)
    const numbers = (v: unknown, what: string): number[] => {
      if (v === undefined) return []
      if (!Array.isArray(v) || v.some(x => !Number.isInteger(x) || x < 1)) throw new Error(`${g.id}: ${what} must be a list of numbers`)
      return v as number[]
    }
    const docs = g.docs === undefined ? [] : g.docs
    if (!Array.isArray(docs) || docs.some(d => typeof d?.label !== 'string' || !/^https:\/\//.test(String(d?.url)))) throw new Error(`${g.id}: docs need a label and an https link`)
    return {
      id: g.id,
      boards,
      title: g.title.trim().slice(0, 120),
      ...(g.hint ? { hint: String(g.hint).slice(0, 200) } : {}),
      repos: strings(g.repos, `${g.id}: repos`, s => REPO.test(s)),
      ...(g.label ? { label: String(g.label) } : {}),
      prs: strings(g.prs, `${g.id}: prs`, s => KEY.test(s)),
      cards: numbers(g.cards, 'cards'),
      items: numbers(g.items, 'items'),
      docs,
    }
  })
}
