import { limits, parseScenario } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Link, Scenario } from '@scalelab/schema'
import { randomUnit, Scheduler, stableId } from './scheduler'
import { Ring } from './ring'
import type { Checkpoint, ComponentMetrics, EngineView, Failure, Metrics, Stage, TimelineEvent, Trace } from './model'

type Event =
  | { type: 'fault'; fault: Fault }
  | { type: 'arrival'; node: string }
  | { type: 'timeout'; request: string }
  | { type: 'receive'; request: string; edge: string; epoch: number }
  | { type: 'complete'; request: string; node: string }
  | { type: 'wake'; node: string }

interface Request {
  trace: Trace
  ordinal: number
  sourceHash: number
  hops: number
  location?: string
  fills: { node: string; epoch: number; revision: number }[]
}

interface NodeState {
  spec: ArchitectureNode
  hash: number
  offline: boolean
  epoch: number
  instances: number
  active: Set<string>
  queue: Set<string>
  utilizationMs: number
  lastChanged: number
  peakQueue: number
  received: number
  finished: number
  rejected: number
  cursor: number
  nextStart: number
  wakeAt?: number
  entries: Map<number, number>
  hits: number
  misses: number
  ordinal: number
  carry: number
  rate: number
}

interface LinkState {
  spec: Link
  hash: number
  latencyMs: number
  loss: number
  partitioned: boolean
  epoch: number
  inFlight: number
}

const trafficTick = 10
const priorities = { fault: 0, timeout: 1, receive: 2, complete: 2, wake: 2, arrival: 3 } satisfies Record<Event['type'], number>
const failureCounts = (): Record<Failure, number> => ({
  timeout: 0, offline: 0, unroutable: 0, partition: 0, 'packet-loss': 0, 'queue-full': 0,
})

export class Simulation {
  private readonly scenario: Scenario
  private readonly nodes = new Map<string, NodeState>()
  private readonly edges = new Map<string, LinkState>()
  private readonly downstream = new Map<string, LinkState[]>()
  private readonly caches: NodeState[] = []
  private readonly scheduler = new Scheduler<Event>()
  private readonly pending = new Map<string, Request>()
  private readonly transit = new Map<string, LinkState>()
  private readonly retained = new Map<string, Trace>()
  private readonly history = new Ring<TimelineEvent>(limits.history)
  private readonly latencies: Uint32Array
  private readonly failures = failureCounts()
  private readonly keyRevisions = new Map<number, number>()
  private arrived = 0
  private succeeded = 0
  private failed = 0
  private latencyTotal = 0
  private latencyRevision = -1
  private percentiles = [0, 0, 0]
  private clock = 0
  private eventCount = 0
  private status: EngineView['state'] = 'running'

  constructor(input: unknown) {
    this.scenario = parseScenario(input)
    this.latencies = new Uint32Array(Math.min(60_000, this.scenario.durationMs) + 1)
    for (const spec of this.scenario.nodes) {
      const state: NodeState = {
        spec, hash: stableId(spec.id), offline: false, epoch: 0,
        instances: spec.type === 'app' ? spec.instances : 1,
        active: new Set(), queue: new Set(), utilizationMs: 0, lastChanged: 0,
        peakQueue: 0, received: 0, finished: 0, rejected: 0, cursor: 0,
        nextStart: 0, entries: new Map(), hits: 0, misses: 0, ordinal: 0,
        carry: 0, rate: spec.type === 'traffic' ? spec.rate : 0,
      }
      this.nodes.set(spec.id, state)
      if (spec.type === 'traffic') this.schedule(0, { type: 'arrival', node: spec.id })
      if (spec.type === 'cache') this.caches.push(state)
    }
    for (const spec of this.scenario.edges) {
      const link: LinkState = {
        spec, hash: stableId(spec.id), partitioned: false, epoch: 0,
        latencyMs: spec.latencyMs, loss: spec.loss, inFlight: 0,
      }
      this.edges.set(spec.id, link)
      const list = this.downstream.get(spec.source) ?? []
      list.push(link)
      this.downstream.set(spec.source, list)
    }
    this.scenario.faults.forEach(fault => this.schedule(fault.atMs, { type: 'fault', fault }))
  }

  get time() { return this.clock }
  get processed() { return this.eventCount }
  get state() { return this.status }

  private schedule(time: number, event: Event) {
    if (time <= this.scenario.durationMs) this.scheduler.schedule(time, priorities[event.type], event)
  }

  step(): boolean {
    if (this.status !== 'running') return false
    if (this.eventCount >= this.scenario.eventBudget && this.scheduler.size) {
      this.status = 'budget'
      return false
    }
    const event = this.scheduler.pop()
    if (!event) {
      this.clock = this.scenario.durationMs
      this.status = 'finished'
      return false
    }
    this.clock = event.time
    this.eventCount++
    this.dispatch(event.payload)
    if (this.eventCount >= this.scenario.eventBudget && this.scheduler.size) this.status = 'budget'
    return true
  }

  advance(targetMs = this.scenario.durationMs, maxSteps = this.scenario.eventBudget) {
    if (!Number.isFinite(targetMs) || !Number.isSafeInteger(maxSteps) || maxSteps < 1) {
      throw new Error('Advance requires a finite time and a positive step budget')
    }
    const target = Math.min(this.scenario.durationMs, Math.max(this.clock, Math.floor(targetMs)))
    let count = 0
    while (this.status === 'running' && count < maxSteps) {
      const next = this.scheduler.peek()
      if (!next || next.time > target) {
        this.clock = target
        if (target === this.scenario.durationMs) this.status = 'finished'
        break
      }
      if (!this.step()) break
      count++
    }
    return count
  }

  checkpoint(): Checkpoint {
    return { scenario: structuredClone(this.scenario), processed: this.eventCount, time: this.clock }
  }

  static restore(checkpoint: Checkpoint): Simulation {
    const result = new Simulation(checkpoint.scenario)
    if (!Number.isSafeInteger(checkpoint.processed) || checkpoint.processed < 0 ||
        checkpoint.processed > result.scenario.eventBudget || !Number.isSafeInteger(checkpoint.time) ||
        checkpoint.time < 0 || checkpoint.time > result.scenario.durationMs) {
      throw new Error('Invalid checkpoint position')
    }
    while (result.processed < checkpoint.processed) {
      if (!result.step()) throw new Error('Checkpoint exceeds available events')
    }
    const next = result.scheduler.peek()
    if (checkpoint.time < result.clock || (next && next.time < checkpoint.time)) {
      throw new Error('Checkpoint time conflicts with its event position')
    }
    result.clock = checkpoint.time
    if (!next && result.clock === result.scenario.durationMs) result.status = 'finished'
    return result
  }

  trace(id: string): Trace | undefined {
    const trace = this.pending.get(id)?.trace ?? this.retained.get(id)
    return trace && structuredClone(trace)
  }

  snapshot(includeTimeline = true): EngineView {
    const metrics = this.metrics()
    const traces: EngineView['traces'] = []
    if (includeTimeline) {
      for (const trace of this.retained.values()) {
        const { id, kind, key, started, finished, outcome } = trace
        traces.push({ id, kind, key, started, finished, outcome })
      }
      for (const request of this.pending.values()) {
        const { id, kind, key, started, outcome } = request.trace
        traces.push({ id, kind, key, started, outcome })
        if (traces.length >= limits.traces + 100) break
      }
    }
    return {
      time: this.clock, processed: this.eventCount, state: this.status, metrics,
      components: Array.from(this.nodes.values(), node => this.componentMetrics(node)),
      timeline: includeTimeline ? this.history.last(300) : [],
      traces,
    }
  }

  private dispatch(event: Event) {
    switch (event.type) {
      case 'fault': this.applyFault(event.fault); break
      case 'arrival': this.arrive(this.nodes.get(event.node)!); break
      case 'timeout': {
        const request = this.pending.get(event.request)
        if (request) this.finish(request, 'timeout', request.location ?? 'network')
        break
      }
      case 'receive': {
        const request = this.pending.get(event.request)
        if (!request) break
        const link = this.edges.get(event.edge)!
        this.leaveLink(request.trace.id)
        if (link.partitioned || link.epoch !== event.epoch) {
          this.finish(request, 'partition', link.spec.id)
        } else {
          this.record('received', link.spec.target, request, link.spec.id)
          this.receive(request, this.nodes.get(link.spec.target)!)
        }
        break
      }
      case 'complete': {
        const request = this.pending.get(event.request)
        if (request) this.complete(request, this.nodes.get(event.node)!)
        break
      }
      case 'wake': {
        const node = this.nodes.get(event.node)!
        if (node.wakeAt !== this.clock) break
        node.wakeAt = undefined
        this.drain(node)
        break
      }
    }
  }

  private arrive(node: NodeState) {
    const spec = node.spec
    if (spec.type !== 'traffic' || this.clock >= this.scenario.durationMs) return
    const fraction = this.clock / this.scenario.durationMs
    const rate = spec.pattern === 'burst' ? node.rate * (fraction >= 0.3 && fraction < 0.55 ? 4 : 1)
      : spec.pattern === 'ramp' ? node.rate * (0.25 + 1.5 * fraction) : node.rate
    const span = Math.min(trafficTick, this.scenario.durationMs - this.clock)
    node.carry += Math.round(rate) * span
    const count = Math.floor(node.carry / 1_000)
    node.carry %= 1_000
    for (let i = 0; i < count; i++) {
      if (this.arrived >= limits.requests) {
        this.status = 'budget'
        return
      }
      const ordinal = ++node.ordinal
      const id = `${spec.id}:${ordinal}`
      const kind = randomUnit(this.scenario.seed, node.hash, ordinal, 1) < spec.readRatio ? 'read' : 'write'
      const key = Math.floor(randomUnit(this.scenario.seed, node.hash, ordinal, 2) * spec.keySpace)
      const request: Request = {
        trace: { id, kind, key, started: this.clock, outcome: 'pending', events: [] },
        ordinal, sourceHash: node.hash, hops: 0, fills: [],
      }
      this.arrived++
      node.received++
      this.pending.set(id, request)
      this.record('arrival', spec.id, request, `${kind} key ${key}`)
      this.schedule(this.clock + spec.timeoutMs, { type: 'timeout', request: id })
      this.forward(request, node)
    }
    if (this.clock + trafficTick < this.scenario.durationMs) {
      this.schedule(this.clock + trafficTick, { type: 'arrival', node: spec.id })
    }
  }

  private receive(request: Request, node: NodeState) {
    node.received++
    if (node.offline) return this.finish(request, 'offline', node.spec.id)
    switch (node.spec.type) {
      case 'balancer': this.forward(request, node); break
      case 'app':
      case 'database': this.admit(request, node); break
      case 'cache':
        this.record('processing', node.spec.id, request, `Cache lookup: ${node.spec.lookupMs} ms`)
        request.location = node.spec.id
        node.active.add(request.trace.id)
        this.schedule(this.clock + node.spec.lookupMs, {
          type: 'complete', request: request.trace.id, node: node.spec.id,
        })
        break
      case 'traffic': throw new Error('Traffic cannot receive requests')
    }
  }

  private forward(request: Request, node: NodeState) {
    const links = this.downstream.get(node.spec.id) ?? []
    if (!links.length) return this.finish(request, 'success', node.spec.id)
    let selected = links[0]
    if (node.spec.type === 'balancer') {
      const eligible = node.spec.healthAware
        ? links.filter(link => !link.partitioned && !this.nodes.get(link.spec.target)!.offline)
        : links
      if (!eligible.length) return this.finish(request, 'unroutable', node.spec.id)
      switch (node.spec.strategy) {
        case 'round-robin':
          selected = eligible[node.cursor++ % eligible.length]
          break
        case 'least-connections':
          selected = eligible.reduce((best, link) => this.load(link) < this.load(best) ? link : best)
          break
        case 'random':
          selected = eligible[Math.floor(this.sample(request, node.hash, 3) * eligible.length)]
          break
      }
    }
    request.hops++
    if (selected.partitioned) return this.finish(request, 'partition', selected.spec.id)
    if (this.sample(request, selected.hash, 4) < selected.loss) {
      return this.finish(request, 'packet-loss', selected.spec.id)
    }
    const jitter = Math.floor(this.sample(request, selected.hash, 5) * (selected.spec.jitterMs * 2 + 1))
      - selected.spec.jitterMs
    const delay = Math.max(0, selected.latencyMs + jitter)
    this.record('transfer', selected.spec.id, request, `${selected.spec.source} → ${selected.spec.target} · ${delay} ms`)
    selected.inFlight++
    request.location = selected.spec.id
    this.transit.set(request.trace.id, selected)
    this.schedule(this.clock + delay, {
      type: 'receive', request: request.trace.id, edge: selected.spec.id, epoch: selected.epoch,
    })
  }

  private sample(request: Request, salt: number, purpose: number) {
    return randomUnit(this.scenario.seed, request.sourceHash, request.ordinal, salt, request.hops, purpose)
  }

  private load(link: LinkState) {
    const node = this.nodes.get(link.spec.target)!
    return node.active.size + node.queue.size + link.inFlight
  }

  private leaveLink(id: string) {
    const link = this.transit.get(id)
    if (link) {
      link.inFlight--
      this.transit.delete(id)
    }
  }

  private capacity(node: NodeState) {
    const spec = node.spec
    return spec.type === 'app' ? spec.capacity * node.instances
      : spec.type === 'database' ? spec.capacity : 0
  }

  private account(node: NodeState) {
    const capacity = this.capacity(node)
    if (capacity && !node.offline) {
      node.utilizationMs += (this.clock - node.lastChanged) * Math.min(1, node.active.size / capacity)
    }
    node.lastChanged = this.clock
  }

  private admit(request: Request, node: NodeState) {
    const spec = node.spec
    if (spec.type !== 'app' && spec.type !== 'database') return
    request.location = spec.id
    if (!node.queue.size && node.active.size < this.capacity(node) && node.nextStart <= this.clock) {
      this.start(request, node)
      return
    }
    if (node.queue.size >= spec.queue) {
      node.rejected++
      return this.finish(request, 'queue-full', spec.id)
    }
    node.queue.add(request.trace.id)
    node.peakQueue = Math.max(node.peakQueue, node.queue.size)
    this.record('queued', spec.id, request, `Position ${node.queue.size}`)
    this.drain(node)
  }

  private start(request: Request, node: NodeState) {
    const spec = node.spec
    if (spec.type !== 'app' && spec.type !== 'database') return
    this.account(node)
    node.active.add(request.trace.id)
    if (spec.type === 'database' && spec.maxRps) {
      node.nextStart = this.clock + Math.ceil(1_000 / spec.maxRps)
    }
    const delay = spec.type === 'app' ? spec.serviceMs
      : request.trace.kind === 'read' ? spec.readMs : spec.writeMs
    this.record('processing', spec.id, request, `${delay} ms`)
    this.schedule(this.clock + delay, { type: 'complete', request: request.trace.id, node: spec.id })
  }

  private drain(node: NodeState) {
    if (node.offline) return
    while (node.queue.size && node.active.size < this.capacity(node)) {
      if (node.nextStart > this.clock) {
        if (node.wakeAt !== node.nextStart) {
          node.wakeAt = node.nextStart
          this.schedule(node.nextStart, { type: 'wake', node: node.spec.id })
        }
        break
      }
      const id = node.queue.values().next().value!
      node.queue.delete(id)
      const request = this.pending.get(id)
      if (request) this.start(request, node)
    }
  }

  private complete(request: Request, node: NodeState) {
    if (!node.active.has(request.trace.id)) return
    this.account(node)
    node.active.delete(request.trace.id)
    node.finished++
    this.record('processed', node.spec.id, request)
    this.drain(node)
    if (node.spec.type === 'cache') {
      const key = request.trace.key
      if (request.trace.kind === 'read') {
        const expiry = node.entries.get(key)
        node.entries.delete(key)
        if (expiry !== undefined && expiry > this.clock) {
          node.entries.set(key, expiry)
          node.hits++
          this.record('hit', node.spec.id, request)
          return this.finish(request, 'success', node.spec.id)
        }
        node.misses++
        request.fills.push({ node: node.spec.id, epoch: node.epoch, revision: this.keyRevisions.get(key) ?? 0 })
        this.record('miss', node.spec.id, request)
      }
    }
    this.forward(request, node)
  }

  private finish(request: Request, outcome: 'success' | Failure, component: string) {
    const { trace } = request
    if (!this.pending.delete(trace.id)) return
    this.leaveLink(trace.id)
    const node = request.location && this.nodes.get(request.location)
    if (node && (node.active.has(trace.id) || node.queue.has(trace.id))) {
      this.account(node)
      node.active.delete(trace.id)
      node.queue.delete(trace.id)
      this.drain(node)
    }
    trace.outcome = outcome
    trace.finished = this.clock
    if (outcome === 'success') {
      this.succeeded++
      const duration = this.clock - trace.started
      this.latencies[duration]++
      this.latencyTotal += duration
      if (trace.kind === 'read') this.fillCaches(request)
      else this.invalidateKey(trace.key)
    } else {
      this.failed++
      this.failures[outcome]++
    }
    this.record(outcome === 'success' ? 'completed' : 'failed', component, request, outcome)
    this.retained.set(trace.id, trace)
    if (this.retained.size > limits.traces) this.retained.delete(this.retained.keys().next().value!)
  }

  private fillCaches(request: Request) {
    for (const fill of request.fills) {
      const node = this.nodes.get(fill.node)!
      if (node.offline || node.epoch !== fill.epoch || node.spec.type !== 'cache') continue
      const key = request.trace.key
      if (fill.revision !== (this.keyRevisions.get(key) ?? 0)) continue
      node.entries.delete(key)
      node.entries.set(key, this.clock + node.spec.ttlMs)
      if (node.entries.size > node.spec.entries) node.entries.delete(node.entries.keys().next().value!)
    }
  }

  private invalidateKey(key: number) {
    for (const cache of this.caches) cache.entries.delete(key)
    if (this.caches.length) this.keyRevisions.set(key, (this.keyRevisions.get(key) ?? 0) + 1)
  }

  private applyFault(fault: Fault) {
    const node = this.nodes.get(fault.target)
    const link = this.edges.get(fault.target)
    this.record('fault', fault.target, undefined, 'value' in fault ? `${fault.kind}: ${fault.value}` : fault.kind)
    switch (fault.kind) {
      case 'down':
        if (!node || node.offline) break
        this.account(node)
        node.offline = true
        node.epoch++
        node.entries.clear()
        for (const id of [...node.active, ...node.queue]) {
          const request = this.pending.get(id)
          if (request) this.finish(request, 'offline', fault.target)
        }
        break
      case 'up':
        if (node) {
          this.account(node)
          node.offline = false
          this.drain(node)
        }
        break
      case 'scale':
        if (node) {
          this.account(node)
          node.instances = fault.value
          this.drain(node)
        }
        break
      case 'traffic':
        if (node) node.rate = fault.value
        break
      case 'partition':
        if (link && !link.partitioned) {
          link.epoch++
          link.partitioned = true
          for (const [id, current] of this.transit) {
            if (current !== link) continue
            const request = this.pending.get(id)
            if (request) this.finish(request, 'partition', fault.target)
          }
        }
        break
      case 'restore':
        if (link) link.partitioned = false
        break
      case 'latency':
        if (link) link.latencyMs = fault.value
        break
      case 'loss':
        if (link) link.loss = fault.value
        break
    }
  }

  private record(stage: Stage, component: string, request?: Request, detail?: string) {
    const entry: TimelineEvent = { time: this.clock, stage, component, request: request?.trace.id, detail }
    this.history.push(entry)
    request?.trace.events.push(entry)
  }

  private componentMetrics(node: NodeState): ComponentMetrics {
    const capacity = this.capacity(node)
    const current = !node.offline && capacity ? Math.min(1, node.active.size / capacity) : 0
    const utilization = this.clock
      ? (node.utilizationMs + (this.clock - node.lastChanged) * current) / this.clock : 0
    return {
      id: node.spec.id, type: node.spec.type, active: node.active.size, queue: node.queue.size,
      status: node.offline ? 'failed' : node.queue.size || (capacity > 0 && node.active.size >= capacity)
        ? 'overloaded' : 'healthy',
      peakQueue: node.peakQueue, capacity, utilization, instances: node.instances,
      received: node.received, rejected: node.rejected, finished: node.finished,
      hits: node.hits, misses: node.misses,
    }
  }

  private metrics(): Metrics {
    if (this.latencyRevision !== this.succeeded) {
      this.latencyRevision = this.succeeded
      const ranks = [0.5, 0.95, 0.99].map(percent => Math.ceil(percent * this.succeeded))
      this.percentiles = [0, 0, 0]
      let total = 0
      let rank = 0
      for (let i = 0; rank < ranks.length && i < this.latencies.length; i++) {
        total += this.latencies[i]
        while (rank < ranks.length && total >= ranks[rank]) this.percentiles[rank++] = i
      }
    }
    const resolved = this.succeeded + this.failed
    let hits = 0
    let misses = 0
    for (const cache of this.caches) {
      hits += cache.hits
      misses += cache.misses
    }
    return {
      arrived: this.arrived, succeeded: this.succeeded, failed: this.failed, pending: this.pending.size,
      timeouts: this.failures.timeout,
      dropped: this.failures.partition + this.failures['packet-loss'] + this.failures['queue-full'],
      errorRate: resolved ? this.failed / resolved : 0,
      incomingRps: this.clock ? this.arrived * 1_000 / this.clock : 0,
      throughput: this.clock ? this.succeeded * 1_000 / this.clock : 0,
      averageMs: this.succeeded ? this.latencyTotal / this.succeeded : 0,
      p50Ms: this.percentiles[0], p95Ms: this.percentiles[1], p99Ms: this.percentiles[2],
      cacheHitRatio: hits + misses ? hits / (hits + misses) : 0,
      failures: { ...this.failures },
    }
  }
}
