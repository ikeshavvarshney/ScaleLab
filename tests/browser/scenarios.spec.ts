import { expect, test, type Page } from '@playwright/test'
import type { Scenario } from '@scalelab/schema'
import { component, example, exampleNames, link } from '@scalelab/scenarios'
import { runScenario, findings } from '@scalelab/engine'

async function openExample(page: Page, name: string) {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'All examples' }).click()
  await page.getByRole('button', { name, exact: true }).click()
  await expect(page.getByLabel('Project name')).toHaveValue(name)
}

function diagnostic(page: Page, label: string) {
  return page
    .getByRole('tabpanel', { name: 'Diagnostics' })
    .getByText(label, { exact: true })
    .locator('..')
    .locator('strong')
}

for (const [index, name] of exampleNames.entries()) {
  test(`runs the ${name} example through the production worker`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const expected = runScenario(example(index))
    await openExample(page, name)
    const scenario = example(index)
    const guide = page.getByRole('region', { name: 'Scenario guide' })
    await expect(guide).toContainText(scenario.description!)
    await expect(guide.getByRole('listitem')).toHaveText(scenario.experiments!)
    await page.getByLabel('Simulation speed').selectOption('8')
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.getByText('Run complete', { exact: true })).toBeVisible({ timeout: 20_000 })
    await page.getByRole('tab', { name: 'Diagnostics' }).click()
    const metrics = expected.metrics
    const format = new Intl.NumberFormat('en', { maximumFractionDigits: 0 })
    for (const [label, value] of [
      ['Arrived', metrics.arrived],
      ['Succeeded', metrics.succeeded],
      ['Failed', metrics.failed],
      ['Pending', metrics.pending],
      ['Dropped', metrics.dropped],
      ['Timed out', metrics.timeouts],
      ['Jobs completed', metrics.jobsCompleted],
      ['Jobs failed', metrics.jobsFailed],
      ['Replica reads', metrics.replicaReads],
      ['Stale reads', metrics.staleReads],
    ] as const)
      await expect(diagnostic(page, label)).toHaveText(format.format(value))
    await page.getByRole('tab', { name: 'Bottlenecks' }).click()
    const bottleneck = findings(expected)[0]
    if (bottleneck) {
      const component = example(index).nodes.find((node) => node.id === bottleneck.id)!
      await page
        .getByRole('tabpanel', { name: 'Bottlenecks' })
        .getByRole('button', { name: component.name })
        .click()
      await expect(
        page.locator(`.react-flow__node[data-id="${component.id}"] .architecture-card`),
      ).toHaveClass(/emphasized/)
    } else {
      await expect(page.getByText('No bottlenecks detected')).toBeVisible()
    }
    expect(errors).toEqual([])
  })
}

test('uses the editor with IndexedDB blocked', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('IndexedDB is blocked', 'SecurityError')
    }
  })
  await page.goto('/#workbench')
  await expect(page.getByText('Local storage unavailable', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Step one event' }).click()
  await expect(page.getByText('1 events', { exact: true })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export scenario' }).click()
  expect((await download).suggestedFilename()).toBe('e-commerce-flash-sale.json')
})

test('configures and runs the five specialized component types', async ({ page }) => {
  await openExample(page, 'Client and server')
  await page.getByRole('button', { name: 'Build components' }).click()
  for (const [name, field] of [
    ['CDN edge cache', 'Maximum cached payload (bytes)'],
    ['Object storage', 'Bytes per millisecond per slot'],
    ['Serverless function', 'Cold start (ms)'],
    ['Payload compressor', 'Output size ratio'],
    ['Traffic shaper', 'Release rate (req/s)'],
  ]) {
    await page.getByLabel('Find a component').fill(name)
    await page.locator('.component-list').getByRole('button', { name, exact: true }).click()
    await expect(page.getByLabel(field, { exact: true })).toBeVisible()
  }

  const sample: Scenario = {
    ...example(1),
    name: 'Edge ingestion path',
    durationMs: 1800,
    nodes: [
      { ...component('traffic', 'traffic', 0, 100), keySpace: 1, readRatio: 1 },
      component('shaper', 'pace', 220, 100),
      component('compressor', 'zip', 440, 100),
      component('cdn', 'edge', 660, 100),
      component('serverless', 'fn', 880, 100),
      component('object-store', 'store', 1100, 100),
    ],
    edges: [
      link('traffic', 'pace'),
      link('pace', 'zip'),
      link('zip', 'edge'),
      link('edge', 'fn'),
      link('fn', 'store'),
    ],
    invariants: [],
  }
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'edge-ingestion.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sample)),
  })
  await expect(page.getByLabel('Project name')).toHaveValue('Edge ingestion path')
  await expect(page.locator('.react-flow__node[data-id="store"] .source')).toHaveCount(0)
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Diagnostics' }).click()
  const metrics = runScenario(sample).metrics
  await expect(diagnostic(page, 'Succeeded')).toHaveText(String(metrics.succeeded))
  await expect(diagnostic(page, 'Cache hit ratio')).toHaveText(
    new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(metrics.cacheHitRatio),
  )
})

test('edits a gateway and autoscaler and shows their measured effects', async ({ page }) => {
  const sample = example(1)
  const scenario: Scenario = {
    ...sample,
    nodes: [
      { ...component('traffic', 'traffic', 80, 145), rate: 100 },
      { ...component('gateway', 'gateway', 300, 145), rate: 50, burst: 1 },
      { ...component('app', 'app', 530, 145), capacity: 1, serviceMs: 70 },
    ],
    edges: [link('traffic', 'gateway'), link('gateway', 'app')],
    invariants: [],
  }
  await openExample(page, 'Client and server')
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'gateway.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  await page.locator('.react-flow__node[data-id="gateway"]').click()
  await page.getByLabel('Refill per second').fill('30')
  await page.getByLabel('Refill per second').press('Enter')
  await page.locator('.react-flow__node[data-id="app"]').click()
  await page.getByLabel('Autoscaling', { exact: true }).check()
  await page.getByLabel('Maximum instances').fill('3')
  await page.getByLabel('Maximum instances').press('Enter')
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Failures' }).click()
  const failures = page.getByRole('tabpanel', { name: 'Failures' })
  await expect(failures.getByText(/Autoscaled to 2/).first()).toBeVisible()
  await expect(failures.getByRole('cell', { name: 'rate-limit', exact: true }).first()).toBeVisible()
  await page.locator('.react-flow__node[data-id="gateway"]').click()
  const rejections = page.getByText('Rate-limit rejections', { exact: true }).locator('..').locator('dd')
  expect(Number(await rejections.textContent())).toBeGreaterThan(0)
})

test('invalidates comparison and reduction reports when their inputs change', async ({ page }) => {
  await openExample(page, 'Server crash and recovery')
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByRole('button', { name: 'Pin current as baseline' }).click()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByRole('button', { name: 'Run comparison' }).click()
  await expect(page.getByRole('rowheader', { name: 'Successful throughput' })).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Step one event' }).click()
  await page.getByRole('button', { name: 'Save replay checkpoint' }).click()
  const restore = page.getByRole('button', { name: 'Restore replay checkpoint' })
  await expect(restore).toBeEnabled()
  await page.getByLabel('Project name').fill('Renamed without changing the model')
  await page.getByLabel('Project name').press('Enter')
  await expect(restore).toBeEnabled()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.getByRole('rowheader', { name: 'Successful throughput' })).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.locator('.react-flow__node[data-id="checkout-a"]').click()
  await page.getByLabel('Instances', { exact: true }).fill('3')
  await page.getByLabel('Instances', { exact: true }).press('Enter')
  await expect(restore).toBeDisabled()
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.getByRole('rowheader', { name: 'Successful throughput' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Close dialog' }).click()

  await page.getByRole('button', { name: 'Simulation settings' }).click()
  await page.getByRole('button', { name: 'Minimize failure scenario' }).click()
  await page.getByRole('button', { name: 'Reduce schedule' }).click()
  await expect(page.getByRole('button', { name: 'Export reduced scenario' })).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByLabel('Project name').fill('My edited project')
  await page.getByLabel('Project name').press('Enter')
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  await page.getByRole('button', { name: 'Minimize failure scenario' }).click()
  await expect(page.getByRole('button', { name: 'Export reduced scenario' })).toHaveCount(0)
})
