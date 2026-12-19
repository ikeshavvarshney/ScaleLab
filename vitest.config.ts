import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    coverage: {
      include: ['packages/engine/src/**/*.ts', 'packages/schema/src/**/*.ts'],
      reporter: ['text', 'html'],
    },
  },
})
