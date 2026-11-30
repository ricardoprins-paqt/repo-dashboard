import { expect, test } from '@playwright/test'
import { overviewFixture } from '../fixtures/overview'

test.beforeEach(async ({ page }) => {
  // Never touch the real repositories from a test.
  await page.route('**/api/repos**', route => route.fulfill({ json: overviewFixture }))
})

test('shows the summary, the decision list and every repository', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Repo dashboard', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Repositories (2)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open details for widgets' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open details for gadgets' })).toBeVisible()

  const decisions = page.getByRole('region', { name: /Needs a decision/ })
  await expect(decisions).toContainText('CI is failing on develop')
  await expect(decisions).toContainText('2 commits not pushed')
  await expect(decisions).toContainText('Session 4: Branch feature/signup is not pushed anywhere')

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(errors).toEqual([])
  await page.screenshot({ path: test.info().outputPath('dashboard.png'), fullPage: true })
})

test('filters and searches the repository list', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Open details for gadgets' })).toBeVisible()

  await page.getByRole('group', { name: 'Filter repositories' }).getByRole('button', { name: /^Needs attention/ }).click()
  await expect(page.getByRole('group', { name: 'Filter repositories' }).getByRole('button', { name: 'Needs attention (selected)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open details for gadgets' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open details for widgets' })).toBeVisible()

  await page.getByRole('group', { name: 'Filter repositories' }).getByRole('button', { name: /^All/ }).click()
  await page.getByRole('searchbox', { name: 'Search repositories' }).fill('gadg')
  await expect(page.getByRole('button', { name: 'Open details for widgets' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open details for gadgets' })).toBeVisible()
})

test('opens the detail panel with changes, pull requests and CI', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open details for widgets' }).click()

  const panel = page.locator('pds-slideover')
  await expect(panel).toContainText('/work/widgets')
  await expect(panel).toContainText('Needs attention')

  await page.getByRole('tab', { name: 'Changes' }).click()
  await expect(panel).toContainText('src/login.ts')
  await expect(panel).toContainText('Add login form')

  await page.getByRole('tab', { name: 'Worktrees (1)' }).click()
  await expect(panel).toContainText('Session 4')
  await expect(panel).toContainText('/work/lss-001-claude-workspace-4/widgets')
  await expect(panel).toContainText('src/signup.ts')

  await page.getByRole('tab', { name: 'Branches' }).click()
  await expect(panel).toContainText('develop')

  await page.getByRole('tab', { name: /PRs/ }).click()
  await expect(panel).toContainText('#12 Add login')

  await page.getByRole('tab', { name: 'CI' }).click()
  await expect(panel).toContainText('Failing')
})

test('shows an alert callout when the overview cannot be loaded, and lets you dismiss it', async ({ page }) => {
  await page.route('**/api/repos**', route => route.fulfill({ status: 500, json: { statusMessage: 'git is not installed' } }))
  await page.goto('/')

  const callout = page.locator('pds-callout')
  await expect(callout).toBeVisible()
  await expect(callout).toContainText('Could not load the overview')
  await expect(callout).toContainText('git is not installed')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  // Nothing to summarize yet, so no endless skeletons or zero counts.
  await expect(page.getByRole('heading', { name: /^Repositories/ })).toHaveCount(0)

  await page.getByRole('button', { name: /close|dismiss/i }).click()
  await expect(callout).toHaveCount(0)
})

test('opens the detail panel from anywhere on a card', async ({ page }) => {
  await page.goto('/')
  const card = page.locator('pds-card').filter({ hasText: 'widgets' })
  await expect(card).toBeVisible()

  // The repo name button is stretched over the whole card, so other content is covered by it
  // and Playwright would refuse to click it. Click at the footer's position, like a user would.
  await card.scrollIntoViewIfNeeded()
  const footer = await card.getByText('Initial commit').boundingBox()
  expect(footer).not.toBeNull()
  await page.mouse.click(footer!.x + footer!.width / 2, footer!.y + footer!.height / 2)
  await expect(page.locator('pds-slideover')).toContainText('/work/widgets')
})

test('switches between light and dark mode with the header button and remembers the choice', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const html = page.locator('html')
  const toDark = page.getByRole('button', { name: 'Switch to dark mode' })
  const toLight = page.getByRole('button', { name: 'Switch to light mode' })

  await page.goto('/')
  await expect(html).toHaveClass(/\blight\b/)
  await toDark.click()
  await expect(html).toHaveClass(/\bdark\b/)

  // The head script applies the stored choice before the first paint, and hydration still agrees.
  await page.reload()
  await expect(html).toHaveClass(/\bdark\b/)
  await toLight.click()
  await expect(html).toHaveClass(/\blight\b/)
  await page.reload()
  await expect(html).toHaveClass(/\blight\b/)
  expect(errors).toEqual([])
})

test('picks a theme from the header and remembers it', async ({ page }) => {
  const brand = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pds-color-brand').trim())
  const themePicker = page.getByLabel('Theme')

  await page.goto('/')
  await expect(themePicker).toBeVisible()
  const before = await brand()

  await themePicker.click()
  await expect(page.getByRole('option')).toHaveCount(12)
  await page.getByRole('option', { name: 'Ocean', exact: true }).click()
  await expect.poll(brand).not.toBe(before)
  const ocean = await brand()

  await page.reload()
  await expect.poll(brand).toBe(ocean)
})

test('keeps the header in view while scrolling', async ({ page }) => {
  await page.goto('/')
  await page.mouse.wheel(0, 2000)
  await expect(page.getByRole('banner')).toBeInViewport()
})

test.describe('with an OS that prefers dark', () => {
  test.use({ colorScheme: 'dark' })

  test('starts in dark mode when nothing is stored', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  })
})

test('serves the page shell from the server before hydration', async ({ request }) => {
  const response = await request.get('/')

  expect(response.ok()).toBe(true)
  const html = await response.text()
  expect(html).toContain('Repo dashboard')
  expect(html).toContain('aria-label="Loading repositories"')
})

test('the inbox groups the open items in foldable tables and opens an item to answer it', async ({ page }) => {
  const item = (id: number, taskId: number, partial: Record<string, unknown> = {}) => ({
    id, task_id: taskId, kind: 'decision', severity: 'normal', title: `Item ${id}`, body: `Body ${id}`, options: ['Yes', 'No'], anchors: [], status: 'open', answer: null, answered_at: null, backlog: false,
    delivered_at: null, delivered_to: null, snooze_until: null, note: null, source: 'cli', needs_you: true, created: '2026-11-20T08:00:00Z', updated: '2026-11-20T08:00:00Z', ...partial,
  })
  const task = (id: number, items: unknown[]) => ({ id, title: `Task ${id}`, asked: '', status: 'waiting', session: id, conversation: null, repo: null, branch: null, pr_url: null, links: [], handoff: '', next: '', short: '', source: 'hook', needs_you: items.length, created: '2026-11-19T08:00:00Z', updated: '2026-11-20T08:00:00Z', summarized_at: null, closed_note: null, items, attachments: [] })
  const posts: Array<Record<string, unknown>> = []
  await page.route('**/api/inbox', async (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({
      json: {
        available: true,
        tasks: [task(1, [item(10, 1, { severity: 'critical' }), item(11, 1), item(12, 1, { kind: 'fyi' })]), task(2, [item(20, 2)])],
        sessions: [], pins: [], reserved: [], cards: [], generatedAt: '2026-11-30T09:00:00Z',
      },
    })
  })
  await page.route('**/api/inbox-groups', route => route.fulfill({ json: { groups: [{ id: 'g1', title: 'First group', clear: 'Answer both.', byTask: [1], byItem: [] }] } }))
  await page.goto('/inbox')
  // The server renders the first answer (from the real service); the page asks again when it is shown.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const group = page.getByTestId('inbox-group-g1')
  await expect(group).toContainText('First group (2)')
  await expect(group).toContainText('To clear: Answer both.')
  await expect(group).toContainText('I-10')
  await expect(group).toContainText('Critical Decision')
  await expect(group).not.toContainText('I-12')
  // What no group claims is under "Other".
  await expect(page.getByTestId('inbox-group-other')).toContainText('I-20')

  // The answer form opens in a slideover; the answer goes to the same endpoint as before.
  await group.getByRole('button', { name: /Answer I-11/ }).click()
  const detail = page.getByTestId('inbox-detail')
  await expect(detail.getByText('Body 11')).toBeVisible()
  await detail.getByRole('button', { name: 'Yes' }).click()
  await expect.poll(() => posts[0]).toMatchObject({ action: 'answer', id: 11, answer: 'Yes' })
})

test('a link to /inbox#I-n opens that item', async ({ page }) => {
  await page.route('**/api/inbox', route => route.fulfill({
    json: {
      available: true,
      tasks: [{ id: 1, title: 'T', asked: '', status: 'waiting', session: 1, conversation: null, repo: null, branch: null, pr_url: null, links: [], handoff: '', next: '', short: '', source: 'hook', needs_you: 1, created: '2026-11-19T08:00:00Z', updated: '2026-11-20T08:00:00Z', summarized_at: null, closed_note: null, attachments: [], items: [{ id: 7, task_id: 1, kind: 'question', severity: 'normal', title: 'Seven?', body: 'The seventh', options: [], anchors: [], status: 'open', answer: null, answered_at: null, backlog: false, delivered_at: null, delivered_to: null, snooze_until: null, note: null, source: 'cli', needs_you: true, created: '2026-11-20T08:00:00Z', updated: '2026-11-20T08:00:00Z' }] }],
      sessions: [], pins: [], reserved: [], cards: [], generatedAt: '2026-11-30T09:00:00Z',
    },
  }))
  await page.route('**/api/inbox-groups', route => route.fulfill({ json: { groups: [] } }))
  await page.goto('/inbox')
  // The server renders the first answer (from the real service); the page asks again when it is shown, then follows the link.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByTestId('inbox-group-other')).toContainText('I-7')
  await page.evaluate(() => window.location.assign('#I-7'))
  await expect(page.getByTestId('inbox-detail').getByText('The seventh')).toBeVisible()
  await page.evaluate(() => window.location.assign('#I-99'))
  await expect(page.getByTestId('anchor-notice')).toContainText('I-99 does not wait for you')
})
