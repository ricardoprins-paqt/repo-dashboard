import type { WorkNode, WorkTreeResponse } from '../../shared/types/work-tree'

const node = (partial: Partial<WorkNode> & Pick<WorkNode, 'id' | 'kind' | 'title'>): WorkNode => ({
  board: null, attach: null, merge: null, done: null, draft: null, review: null, subtitle: null, session: null, since: '2026-11-29T08:00:00Z', waitsForYou: false, critical: false, muted: false, external: false, items: [], sessions: [], status: null, tasks: 0, prs: 0, waiting: 0, folded: 0, unfolded: false, hideStamp: '', links: [], url: null, route: null, ...partial,
})

/**
 * A card with two repos: in "app" a PR of a colleague (with a critical review that waits for Ricardo) and our PR stacked on it (with a
 * decision and a session working on it); in "api" a PR that the app PR waits for.
 */
export const workTreeFixture: WorkTreeResponse = {
  available: true,
  scope: 'active',
  hiddenWaiting: 0,
  followedRepos: ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture'],
  hidden: [],
  boards: [],
  generatedAt: '2026-11-30T09:00:00Z',
  nodes: [
    node({ id: 'card:1', kind: 'card', title: 'Ship the widgets', status: 'focused', tasks: 1, prs: 3, waiting: 2, links: [{ label: 'On the focus page', url: null, route: '/focus' }, { label: 'Plan', url: 'https://example.com/plan', route: null }] }),
    node({ id: 'repo:card:1:acme/app', kind: 'repo', title: 'app', subtitle: 'acme', status: 'repo', hideStamp: 'group', prs: 2, waiting: 2, url: 'https://github.com/acme/app/pulls' }),
    node({
      id: 'pr:acme/app#1', kind: 'pr', hideStamp: 'OPEN|false|false|', title: 'Base widgets', subtitle: 'app #1 · colleague', external: true, waitsForYou: true, critical: true, url: 'https://github.com/acme/app/pull/1',
      links: [{ label: 'app #1', url: 'https://github.com/acme/app/pull/1', route: null }],
      items: [{ id: 11, kind: 'review', title: 'Review the base widgets', critical: true, created: '2026-11-29T08:00:00Z', waits: true, body: '', options: [], done: null, route: '/inbox#I-11' }],
    }),
    node({
      id: 'pr:acme/app#2', kind: 'pr', title: 'Widget sizes on the base', subtitle: 'app #2 · ricardo', waitsForYou: true, url: 'https://github.com/acme/app/pull/2',
      links: [{ label: 'app #2', url: 'https://github.com/acme/app/pull/2', route: null }],
      items: [{ id: 10, kind: 'decision', title: 'Which widget size?', critical: false, created: '2026-11-29T08:00:00Z', waits: true, body: '', options: [], done: null, route: '/inbox#I-10' }],
      sessions: [{ id: 1, session: 4, status: 'working', title: 'Build the widgets', route: '/inbox#task-1' }],
    }),
    node({ id: 'repo:card:1:acme/api', kind: 'repo', title: 'api', subtitle: 'acme', status: 'repo', hideStamp: 'group', prs: 1, url: 'https://github.com/acme/api/pulls' }),
    node({ id: 'pr:acme/api#3', kind: 'pr', title: 'Widget endpoint', subtitle: 'api #3 · ricardo', url: 'https://github.com/acme/api/pull/3', links: [{ label: 'api #3', url: 'https://github.com/acme/api/pull/3', route: null }] }),
  ],
  edges: [
    { id: 'card:1->repo:card:1:acme/app', source: 'card:1', target: 'repo:card:1:acme/app', kind: 'structure' },
    { id: 'repo:card:1:acme/app->pr:acme/app#1', source: 'repo:card:1:acme/app', target: 'pr:acme/app#1', kind: 'structure' },
    { id: 'pr:acme/app#1->pr:acme/app#2', source: 'pr:acme/app#1', target: 'pr:acme/app#2', kind: 'stacked' },
    { id: 'card:1->repo:card:1:acme/api', source: 'card:1', target: 'repo:card:1:acme/api', kind: 'structure' },
    { id: 'repo:card:1:acme/api->pr:acme/api#3', source: 'repo:card:1:acme/api', target: 'pr:acme/api#3', kind: 'structure' },
    { id: 'pr:acme/app#2->pr:acme/api#3', source: 'pr:acme/app#2', target: 'pr:acme/api#3', kind: 'waits' },
  ],
}

/** One node of the fixture by id. */
export const fixtureNode = (id: string): WorkNode => workTreeFixture.nodes.find(n => n.id === id)!
