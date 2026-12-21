import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  Simulation,
  checkInvariants,
  compareScenarios,
  difference,
  findings,
  minimizeFaults,
  runScenario,
} from '@scalelab/engine'
import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { addCatalogCache, component, example, exampleNames, link } from '@scalelab/scenarios'
import { budgetBoundaryScenario } from './fixtures/event-budget'
import { noLatencySamplesScenario, replicaRecoveryScenario } from './fixtures/precision-cases'

const makeLink = (source: string, target: string, latencyMs = 0) => ({
  ...link(source, target),
  latencyMs,
  jitterMs: 0,
})
const traffic = (rate: number, timeoutMs = 200): Extract<ArchitectureNode, { type: 'traffic' }> => ({
  ...component('traffic', 't'),
  type: 'traffic',
  rate,
  timeoutMs,
  keySpace: 1,
  readRatio: 1,
  pattern: 'constant',
})
const app = (id: string, serviceMs: number, queue = 1): Extract<ArchitectureNode, { type: 'app' }> => ({
  ...component('app', id),
  type: 'app',
  serviceMs,
  queue,
  instances: 1,
  capacity: 1,
})
const minimal = (nodes: ArchitectureNode[], edges: Scenario['edges'], durationMs = 100): Scenario => ({
  version: 1,
  name: 'Test topology',
  seed: 42,
  durationMs,
  eventBudget: 50_000,
  nodes,
  edges,
  faults: [],
})
const single = (rate = 100, serviceMs = 1, queue = 1) =>
  minimal([traffic(rate), app('a', serviceMs, queue)], [makeLink('t', 'a')])

function detail(scenario: Scenario) {
  const engine = new Simulation(scenario)
  engine.advance()
  return engine
}

describe('specialized infrastructure components', () => {
  const source = { ...traffic(100), payloadBytes: 1000 }

  it('serves eligible reads at the CDN and forwards oversized payloads', () => {
    const cdn = { ...component('cdn', 'edge'), lookupMs: 1, maxObjectBytes: 1000 }
    const edges = [makeLink('t', 'edge'), makeLink('edge', 'origin')]
    const cached = detail(minimal([source, cdn, app('origin', 2)], edges, 40))
    expect(cached.snapshot().components.find((item) => item.id === 'edge')).toMatchObject({
      hits: 3,
      misses: 1,
    })
    expect(cached.trace('t:2')).toMatchObject({ started: 10, finished: 11 })

    const bypass = detail(minimal([source, { ...cdn, maxObjectBytes: 999 }, app('origin', 2)], edges, 40))
    expect(bypass.snapshot().components.find((item) => item.id === 'edge')).toMatchObject({
      hits: 0,
      misses: 4,
    })
    expect(bypass.snapshot().components.find((item) => item.id === 'origin')?.received).toBe(4)
  })

  it('adds byte transfer time to the appropriate object storage operation', () => {
    const store = { ...component('object-store', 'store'), readMs: 2, writeMs: 5, bytesPerMs: 100 }
    const edges = [makeLink('t', 'store')]
    expect(detail(minimal([source, store], edges)).trace('t:1')?.finished).toBe(12)
    expect(detail(minimal([{ ...source, readRatio: 0 }, store], edges)).trace('t:1')?.finished).toBe(15)
  })

  it('reuses warm serverless slots and cold starts after an outage or idle expiry', () => {
    const fn = { ...component('serverless', 'fn'), serviceMs: 2, coldStartMs: 4, idleMs: 15 }
    const edges = [makeLink('t', 'fn')]
    const scenario = minimal([source, fn], edges, 40)
    scenario.faults = [
      { atMs: 17, kind: 'down', target: 'fn' },
      { atMs: 19, kind: 'up', target: 'fn' },
    ]
    const engine = detail(scenario)
    expect([1, 2, 3].map((id) => engine.trace(`t:${id}`)?.finished)).toEqual([6, 12, 26])
    const sparse = detail(minimal([{ ...source, rate: 20 }, fn], edges, 120))
    const second = sparse.trace('t:2')!
    expect(second.finished! - second.started).toBe(6)
  })

  it('serializes the compressed payload on the downstream link', () => {
    const compressor = { ...component('compressor', 'zip'), serviceMs: 2, outputRatio: 0.25 }
    const edges = [makeLink('t', 'zip'), { ...makeLink('zip', 'a'), bandwidthKbps: 1000 }]
    const trace = detail(minimal([source, compressor, app('a', 1)], edges)).trace('t:1')
    expect(trace?.finished).toBe(5)
    expect(trace?.events).toContainEqual(expect.objectContaining({ detail: '1000 → 250 bytes' }))
  })

  it('paces traffic in FIFO order and rejects requests beyond the shaper queue', () => {
    const shaper = { ...component('shaper', 'pace'), rate: 25, queue: 2 }
    const engine = detail(
      minimal([source, shaper, app('a', 1)], [makeLink('t', 'pace'), makeLink('pace', 'a')]),
    )
    expect([1, 2, 3].map((id) => engine.trace(`t:${id}`)?.finished)).toEqual([2, 42, 82])
    expect(engine.trace('t:4')).toMatchObject({ outcome: 'queue-full' })
  })
})

describe('request timing and accounting', () => {
  it('accumulates fractional ramp arrivals and applies scheduled rate changes at the target tick', () => {
    const ramp = single()
    ramp.nodes[0] = { ...traffic(100), pattern: 'ramp' }
    expect(runScenario(ramp).metrics.arrived).toBe(9)
    const changed = single()
    changed.faults = [{ kind: 'traffic', target: 't', atMs: 50, value: 200 }]
    expect(runScenario(changed).metrics.arrived).toBe(15)
  })

  it('matches a hand-calculated one-slot FIFO with drops and pending work', () => {
    const simulation = detail({ ...single(100, 25, 1), durationMs: 60 })
    const result = simulation.snapshot()
    expect(result.metrics).toMatchObject({
      arrived: 6,
      succeeded: 2,
      failed: 2,
      pending: 2,
      averageMs: 32.5,
      p50Ms: 25,
      p95Ms: 40,
      dropped: 2,
      errorRate: 0.5,
    })
    expect(simulation.trace('t:2')?.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: 'queued', time: 10 }),
        expect.objectContaining({ stage: 'processing', time: 25 }),
        expect.objectContaining({ stage: 'completed', time: 50 }),
      ]),
    )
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
    expect(result.metrics).toMatchObject({
      succeeded: 10,
      incomingRps: 100,
      throughput: 100,
      p50Ms: 10,
      p95Ms: 10,
      p99Ms: 10,
      averageMs: 10,
    })
    expect(result.components[1].utilization).toBeCloseTo(0.7)
  })

  it('serializes simultaneous payloads on a bandwidth-limited link', () => {
    const scenario = single(200)
    scenario.nodes[0] = { ...traffic(200), payloadBytes: 1000 }
    scenario.edges[0] = { ...scenario.edges[0], latencyMs: 2, bandwidthKbps: 1000 }
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')).toMatchObject({ finished: 11 })
    expect(simulation.trace('t:2')).toMatchObject({ finished: 19 })
    expect(simulation.trace('t:2')?.events).toContainEqual(
      expect.objectContaining({
        stage: 'transfer',
        detail: expect.stringContaining('8 ms link queue · 8 ms serialization'),
      }),
    )
  })

  it('preserves conservation, bounds, and monotonic time across randomized inputs', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 500 }),
        fc.integer({ min: 1, max: 70 }),
        fc.integer({ min: 0, max: 12 }),
        fc.integer({ min: 1, max: 20 }),
        (rate, service, queue, budget) => {
          const scenario = single(rate, service, queue)
          const instance = new Simulation(scenario)
          let lastTime = 0
          while (instance.state === 'running') {
            instance.advance(scenario.durationMs, budget)
            const view = instance.snapshot(false)
            expect(view.time).toBeGreaterThanOrEqual(lastTime)
            expect(view.metrics.arrived).toBe(
              view.metrics.succeeded + view.metrics.failed + view.metrics.pending,
            )
            expect(view.components[1].active).toBeLessThanOrEqual(1)
            expect(view.components[1].queue).toBeLessThanOrEqual(queue)
            expect(
              Object.values(view.metrics)
                .filter((value) => typeof value === 'number')
                .every(Number.isFinite),
            ).toBe(true)
            lastTime = view.time
          }
          expect(instance.snapshot(false)).toEqual(runScenario(scenario))
        },
      ),
    )
  })

  it('agrees with an independent FIFO recurrence for random service and queue settings', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 80 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 1, max: 30 }),
        (service, queue, ticks) => {
          const durationMs = ticks * 10
          const scenario = { ...single(100, service, queue), durationMs }
          scenario.nodes[0] = traffic(100, 1000)
          const finishQueue: number[] = []
          const latencies: number[] = []
          let rejected = 0
          let pending = 0
          for (let start = 0; start < durationMs; start += 10) {
            while (finishQueue.length && finishQueue[0] <= start) finishQueue.shift()
            if (finishQueue.length === queue + 1) {
              rejected++
              continue
            }
            const finish = Math.max(start, finishQueue.at(-1) ?? 0) + service
            finishQueue.push(finish)
            if (finish <= durationMs) latencies.push(finish - start)
            else pending++
          }
          latencies.sort((first, second) => first - second)
          const result = runScenario(scenario).metrics
          expect(result).toMatchObject({
            arrived: ticks,
            failed: rejected,
            succeeded: latencies.length,
            pending,
            p50Ms: latencies[Math.ceil(latencies.length * 0.5) - 1] ?? 0,
            p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? 0,
            p99Ms: latencies[Math.ceil(latencies.length * 0.99) - 1] ?? 0,
          })
        },
      ),
    )
  })
})

describe('routing and component state', () => {
  const balanced = (strategy: 'round-robin' | 'least-connections' | 'random', aService = 1) =>
    minimal(
      [
        traffic(100),
        { ...component('balancer', 'lb'), type: 'balancer', strategy, healthAware: true },
        app('a', aService, 20),
        app('b', 1, 20),
      ],
      [makeLink('t', 'lb'), makeLink('lb', 'a'), makeLink('lb', 'b')],
    )

  it('distributes round-robin requests and skips unhealthy targets', () => {
    const scenario = balanced('round-robin')
    expect(
      runScenario(scenario)
        .components.slice(2)
        .map((node) => node.received),
    ).toEqual([5, 5])
    scenario.faults.push({ kind: 'down', target: 'a', atMs: 20 }, { kind: 'up', target: 'a', atMs: 100 })
    const result = runScenario(scenario)
    expect(result.components.slice(2).map((node) => node.received)).toEqual([1, 9])
    expect(result.metrics.failed).toBe(0)
  })

  it('uses least connections including in-flight reservations', () => {
    const scenario = balanced('least-connections', 60)
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')?.events).toContainEqual(
      expect.objectContaining({ stage: 'received', component: 'a' }),
    )
    expect(simulation.trace('t:2')?.events).toContainEqual(
      expect.objectContaining({ stage: 'received', component: 'b' }),
    )
    expect(simulation.snapshot().components[3].received).toBeGreaterThan(6)
  })

  it('repeats seeded random routes and reports an unavailable route when both targets fail', () => {
    const scenario = balanced('random')
    const routes = (model: Simulation) =>
      Array.from(
        { length: 10 },
        (_, index) =>
          model
            .trace(`t:${index + 1}`)
            ?.events.find((event) => event.stage === 'received' && event.component !== 'lb')?.component,
      )
    const first = routes(detail(scenario))
    expect(new Set(first)).toEqual(new Set(['a', 'b']))
    expect(routes(detail(scenario))).toEqual(first)
    scenario.faults = [
      { kind: 'down', target: 'a', atMs: 0 },
      { kind: 'down', target: 'b', atMs: 0 },
    ]
    expect(runScenario(scenario).metrics.failures.unroutable).toBe(10)
  })

  it('crashes queued and active work, then resumes service after recovery', () => {
    const scenario = single(100, 25, 10)
    scenario.faults = [
      { kind: 'down', target: 'a', atMs: 18 },
      { kind: 'up', target: 'a', atMs: 41 },
    ]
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
    scenario.faults = [
      { kind: 'partition', target, atMs: 5 },
      { kind: 'restore', target, atMs: 15 },
    ]
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')).toMatchObject({ outcome: 'partition', finished: 5 })
    expect(simulation.trace('t:2')).toMatchObject({ outcome: 'partition', finished: 10 })
    expect(simulation.trace('t:3')).toMatchObject({ outcome: 'success', finished: 41 })
    expect(simulation.snapshot().metrics.dropped).toBe(2)
  })

  it('applies changed latency and packet loss to subsequent transmissions only', () => {
    const scenario = single()
    const target = scenario.edges[0].id
    scenario.edges[0].latencyMs = 15
    scenario.faults = [
      { kind: 'latency', target, atMs: 5, value: 2 },
      { kind: 'loss', target, atMs: 15, value: 1 },
      { kind: 'loss', target, atMs: 25, value: 0 },
    ]
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')).toMatchObject({ outcome: 'success', finished: 16 })
    expect(simulation.trace('t:2')).toMatchObject({ outcome: 'success', finished: 13 })
    expect(simulation.trace('t:3')).toMatchObject({ outcome: 'packet-loss', finished: 20 })
    expect(simulation.trace('t:4')).toMatchObject({ outcome: 'success', finished: 33 })
  })

  it('admits queued work immediately on an instance scale-up', () => {
    const scenario = single(100, 40, 10)
    scenario.faults = [{ kind: 'scale', target: 'a', atMs: 15, value: 2 }]
    const simulation = detail(scenario)
    expect(simulation.trace('t:2')?.events).toContainEqual(
      expect.objectContaining({ stage: 'processing', time: 15 }),
    )
    expect(simulation.snapshot().components[1].instances).toBe(2)
  })

  it('scales under sustained utilization with a cooldown and bounded instances', () => {
    const scenario = { ...single(100, 50, 25), durationMs: 350 }
    scenario.nodes[1] = {
      ...app('a', 50, 25),
      type: 'app',
      autoscaling: {
        minimum: 1,
        maximum: 3,
        target: 0.8,
        periodMs: 25,
        cooldownMs: 75,
      },
    }
    const result = detail(scenario).snapshot()
    const decisions = result.failureTimeline.filter((event) => event.detail?.startsWith('Autoscaled'))
    expect(decisions.map((decision) => decision.time)).toEqual([25, 100])
    expect(result.components[1].instances).toBe(3)
  })

  it('refills gateway tokens by virtual time, including simultaneous requests', () => {
    const gateway: ArchitectureNode = { ...component('gateway', 'g'), type: 'gateway', rate: 100, burst: 1 }
    const scenario = minimal([traffic(200), gateway, app('a', 1)], [makeLink('t', 'g'), makeLink('g', 'a')])
    const result = runScenario(scenario)
    expect(result.metrics).toMatchObject({ arrived: 20, succeeded: 10, failed: 10, dropped: 10 })
    expect(result.metrics.failures['rate-limit']).toBe(10)
    expect(result.components[1]).toMatchObject({ received: 20, rejected: 10, finished: 10 })
  })

  it('enforces the database start rate independently from connection capacity', () => {
    const spec: ArchitectureNode = {
      ...component('database', 'd'),
      type: 'database',
      capacity: 2,
      queue: 50,
      readMs: 1,
      writeMs: 3,
      maxRps: 50,
    }
    const simulation = detail(minimal([traffic(100), spec], [makeLink('t', 'd')]))
    expect(simulation.snapshot().metrics).toMatchObject({ succeeded: 5, pending: 5 })
    expect(simulation.trace('t:2')?.events).toContainEqual(
      expect.objectContaining({ stage: 'processing', time: 20 }),
    )
  })
})

describe('cache', () => {
  it('serves hits before TTL and misses at the expiry boundary', () => {
    const spec: ArchitectureNode = {
      ...component('cache', 'c'),
      type: 'cache',
      entries: 2,
      ttlMs: 19,
      lookupMs: 1,
    }
    const scenario = minimal([traffic(100), spec, app('a', 1)], [makeLink('t', 'c'), makeLink('c', 'a')])
    const simulation = detail(scenario)
    expect(simulation.trace('t:1')?.events.some((event) => event.stage === 'miss')).toBe(true)
    expect(simulation.trace('t:2')?.events.some((event) => event.stage === 'hit')).toBe(true)
    expect(simulation.trace('t:3')?.events.some((event) => event.stage === 'miss')).toBe(true)
    expect(simulation.snapshot().metrics.cacheHitRatio).toBe(0.5)
  })

  it('uses LRU eviction and invalidates a key after a write', () => {
    const spec: ArchitectureNode = {
      ...component('cache', 'c'),
      type: 'cache',
      entries: 2,
      ttlMs: 1000,
      lookupMs: 1,
    }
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
      expect(trace.events.some((event) => event.stage === 'hit')).toBe(previous >= 0)
      keys.push(trace.key)
      if (keys.length > 2) {
        keys.shift()
        evictions++
      }
    }
    expect(evictions).toBeGreaterThan(0)
    expect(invalidated).toBeGreaterThan(0)
  })
})

describe('asynchronous infrastructure', () => {
  it('acknowledges enqueue before completion and keeps broker backlog bounded', () => {
    const broker: ArchitectureNode = {
      ...component('queue', 'q'),
      type: 'queue',
      backlog: 1,
      retries: 0,
      retryMs: 5,
    }
    const worker: ArchitectureNode = {
      ...component('worker', 'w'),
      type: 'worker',
      capacity: 1,
      serviceMs: 25,
    }
    const scenario = minimal([traffic(100), broker, worker], [makeLink('t', 'q'), makeLink('q', 'w')], 60)
    const simulation = detail(scenario)
    const metrics = simulation.snapshot().metrics
    expect(metrics).toMatchObject({
      arrived: 6,
      succeeded: 2,
      failed: 4,
      pending: 0,
      jobsAccepted: 2,
      jobsCompleted: 2,
      jobsFailed: 0,
      jobsPending: 0,
    })
    expect(simulation.trace('t:1')).toMatchObject({ outcome: 'success', finished: 0 })
    expect(simulation.trace('t:1:job')).toMatchObject({ parent: 't:1', outcome: 'success', finished: 25 })
  })

  it('retries an interrupted job and ignores the old completion', () => {
    const broker: ArchitectureNode = {
      ...component('queue', 'q'),
      type: 'queue',
      backlog: 10,
      retries: 2,
      retryMs: 10,
    }
    const worker: ArchitectureNode = {
      ...component('worker', 'w'),
      type: 'worker',
      capacity: 1,
      serviceMs: 25,
    }
    const scenario = minimal([traffic(20), broker, worker], [makeLink('t', 'q'), makeLink('q', 'w')], 100)
    scenario.faults = [
      { kind: 'down', target: 'w', atMs: 50 },
      { kind: 'up', target: 'w', atMs: 56 },
    ]
    const simulation = detail(scenario)
    expect(simulation.trace('t:1:job')).toMatchObject({ outcome: 'success', finished: 85 })
    expect(simulation.trace('t:1:job')?.events.filter((event) => event.stage === 'completed')).toHaveLength(1)
    const { jobsAccepted, jobsPending, jobsCompleted, jobsFailed } = simulation.snapshot().metrics
    expect(jobsAccepted).toBe(jobsPending + jobsCompleted + jobsFailed)
    expect(jobsCompleted).toBe(1)
  })

  it('releases each partitioned job transfer once and ignores arrivals from the previous link epoch', () => {
    const broker = { ...component('queue', 'q'), retries: 1, retryMs: 7 }
    const worker = { ...component('worker', 'w'), serviceMs: 1 }
    const workerLink = { ...makeLink('q', 'w'), latencyMs: 10 }
    const scenario = minimal([traffic(20), broker, worker], [makeLink('t', 'q'), workerLink], 72)
    scenario.faults = [
      { kind: 'partition', target: workerLink.id, atMs: 42 },
      { kind: 'restore', target: workerLink.id, atMs: 46 },
    ]
    const simulation = new Simulation(scenario)
    simulation.advance(50)
    const linkMetrics = () => simulation.snapshot().links.find(({ id }) => id === workerLink.id)
    expect(linkMetrics()).toMatchObject({ active: 1, transferred: 2, dropped: 1 })
    simulation.advance()
    expect(linkMetrics()).toMatchObject({ active: 0, transferred: 2, dropped: 1 })
    expect(simulation.trace('t:1:job')).toMatchObject({ outcome: 'success', finished: 60 })
  })

  it('counts stale replica reads and restores monotonic versions after recovery', () => {
    const reads = { ...traffic(100), id: 'reads' }
    const writes = { ...traffic(20), id: 'writes', readRatio: 0 } as ArchitectureNode
    const primary: ArchitectureNode = {
      ...component('database', 'd'),
      type: 'database',
      readMs: 1,
      writeMs: 1,
      capacity: 1,
      queue: 3,
      maxRps: 0,
    }
    const replica: ArchitectureNode = {
      ...component('replica', 'r'),
      type: 'replica',
      primary: 'd',
      readMs: 1,
      lagMs: 25,
      capacity: 1,
      queue: 3,
    }
    const scenario = minimal(
      [reads, writes, primary, replica],
      [makeLink('reads', 'r'), makeLink('writes', 'd')],
      200,
    )
    scenario.faults = [
      { kind: 'down', target: 'r', atMs: 100 },
      { kind: 'up', target: 'r', atMs: 120 },
    ]
    const simulation = detail(scenario)
    expect(simulation.trace('reads:7')?.events).toContainEqual(
      expect.objectContaining({
        stage: 'processed',
        detail: 'Stale read: replica version 0, primary version 1',
      }),
    )
    expect(simulation.trace('reads:9')?.events).toContainEqual(
      expect.objectContaining({
        stage: 'processed',
        detail: 'Replica version 1',
      }),
    )
    expect(simulation.snapshot().metrics.replicaReads).toBe(18)
    expect(simulation.snapshot().metrics.staleReads).toBeGreaterThan(0)
    expect(simulation.snapshot().metrics.replicationLagMs).toBeGreaterThan(0)
  })
})

describe('reproducibility and analysis', () => {
  it('delivers outstanding replica updates after the full recovery delay', () => {
    const simulation = new Simulation(replicaRecoveryScenario())
    simulation.advance(189)
    expect(simulation.snapshot().metrics.replicationLagMs).toBe(188)
    simulation.advance(190)
    expect(simulation.snapshot().metrics.replicationLagMs).toBe(0)
    simulation.advance()
    expect(simulation.trace('writes:1')).toMatchObject({ finished: 1, outcome: 'success' })
    expect(simulation.trace('reads:1')).toMatchObject({ finished: 111, outcome: 'success' })
    expect(simulation.trace('reads:1')?.events).toContainEqual(
      expect.objectContaining({ detail: 'Stale read: replica version 0, primary version 1' }),
    )
    expect(simulation.trace('reads:2')?.events).toContainEqual(
      expect.objectContaining({ time: 221, detail: 'Replica version 1' }),
    )
    expect(simulation.snapshot().metrics).toMatchObject({ replicaReads: 2, staleReads: 1 })
  })

  it('distinguishes unavailable latency from a measured percentile', () => {
    const scenario = noLatencySamplesScenario()
    const failed = runScenario(scenario)
    expect(failed.metrics).toMatchObject({ succeeded: 0, failed: 1 })
    expect(checkInvariants(scenario, failed)).toMatchObject([{ actual: null, pass: false }])

    const healthy = { ...scenario, faults: [] }
    const measured = runScenario(healthy)
    expect(measured.metrics).toMatchObject({ succeeded: 1, p95Ms: 5 })
    expect(checkInvariants(healthy, measured)).toMatchObject([{ actual: 5, pass: true }])
  })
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

  it('finalizes an exact-size batch and restores its checkpoint', () => {
    const scenario = budgetBoundaryScenario(3)
    const engine = new Simulation(scenario)
    expect(engine.advance(scenario.durationMs, 2)).toBe(2)
    expect(engine.state).toBe('running')
    expect(engine.time).toBe(2)
    expect(engine.advance(scenario.durationMs, 1)).toBe(1)
    expect(engine.state).toBe('finished')
    expect(engine.time).toBe(scenario.durationMs)
    expect(Simulation.restore(engine.checkpoint()).snapshot()).toEqual(engine.snapshot())
  })

  it('reports event-budget exhaustion without losing requests', () => {
    const result = runScenario({ ...example(), eventBudget: 2 })
    expect(result.state).toBe('budget')
    expect(result.processed).toBe(2)
    expect(result.metrics.arrived).toBe(result.metrics.pending)
  })

  it('keeps simultaneous workload order fixed across comparison variants', () => {
    const readers = { ...traffic(100), id: 'reader' }
    const writers = { ...traffic(100), id: 'writer', readRatio: 0 }
    const database = { ...component('database', 'db'), capacity: 1, queue: 0, readMs: 1, writeMs: 20 }
    const scenario = minimal(
      [readers, writers, database],
      [makeLink('reader', 'db'), makeLink('writer', 'db')],
      30,
    )
    const candidate = { ...scenario, nodes: [writers, database, readers] }
    expect(runScenario(candidate).metrics.averageMs).toBeGreaterThan(1)
    const comparison = compareScenarios(scenario, candidate)
    expect(comparison.baseline.metrics).toMatchObject({ succeeded: 3, averageMs: 1 })
    expect(comparison.variant.metrics).toEqual(comparison.baseline.metrics)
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
    scenario.faults = [
      { kind: 'up', atMs: 8, target: 'a' },
      { kind: 'down', atMs: 15, target: 'a' },
      { kind: 'up', atMs: 21, target: 'a' },
    ]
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
      expect(checkInvariants(scenario, result).every((rule) => rule.pass)).toBe(true)
    })
  })

  it('shows the flash sale bottleneck move from checkout to the database and improve with caching', () => {
    const base = example()
    const scaled = {
      ...base,
      nodes: base.nodes.map((node) => (node.type === 'app' ? { ...node, instances: 2 } : node)),
    }
    const first = runScenario(base)
    const second = runScenario(scaled)
    const third = runScenario(addCatalogCache(scaled))
    expect(first.components.find((component) => component.id === 'checkout-a')?.rejected).toBeGreaterThan(0)
    expect(first.components.find((component) => component.id === 'database')?.rejected).toBe(0)
    expect(second.components.find((component) => component.id === 'checkout-a')?.rejected).toBe(0)
    expect(second.components.find((component) => component.id === 'database')?.rejected).toBeGreaterThan(0)
    expect(third.metrics.cacheHitRatio).toBeGreaterThan(0.5)
    expect(third.metrics.succeeded).toBeGreaterThan(second.metrics.succeeded)
  })
})
