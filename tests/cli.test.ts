import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { compareScenarios, createFailureReproduction, minimizeFaults } from '@scalelab/engine'
import { example } from '@scalelab/scenarios'
import { budgetBoundaryScenario, eventBudgetCases } from './fixtures/event-budget'
import { noLatencySamplesScenario } from './fixtures/precision-cases'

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

it.each(eventBudgetCases)(
  'reports $state with an event budget of $eventBudget',
  ({ eventBudget, state, processed, succeeded }) => {
    const directory = mkdtempSync(join(tmpdir(), 'scalelab-budget-'))
    const path = join(directory, 'scenario.json')
    try {
      writeFileSync(path, JSON.stringify(budgetBoundaryScenario(eventBudget)))
      const response = invoke('run', path)
      const pass = state === 'finished'
      expect(response.status).toBe(pass ? 0 : 1)
      expect(JSON.parse(response.stdout)).toMatchObject({
        pass,
        result: { state, processed, metrics: { succeeded } },
        invariants: [{ pass, actual: succeeded }],
      })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  },
  15_000,
)

it('reads a UTF-8 BOM and a scenario filename containing spaces and Unicode', () => {
  const directory = mkdtempSync(join(tmpdir(), 'scalelab-cli-'))
  const path = join(directory, 'Scénario de test.json')
  try {
    writeFileSync(path, `\uFEFF${JSON.stringify(example(1))}`, 'utf8')
    const response = invoke('run', path)
    expect(response.stderr).toBe('')
    expect(response.status).toBe(0)
    expect(JSON.parse(response.stdout)).toMatchObject({
      pass: true,
      result: { state: 'finished', metrics: { arrived: 480, succeeded: 477, p95Ms: 36 } },
    })
  } finally {
    rmSync(path)
  }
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

it('resolves the documented CLI path from the repository root', () => {
  const workspace = fileURLToPath(new URL('..', import.meta.url))
  const directory = mkdtempSync(join(workspace, '.cli-test-'))
  const path = join(directory, 'scenario.json')
  try {
    writeFileSync(path, JSON.stringify(budgetBoundaryScenario(4)))
    const response = spawnSync('pnpm', ['cli', 'run', relative(workspace, path)], {
      cwd: workspace,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      timeout: 15_000,
    })
    expect(response.error).toBeUndefined()
    expect(response.stderr).toBe('')
    expect(response.status).toBe(0)
    expect(response.stdout).toContain('"pass": true')
  } finally {
    rmSync(path, { force: true })
    rmdirSync(directory)
  }
}, 20_000)

it('reports no latency sample as a failed CLI assertion and verifies exact failure evidence', () => {
  const directory = mkdtempSync(join(tmpdir(), 'scalelab-evidence-'))
  const path = join(directory, 'failure.json')
  const scenario = noLatencySamplesScenario()
  try {
    writeFileSync(path, JSON.stringify(scenario))
    const run = invoke('run', path)
    expect(run.status).toBe(1)
    expect(JSON.parse(run.stdout)).toMatchObject({ pass: false, invariants: [{ actual: null, pass: false }] })

    const reduced = minimizeFaults(scenario, 'offline')
    const artifact = createFailureReproduction(reduced.scenario, reduced.witness)
    const replay = (input: typeof artifact) => {
      writeFileSync(path, JSON.stringify(input))
      return invoke('verify-failure', path)
    }
    const verified = replay(artifact)
    expect(verified.status).toBe(0)
    expect(JSON.parse(verified.stdout)).toMatchObject({ pass: true, trace: { outcome: 'offline' } })

    const changed = replay({ ...artifact, expected: { ...artifact.expected, finishedMs: 9 } })
    expect(changed.status).toBe(1)
    expect(JSON.parse(changed.stdout)).toMatchObject({ pass: false, differs: { finishedMs: true } })

    const partial = replay({ ...artifact, scenario: { ...artifact.scenario, eventBudget: 1 } })
    expect(partial.status).toBe(1)
    expect(JSON.parse(partial.stdout)).toMatchObject({ pass: false, state: 'budget' })

    const invalid = replay({ ...artifact, expected: { ...artifact.expected, finishedMs: -1 } })
    expect(invalid.status).toBe(2)
    expect(invalid.stderr).toContain('finishedMs')
  } finally {
    rmSync(path, { force: true })
    rmdirSync(directory)
  }
}, 60_000)

it('replays recorded seeds and distinguishes altered results and partial pairs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'scalelab-experiment-'))
  const path = join(directory, 'comparison.json')
  const scenario = budgetBoundaryScenario(4)
  const { experiment } = compareScenarios(scenario, scenario, 2)
  const replay = (input: typeof experiment) => {
    writeFileSync(path, JSON.stringify(input))
    const result = invoke('compare', path)
    expect(result.error).toBeUndefined()
    return result
  }
  try {
    const clean = replay(experiment)
    expect(clean.status).toBe(0)
    expect(JSON.parse(clean.stdout)).toMatchObject({
      pass: true,
      matchesRecordedResults: true,
      results: experiment.results,
    })
    const altered = structuredClone(experiment)
    altered.results[1].variant.failed++
    const mismatch = replay(altered)
    expect(mismatch.status).toBe(1)
    expect(JSON.parse(mismatch.stdout)).toMatchObject({ pass: false, differingSeeds: [experiment.seeds[1]] })
    const partialScenario = budgetBoundaryScenario(2)
    const partial = replay(compareScenarios(partialScenario, partialScenario).experiment)
    expect(partial.status).toBe(1)
    expect(JSON.parse(partial.stdout)).toMatchObject({
      pass: false,
      matchesRecordedResults: true,
      partialSeeds: [scenario.seed],
    })
    const wrongSeed = replay({ ...experiment, seeds: [...experiment.seeds].reverse() })
    expect(wrongSeed.status).toBe(2)
    expect(wrongSeed.stderr).toContain('start with the baseline seed')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}, 45_000)
