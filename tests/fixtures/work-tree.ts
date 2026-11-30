import type { WorkNode, WorkTreeResponse } from '../../shared/types/work-tree'

const node = (partial: Partial<WorkNode> & Pick<WorkNode, 'id' | 'kind' | 'title'>): WorkNode => ({
  subtitle: null, session: null, since: '2026-11-29T08:00:00Z', waitsForYou: false, critical: false, muted: false, external: false, count: 1, status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...partial,
})

/** A card with a task that waits for a decision, whose PR is stacked on another PR, and a review that waits for Ricardo. */
export const workTreeFixture: WorkTreeResponse = {
  available: true,
  scope: 'active',
  hiddenWaiting: 0,
  followedRepos: ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture'],
  hidden: [],
  generatedAt: '2026-11-30T09:00:00Z',
  nodes: [
    node({ id: 'card:1', kind: 'card', title: 'Ship the widgets', status: 'focused', tasks: 1, waiting: 2, links: [{ label: 'On the focus page', url: null, route: '/focus' }, { label: 'Plan', url: 'https://example.com/plan', route: null }] }),
    node({ id: 'item:10', kind: 'decision', title: 'Which widget size?', subtitle: 'I-10 · session 4', waitsForYou: true, route: '/inbox#I-10', links: [{ label: 'I-10', url: null, route: '/inbox#I-10' }, { label: 'T-1', url: null, route: '/inbox#task-1' }] }),
    node({ id: 'task:1', kind: 'task', title: 'Build the widgets', subtitle: 'Session 4 · working', session: 4, route: '/inbox#task-1' }),
    node({ id: 'pr:acme/app#1', kind: 'pr', hideStamp: 'OPEN|false|false|', title: 'Base widgets', subtitle: 'app #1 · colleague', external: true, url: 'https://github.com/acme/app/pull/1' }),
    node({ id: 'pr:acme/app#2', kind: 'pr', title: 'Widget sizes on the base', subtitle: 'app #2 · ricardo', url: 'https://github.com/acme/app/pull/2', links: [{ label: 'app #2', url: 'https://github.com/acme/app/pull/2', route: null }, { label: 'T-1', url: null, route: '/inbox#task-1' }] }),
    node({ id: 'item:11', kind: 'review', title: 'Review the base widgets', subtitle: 'I-11 · session 4', waitsForYou: true, critical: true, route: '/inbox#I-11' }),
  ],
  edges: [
    { id: 'card:1->item:10', source: 'card:1', target: 'item:10', kind: 'structure' },
    { id: 'item:10->task:1', source: 'item:10', target: 'task:1', kind: 'waits' },
    { id: 'task:1->pr:acme/app#2', source: 'task:1', target: 'pr:acme/app#2', kind: 'structure' },
    { id: 'pr:acme/app#1->pr:acme/app#2', source: 'pr:acme/app#1', target: 'pr:acme/app#2', kind: 'stacked' },
    { id: 'task:1->item:11', source: 'task:1', target: 'item:11', kind: 'structure' },
    { id: 'item:11->pr:acme/app#1', source: 'item:11', target: 'pr:acme/app#1', kind: 'waits' },
  ],
}
