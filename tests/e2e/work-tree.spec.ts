import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fixtureNode, workTreeFixture } from '../fixtures/work-tree'

/** Opens the menu of the header (the actions and settings of the page) and picks an entry. */
async function openMenu(page: Page, name: RegExp) {
  await page.getByRole('button', { name: 'Actions and settings' }).click()
  await page.getByRole('menuitem', { name }).click()
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/work-tree**', route => route.fulfill({ json: workTreeFixture }))
})

test('shows the tree: repos under the card, PRs in order, what waits for Ricardo stands out', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()

  await expect(page.getByTestId('work-tree-summary')).toContainText('6 nodes in this view')
  await expect(page.getByTestId('work-tree-summary')).toContainText('2 wait for you')
  await expect(page.getByTestId('work-node-card:1')).toContainText('Focused')
  await expect(page.getByTestId('work-node-card:1')).toContainText('1 task · 3 PRs · 2 wait for you')
  await expect(page.getByTestId('work-node-repo:card:1:acme/app')).toContainText('2 PRs · 2 wait for you')
  await expect(page.getByRole('link', { name: 'Work tree' }).first()).toBeVisible()

  // Items are rows on the PR they are about, tasks are lines on it; neither is a node.
  const stacked = page.getByTestId('work-node-pr:acme/app#2')
  await expect(stacked).toContainText('Decision')
  await expect(stacked).toContainText('Which widget size?')
  await expect(stacked).toContainText('Waits for you')
  await expect(stacked).toContainText('Session 4 · working')
  await expect(page.getByTestId('work-node-pr:acme/app#1')).toContainText('Review the base widgets')
  await expect(page.getByTestId('work-node-pr:acme/api#3')).not.toContainText('Waits for you')

  // The edges: card to repo to PR, the stacked PR under the PR it builds on, and the wait for a PR in another repo.
  await expect(page.locator('[data-id="card:1->repo:card:1:acme/app"]')).toHaveCount(1)
  await expect(page.locator('[data-id="repo:card:1:acme/app->pr:acme/app#1"]')).toHaveCount(1)
  await expect(page.locator('[data-id="pr:acme/app#1->pr:acme/app#2"]')).toHaveCount(1)
  await expect(page.locator('[data-id="pr:acme/app#2->pr:acme/api#3"]')).toHaveCount(1)

  expect(errors).toEqual([])
  await page.screenshot({ path: test.info().outputPath('work-tree.png') })
})

test('opens a PR on GitHub and an item on the inbox', async ({ page }) => {
  await page.goto('/work-tree')
  // Nodes out of view are not drawn: show everything first (a small screen starts on the first card).
  await page.locator('.vue-flow__controls-fitview').click()
  // The title is the first link of a node.
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByRole('link').first()).toHaveAttribute('href', 'https://github.com/acme/app/pull/2')
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByRole('link').first()).toHaveAttribute('target', '_blank')
  // An item is a compact row; a click opens it in the slideover, which links to the inbox.
  await page.getByTestId('work-node-pr:acme/app#2').getByRole('button', { name: /Which widget size/ }).dispatchEvent('click')
  await expect(page.getByTestId('work-item-detail').getByRole('link', { name: 'Open I-10' })).toHaveAttribute('href', '/inbox#I-10')
})

test('keeps the zoom and position when the data changes', async ({ page }) => {
  await page.goto('/work-tree')
  await expect(page.locator('.vue-flow__node').first()).toBeVisible()
  const pane = page.locator('.vue-flow__transformationpane')
  await page.locator('.vue-flow__controls-zoomin').click()
  await page.locator('.vue-flow__controls-zoomin').click()
  await page.waitForTimeout(400)
  const before = await pane.getAttribute('style')
  // The next answer has one more PR.
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [...workTreeFixture.nodes, { ...fixtureNode('pr:acme/api#3'), id: 'pr:acme/api#4', title: 'A new PR' }],
      edges: [...workTreeFixture.edges, { id: 'repo:card:1:acme/api->pr:acme/api#4', source: 'repo:card:1:acme/api', target: 'pr:acme/api#4', kind: 'structure' }],
    },
  }))
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByTestId('work-tree-summary')).toContainText('7 nodes in this view')
  await page.waitForTimeout(500)
  expect(await pane.getAttribute('style')).toBe(before)
})

test('shows an error when the status service does not answer', async ({ page }) => {
  await page.route('**/api/work-tree**', route => route.fulfill({ json: { available: false, error: 'The status service does not answer (x)', nodes: [], edges: [], scope: 'active', hiddenWaiting: 0, followedRepos: [], hidden: [], generatedAt: '2026-11-30T09:00:00Z' } }))
  await page.goto('/work-tree')
  await expect(page.getByText('The status service does not answer').first()).toBeVisible()
})

test('has a view per card, remembers the choice and shows only that card\'s tree', async ({ page }) => {
  const second = [
    { ...fixtureNode('card:1'), id: 'card:2', title: 'Another card', status: 'parked', muted: true, tasks: 0, prs: 0, waiting: 0 },
    { ...fixtureNode('repo:card:1:acme/api'), id: 'repo:card:2:acme/other', title: 'other', prs: 0 },
  ]
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [...workTreeFixture.nodes, ...second],
      edges: [...workTreeFixture.edges, { id: 'card:2->repo:card:2:acme/other', source: 'card:2', target: 'repo:card:2:acme/other', kind: 'structure' }],
    },
  }))
  await page.goto('/work-tree')
  const views = page.getByTestId('work-tree-views')
  const buttons = views.locator('button')
  await expect(buttons).toHaveCount(3)
  await expect(buttons.nth(0)).toContainText('Ship the widgets')
  await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('work-tree-summary')).toContainText('6 nodes in this view')

  await buttons.filter({ hasText: 'Another card' }).click()
  await expect(page.getByTestId('work-tree-summary')).toContainText('2 nodes in this view')
  await expect(page.getByTestId('work-node-repo:card:2:acme/other')).toBeVisible()
  await expect(page.getByTestId('work-node-pr:acme/app#2')).toHaveCount(0)

  await page.reload()
  await expect(buttons.filter({ hasText: 'Another card' })).toHaveAttribute('aria-pressed', 'true')
  await buttons.filter({ hasText: 'All' }).click()
  await expect(page.getByTestId('work-tree-summary')).toContainText('8 nodes in this view')
})

test('every node links to what it refers to', async ({ page }) => {
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const links = (id: string) => page.getByTestId(`work-node-${id}`).getByRole('group', { name: 'Links' }).getByRole('link')
  await expect(links('card:1')).toHaveText(['On the focus page', 'Plan ↗'])
  await expect(links('card:1').nth(1)).toHaveAttribute('href', 'https://example.com/plan')
  await expect(links('pr:acme/app#2')).toHaveText(['app #2 ↗'])
  await expect(links('pr:acme/app#2').first()).toHaveAttribute('target', '_blank')
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByRole('link', { name: /Session 4/ })).toHaveAttribute('href', '/inbox#task-1')
})

test('puts many leaves of one parent in a grid, folded to two rows until unfolded', async ({ page }) => {
  const prs = Array.from({ length: 12 }, (_, i) => ({
    ...fixtureNode('pr:acme/api#3'), id: `pr:acme/app#${100 + i}`, title: `Leaf PR ${i}`, subtitle: `app #${100 + i}`, url: `https://github.com/acme/app/pull/${100 + i}`, links: [],
  }))
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [...workTreeFixture.nodes, ...prs],
      edges: [...workTreeFixture.edges, ...prs.map(p => ({ id: `repo:card:1:acme/app->${p.id}`, source: 'repo:card:1:acme/app', target: p.id, kind: 'structure' }))],
    },
  }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const leaves = page.locator('[data-testid^="work-node-pr:acme/app#10"], [data-testid^="work-node-pr:acme/app#11"]')
  const box = page.getByTestId('work-node-group:repo:card:1:acme/app')
  await expect(box).toContainText('12 pull requests')
  // Two rows of four are shown, the rest is folded away.
  await expect(leaves).toHaveCount(8)
  await box.getByRole('button', { name: 'Show 4 more' }).click()
  await expect(leaves).toHaveCount(12)
  await box.getByRole('button', { name: 'Show fewer' }).click()
  await expect(leaves).toHaveCount(8)
})

test('the links in a node can be clicked, an inbox item opens in place and is answered as on the inbox', async ({ page }) => {
  const posts: Array<Record<string, unknown>> = []
  const item = { id: 11, task_id: 1, kind: 'review', severity: 'critical', title: 'Review the base widgets', body: 'Please check the sizes', options: ['Approve', 'Reject'], anchors: [], status: 'open', answer: null, answered_at: null, backlog: false, delivered_at: null, delivered_to: null, snooze_until: null, note: null, source: 'cli', needs_you: true, created: '2026-11-29T08:00:00Z', updated: '2026-11-29T08:00:00Z' }
  await page.route('**/api/inbox', async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({
      json: {
        available: true,
        tasks: [{ id: 1, title: 'Build the widgets', asked: '', status: 'waiting', session: 4, conversation: null, repo: null, branch: null, pr_url: null, links: [], handoff: '', next: '', short: '', source: 'hook', needs_you: 1, created: '2026-11-19T08:00:00Z', updated: '2026-11-20T08:00:00Z', summarized_at: null, closed_note: null, attachments: [], items: [item] }],
        sessions: [], pins: [], reserved: [], cards: [], generatedAt: '2026-11-30T09:00:00Z',
      },
    })
  })
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  await page.getByTestId('work-node-pr:acme/app#1').getByRole('button', { name: /Review the base widgets/ }).dispatchEvent('click')
  await page.getByTestId('work-item-detail').getByRole('link', { name: 'Open I-11' }).click()
  // No navigation: the inbox slideover of the inbox page opens on the tree.
  await expect(page).toHaveURL(/\/work-tree$/)
  const detail = page.getByTestId('inbox-detail')
  await expect(detail.getByText('Please check the sizes')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('inbox-item-on-work-tree.png') })
  await detail.getByRole('button', { name: 'Approve' }).click()
  await expect.poll(() => posts[0]).toMatchObject({ action: 'answer', id: 11, answer: 'Approve' })
})

test('folds a parent with many branches to twelve, until unfolded', async ({ page }) => {
  const repos = Array.from({ length: 15 }, (_, i) => ({ ...fixtureNode('repo:card:1:acme/api'), id: `repo:card:1:acme/r${100 + i}`, title: `Repo ${i}`, since: `2026-11-${String(10 + i).padStart(2, '0')}T00:00:00Z` }))
  const children = repos.map((r, i) => ({ ...fixtureNode('pr:acme/api#3'), id: `pr:acme/r${100 + i}#1`, title: `PR of repo ${i}`, url: `https://github.com/acme/r${100 + i}/pull/1`, links: [] }))
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [fixtureNode('card:1'), ...repos, ...children],
      edges: [...repos.map(r => ({ id: `card:1->${r.id}`, source: 'card:1', target: r.id, kind: 'structure' })), ...repos.map((r, i) => ({ id: `${r.id}->${children[i]!.id}`, source: r.id, target: children[i]!.id, kind: 'structure' }))],
    },
  }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const card = page.getByTestId('work-node-card:1')
  const drawn = page.locator('[data-testid^="work-node-repo:card:1:acme/r1"]')
  await expect(drawn).toHaveCount(12)
  await card.getByRole('button', { name: 'Show 3 more branches' }).click()
  await page.locator('.vue-flow__controls-fitview').click()
  await expect(drawn).toHaveCount(15)
  await card.getByRole('button', { name: 'Show fewer branches' }).click()
  await expect(drawn).toHaveCount(12)
})

test('shows the count on the Reviews button, and no hint about the reviews in the other views', async ({ page }) => {
  const reviews = { ...fixtureNode('card:1'), id: 'reviews', title: 'Reviews for you', status: 'reviews', tasks: 0, prs: 2, waiting: 2, muted: false }
  const colleaguePr = (n: number) => ({ ...fixtureNode('pr:acme/api#3'), id: `pr:acme/app#${300 + n}`, title: `Colleague PR ${n}`, waitsForYou: true, external: true, url: `https://github.com/acme/app/pull/${300 + n}`, links: [] })
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [...workTreeFixture.nodes, reviews, colleaguePr(1), colleaguePr(2)],
      edges: [...workTreeFixture.edges, { id: 'reviews->a', source: 'reviews', target: 'pr:acme/app#301', kind: 'structure' }, { id: 'reviews->b', source: 'reviews', target: 'pr:acme/app#302', kind: 'structure' }],
    },
  }))
  await page.goto('/work-tree')
  const buttons = page.getByTestId('work-tree-views').locator('button')
  await expect(buttons.filter({ hasText: 'Reviews for you' })).toContainText('2 to review')
  await expect(page.getByTestId('work-tree-reviews-hint')).toHaveCount(0)
  await buttons.filter({ hasText: 'Reviews for you' }).click()
  await expect(page.getByTestId('work-node-pr:acme/app#301')).toBeVisible()
})

test('"Not for me" hides a PR on the server, and the Hidden view shows it again on request', async ({ page }) => {
  const posts: Array<{ url: string, body: Record<string, unknown> }> = []
  let hidden = false
  await page.route('**/api/work-tree**', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      posts.push({ url: new URL(request.url()).pathname, body: request.postDataJSON() as Record<string, unknown> })
      hidden = new URL(request.url()).pathname.endsWith('/hide')
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({
      json: hidden
        ? {
            ...workTreeFixture,
            nodes: workTreeFixture.nodes.filter(n => n.id !== 'pr:acme/app#1'),
            edges: workTreeFixture.edges.filter(e => e.source !== 'pr:acme/app#1' && e.target !== 'pr:acme/app#1'),
            hidden: [{ id: 'pr:acme/app#1', kind: 'pr', title: 'Base widgets', url: 'https://github.com/acme/app/pull/1', route: null, hiddenAt: '2026-11-30T10:00:00Z' }],
          }
        : workTreeFixture,
    })
  })
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  await page.getByTestId('work-node-pr:acme/app#1').getByRole('button', { name: 'Not for me' }).click()
  await expect(page.getByTestId('work-node-pr:acme/app#1')).toHaveCount(0)
  expect(posts[0]).toMatchObject({ url: '/api/work-tree/hide', body: { id: 'pr:acme/app#1', stamp: 'OPEN|false|false|', kind: 'pr', title: 'Base widgets' } })

  await openMenu(page, /Hidden \(1\)/)
  const list = page.getByTestId('work-tree-hidden')
  await expect(list).toContainText('Base widgets')
  await list.getByRole('button', { name: 'Show again' }).click()
  await expect.poll(() => posts.at(-1)?.url).toBe('/api/work-tree/unhide')
  expect(posts.at(-1)?.body).toEqual({ id: 'pr:acme/app#1' })
})

test('the followed repos can be listed, added to and removed from', async ({ page }) => {
  const posts: Array<Record<string, unknown>> = []
  await page.route('**/api/work-tree**', async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ json: { followedRepos: [] } })
    }
    return route.fulfill({ json: workTreeFixture })
  })
  await page.goto('/work-tree')
  await openMenu(page, /Followed repos \(2\)/)
  const panel = page.getByTestId('work-tree-settings')
  await expect(panel).toContainText('paqtcom/temp-maintenance-crew')
  await expect(panel).toContainText('paqtcom/architecture')
  await panel.getByRole('button', { name: 'Stop following paqtcom/architecture' }).click()
  await expect.poll(() => posts.at(-1)).toEqual({ followedRepos: ['paqtcom/temp-maintenance-crew'] })
  await panel.getByLabel('Add a repo').fill('paqtcom/fscapp')
  await panel.locator('pds-button', { hasText: 'Add' }).click()
  await expect.poll(() => posts.at(-1)).toEqual({ followedRepos: ['paqtcom/temp-maintenance-crew', 'paqtcom/architecture', 'paqtcom/fscapp'] })
})

test('fills the window: no page scroll, a toolbar of one line, the canvas takes the rest', async ({ page }) => {
  await page.goto('/work-tree')
  await expect(page.locator('.vue-flow__node').first()).toBeVisible()
  const layout = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    scrollH: document.documentElement.scrollHeight,
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    toolbar: document.querySelector('[data-testid="work-tree-toolbar"]')!.getBoundingClientRect().height,
    canvas: document.querySelector('[data-testid="work-tree"]')!.getBoundingClientRect(),
  }))
  expect(layout.scrollW).toBeLessThanOrEqual(layout.innerW)
  expect(layout.scrollH).toBeLessThanOrEqual(layout.innerH)
  expect(layout.toolbar).toBeLessThan(60)
  expect(layout.canvas.bottom).toBeLessThanOrEqual(layout.innerH + 1)
  expect(layout.canvas.height).toBeGreaterThan(layout.innerH * 0.4)
})

test('shows the boards, draft and ready PRs apart, and edits the topics and projects', async ({ page }) => {
  const pr = (n: number, draft: boolean) => ({ ...fixtureNode('pr:acme/api#3'), id: `pr:acme/api#${n}@mine-pds`, board: 'mine-pds', title: `${draft ? 'Draft' : 'Ready'} PR ${n}`, draft, url: `https://github.com/acme/api/pull/${n}`, links: [] })
  const repo = { ...fixtureNode('repo:card:1:acme/api'), id: 'repo:mine-pds:acme/api', board: 'mine-pds' }
  const web = { ...fixtureNode('repo:card:1:acme/api'), id: 'repo:mine-pds:acme/web', board: 'mine-pds', title: 'web' }
  const webPr = { ...pr(9, false), id: 'pr:acme/web#9@mine-pds', title: 'Web PR' }
  const posts: Array<Record<string, unknown>> = []
  await page.route('**/api/work-tree**', async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ json: { groups: [] } })
    }
    return route.fulfill({
      json: {
        ...workTreeFixture,
        boards: [{ id: 'mine-pds', title: 'My paqtdesign PRs', hint: '', prs: 3, waiting: 0 }, { id: 'others-pds', title: 'Others\' paqtdesign PRs', hint: '', prs: 0, waiting: 0 }],
        groups: [{ id: 'g', boards: ['lab'], title: 'G' }],
        nodes: [repo, web, pr(7, false), pr(8, true), webPr],
        edges: [{ id: 'a', source: repo.id, target: 'pr:acme/api#7@mine-pds', kind: 'structure' }, { id: 'b', source: repo.id, target: 'pr:acme/api#8@mine-pds', kind: 'structure' }, { id: 'c', source: web.id, target: webPr.id, kind: 'structure' }],
      },
    })
  })
  // The first board is open, with its roots (a node per repo) below it.
  await page.addInitScript(() => localStorage.setItem('repo-dashboard:work-tree-expanded', JSON.stringify(['board:mine-pds'])))
  await page.goto('/work-tree')
  const tree = page.getByTestId('work-tree-boards')
  await expect(tree).toContainText('My paqtdesign PRs')
  await expect(tree).toContainText('Others')
  await expect(tree.getByRole('treeitem', { name: /^api\b/ })).toBeVisible()
  await expect(tree.getByRole('treeitem', { name: /^web\b/ })).toBeVisible()
  await expect(page.getByTestId('work-tree-crumbs')).toHaveText('My paqtdesign PRs')
  await page.locator('.vue-flow__controls-fitview').click()
  await expect(page.getByTestId('work-node-pr:acme/api#7@mine-pds')).toContainText('Ready')
  await expect(page.getByTestId('work-node-pr:acme/api#8@mine-pds')).toContainText('Draft')
  await expect(page.getByTestId('work-node-pr:acme/api#8@mine-pds')).toHaveClass(/work-node--draft/)
  await expect(page.getByTestId('work-node-pr:acme/api#7@mine-pds')).not.toHaveClass(/work-node--draft/)

  // A root shows only its own part of the board, the trail says which, and the choice is remembered.
  await tree.getByRole('treeitem', { name: /^web\b/ }).click()
  await expect(page.getByTestId('work-tree-crumbs')).toContainText('My paqtdesign PRs')
  await expect(page.getByTestId('work-tree-crumbs')).toContainText('web')
  await expect(page.getByTestId('work-node-pr:acme/web#9@mine-pds')).toBeVisible()
  await expect(page.getByTestId('work-node-pr:acme/api#7@mine-pds')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('work-tree-crumbs')).toContainText('web')
  await page.getByTestId('work-tree-crumbs').getByRole('button', { name: 'My paqtdesign PRs' }).click()
  await expect(page.getByTestId('work-tree-crumbs')).toHaveText('My paqtdesign PRs')

  await openMenu(page, /Topics and projects/)
  const panel = page.getByTestId('work-tree-groups')
  await expect(panel.getByRole('textbox')).toHaveValue(/"id": "g"/)
  await panel.getByRole('textbox').fill('not json')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect(panel.getByRole('alert')).toContainText('Not valid JSON')
  await panel.getByRole('textbox').fill('[]')
  await panel.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => posts.at(-1)).toEqual({ groups: [] })
})

test('answers an item on its node and attaches an untied one to a topic', async ({ page }) => {
  const posts: Array<{ url: string, body: Record<string, unknown> }> = []
  const lead = { ...fixtureNode('repo:card:1:acme/app'), id: 'group:decisions:t', board: 'decisions', kind: 'group' as const, title: 'A topic' }
  const decision = {
    ...fixtureNode('pr:acme/api#3'), id: 'item:5@decisions', board: 'decisions', kind: 'item' as const, title: 'Which size?', waitsForYou: true, attach: 'I-5', draft: null, links: [],
    items: [{ id: 5, kind: 'decision' as const, title: 'Which size?', critical: false, created: '2026-11-30T08:00:00Z', waits: true, body: 'Small or large.', options: ['Small', 'Large'], done: null, route: '/inbox#I-5' }],
  }
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      boards: [{ id: 'decisions', title: 'Decisions for you', hint: '', prs: 1, waiting: 1 }],
      groups: [{ id: 'topic-a', boards: ['x'], title: 'Topic A' }],
      nodes: [lead, decision],
      edges: [{ id: 'e', source: lead.id, target: decision.id, kind: 'structure' }],
    },
  }))
  await page.route('**/api/inbox', (route) => {
    posts.push({ url: '/api/inbox', body: route.request().postDataJSON() as Record<string, unknown> })
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/work-tree/groups', (route) => {
    posts.push({ url: '/api/work-tree/groups', body: route.request().postDataJSON() as Record<string, unknown> })
    return route.fulfill({ json: { groups: [] } })
  })
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const node = page.getByTestId('work-node-item:5@decisions')
  await expect(node).toContainText('Decision')
  // The title opens the answer in the slideover.
  await node.getByRole('button', { name: 'Which size?' }).dispatchEvent('click')
  const detail = page.getByTestId('work-item-detail')
  await expect(detail).toContainText('Small or large.')
  await detail.getByRole('button', { name: 'Large' }).click()
  await expect.poll(() => posts[0]).toEqual({ url: '/api/inbox', body: { action: 'answer', id: 5, answer: 'Large' } })
  await detail.getByLabel('Your answer to: Which size?').fill('Medium')
  await detail.getByRole('button', { name: 'Send' }).click()
  await expect.poll(() => posts[1]?.body).toEqual({ action: 'answer', id: 5, answer: 'Medium' })

  await node.getByRole('combobox').selectOption('topic-a')
  await expect.poll(() => posts.at(-1)).toMatchObject({ url: '/api/work-tree/groups', body: { groups: [{ id: 'topic-a', items: [5] }] } })
})

test('the first click on a root fits its part of the board', async ({ page }) => {
  const pr = (n: number, repo: string) => ({ ...fixtureNode('pr:acme/api#3'), id: `pr:acme/${repo}#${n}@mine-pds`, board: 'mine-pds', title: `PR ${n} of ${repo}`, url: `https://github.com/acme/${repo}/pull/${n}`, links: [] })
  const lead = (repo: string) => ({ ...fixtureNode('repo:card:1:acme/api'), id: `repo:mine-pds:acme/${repo}`, board: 'mine-pds', title: repo })
  // "api" has a stack five PRs deep, "web" one PR: the whole board is tall, the part of "web" is small.
  const apiPrs = [1, 2, 3, 4, 5].map(n => pr(n, 'api'))
  const webPr = pr(9, 'web')
  const edges = [
    { id: 'l1', source: lead('api').id, target: apiPrs[0]!.id, kind: 'structure' },
    ...apiPrs.slice(1).map((p, i) => ({ id: `s${i}`, source: apiPrs[i]!.id, target: p.id, kind: 'stacked' })),
    { id: 'l2', source: lead('web').id, target: webPr.id, kind: 'structure' },
  ]
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: { ...workTreeFixture, boards: [{ id: 'mine-pds', title: 'My paqtdesign PRs', hint: '', prs: 6, waiting: 0 }], groups: [], nodes: [lead('api'), lead('web'), ...apiPrs, webPr], edges },
  }))
  await page.addInitScript(() => localStorage.setItem('repo-dashboard:work-tree-expanded', JSON.stringify(['board:mine-pds'])))
  await page.goto('/work-tree')
  const pane = page.locator('.vue-flow__transformationpane')
  const scale = async () => Number(/scale\(([\d.]+)\)/.exec(await pane.evaluate(el => (el as HTMLElement).style.transform))?.[1] ?? 0)
  await expect(page.getByTestId('work-node-pr:acme/api#5@mine-pds')).toBeVisible()
  await expect.poll(scale).toBeGreaterThan(0)
  const whole = await scale()
  await page.getByTestId('work-tree-boards').getByRole('treeitem', { name: /^web\b/ }).click()
  await expect(page.getByTestId('work-tree-crumbs')).toContainText('web')
  // Fitted on the first click: the part is small, so it is shown larger than the whole board was.
  await expect.poll(scale).toBeGreaterThan(whole * 1.3)
  const canvas = await page.getByTestId('work-tree').boundingBox()
  const node = await page.getByTestId('work-node-pr:acme/web#9@mine-pds').boundingBox()
  expect(node!.x).toBeGreaterThanOrEqual(canvas!.x)
  expect(node!.x + node!.width).toBeLessThanOrEqual(canvas!.x + canvas!.width + 1)
})

test('boards from the database: finished work is greyed, a new board is asked for, "What changed" lists the events', async ({ page }) => {
  const posts: Array<Record<string, unknown>> = []
  const lead = { ...fixtureNode('repo:card:1:acme/api'), id: 'repo:mine-pds:acme/api', board: 'mine-pds' }
  const open = { ...fixtureNode('pr:acme/api#3'), id: 'pr:acme/api#3@mine-pds', board: 'mine-pds', title: 'Open PR', draft: false }
  const merged = { ...open, id: 'pr:acme/api#2@mine-pds', title: 'Merged PR', done: { at: '2026-11-25T10:00:00Z', what: 'Merged', note: 'by jenny' } }
  const boards = [
    { id: 'mine-pds', title: 'My paqtdesign PRs', hint: '', description: '', pinned: true, status: 'ready', definition: { shape: 'pr-graph' }, prs: 1, waiting: 0 },
    { id: 'new-one', title: 'New one', hint: '', description: 'x', pinned: false, status: 'building', definition: { shape: 'topics' }, prs: 0, waiting: 0 },
  ]
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: { ...workTreeFixture, source: 'database', boards, groups: [], nodes: [lead, merged, open], edges: [{ id: 'a', source: lead.id, target: merged.id, kind: 'structure' }, { id: 'b', source: merged.id, target: open.id, kind: 'stacked' }] },
  }))
  await page.route('**/api/work-boards', (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: { board: {}, job: {} } })
  })
  await page.route('**/api/work-events**', route => route.fulfill({
    json: { events: [{ id: 1, ts: '2026-11-30T10:00:00Z', subject: 'acme/api#2', kind: 'pr.merged', who: 'github', title: 'Merged PR was merged', detail: null, backfill: false }, { id: 2, ts: '2026-11-30T09:00:00Z', subject: 'I-5', kind: 'item.answered', who: 'ricardo', title: 'Which size?', detail: 'Large', backfill: true }] },
  }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  // Finished work stays in its place, greyed, with when it happened.
  const done = page.getByTestId('work-node-pr:acme/api#2@mine-pds')
  await expect(done).toHaveClass(/work-node--done/)
  await expect(done).toContainText('Merged on')
  await expect(page.getByTestId('work-node-pr:acme/api#3@mine-pds')).not.toHaveClass(/work-node--done/)
  await expect(page.getByTestId('work-tree-boards')).toContainText('being built')

  await openMenu(page, /New board/)
  const panel = page.getByTestId('work-board-new')
  await panel.getByLabel('Title').fill('Charts')
  await panel.getByLabel('What should it show?').fill('PRs about charts')
  await panel.getByRole('button', { name: 'Build the board' }).click()
  await expect.poll(() => posts[0]).toEqual({ action: 'create', title: 'Charts', description: 'PRs about charts', links: [] })

  await openMenu(page, /Edit "My paqtdesign PRs"/)
  const edit = page.getByTestId('work-board-edit')
  await expect(edit.getByLabel('The rules (JSON)')).toHaveValue(/"shape": "pr-graph"/)
  await edit.getByLabel('Change it with a sentence').fill('leave out drafts')
  await edit.getByRole('button', { name: 'Refine' }).click()
  await expect.poll(() => posts[1]).toEqual({ action: 'refine', id: 'mine-pds', text: 'leave out drafts' })
  await edit.getByLabel('The rules (JSON)').fill('{ nope')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit.getByRole('alert')).toContainText('Not valid JSON')

  await openMenu(page, /What changed/)
  const changes = page.getByTestId('work-changes')
  await expect(changes).toContainText('Merged PR was merged')
  await expect(changes).toContainText('github')
  await expect(changes).toContainText('Large')
  await expect(changes).toContainText('(from older data)')
})

test('a board whose AI job failed says why and runs the job again', async ({ page }) => {
  const posts: Array<Record<string, unknown>> = []
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: { ...workTreeFixture, source: 'database', boards: [{ id: 'broken', title: 'Broken board', hint: '', pinned: false, status: 'error', error: 'The AI gave no JSON', definition: { shape: 'topics' }, prs: 0, waiting: 0 }], groups: [], nodes: [], edges: [] },
  }))
  await page.route('**/api/work-boards/broken', route => route.fulfill({ json: { jobs: [{ id: 41, kind: 'board.create', status: 'failed', error: 'The AI gave no JSON', cost: 0.1, created: '', finished: '' }] } }))
  await page.route('**/api/work-boards', (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: { job: { id: 42 } } })
  })
  await page.goto('/work-tree')
  const notice = page.getByTestId('work-board-error')
  await expect(notice).toContainText('The AI gave no JSON')
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => posts[0]).toEqual({ action: 'retry', job: 41 })
})

test('PR cards show only the number of approvals, and no draft, ready or merge-state badges', async ({ page }) => {
  const ready = { ...fixtureNode('pr:acme/api#3'), id: 'pr:acme/api#3', merge: { approvals: 2, openComments: 0, ready: true, blocker: null } }
  const blocked = { ...fixtureNode('pr:acme/app#2'), merge: { approvals: 1, openComments: 3, ready: false, blocker: 'conflicts' } }
  await page.route('**/api/work-tree**', route => route.fulfill({ json: { ...workTreeFixture, nodes: workTreeFixture.nodes.map(n => (n.id === ready.id ? ready : n.id === blocked.id ? blocked : n.id === 'pr:acme/app#1' ? { ...n, merge: { approvals: 0, openComments: 0, ready: false, blocker: 'draft' } } : n)) } }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const a = page.getByTestId('work-node-pr:acme/api#3').getByTestId('work-node-merge')
  await expect(a).toContainText('✓ 2')
  // No approvals yet: the count still shows.
  await expect(page.getByTestId('work-node-pr:acme/app#1').getByTestId('work-node-merge')).toContainText('✓ 0')
  await expect(a).not.toContainText('Ready to merge')
  const b = page.getByTestId('work-node-pr:acme/app#2').getByTestId('work-node-merge')
  await expect(b).toHaveText(/^\s*✓ 1\s*approvals\s*$/)
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByText('Ready', { exact: true })).toHaveCount(0)
  // The footer names the author only; repo and number are in the link below it.
  const card = page.getByTestId('work-node-pr:acme/app#2')
  await expect(card).not.toContainText('app #2 · ricardo')
  await expect(card.getByText('ricardo ·')).toBeVisible()
  await expect(card.getByText('app #2', { exact: false })).toHaveCount(1)
})

test('the sidebar can be resized by its edge or the arrow keys, within limits, and the width is remembered', async ({ page }) => {
  test.skip(test.info().project.name === 'mobile-chromium', 'The sidebar is a row on a phone')
  await page.goto('/work-tree')
  const aside = page.getByTestId('work-tree-views').locator('xpath=ancestor::aside')
  const grip = page.getByTestId('work-sidebar-grip')
  const width = async () => (await aside.boundingBox())!.width
  await expect(grip).toBeVisible()
  const before = await width()
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + 3, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 103, box.y + 100, { steps: 5 })
  await page.mouse.up()
  expect(await width()).toBeGreaterThan(before + 80)
  await grip.focus()
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight')
  expect(await width()).toBe(512)
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowLeft')
  expect(await width()).toBe(192)
  await page.keyboard.press('ArrowRight')
  await page.reload()
  // The stored width is applied once the page is mounted.
  await expect.poll(width).toBe(208)
})

test('every kind of node has an opaque background, the canvas never shows through', async ({ page }) => {
  const pr = (id: string, partial: Record<string, unknown>) => ({ ...fixtureNode('pr:acme/api#3'), id: `pr:acme/api#${id}`, title: `PR ${id}`, links: [], ...partial })
  const done = (what: string) => ({ at: '2026-11-25T10:00:00Z', what, note: null })
  const answered = {
    ...fixtureNode('pr:acme/api#3'), id: 'item:9@b', kind: 'item' as const, title: 'Which size?', draft: null, links: [], done: { at: '2026-11-25T10:00:00Z', what: 'Answered', note: 'Large' },
    items: [{ id: 9, kind: 'decision' as const, title: 'Which size?', critical: false, created: '2026-11-20T08:00:00Z', waits: false, body: '', options: [], done: { at: '2026-11-25T10:00:00Z', text: 'Large' }, route: '/inbox#I-9' }],
  }
  const variants = [
    pr('1', {}), // open
    pr('2', { draft: true, muted: true }), // draft
    pr('3', { draft: false }), // ready
    pr('4', { done: done('Merged') }), // merged
    pr('5', { done: done('Closed') }), // closed
    answered,
    pr('6', { muted: true }), // muted
    pr('7', { critical: true, waitsForYou: true }), // critical
    pr('8', { waitsForYou: true }), // waits for you
    pr('9', { external: true }), // someone else's
    { ...fixtureNode('repo:card:1:acme/api'), id: 'repo:b:acme/api' }, // repo lead
  ]
  const lead = { ...fixtureNode('repo:card:1:acme/app'), id: 'group:b:topic', kind: 'group' as const, title: 'A topic', status: 'topic' }
  // Two leads, so that no parent has more leaves than the grid shows (a wider one folds the rest behind "Show more").
  const lead2 = { ...lead, id: 'group:b:topic2', title: 'Another topic' }
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      source: 'database',
      boards: [{ id: 'b', title: 'B', hint: '', prs: 10, waiting: 0, status: 'ready' }],
      groups: [],
      nodes: [lead, lead2, ...variants].map(n => ({ ...n, board: 'b' })),
      edges: variants.map((v, i) => ({ id: `e-${v.id}`, source: i < 6 ? lead.id : lead2.id, target: v.id, kind: 'structure' })),
    },
  }))
  await page.setViewportSize({ width: 2400, height: 1600 })
  for (const mode of ['light', 'dark']) {
    await page.goto('/work-tree')
    await page.evaluate(m => document.documentElement.classList.toggle('dark', m === 'dark'), mode)
    await page.locator('.vue-flow__controls-fitview').click()
    for (const n of [lead, lead2, ...variants]) {
      const el = page.getByTestId(`work-node-${n.id}`)
      await expect(el).toBeVisible()
      const style = await el.evaluate((e) => {
        const c = getComputedStyle(e)
        return { background: c.backgroundColor, opacity: c.opacity }
      })
      // Opaque: an rgb() colour (or one with alpha 1), and the node itself is never made see-through.
      expect(style.background, `${n.id} in ${mode}`).not.toMatch(/rgba\(.*,\s*0(\.\d+)?\)|^transparent$/)
      expect(style.opacity, `${n.id} in ${mode}`).toBe('1')
    }
    // A merged PR has the purple border and badge, a closed one stays grey.
    const merged = page.getByTestId('work-node-pr:acme/api#4')
    await expect(merged).toHaveClass(/work-node--merged/)
    expect(await merged.evaluate(e => getComputedStyle(e).borderTopColor)).not.toBe(await page.getByTestId('work-node-pr:acme/api#5').evaluate(e => getComputedStyle(e).borderTopColor))
  }
})

test('shows why a node is on the tree and whose turn it is, and confirm or reject for a proposed item', async ({ page }) => {
  const posts: string[] = []
  const proposed = { ...fixtureNode('pr:acme/api#3'), id: 'item:77@b', kind: 'item' as const, title: 'Send Arlon an email', reason: 'proposed from a session', turn: 'you' as const, proposed: true, workItem: 'W-77', hideStamp: 'workitem', draft: null, links: [] }
  const mine = { ...fixtureNode('pr:acme/api#3'), id: 'pr:acme/api#4', title: 'Mine', reason: 'follow-up of #261', turn: 'other' as const, waitingOn: 'CI', workItem: 'W-4', hideStamp: 'workitem', links: [] }
  const other = { ...fixtureNode('pr:acme/api#3'), id: 'pr:acme/api#5@b', title: 'Not mine yet', links: [] }
  const lead = { ...fixtureNode('repo:card:1:acme/app'), id: 'group:b:t', kind: 'group' as const, title: 'T', status: 'topic' }
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      source: 'database',
      boards: [{ id: 'b', title: 'B', hint: '', prs: 1, waiting: 0, status: 'ready' }],
      groups: [],
      nodes: [lead, proposed, mine, other].map(n => ({ ...n, board: 'b' })),
      edges: [proposed, mine, other].map(n => ({ id: `e-${n.id}`, source: lead.id, target: n.id, kind: 'structure' })),
    },
  }))
  await page.route('**/api/work-items**', (route) => {
    posts.push(`${route.request().url().replace(/^.*\/api/, '/api')} ${route.request().postData() ?? ''}`)
    return route.fulfill({ json: {} })
  })
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  await expect(page.getByTestId('work-node-pr:acme/api#4').getByTestId('work-node-reason')).toHaveText('follow-up of #261 · waiting on CI')
  const node = page.getByTestId('work-node-item:77@b')
  await expect(node.getByTestId('work-node-reason')).toHaveText('proposed from a session · your turn')
  await expect(node.getByRole('group', { name: /Proposed by the AI/ })).toBeVisible()
  await expect(page.getByTestId('work-node-pr:acme/api#4').getByRole('button', { name: 'Confirm' })).toHaveCount(0)
  // One click confirms, "Add to my work" adds a PR that is not a work item, "Not for me" hides a work item in the status service.
  await node.getByRole('button', { name: 'Confirm' }).click()
  await expect.poll(() => posts.at(-1)).toMatch(/^\/api\/work-items\/W-77\/confirm/)
  await page.getByTestId('work-node-pr:acme/api#5@b').getByRole('button', { name: 'Add to my work' }).click()
  await expect.poll(() => posts.at(-1)).toContain('"subject":"acme/api#5"')
  await page.getByTestId('work-node-pr:acme/api#4').getByRole('button', { name: 'Not for me' }).click()
  await expect.poll(() => posts.at(-1)).toMatch(/^\/api\/work-items\/W-4\/hide/)
})

test('the Lab page shows the lab work items, the work tree leaves them out', async ({ page }) => {
  const areas: string[] = []
  await page.route('**/api/work-tree**', (route) => {
    areas.push(new URL(route.request().url()).searchParams.get('area') ?? '')
    return route.fulfill({ json: workTreeFixture })
  })

  await page.goto('/work-tree')
  await expect(page.getByTestId('work-tree-summary')).toBeVisible()
  await page.getByRole('link', { name: 'Lab work' }).click()
  await expect(page).toHaveURL(/\/work-lab$/)
  await expect(page.getByRole('heading', { name: 'Lab work', level: 1 }).first()).toBeAttached()
  await expect(page.getByTestId('work-tree-summary')).toBeVisible()
  expect(areas[0]).toBe('main')
  expect(areas.at(-1)).toBe('lab')
})

test('the zoom buttons do not cover a node after the view is fitted', async ({ page }) => {
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const controls = await page.locator('.vue-flow__controls').boundingBox()
  expect(controls).not.toBeNull()
  for (const node of await page.locator('.work-node').all()) {
    const box = await node.boundingBox()
    if (!box || !controls) continue
    const overlaps = box.x < controls.x + controls.width && box.x + box.width > controls.x && box.y < controls.y + controls.height && box.y + box.height > controls.y
    expect(overlaps, await node.getAttribute('data-testid') ?? '').toBe(false)
  }
})

test('a task a session is working on is a quiet node, not something that waits for him', async ({ page }) => {
  const group = { ...fixtureNode('repo:card:1:acme/api'), id: 'group:b:eslint-config', kind: 'group' as const, title: 'eslint-config', board: 'b' }
  const running = { ...fixtureNode('repo:card:1:acme/api'), id: 'witem:W-432@b', kind: 'item' as const, board: 'b', title: 'ESLint config research', subtitle: 'session 13 · in progress', status: 'running', workItem: 'W-432', workType: 'task', muted: true, url: null, route: '/inbox#task-257', links: [], since: '2026-12-04T12:08:09Z' }
  await page.route('**/api/work-tree**', route => route.fulfill({ json: { ...workTreeFixture, nodes: [group, running], edges: [{ id: 'e', source: group.id, target: running.id, kind: 'structure' }] } }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const node = page.getByTestId('work-node-witem:W-432@b')
  await expect(node).toContainText('Running')
  await expect(node).toContainText('session 13 · in progress')
  await expect(node).not.toContainText('Waits for you')
  await expect(node).not.toHaveClass(/work-node--waits/)
  await expect(node.getByRole('link', { name: 'ESLint config research' })).toHaveAttribute('href', '/inbox#task-257')
})

test('a review request is labelled Review, not Decision', async ({ page }) => {
  const review = { ...fixtureNode('repo:card:1:acme/api'), id: 'witem:W-176@b', kind: 'item' as const, board: 'b', title: '#324 table fixes done', workItem: 'W-176', workType: 'review', waitsForYou: true, turn: 'you' as const, reason: 'Session 13 asks you to check', hideStamp: 'workitem', links: [], route: null }
  await page.route('**/api/work-tree**', route => route.fulfill({ json: { ...workTreeFixture, nodes: [review], edges: [] } }))
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  await expect(page.getByTestId('work-node-witem:W-176@b')).toContainText('Review')
  await expect(page.getByTestId('work-node-witem:W-176@b')).not.toContainText('Decision')
})

test('an answered decision stays on the board, greyed, with its answer, and is not counted', async ({ page }) => {
  let answered = false
  const lead = { ...fixtureNode('repo:card:1:acme/app'), id: 'group:decisions:t', board: 'decisions', kind: 'group' as const, title: 'A topic' }
  const decision = () => ({
    ...fixtureNode('pr:acme/api#3'), id: 'item:5@decisions', board: 'decisions', kind: 'item' as const, title: 'Which size?', waitsForYou: !answered, draft: null, links: [], url: null, route: '/inbox#I-5',
    done: answered ? { at: '2026-12-04T12:35:47Z', what: 'Answered', note: 'Large' } : null,
    items: [{ id: 5, kind: 'decision' as const, title: 'Which size?', critical: false, created: '2026-11-30T08:00:00Z', waits: !answered, body: 'Small or large.', options: ['Small', 'Large'], done: answered ? { at: '2026-12-04T12:35:47Z', text: 'Large' } : null, route: '/inbox#I-5' }],
  })
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      boards: [{ id: 'decisions', title: 'Decisions for you', hint: '', prs: answered ? 0 : 1, waiting: answered ? 0 : 1 }],
      groups: [],
      nodes: [lead, decision()],
      edges: [{ id: 'e', source: lead.id, target: 'item:5@decisions', kind: 'structure' }],
    },
  }))
  await page.route('**/api/inbox', (route) => {
    if (route.request().method() === 'POST') answered = true
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()
  const node = page.getByTestId('work-node-item:5@decisions')
  await expect(page.getByTestId('work-tree-summary')).toContainText('1 wait for you')
  await node.getByRole('button', { name: 'Which size?' }).dispatchEvent('click')
  await page.getByTestId('work-item-detail').getByRole('button', { name: 'Large' }).click()
  // The node stays where it was, greyed, with the answer and the day; nothing waits for him any more.
  await expect(node).toContainText('Answered: Large')
  await expect(node.getByText('Answered', { exact: true })).toHaveCount(0)
  await expect(node).toHaveClass(/work-node--done/)
  await expect(page.getByTestId('work-tree-summary')).toContainText('0 wait for you')
})
