import { defineConfig } from '@playwright/test'

const firefox = process.env.SCALELAB_BROWSER === 'firefox'

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  workers: firefox ? 1 : 2,
  timeout: 45_000,
  use: {
    browserName: firefox ? 'firefox' : 'chromium',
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
