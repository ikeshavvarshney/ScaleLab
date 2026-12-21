import { describe, expect, it } from 'vitest'
import {
  comparisonFaultTargets,
  compareRequest,
  compareScenarios,
  createFailureReproduction,
  measuredMetric,
  minimizeFaults,
  runScenario,
  Simulation,
  verifyFailureReproduction,
} from '@scalelab/engine'
import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { component, example, exampleNames, link } from '@scalelab/scenarios'

function outages(count: number): Scenario {
  const nodes: ArchitectureNode[] = []
  const edges: Scenario['edges'] = []
  const faults: Scenario['faults'] = []
  for (let index = 0; index < count; index++) {
    const source = `source-${index}`
    const target = `server-${index}`
    nodes.push(
      { ...component('traffic', source), type: 'traffic', rate: 100, timeoutMs: 20 },
      { ...component('app', target), type: 'app', serviceMs: 1 },
    )
    edges.push({ ...link(source, target), latencyMs: 0, jitterMs: 0 })
    faults.push({ kind: 'down', target, atMs: 0 })
  }
  return { ...example(1), durationMs: 10, nodes, edges, faults }
}

it('distinguishes a measured zero-millisecond latency from a run without samples', () => {
  const scenario = outages(1)
  scenario.nodes[1] = component('queue', 'server-0')
  scenario.nodes.push(component('worker', 'worker'))
  scenario.edges.push({ ...link('server-0', 'worker'), latencyMs: 0, jitterMs: 0 })
  scenario.faults = []
  const measured = runScenario(scenario).metrics
  const missing = runScenario(outages(1)).metrics
  expect(measured.succeeded).toBe(1)
  expect(missing.succeeded).toBe(0)
  for (const key of ['averageMs', 'p50Ms', 'p95Ms', 'p99Ms'] as const) {
    expect(measuredMetric(measured, key)).toBe(0)
    expect(measuredMetric(missing, key)).toBeNull()
  }
  expect(measuredMetric(missing, 'succeeded')).toBe(0)
  expect(measuredMetric(undefined, 'p95Ms')).toBeNull()
})

describe('paired comparison', () => {
  it('explains equal aggregate results with different failed requests and isolates the overlapping faults', () => {
    const baseline = example(exampleNames.indexOf('Overlapping faults — secondary first'))
    const candidate = example(exampleNames.indexOf('Overlapping faults — reserve first'))
    expect(runScenario(baseline).metrics).toEqual(runScenario(candidate).metrics)
    const fourth = compareRequest(baseline, candidate, 'traffic:4')
    expect(fourth.divergence).toMatchObject({
      step: 4,
      baseline: { time: 390, stage: 'transfer', component: 'route-secondary' },
      candidate: { time: 390, stage: 'transfer', component: 'route-reserve' },
    })
    expect(fourth.baseline.trace?.outcome).toBe('timeout')
    expect(fourth.variant.trace?.outcome).toBe('success')
    expect(compareRequest(baseline, candidate, 'traffic:6')).toMatchObject({
      baseline: { trace: { outcome: 'success' } },
      variant: { trace: { outcome: 'timeout' } },
    })
    expect(compareRequest(baseline, candidate, 'traffic:1').divergence).toBeNull()

    const reduction = minimizeFaults(baseline, 'timeout', 1, {
      target: 'secondary-db',
      requestId: 'traffic:4',
      path: ['ingress', 'route-secondary', 'secondary-db'],
    })
    const { faults } = reduction.scenario
    expect(reduction.localMinimum).toBe(true)
    expect(faults).toEqual([
      { kind: 'partition', target: 'route-primary', atMs: 350 },
      { kind: 'latency', target: 'secondary-db', atMs: 350, value: 120 },
    ])
    const evidence = createFailureReproduction(reduction.scenario, reduction.witness)
    expect(verifyFailureReproduction(evidence)).toMatchObject({ pass: true, expected: { finishedMs: 470 } })
    for (const fault of faults) {
      expect(
        verifyFailureReproduction({ ...evidence, scenario: { ...evidence.scenario, faults: [fault] } }).pass,
      ).toBe(false)
    }
  })

  it('requires an explicit compatible remapping and preserves every fault on that target', () => {
    const baseline = outages(2)
    baseline.faults.push({ kind: 'up', target: 'server-0', atMs: 8 })
    const candidate = {
      ...baseline,
      faults: [],
      nodes: baseline.nodes.map((node) => (node.id === 'server-0' ? { ...node, id: 'replacement' } : node)),
      edges: baseline.edges.map((edge) =>
        edge.target === 'server-0' ? { ...edge, target: 'replacement' } : edge,
      ),
    }
    const [required] = comparisonFaultTargets(baseline, candidate)
    expect(required).toMatchObject({
      from: 'server-0',
      kinds: ['down', 'up'],
      choices: [{ id: 'replacement' }],
    })
    expect(() => compareScenarios(baseline, candidate)).toThrow(/Map baseline fault target server-0/)
    expect(() => compareScenarios(baseline, candidate, 1, [{ from: 'server-0', to: 'server-1' }])).toThrow(
      /cannot be mapped/,
    )
    expect(() =>
      compareScenarios(baseline, candidate, 1, [{ from: 'server-0', to: baseline.edges[0].id }]),
    ).toThrow(/cannot be mapped/)
    const mapping = [{ from: 'server-0', to: 'replacement' }]
    expect(() => compareScenarios(baseline, candidate, 1, [...mapping, ...mapping])).toThrow(
      /distinct baseline targets/,
    )
    expect(() =>
      compareScenarios(baseline, candidate, 1, [...mapping, { from: 'server-1', to: 'source-1' }]),
    ).toThrow(/Only missing or incompatible/)
    const result = compareScenarios(baseline, candidate, 2, mapping)
    expect(result.experiment.faultTargets).toEqual(mapping)
    expect(result.variant.metrics).toEqual(result.baseline.metrics)
    const paired = compareRequest(baseline, candidate, 'source-0:1', baseline.seed, mapping)
    expect(paired.variant.trace?.events.at(-1)).toMatchObject({ component: 'replacement', detail: 'offline' })
  })

  it('pairs five seeds, wraps at the uint32 boundary, and uses the original workload on both sides', () => {
    const baseline = { ...example(1), seed: 0xfffffffe }
    baseline.edges[0].loss = 0.2
    const candidate = { ...baseline, seed: 90, durationMs: 10 }
    const result = compareScenarios(baseline, candidate, 5)
    expect(result.seeds.map(({ seed }) => seed)).toEqual([0xfffffffe, 0xffffffff, 0, 1, 2])
    for (const pair of result.seeds) {
      expect(pair.baseline).toEqual(pair.variant)
      expect(pair.baseline.failed).toBe(runScenario({ ...baseline, seed: pair.seed }).metrics.failed)
    }
    expect(() => compareScenarios(baseline, candidate, 6)).toThrow(/one and five/)
    expect(compareScenarios({ ...baseline, eventBudget: 1 }, candidate, 2).seeds).toMatchObject([
      { baseline: { state: 'budget' }, variant: { state: 'budget' } },
      { baseline: { state: 'budget' }, variant: { state: 'budget' } },
    ])
  })

  it('replays the same early request after it has left the retained trace window', () => {
    const baseline = example()
    const candidate = {
      ...baseline,
      nodes: baseline.nodes.map((node) => (node.type === 'app' ? { ...node, instances: 2 } : node)),
    }
    const comparison = compareScenarios(baseline, candidate)
    const requestId = comparison.exampleRequest!
    const playback = new Simulation(baseline)
    playback.advance()
    expect(playback.trace(requestId)).toBeUndefined()
    const paired = compareRequest(baseline, candidate, requestId)
    expect(paired.baseline.trace).toMatchObject({ id: requestId, outcome: 'queue-full' })
    expect(paired.variant.trace).toMatchObject({
      id: requestId,
      started: paired.baseline.trace?.started,
      key: paired.baseline.trace?.key,
    })
    expect(paired.variant.trace?.outcome).toBe('success')
    expect(() => compareRequest(baseline, candidate, 'unknown:1')).toThrow(/client request ID/)
    expect(compareRequest(baseline, candidate, 'traffic:999999').baseline.trace).toBeUndefined()
  })
})

describe('scoped fault reduction', () => {
  it('preserves the selected request and terminal location instead of another offline failure', () => {
    const scenario = outages(2)
    const result = minimizeFaults(scenario, 'offline', 1, {
      target: 'server-0',
      requestId: 'source-0:1',
      path: ['link-source-0-server-0'],
    })
    expect(result.scenario.faults).toEqual([scenario.faults[0]])
    expect(result).toMatchObject({
      localMinimum: true,
      limitReached: false,
      witness: { id: 'source-0:1', outcome: 'offline' },
    })
    expect(result.witness.events.at(-1)).toMatchObject({ component: 'server-0', stage: 'failed' })
    expect(() =>
      minimizeFaults(scenario, 'offline', 1, { target: 'server-0', requestId: 'source-1:1' }),
    ).toThrow(/does not reproduce/)
    expect(() =>
      minimizeFaults(scenario, 'offline', 1, { target: 'server-0', path: ['link-source-1-server-1'] }),
    ).toThrow(/does not reproduce/)
  })

  it('reports the attempt limit without claiming it found a local minimum', () => {
    const scenario = outages(24)
    const result = minimizeFaults(scenario, 'offline', 24)
    expect(result).toMatchObject({ attempts: 32, limitReached: true, localMinimum: false })
    expect(result.scenario.faults).toEqual(scenario.faults)
  })
})

describe('portable failure evidence', () => {
  it('verifies exact evidence after the recorded request leaves recent history', () => {
    const scenario = { ...outages(1), durationMs: 12_000 }
    const requestId = 'source-0:1'
    const simulation = new Simulation(scenario)
    simulation.advance()
    expect(simulation.trace(requestId)).toBeUndefined()

    const { witness, scenario: reduced } = minimizeFaults(scenario, 'offline', 1, { requestId })
    const artifact = createFailureReproduction(reduced, witness)
    expect(verifyFailureReproduction(artifact)).toMatchObject({
      pass: true,
      state: 'finished',
      trace: { id: requestId, outcome: 'offline' },
      expected: { target: 'server-0', path: ['link-source-0-server-0'], finishedMs: 0 },
      differs: { outcome: false, target: false, path: false, finishedMs: false },
    })
    expect(
      verifyFailureReproduction({
        ...artifact,
        expected: { ...artifact.expected, path: ['different-link'] },
      }),
    ).toMatchObject({ pass: false, differs: { path: true, outcome: false } })
  })

  it('rejects unrelated failures and reports a missing or healthy request', () => {
    const scenario = outages(2)
    const { witness, scenario: reduced } = minimizeFaults(scenario, 'offline', 1, { requestId: 'source-0:1' })
    const artifact = createFailureReproduction(reduced, witness)
    expect(
      verifyFailureReproduction({
        ...artifact,
        scenario,
        expected: { ...artifact.expected, requestId: 'source-1:1' },
      }),
    ).toMatchObject({ pass: false, differs: { target: true, path: true, outcome: false } })
    expect(
      verifyFailureReproduction({
        ...artifact,
        expected: { ...artifact.expected, requestId: 'source-0:2' },
      }),
    ).toMatchObject({ pass: false, trace: null })
    const healthy = verifyFailureReproduction({ ...artifact, scenario: { ...reduced, faults: [] } })
    expect(healthy).toMatchObject({ pass: false, trace: { outcome: 'success' }, differs: { outcome: true } })
    expect(() => createFailureReproduction(reduced, healthy.trace!)).toThrow(/completed client failure/)
  })
})
