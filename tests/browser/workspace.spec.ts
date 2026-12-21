import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { budgetBoundaryScenario } from '../fixtures/event-budget'

test('explains equal aggregate results and exports the two faults behind a timeout', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const secondary = page.getByRole('button', { name: /Overlapping faults.*secondary first/ })
  const reserve = page.getByRole('button', { name: /Overlapping faults.*reserve first/ })
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 15_000 })
  await button('All examples').click()
  await secondary.click()
  await button('Compare').click()
  await button('Pin current as baseline').click()
  await reserve.click()
  await button('Compare').click()
  await page.getByLabel('Compare five seeds').check()
  await button('Run comparison').click()
  const failureRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: 'Failed requests' }) })
  await expect(failureRow.getByRole('cell')).toHaveText(['2', '2', '0', '0%'])
  const compare = page.getByRole('region', { name: 'Request comparison' })
  await compare.getByLabel('Request ID').fill('traffic:4')
  await button('Compare request').click()
  const difference = page.getByRole('region', { name: 'First trace difference' })
  await expect(difference).toContainText('390 ms · transfer · route-secondary')
  await expect(difference).toContainText('390 ms · transfer · route-reserve')
  await expect(page.getByRole('region', { name: 'Baseline trace' })).toContainText('timeout')
  await expect(page.getByRole('region', { name: 'Candidate trace' })).toContainText('success')
  await button('Close dialog').click()
  await secondary.click()
  await button('Run').click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Traces' }).click()
  await button('traffic:4 timeout').click()
  await button('Reduce this failure').click()
  await button('Reduce schedule').click()
  const retained = page.getByRole('region', { name: 'Retained faults' })
  await expect(retained.getByRole('listitem')).toHaveCount(2)
  await expect(retained).toContainText('partition · route-primary')
  await expect(retained).toContainText('latency · secondary-db')
  const pendingDownload = page.waitForEvent('download')
  await button('Export failure evidence').click()
  const download = await pendingDownload
  const binary = fileURLToPath(import.meta.resolve('tsx/cli'))
  const entry = fileURLToPath(new URL('../../apps/cli/src/index.ts', import.meta.url))
  const result = JSON.parse(
    execFileSync(process.execPath, [binary, entry, 'verify-failure', await download.path()], {
      encoding: 'utf8',
      timeout: 15_000,
    }),
  )
  expect(result).toMatchObject({ pass: true, expected: { requestId: 'traffic:4', finishedMs: 470 } })
})

test('leaves latency and deltas unavailable when either comparison run has no successes', async ({
  page,
}) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 15_000 })
  const scenario = budgetBoundaryScenario(4)
  const withoutSuccess = {
    ...scenario,
    edges: scenario.edges.map((edge) => ({ ...edge, loss: 1 })),
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const apply = async (input: typeof scenario) => {
    await button('Scenario JSON').click()
    await page.locator('.cm-content').fill(JSON.stringify(input))
    await button('Apply JSON').click()
  }
  const metric = (name: string) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name, exact: true }) })
      .getByRole('cell')

  await apply(scenario)
  await button('Compare').click()
  await button('Pin current as baseline').click()
  await apply(withoutSuccess)
  await button('Compare').click()
  await page.getByLabel('Compare five seeds').check()
  await button('Run comparison').click()
  for (const name of ['Mean latency (ms)', 'P50 latency (ms)', 'P95 latency (ms)', 'P99 latency (ms)']) {
    await expect(metric(name)).toHaveText(['5', '—', '—', '—'])
  }
  await expect(metric('Failed requests')).toHaveText(['0', '1', '1', '—'])
  await expect(
    page.getByRole('region', { name: 'Paired seed results' }).getByRole('row').nth(1),
  ).toContainText('5 → —')

  await button('Replace baseline').click()
  await apply(scenario)
  await button('Compare').click()
  await button('Run comparison').click()
  await expect(metric('P95 latency (ms)')).toHaveText(['—', '5', '—', '—'])
})

test('maps a removed fault target and replays the downloaded experiment through the CLI', async ({
  page,
}) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const baseline = budgetBoundaryScenario(4)
  baseline.faults = [{ kind: 'down', target: 'app', atMs: 0 }]
  const setScenario = async (scenario: typeof baseline) => {
    await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
    await page.locator('.cm-content').fill(JSON.stringify(scenario))
    await page.getByRole('button', { name: 'Apply JSON' }).click()
  }
  const openCompare = () => page.getByRole('button', { name: 'Compare', exact: true }).click()
  await setScenario(baseline)
  await openCompare()
  await page.getByRole('button', { name: 'Pin current as baseline' }).click()
  await setScenario({
    ...baseline,
    faults: [],
    nodes: baseline.nodes.map((node) => (node.id === 'app' ? { ...node, id: 'replacement' } : node)),
    edges: baseline.edges.map((edge) => ({ ...edge, target: 'replacement' })),
  })
  await openCompare()
  const run = page.getByRole('button', { name: 'Run comparison', exact: true })
  await expect(run).toBeDisabled()
  await page.getByLabel('Replacement for app').selectOption('replacement')
  await page.getByLabel('Compare five seeds').check()
  await run.click()
  await expect(page.getByRole('region', { name: 'Paired seed results' }).getByRole('row')).toHaveCount(6)
  await page.getByRole('button', { name: 'Compare request', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Candidate trace' })).toContainText('replacement offline')

  const pendingDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export comparison' }).click()
  const download = await pendingDownload
  expect(download.suggestedFilename()).toBe('scalelab-comparison.json')
  const path = await download.path()
  const artifact = JSON.parse(await readFile(path, 'utf8'))
  expect(artifact.faultTargets).toEqual([{ from: 'app', to: 'replacement' }])
  const binary = fileURLToPath(import.meta.resolve('tsx/cli'))
  const entry = fileURLToPath(new URL('../../apps/cli/src/index.ts', import.meta.url))
  const replay = JSON.parse(
    execFileSync(process.execPath, [binary, entry, 'compare', path], { encoding: 'utf8', timeout: 15_000 }),
  )
  expect(replay).toMatchObject({ pass: true, matchesRecordedResults: true, results: artifact.results })
})

test('production worker runs, replays, traces, and compares architectures', async ({ page }) => {
  const failures: string[] = []
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(response.url())
  })
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:4173/')) failures.push(request.url())
  })
  await page.goto('/#workbench')
  await expect(page.getByLabel('Project name')).toHaveValue('E-commerce flash sale')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await expect(page.getByText('Checkout API A', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Step one event' }).click()
  await expect(page.getByText('1 events', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save replay checkpoint' }).click()
  await page.getByRole('button', { name: 'Dismiss notification' }).click()
  await page.getByRole('button', { name: 'Step one event' }).click()
  await expect(page.getByText('2 events', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Restore replay checkpoint' }).click()
  await expect(page.getByText('1 events', { exact: true })).toBeVisible()
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible({ timeout: 15_000 })
  const timeline = page.getByRole('tabpanel', { name: 'Timeline' })
  const firstEvent = await timeline.locator('tbody tr').first().textContent()
  await timeline.getByRole('button', { name: 'Older' }).click()
  await expect(timeline.locator('tbody tr').first()).not.toHaveText(firstEvent!)
  await timeline.getByRole('button', { name: 'Newer' }).click()
  await expect(timeline.locator('tbody tr').first()).toHaveText(firstEvent!)
  await page.getByRole('tab', { name: 'Charts' }).click()
  await expect(page.getByRole('img', { name: /P95 latency/ })).toBeVisible()
  await expect(page.locator('.chart canvas').first()).toBeVisible()
  if (process.env.SCALELAB_CAPTURE === '1') await page.screenshot({ path: 'apps/web/src/home/workbench.png' })
  await page.getByRole('tab', { name: 'Traces' }).click()
  await page.locator('.trace-list > button').filter({ hasText: 'success' }).first().click()
  await page.getByRole('button', { name: 'Highlight path' }).click()
  const pathLinks = page.locator('.react-flow__edge.highlight-link')
  await expect(pathLinks).toHaveCount(3)
  const pathIds = await pathLinks.evaluateAll((edges) => edges.map((edge) => edge.getAttribute('data-id')))
  const checkout = pathIds.includes('link-gateway-checkout-a') ? 'checkout-a' : 'checkout-b'
  expect(pathIds).toEqual(
    expect.arrayContaining(['link-traffic-gateway', `link-gateway-${checkout}`, `link-${checkout}-database`]),
  )
  await expect(page.locator(`.react-flow__node[data-id="${checkout}"] .architecture-card`)).toHaveClass(
    /emphasized/,
  )
  await page.getByRole('button', { name: 'Clear highlight' }).click()
  await expect(pathLinks).toHaveCount(0)
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByRole('button', { name: 'Pin current as baseline' }).click()
  await page.getByRole('button', { name: 'Dismiss notification' }).click()
  await page.getByText('Checkout API A', { exact: true }).first().click()
  await page.getByLabel('Instances', { exact: true }).fill('3')
  await page.getByLabel('Instances', { exact: true }).press('Enter')
  await page.getByText('Checkout API B', { exact: true }).first().click()
  await page.getByLabel('Instances', { exact: true }).fill('3')
  await page.getByLabel('Instances', { exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByLabel('Compare five seeds').check()
  await page.getByRole('button', { name: 'Run comparison' }).click()
  await expect(page.getByRole('rowheader', { name: 'Successful throughput' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Paired seed results' }).getByRole('row')).toHaveCount(6)
  await expect(page.getByRole('columnheader', { name: 'Rejections A → B' })).toBeVisible()
  const requestId = await page
    .getByRole('region', { name: 'Request comparison' })
    .getByLabel('Request ID', { exact: true })
    .inputValue()
  await page.getByRole('button', { name: 'Compare request', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Baseline trace' })).toContainText(requestId)
  await expect(page.getByRole('region', { name: 'Candidate trace' })).toContainText(requestId)
  await page.getByRole('button', { name: 'Compare request at database' }).click()
  await expect(page.getByRole('region', { name: 'Candidate trace' })).toContainText('database queue-full')
  if (process.env.SCALELAB_CAPTURE === '1') await page.screenshot({ path: 'docs/screenshots/comparison.png' })
  expect(failures).toEqual([])
})

test('reduces the observed client failure with its request and route selected', async ({ page }) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const scenario = budgetBoundaryScenario(4)
  scenario.faults = [{ kind: 'down', target: 'app', atMs: 0 }]
  await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
  await page.locator('.cm-content').fill(JSON.stringify(scenario))
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Traces' }).click()
  await page.getByRole('button', { name: 'traffic:1 offline' }).click()
  await page.getByRole('button', { name: 'Reduce this failure' }).click()
  const dialog = page.getByRole('dialog', { name: 'Minimize failure scenario' })
  await expect(dialog.getByLabel('Failure location')).toHaveValue('app')
  await expect(dialog.getByLabel('Request ID (optional)')).toHaveValue('traffic:1')
  await expect(dialog.getByLabel('Preserve observed route')).toBeChecked()
  await dialog.getByRole('button', { name: 'Reduce schedule' }).click()
  await expect(dialog.getByText('Matching failure trace').locator('..')).toContainText('link-traffic-app')
  const pendingDownload = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export failure evidence' }).click()
  const download = await pendingDownload
  expect(download.suggestedFilename()).toBe('scalelab-failure.json')
  const binary = fileURLToPath(import.meta.resolve('tsx/cli'))
  const entry = fileURLToPath(new URL('../../apps/cli/src/index.ts', import.meta.url))
  const verified = JSON.parse(
    execFileSync(process.execPath, [binary, entry, 'verify-failure', await download.path()], {
      encoding: 'utf8',
      timeout: 15_000,
    }),
  )
  expect(verified).toMatchObject({
    pass: true,
    expected: { requestId: 'traffic:1', outcome: 'offline', target: 'app', path: ['link-traffic-app'] },
  })
  await dialog.getByRole('button', { name: 'Apply reduced schedule' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Faults (1)' })).toBeVisible()
})

test('stops playback, edits faults, and reduces the recorded scenario', async ({ page }) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Stop simulation' }).click()
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Faults', exact: true }).click()
  const schedule = page.getByRole('dialog', { name: 'Fault schedule' })
  await schedule.getByLabel('Action').selectOption('down')
  await schedule.getByLabel('Target').selectOption('checkout-a')
  await schedule.getByLabel('Virtual time (ms)').fill('500')
  await schedule.getByLabel('Virtual time (ms)').press('Tab')
  await schedule.getByRole('button', { name: 'Add to schedule' }).click()
  await expect(page.getByRole('button', { name: 'Faults (1)' })).toBeVisible()
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  await page.getByRole('button', { name: 'Minimize failure scenario' }).click()
  await page.getByLabel('Failure location').selectOption('checkout-a')
  await page.getByRole('button', { name: 'Reduce schedule' }).click()
  await expect(page.getByRole('button', { name: 'Export reduced scenario' })).toBeVisible()
  await expect(page.getByText('Matching failure trace', { exact: true }).locator('..')).toContainText(
    'checkout-a offline',
  )
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Saved projects' }).click()
  await page.getByRole('button', { name: 'Save project copy' }).click()
  await expect(page.getByRole('button', { name: 'Delete E-commerce flash sale' })).toBeVisible()
})

test('edits persist, JSON is validated, and theme survives reload', async ({ page }) => {
  await page.clock.install()
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000)
  await page.getByLabel('Project name').fill('Browser regression')
  await page.getByLabel('Project name').press('Enter')
  await expect(page.getByText('Saving draft', { exact: true })).toBeVisible()
  await page.clock.resume()
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await page.reload()
  await expect(page.getByLabel('Project name')).toHaveValue('Browser regression')
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible()
  const file = page.getByLabel('Import scenario file')
  await file.setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{bad'),
  })
  await expect(page.getByRole('status').filter({ hasText: 'Scenario is not valid JSON' })).toBeVisible()
  await page.getByRole('button', { name: 'Scenario JSON' }).click()
  await expect(page.getByRole('dialog', { name: /Scenario JSON/ })).toBeVisible()
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('measures, exports, and replays a scheduled crash', async ({ page }) => {
  await page.goto('/#workbench')
  await page.getByRole('button', { name: 'All examples' }).click()
  await page.getByRole('button', { name: 'Server crash and recovery' }).click()
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Faults (2)' }).click()
  await expect(page.getByText('down · checkout-a')).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  const seek = page.getByRole('slider', { name: 'Seek virtual time' })
  await page.getByRole('tab', { name: 'Failures' }).click()
  await page.getByRole('button', { name: 'Incident report' }).click()
  const report = page.getByRole('dialog', { name: 'Incident report' })
  await report.getByRole('button', { name: 'Generate report' }).click()
  const impact = report.getByRole('table', { name: 'Effect of scheduled changes' })
  await expect(
    impact
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'Failed requests' }) })
      .getByRole('cell'),
  ).toHaveText(['417', '727', '+310'])
  const failureCounts = report.getByRole('table', { name: 'Request failure breakdown' })
  await expect(
    failureCounts
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'offline' }) })
      .getByRole('cell'),
  ).toHaveText(['0', '43'])
  const reportDownload = page.waitForEvent('download')
  await report.getByRole('button', { name: 'Export report' }).click()
  const exported = await reportDownload
  expect(exported.suggestedFilename()).toBe('incident-report.json')
  expect(JSON.parse(await readFile(await exported.path(), 'utf8'))).toMatchObject({
    version: 1,
    scenario: { name: 'Server crash and recovery' },
    withoutSchedule: { state: 'finished', metrics: { failed: 417 } },
    withSchedule: { state: 'finished', metrics: { failed: 727 } },
    changes: [
      { time: 5400, detail: 'down' },
      { time: 8800, detail: 'up' },
    ],
  })
  await report.getByRole('button', { name: 'Replay down at 5.40s' }).click()
  await expect(seek).toHaveValue('5400')
  await expect(
    page.locator('.react-flow__node[data-id="checkout-a"] .architecture-card.emphasized .status-dot.failed'),
  ).toBeVisible()
  const downCell = page.getByRole('cell', { name: 'down', exact: true })
  const outage = page.getByRole('row').filter({ has: downCell })
  await outage.getByRole('button', { name: '5.40s', exact: true }).click()
  await expect(seek).toHaveValue('5400')
  await expect(downCell).toBeVisible()
  await seek.press('Home')
  await expect(seek).toHaveValue('0')
  await expect(downCell).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export scenario' }).click()
  expect((await download).suggestedFilename()).toBe('server-crash-and-recovery.json')

  await page.getByRole('button', { name: 'Simulation settings' }).click()
  const budget = page.getByLabel('Event budget', { exact: true })
  await budget.fill('2')
  await budget.press('Enter')
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Incident report' }).click()
  await report.getByRole('button', { name: 'Generate report' }).click()
  await expect(report.getByText(/A run reached a resource limit/)).toBeVisible()
  await expect(report.getByText('No recorded changes in this run.')).toBeVisible()
})
