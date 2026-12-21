import { expect, test } from '@playwright/test'
import { example } from '@scalelab/scenarios'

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
  const arrows = link.locator('.traffic-particle')
  await expect(arrows).toHaveCount(0)
  await page.getByLabel('Simulation speed').selectOption('0.5')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(arrows.first()).toBeAttached()
  await expect
    .poll(
      () =>
        link.evaluate(async (edge) => {
          const arrow = edge.querySelector<SVGGElement>('.traffic-particle')
          if (!arrow) return false
          let before = arrow.getCTM()?.e ?? 0
          for (let index = 0; index < 12 && arrow.isConnected; index++) {
            await new Promise(requestAnimationFrame)
            const after = arrow.getCTM()?.e ?? before
            if (after > before) return true
            before = after
          }
          return false
        }),
      { timeout: 3_000 },
    )
    .toBe(true)

  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(arrows).toHaveCount(0)
  await page.getByLabel('Simulation speed').selectOption('2')
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(link).toHaveClass(/partition-link/)
  await expect(arrows).toHaveCount(0)
  await page.getByRole('button', { name: 'Reset simulation' }).click()
  await expect(link).not.toHaveClass(/partition-link/)
  await expect(arrows).toHaveCount(0)
})

test('eases recorded progress and loops only the canvas after one pass', async ({ page }) => {
  const scenario = { ...example(1), durationMs: 1800 }
  const edge = scenario.edges[0]
  scenario.faults = [{ kind: 'partition', atMs: 1200, target: edge.id }]
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'canvas-loop.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  const seek = page.getByRole('slider', { name: 'Seek virtual time' })
  await expect(seek).toHaveAttribute('max', '1800')
  const ingress = page
    .getByRole('region', { name: 'Simulation metrics' })
    .locator('.metric strong span')
    .first()
  await ingress.evaluate((value) => {
    new MutationObserver(() => {
      const rate = Number(value.textContent)
      if (rate > 0 && rate < 79) value.setAttribute('data-interpolated', 'true')
    }).observe(value, { childList: true })
  })
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await page.waitForFunction(() =>
    document
      .querySelector('.recorded-progress-fill')
      ?.getAnimations()
      .some((animation) => animation.playState === 'running'),
  )
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  const timeline = page.getByRole('tabpanel', { name: 'Timeline' })
  const records = await timeline.locator('tbody').textContent()
  const eventCount = await page.locator('.event-count').textContent()
  const link = page.locator(`.react-flow__edge[data-id="${edge.id}"]`)
  const pauseLoop = page.getByRole('button', { name: 'Pause canvas loop' })
  await expect(pauseLoop).toBeVisible()
  await expect(link.locator('.traffic-particle').first()).toBeAttached()
  await expect(link).toHaveClass(/partition-link/)
  await expect(link.locator('.traffic-particle').first()).toBeAttached()
  await expect(seek).toHaveValue('1800')
  await expect(ingress).toHaveAttribute('data-interpolated', 'true')
  await expect(timeline.locator('tbody')).toHaveText(records!)
  await expect(page.locator('.event-count')).toHaveText(eventCount!)

  await pauseLoop.click()
  await expect(link.locator('.traffic-particle')).toHaveCount(0)
  await page.getByRole('button', { name: 'Play canvas loop' }).click()
  await expect(pauseLoop).toBeVisible()
  await seek.press('Home')
  await expect(seek).toHaveValue('0')
  await expect(pauseLoop).toHaveCount(0)
})

test('respects reduced motion while showing link activity and recorded progress', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible({ timeout: 15_000 })
  const scenario = { ...example(1), durationMs: 1800 }
  await page.getByLabel('Import scenario file').setInputFiles({
    name: 'reduced-motion.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)),
  })
  const seek = page.getByRole('slider', { name: 'Seek virtual time' })
  await expect(seek).toHaveAttribute('max', '1800')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.locator('.react-flow__edge.active-link').first()).toBeAttached()
  await expect(page.locator('.traffic-particle')).toHaveCount(0)
  await expect(page.locator('.recorded-progress-fill')).toHaveCSS('transition-duration', '0s')
  await expect(page.getByText('Run complete', { exact: true })).toBeVisible()
  await expect(seek).toHaveValue('1800')
  const playLoop = page.getByRole('button', { name: 'Play canvas loop' })
  await expect(playLoop).toBeVisible()
  await playLoop.click()
  await expect(page.locator('.react-flow__edge.active-link').first()).toBeAttached()
  await expect(page.locator('.traffic-particle')).toHaveCount(0)
})

test('expands the canvas when telemetry is collapsed and fits narrow screens', async ({ page }) => {
  await page.goto('/#workbench')
  await expect(page.getByText('Saved locally', { exact: true })).toBeVisible()
  const canvas = page.locator('.canvas')
  const originalHeight = (await canvas.boundingBox())!.height
  await page.getByRole('button', { name: 'Collapse telemetry' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Timeline' })).toBeHidden()
  expect((await canvas.boundingBox())!.height).toBeGreaterThan(originalHeight + 60)
  await page.getByRole('tab', { name: 'Charts' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Charts' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  const library = await page.getByRole('heading', { name: 'Workspace' }).boundingBox()
  const telemetry = await page.getByRole('region', { name: 'Simulation observability' }).boundingBox()
  expect(telemetry!.y).toBeGreaterThan((await canvas.boundingBox())!.y)
  expect(library!.y).toBeGreaterThan(telemetry!.y)
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeVisible()
})
