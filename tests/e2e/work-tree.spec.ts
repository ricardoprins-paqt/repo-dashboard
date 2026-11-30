import { expect, test } from '@playwright/test'
import { workTreeFixture } from '../fixtures/work-tree'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/work-tree**', route => route.fulfill({ json: workTreeFixture }))
})

test('shows the tree: what waits for Ricardo stands out, stacked PRs and blocked tasks are linked', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await page.goto('/work-tree')
  await page.locator('.vue-flow__controls-fitview').click()

  await expect(page.getByTestId('work-tree-summary')).toContainText('6 nodes')
  await expect(page.getByTestId('work-tree-summary')).toContainText('2 wait for you')
  await expect(page.getByRole('link', { name: 'Work tree' }).first()).toBeVisible()

  const decision = page.getByTestId('work-node-item:10')
  await expect(decision).toContainText('Which widget size?')
  await expect(decision).toContainText('Waits for you')
  await expect(page.getByTestId('work-node-item:11')).toContainText('Critical')
  await expect(page.getByTestId('work-node-task:1')).not.toContainText('Waits for you')

  // The edges: the task waits for the decision, and the stacked PR hangs under the PR it is stacked on.
  await expect(page.locator('[data-id="item:10->task:1"]')).toHaveCount(1)
  await expect(page.locator('[data-id="pr:acme/app#1->pr:acme/app#2"]')).toHaveCount(1)

  expect(errors).toEqual([])
  await page.screenshot({ path: test.info().outputPath('work-tree.png') })
})

test('opens a PR on GitHub and an item on the inbox', async ({ page }) => {
  await page.goto('/work-tree')
  // Nodes out of view are not drawn: show everything first (a small screen starts on the first card).
  await page.locator('.vue-flow__controls-fitview').click()
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByRole('link')).toHaveAttribute('href', 'https://github.com/acme/app/pull/2')
  await expect(page.getByTestId('work-node-pr:acme/app#2').getByRole('link')).toHaveAttribute('target', '_blank')
  await expect(page.getByTestId('work-node-item:10').getByRole('link')).toHaveAttribute('href', '/inbox#I-10')
})

test('keeps the zoom and position when the data changes', async ({ page }) => {
  await page.goto('/work-tree')
  await expect(page.locator('.vue-flow__node').first()).toBeVisible()
  const pane = page.locator('.vue-flow__transformationpane')
  await page.locator('.vue-flow__controls-zoomin').click()
  await page.locator('.vue-flow__controls-zoomin').click()
  await page.waitForTimeout(400)
  const before = await pane.getAttribute('style')
  // The next answer has one more item that waits for Ricardo.
  await page.route('**/api/work-tree**', route => route.fulfill({
    json: {
      ...workTreeFixture,
      nodes: [...workTreeFixture.nodes, { ...workTreeFixture.nodes[1]!, id: 'item:12', title: 'A new question' }],
      edges: [...workTreeFixture.edges, { id: 'card:1->item:12', source: 'card:1', target: 'item:12', kind: 'structure' }],
    },
  }))
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByTestId('work-tree-summary')).toContainText('7 nodes')
  await page.waitForTimeout(500)
  expect(await pane.getAttribute('style')).toBe(before)
})

test('shows an error when the status service does not answer', async ({ page }) => {
  await page.route('**/api/work-tree**', route => route.fulfill({ json: { available: false, error: 'The status service does not answer (x)', nodes: [], edges: [], scope: 'active', hiddenWaiting: 0, generatedAt: '2026-11-30T09:00:00Z' } }))
  await page.goto('/work-tree')
  await expect(page.getByText('The status service does not answer').first()).toBeVisible()
})
