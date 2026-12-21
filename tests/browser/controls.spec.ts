import { expect, test, type Page } from '@playwright/test'
import { example } from '@scalelab/scenarios'
import { budgetBoundaryScenario, eventBudgetCases } from '../fixtures/event-budget'
import { noLatencySamplesScenario, replicaRecoveryScenario } from '../fixtures/precision-cases'

async function ready(page: Page) {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
}

test('keeps the pre-outage replica write stale until the recovery delay passes', async ({ page }) => {
  await ready(page)
  await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
  await page.locator('.cm-content').fill(JSON.stringify(replicaRecoveryScenario()))
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Traces' }).click()
  await page.getByRole('button', { name: 'reads:1 success' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Traces' })).toContainText(
    'Stale read: replica version 0, primary version 1',
  )
  await page.getByRole('button', { name: 'reads:2 success' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Traces' })).toContainText('Replica version 1')
})

test('fails a P95 assertion when all requests fail', async ({ page }) => {
  await ready(page)
  await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
  await page.locator('.cm-content').fill(JSON.stringify(noLatencySamplesScenario()))
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  const latency = page
    .getByRole('region', { name: 'Simulation metrics' })
    .locator('.metric', { hasText: 'P95 latency' })
  await expect(latency.locator('strong')).toHaveText('—')
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  await expect(page.getByRole('dialog', { name: 'Simulation settings' })).toContainText(
    'Fail · no successful requests to measure',
  )
})

test('pauses, changes speed, resets, and reports budget exhaustion', async ({ page }) => {
  await ready(page)
  const events = page.locator('.event-count')
  await page.getByLabel('Simulation speed').selectOption('0.25')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(events).not.toHaveText('0 events')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
  const paused = await events.textContent()
  await expect(events).toHaveText(paused!)
  await page.getByRole('button', { name: 'Reset simulation' }).click()
  await expect(events).toHaveText('0 events')
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  const budget = page.getByLabel('Event budget', { exact: true })
  await budget.fill('2')
  await budget.press('Enter')
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Resource limit reached', { exact: true })).toBeVisible()
  await expect(events).toHaveText('2 events')
})

for (const { eventBudget, state, processed, succeeded } of eventBudgetCases) {
  test(`agrees on playback and comparison with an event budget of ${eventBudget}`, async ({ page }) => {
    await ready(page)
    await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
    await page.locator('.cm-content').fill(JSON.stringify(budgetBoundaryScenario(eventBudget)))
    await page.getByRole('button', { name: 'Apply JSON' }).click()

    const finished = state === 'finished'
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(
      page.getByText(finished ? 'Run complete' : 'Resource limit reached', { exact: true }),
    ).toBeVisible()
    await expect(page.locator('.event-count')).toHaveText(`${processed} events`)
    if (finished) {
      await page.getByRole('button', { name: 'Simulation settings' }).click()
      await expect(page.getByText(`Pass · observed ${succeeded}`, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Close dialog' }).click()
    }

    await page.getByRole('button', { name: 'Compare', exact: true }).click()
    await page.getByRole('button', { name: 'Pin current as baseline' }).click()
    await page.getByRole('button', { name: 'Compare', exact: true }).click()
    await page.getByRole('button', { name: 'Run comparison' }).click()
    await expect(page.getByRole('rowheader', { name: 'Successful throughput' })).toBeVisible()
    const partial = page.getByText('A run exhausted its resource budget. These results are partial.')
    await expect(partial).toHaveCount(finished ? 0 : 1)
  })
}

test('edits and validates scenario JSON and keeps the edit in undo history', async ({ page }) => {
  await ready(page)
  await page.getByRole('button', { name: 'Scenario JSON', exact: true }).click()
  const editor = page.locator('.cm-content')
  await expect(editor).toBeVisible()
  await editor.fill('{ broken')
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await expect(page.getByRole('alert')).toHaveText('Scenario is not valid JSON')
  await editor.fill(JSON.stringify({ ...example(), name: 'Edited JSON' }))
  await page.getByRole('button', { name: 'Apply JSON' }).click()
  await expect(page.getByLabel('Project name')).toHaveValue('Edited JSON')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByLabel('Project name')).toHaveValue('E-commerce flash sale')
})

test('checks saved regression assertions, opens and deletes a saved copy, and opens Help', async ({
  page,
}) => {
  await ready(page)
  await page.getByRole('button', { name: 'Client and server', exact: true }).click()
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Simulation settings' })
  await settings.getByLabel('Metric').selectOption('timeouts')
  await settings.getByLabel('Operator').selectOption('==')
  await settings.getByLabel('Expected value').fill('1')
  await settings.getByRole('button', { name: 'Add assertion' }).click()
  await expect(settings.getByText('timeouts == 1', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByLabel('Simulation speed').selectOption('8')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Simulation settings' }).click()
  await expect(settings.getByText(/Fail.*observed 0/)).toBeVisible()
  await settings
    .getByRole('listitem')
    .filter({ hasText: 'timeouts == 1' })
    .getByRole('button', { name: 'Remove' })
    .click()
  await expect(settings.getByText('timeouts == 1', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Close dialog' }).click()

  await page.getByRole('button', { name: 'Saved projects' }).click()
  await page.getByRole('button', { name: 'Save project copy' }).click()
  await expect(page.getByRole('button', { name: 'Delete Client and server' })).toBeVisible()
  await page.getByLabel('Project name').fill('Unsaved copy name')
  await page.getByLabel('Project name').press('Enter')
  await page.locator('.project-list').getByRole('button', { name: 'Client and server', exact: true }).click()
  await expect(page.getByLabel('Project name')).toHaveValue('Client and server')
  await page.getByRole('button', { name: 'Delete Client and server' }).click()
  await expect(page.getByRole('button', { name: 'Delete Client and server' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Help', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'ScaleLab workspace' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
