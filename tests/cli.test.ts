import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { example } from '../scenarios/catalog'

const binary = fileURLToPath(import.meta.resolve('tsx/cli'))
const entry = fileURLToPath(new URL('../apps/cli/src/index.ts', import.meta.url))
const invoke = (...args: string[]) =>
  spawnSync(process.execPath, [binary, entry, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
  })

it('reports a successful example run as JSON', () => {
  const response = invoke('run', 'example:1')
  expect(response.status).toBe(0)
  expect(JSON.parse(response.stdout)).toMatchObject({ pass: true, result: { state: 'finished' } })
}, 15_000)

it('distinguishes failed invariants from invalid files in process exit codes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'scalelab-cli-'))
  const path = join(directory, 'scenario.json')
  try {
    writeFileSync(path, '{bad')
    const invalid = invoke('run', path)
    expect(invalid.status).toBe(2)
    expect(invalid.stderr).toContain('not valid JSON')
    const scenario = example(1)
    scenario.invariants = [{ metric: 'succeeded', operator: '==', value: 0 }]
    writeFileSync(path, JSON.stringify(scenario))
    const failed = invoke('run', path)
    expect(failed.status).toBe(1)
    expect(JSON.parse(failed.stdout)).toMatchObject({ pass: false, invariants: [{ pass: false }] })
  } finally {
    rmSync(path)
  }
}, 25_000)
