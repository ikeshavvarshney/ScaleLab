import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Scenario } from '@scalelab/schema'
import { component, example } from '@scalelab/scenarios'

async function exportedScenario(page: Page): Promise<Scenario> {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export scenario' }).click()
  return JSON.parse(await readFile(await (await download).path(), 'utf8'))
}

test('connects components, saves layout, and undoes and redoes graph edits', async ({ page }) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 10_000 })
  await page.getByLabel('Find a component').fill('gateway')
  await expect(page.locator('.component-list button')).toHaveCount(1)
  const componentButton = page.locator('.component-list').getByRole('button', { name: 'API gateway' })
  const pane = page.locator('.react-flow__pane')
  await componentButton.hover()
  await page.mouse.down()
  // A second movement over the canvas lets WebKit dispatch dragover before the drop.
  await pane.hover({ position: { x: 315, y: 90 } })
  await pane.hover({ position: { x: 320, y: 90 } })
  await page.mouse.up()
  await expect(page.getByText('Architecture needs attention')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('Architecture needs attention')).toHaveCount(0)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(page.getByText('Architecture needs attention')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()

  await page.getByRole('button', { name: 'Client and server' }).click()
  const app = page.locator('.react-flow__node[data-id="app"]')
  await app.click()
  await app.focus()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Delete selection' })).toHaveCount(0)
  await app.click()
  const original = (await exportedScenario(page)).nodes.find((node) => node.id === 'app')!
  await app.focus()
  await page.keyboard.press('ArrowRight')
  const moved = (await exportedScenario(page)).nodes.find((node) => node.id === 'app')!
  expect(moved.x).toBeGreaterThan(original.x)
  await page.keyboard.press('ControlOrMeta+z')
  expect((await exportedScenario(page)).nodes.find((node) => node.id === 'app')!.x).toBe(original.x)

  await page.getByRole('button', { name: 'Hide minimap' }).click()
  await expect(page.locator('.react-flow__minimap')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show minimap' }).click()
  await expect(page.locator('.react-flow__minimap')).toBeVisible()
  await page.getByRole('button', { name: /fit view/i }).click()
  await app.click()
  await page.keyboard.press('Delete')
  await expect(app).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(app).toBeVisible()
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
  const position = await app.boundingBox()
  expect(position).toBeTruthy()
  await page.mouse.move(position!.x + position!.width / 2, position!.y + position!.height / 2)
  await page.mouse.down()
  await page.mouse.move(position!.x + position!.width / 2 + 35, position!.y + position!.height / 2 + 25, {
    steps: 10,
  })
  await page.mouse.up()
  expect((await exportedScenario(page)).nodes.find((node) => node.id === 'app')!.y).toBeGreaterThan(
    original.y,
  )
})

test('creates a link by dragging between handles and exports an editable round trip', async ({ page }) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Client and server' }).click()
  await page.locator('.react-flow__edge').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Delete')
  await expect(page.locator('.react-flow__edge')).toHaveCount(0)
  const source = page.locator('.react-flow__node[data-id="traffic"] .source')
  const target = page.locator('.react-flow__node[data-id="app"] .target')
  await source.hover()
  await page.mouse.down()
  await target.hover()
  await target.hover()
  await page.mouse.up()
  await expect(page.locator('.react-flow__edge')).toHaveCount(1)
  await expect(page.getByText('Architecture needs attention')).toHaveCount(0)
  await page.getByLabel('Latency (ms)', { exact: true }).fill('25')
  await page.getByLabel('Latency (ms)', { exact: true }).press('Enter')
  const scenario = await exportedScenario(page)
  expect(scenario.edges).toEqual([
    expect.objectContaining({ source: 'traffic', target: 'app', latencyMs: 25 }),
  ])
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'round-trip.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  await expect(page.getByText('Scenario imported.')).toBeVisible()
  expect(await exportedScenario(page)).toEqual(scenario)
})

test('inserts a cache on the selected database path in a multi-database project', async ({ page }) => {
  const scenario = example()
  scenario.nodes.push({ ...component('database', 'warehouse', 690, 310), name: 'Warehouse DB' })
  const inbound = scenario.edges.find((edge) => edge.source === 'checkout-b' && edge.target === 'database')!
  inbound.target = 'warehouse'
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'two-databases.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  await page.locator('.react-flow__node[data-id="warehouse"]').click()
  await page.getByRole('button', { name: 'Insert catalog cache' }).click()
  const result = await exportedScenario(page)
  const cache = result.nodes.find((node) => node.type === 'cache')!
  expect(result.edges).toContainEqual(expect.objectContaining({ source: cache.id, target: 'warehouse' }))
  expect(result.edges).toContainEqual(expect.objectContaining({ source: 'checkout-a', target: 'database' }))
  await expect(page.getByText('Architecture needs attention')).toHaveCount(0)
})
