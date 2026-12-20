import { defineConfig } from '@playwright/test'

const requestedBrowser = process.env.SCALELAB_BROWSER
const browserName =
  requestedBrowser === 'firefox' || requestedBrowser === 'webkit' ? requestedBrowser : 'chromium'

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  workers: browserName === 'chromium' ? 2 : 1,
  timeout: 45_000,
  use: {
    browserName,
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1366, height: 768 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm build && pnpm preview --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
    timeout: 120_000,
  },
})
