import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { Simulation, checkInvariants, compareScenarios, difference, findings, minimizeFaults, runScenario } from '@scalelab/engine'
import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { component, example, exampleNames, link } from '../scenarios/catalog'

const makeLink = (source: string, target: string, latencyMs = 0) => ({ ...link(source, target), latencyMs, jitterMs: 0 })
const traffic = (rate: number, timeoutMs = 200): ArchitectureNode => ({
  ...component('traffic', 't'), type: 'traffic', rate, timeoutMs, keySpace: 1,
  readRatio: 1, pattern: 'constant',
})
const app = (id: string, serviceMs: number, queue = 1): ArchitectureNode => ({
  ...component('app', id), type: 'app', serviceMs, queue, instances: 1, capacity: 1,
})
const minimal = (nodes: ArchitectureNode[], edges: Scenario['edges'], durationMs = 100): Scenario => ({
  version: 1, name: 'Test topology', seed: 42, durationMs, eventBudget: 50_000, nodes, edges, faults: [],
})
const single = (rate = 100, serviceMs = 1, queue = 1) => minimal(
  [traffic(rate), app('a', serviceMs, queue)], [makeLink('t', 'a')],
)

function detail(scenario: Scenario) {
  const engine = new Simulation(scenario)
  engine.advance()
  return engine
}

describe('request timing and accounting', () => {
  it('matches a hand-calculated one-slot FIFO with drops and pending work', () => {
    const simulation = detail({ ...single(100, 25, 1), durationMs: 60 })
    const result = simulation.snapshot()
    expect(result.metrics).toMatchObject({
      arrived: 6, succeeded: 2, failed: 2, pending: 2, averageMs: 32.5,
      p50Ms: 25, p95Ms: 40, dropped: 2, errorRate: 0.5,
    })
    expect(simulation.trace('t:2')?.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: 'queued', time: 10 }),
      expect.objectContaining({ stage: 'processing', time: 25 }),
      expect.objectContaining({ stage: 'completed', time: 50 }),
    ]))
    expect(result.components[1]).toMatchObject({ active: 1, queue: 1, peakQueue: 1, rejected: 2 })
  })

  it('makes timeouts win ties and discards stale completion events', () => {
    const scenario = single(100, 10, 0)
    scenario.nodes[0] = traffic(100, 10)
    const result = runScenario(scenario)
    expect(result.metrics).toMatchObject({ arrived: 10, succeeded: 0, failed: 10, timeouts: 10, pending: 0 })
    expect(result.components[1]).toMatchObject({ finished: 0, active: 0 })
  })

  it('measures link and service latency without wall-clock timing', () => {
    const scenario = single(100, 7)
    scenario.edges[0].latencyMs = 3
    const result = runScenario(scenario)
    expect(result.metrics).toMatchObject({ succeeded: 10, incomingRps: 100, throughput: 100,
      p50Ms: 10, p95Ms: 10, p99Ms: 10, averageMs: 10 })
    expect(result.components[1].utilization).toBeCloseTo(0.7)
  })

  it('preserves conservation, bounds, and monotonic time across randomized inputs', () => {
    fc.assert(fc.property(
      fc.integer({ min: 10, max: 500 }), fc.integer({ min: 1, max: 70 }), fc.integer({ min: 0, max: 12 }),
      fc.integer({ min: 1, max: 20 }),
      (rate, service, queue, budget) => {
        const scenario = single(rate, service, queue)
        const instance = new Simulation(scenario)
        let lastTime = 0
        while (instance.state === 'running') {
          instance.advance(scenario.durationMs, budget)
          const view = instance.snapshot(false)
          expect(view.time).toBeGreaterThanOrEqual(lastTime)
          expect(view.metrics.arrived).toBe(view.metrics.succeeded + view.metrics.failed + view.metrics.pending)
          expect(view.components[1].active).toBeLessThanOrEqual(1)
          expect(view.components[1].queue).toBeLessThanOrEqual(queue)
          expect(Object.values(view.metrics).filter(value => typeof value === 'number').every(Number.isFinite)).toBe(true)
          lastTime = view.time
        }
        expect(instance.snapshot(false)).toEqual(runScenario(scenario))
      },
    ))
  })
})

describe('routing and component state', () => {
  const balanced = (strategy: 'round-robin' | 'least-connections' | 'random', aService = 1) => minimal(
    [traffic(100), { ...component('balancer', 'lb'), type: 'balancer', strategy, healthAware: true },
      app('a', aService, 20), app('b', 1, 20)],
    [makeLink('t', 'lb'), makeLink('lb', 'a'), makeLink('lb', 'b')],
  )

  it('distributes round-robin requests and skips unhealthy targets', () => {
    const scenario = balanced('round-robin')
    expect(runScenario(scenario).components.slice(2).map(node => node.received)).toEqual([5, 5])
    scenario.faults.push({ kind: 'down', target: 'a', atMs: 20 }, { kind: 'up', target: 'a', atMs: 100 })
    const result = runScenario(scenario)
    expect(result.components.slice(2).map(node => node.received)).toEqual([1, 9])
    expect(result.metrics.failed).toBe(0)
  })

  it('uses least connections including in-flight reservations', () => {
    const scenario = balanced('least-connections', 60)
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')?.events).toContainEqual(expect.objectContaining({ stage: 'received', component: 'a' }))
    expect(simulation.trace('t:2')?.events).toContainEqual(expect.objectContaining({ stage: 'received', component: 'b' }))
    expect(simulation.snapshot().components[3].received).toBeGreaterThan(6)
  })

  it('crashes queued and active work, then resumes service after recovery', () => {
    const scenario = single(100, 25, 10)
    scenario.faults = [{ kind: 'down', target: 'a', atMs: 18 }, { kind: 'up', target: 'a', atMs: 41 }]
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')).toMatchObject({ outcome: 'offline', finished: 18 })
    expect(simulation.trace('t:2')).toMatchObject({ outcome: 'offline', finished: 18 })
    expect(simulation.trace('t:5')).toMatchObject({ outcome: 'offline', finished: 40 })
    expect(simulation.trace('t:6')).toMatchObject({ outcome: 'success', finished: 75 })
  })

  it('drops in-flight traffic on partition and lets subsequent traffic through after restore', () => {
    const scenario = single()
    scenario.edges[0].latencyMs = 20
    const target = scenario.edges[0].id
    scenario.faults = [{ kind: 'partition', target, atMs: 5 }, { kind: 'restore', target, atMs: 15 }]
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')).toMatchObject({ outcome: 'partition', finished: 5 })
    expect(simulation.trace('t:2')).toMatchObject({ outcome: 'partition', finished: 10 })
    expect(simulation.trace('t:3')).toMatchObject({ outcome: 'success', finished: 41 })
    expect(simulation.snapshot().metrics.dropped).toBe(2)
  })

  it('admits queued work immediately on an instance scale-up', () => {
    const scenario = single(100, 40, 10)
    scenario.faults = [{ kind: 'scale', target: 'a', atMs: 15, value: 2 }]
    const simulation = detail(scenario)
    expect(simulation.trace('t:2')?.events).toContainEqual(expect.objectContaining({ stage: 'processing', time: 15 }))
    expect(simulation.snapshot().components[1].instances).toBe(2)
  })

  it('enforces the database start rate independently from connection capacity', () => {
    const spec: ArchitectureNode = { ...component('database', 'd'), type: 'database',
      capacity: 2, queue: 50, readMs: 1, writeMs: 3, maxRps: 50 }
    const simulation = detail(minimal([traffic(100), spec], [makeLink('t', 'd')]))
    expect(simulation.snapshot().metrics).toMatchObject({ succeeded: 5, pending: 5 })
    expect(simulation.trace('t:2')?.events).toContainEqual(expect.objectContaining({ stage: 'processing', time: 20 }))
  })
})

describe('cache', () => {
  it('serves hits before TTL and misses at the expiry boundary', () => {
    const spec: ArchitectureNode = { ...component('cache', 'c'), type: 'cache', entries: 2, ttlMs: 19, lookupMs: 1 }
    const scenario = minimal([traffic(100), spec, app('a', 1)], [makeLink('t', 'c'), makeLink('c', 'a')])
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')?.events.some(event => event.stage === 'miss')).toBe(true)
    expect(simulation.trace('t:2')?.events.some(event => event.stage === 'hit')).toBe(true)
    expect(simulation.trace('t:3')?.events.some(event => event.stage === 'miss')).toBe(true)
    expect(simulation.snapshot().metrics.cacheHitRatio).toBe(0.5)
  })

  it('uses LRU eviction and invalidates a key after a write', () => {
    const spec: ArchitectureNode = { ...component('cache', 'c'), type: 'cache', entries: 2, ttlMs: 1000, lookupMs: 1 }
    const source = { ...traffic(100), keySpace: 4, readRatio: 0.75 } as ArchitectureNode
    const scenario = minimal([source, spec, app('a', 1)], [makeLink('t', 'c'), makeLink('c', 'a')], 500)
    const model = detail(scenario)
    const keys: number[] = []
    let evictions = 0
    let invalidated = 0
    for (let index = 1; index <= 50; index++) {
      const trace = model.trace(`t:${index}`)!
      const previous = keys.indexOf(trace.key)
      if (previous >= 0) keys.splice(previous, 1)
      if (trace.kind === 'write') {
        if (previous >= 0) invalidated++
        continue
      }
      expect(trace.events.some(event => event.stage === 'hit')).toBe(previous >= 0)
      keys.push(trace.key)
      if (keys.length > 2) { keys.shift(); evictions++ }
    }
    expect(evictions).toBeGreaterThan(0)
    expect(invalidated).toBeGreaterThan(0)
  })
})

describe('reproducibility and analysis', () => {
  it('restores the exact event position including simultaneous events', () => {
    const scenario = example(5)
    const first = new Simulation(scenario)
    for (let i = 0; i < 703; i++) first.step()
    const second = Simulation.restore(first.checkpoint())
    expect(second.snapshot()).toEqual(first.snapshot())
    first.advance()
    for (let time = second.time; time <= scenario.durationMs; time += 317) second.advance(time)
    second.advance()
    expect(second.snapshot()).toEqual(first.snapshot())
    expect(runScenario(scenario)).toEqual(runScenario(scenario))
  })

  it('reports event-budget exhaustion without losing requests', () => {
    const result = runScenario({ ...example(), eventBudget: 2 })
    expect(result.state).toBe('budget')
    expect(result.processed).toBe(2)
    expect(result.metrics.arrived).toBe(result.metrics.pending)
  })

  it('keeps baseline traffic and handles zero-denominator deltas', () => {
    const scenario = single()
    const candidate = { ...single(400), seed: 117, durationMs: 5000 }
    const result = compareScenarios(scenario, candidate)
    expect(result.baseline).toEqual(result.variant)
    expect(difference(0, 0)).toEqual({ absolute: 0, percentage: 0 })
    expect(difference(0, 12)).toEqual({ absolute: 12, percentage: null })
    expect(difference(20, 30)).toEqual({ absolute: 10, percentage: 50 })
  })

  it('minimizes faults while preserving a measurable failure', () => {
    const scenario = single()
    scenario.faults = [{ kind: 'up', atMs: 8, target: 'a' },
      { kind: 'down', atMs: 15, target: 'a' }, { kind: 'up', atMs: 21, target: 'a' }]
    const result = minimizeFaults(scenario, 'offline')
    expect(result.scenario.faults).toEqual([scenario.faults[1]])
    expect(result.localMinimum).toBe(true)
    expect(() => minimizeFaults(single(), 'offline')).toThrow(/does not reproduce/)
  })

  it('returns an evidence-backed bottleneck and passes all example invariants', () => {
    expect(findings(runScenario(single(100, 60, 1)))[0]).toMatchObject({ id: 'a', severity: 'critical' })
    exampleNames.forEach((_, index) => {
      const scenario = example(index)
      const result = runScenario(scenario)
      expect(result.state).toBe('finished')
      expect(checkInvariants(scenario, result).every(rule => rule.pass)).toBe(true)
    })
  })
})
