import { expect, test } from '@playwright/test'
import { example } from '../../scenarios/catalog'

test('opens the workbench from the homepage and keeps the draft when returning', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('See where your system breaks.')
  const preview = page.getByRole('img', { name: /workbench showing the flash sale/ })
  await expect(preview).toBeVisible()
  expect(
    await preview.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth)),
  ).toBeGreaterThan(0)
  const favicon = await page.request.get('/favicon.svg')
  expect(favicon.ok()).toBe(true)
  expect(favicon.headers()['content-type']).toContain('image/svg+xml')
  await page.getByRole('link', { name: 'How it works' }).click()
  await expect(page).toHaveURL(/#features$/)
  await expect(page.getByRole('heading', { name: 'Inject failures' })).toBeInViewport()
  await page.getByRole('link', { name: 'Open workbench' }).click()
  await expect(page).toHaveURL(/#workbench$/)
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const projectName = page.getByLabel('Project name')
  await projectName.fill('Draft from workbench')
  await projectName.press('Enter')
  await page.getByRole('link', { name: 'ScaleLab home' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goBack()
  await expect(projectName).toHaveValue('Draft from workbench')
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  expect(errors).toEqual([])
})

test('moves sampled requests along active links and stops drawing them on pause or partition', async ({
  page,
}) => {
  const scenario = example(1)
  const edge = scenario.edges[0]
  scenario.faults = [{ kind: 'partition', atMs: 2000, target: edge.id }]
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'traffic-flow.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  await expect(page.getByLabel('Project name')).toHaveValue(scenario.name)
  const link = page.locator(`.react-flow__edge[data-id="${edge.id}"]`)
  const dots = link.locator('.traffic-particles circle')
  await expect(dots).toHaveCount(0)
  await page.getByLabel('Simulation speed').selectOption('0.5')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(dots.first()).toBeAttached()
  const first = dots.first()
  const position = (dot: SVGCircleElement) => {
    const transform = dot.getCTM()
    return transform ? [transform.e, transform.f] : undefined
  }
  const before = await first.evaluate(position)
  expect(before).toBeDefined()
  await expect.poll(() => first.evaluate(position)).not.toEqual(before)

  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(dots).toHaveCount(0)
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(link).toHaveClass(/partition-link/)
  await expect(dots).toHaveCount(0)
  await page.getByRole('button', { name: 'Reset simulation' }).click()
  await expect(link).not.toHaveClass(/partition-link/)
  await expect(dots).toHaveCount(0)
})

test('shows link activity without moving particles in reduced-motion mode', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.react-flow__edge.active-link').first()).toBeAttached()
  await expect(page.locator('.traffic-particles')).toHaveCount(0)
})
