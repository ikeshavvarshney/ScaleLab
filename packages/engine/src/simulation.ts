import { limits, parseScenario } from '@scalelab/schema'
import type { Fault, Scenario } from '@scalelab/schema'
import { randomUnit, Scheduler } from './scheduler'
import { Ring } from './ring'
import { LatencyHistogram } from './latency'
import { ServiceStations } from './service-stations'
import type { Request } from './service-stations'
import { linkState, nodeState } from './topology-state'
import type { LinkState, NodeState } from './topology-state'
import { TraceHistory } from './trace-history'
import type { TraceMatch } from './trace-history'
import { Replication, type ReplicationEvent } from './replication'
import { CacheModel } from './cache-model'
import { BackgroundJobs, type JobEvent } from './background-jobs'
import type {
  Checkpoint,
  ComponentMetrics,
  EngineView,
  Failure,
  Metrics,
  Stage,
  TimelineEvent,
  Trace,
} from './model'

type Event =
  | { type: 'fault'; fault: Fault }
  | { type: 'arrival'; node: string }
  | { type: 'timeout'; request: string }
  | { type: 'receive'; request: string; edge: string; epoch: number }
  | { type: 'complete'; request: string; node: string }
  | { type: 'wake'; node: string }
  | { type: 'autoscale'; node: string }
  | ReplicationEvent
  | JobEvent

const trafficTick = 10
const priorities = {
  fault: 0,
  timeout: 1,
  receive: 2,
  complete: 2,
  wake: 2,
  'job-retry': 2,
  'job-receive': 2,
  'job-complete': 2,
  replicate: 2,
  autoscale: 3,
  arrival: 4,
} satisfies Record<Event['type'], number>
const failureCounts = (): Record<Failure, number> => ({
  timeout: 0,
  offline: 0,
  unroutable: 0,
  partition: 0,
  'packet-loss': 0,
  'queue-full': 0,
  'rate-limit': 0,
  'read-only': 0,
})

export class Simulation {
  private readonly scenario: Scenario
  private readonly nodes = new Map<string, NodeState>()
  private readonly edges = new Map<string, LinkState>()
  private readonly downstream = new Map<string, LinkState[]>()
  private readonly cache = new CacheModel()
  private readonly replication = new Replication(this.nodes, (time, event) => this.schedule(time, event))
  private readonly scheduler = new Scheduler<Event>()
  private readonly pending = new Map<string, Request>()
  private readonly transit = new Map<string, LinkState>()
  private readonly traces: TraceHistory
  private readonly history = new Ring<TimelineEvent>(limits.history)
  private readonly failureHistory = new Ring<TimelineEvent>(300)
  private readonly faultHistory = new Ring<TimelineEvent>(limits.faults + 100)
  private readonly latencies: LatencyHistogram
  private readonly failures = failureCounts()
  private arrived = 0
  private succeeded = 0
  private failed = 0
  private clock = 0
  private eventCount = 0
  private status: EngineView['state'] = 'running'
  private readonly service = new ServiceStations({
    time: () => this.clock,
    pending: (id) => this.pending.get(id),
    schedule: (time, event) => this.schedule(time, event),
    record: (stage, node, request, detail) => this.record(stage, node, request, detail),
    reject: (request, node) => this.finish(request, 'queue-full', node),
    processed: (request, node) => this.recordProcessed(request, node),
    route: (request, node) => this.routeAfterService(request, node),
  })

  private readonly backgroundJobs = new BackgroundJobs({
    nodes: this.nodes,
    edges: this.edges,
    downstream: this.downstream,
    transit: this.transit,
    time: () => this.clock,
    seed: () => this.scenario.seed,
    account: (node) => this.service.account(node),
    transferTiming: (link, bytes, jitter) => this.transferTiming(link, bytes, jitter),
    leaveLink: (id) => this.leaveLink(id),
    record: (stage, component, entity, detail) => this.record(stage, component, entity, detail),
    schedule: (time, event) => this.schedule(time, event),
    retain: (trace) => this.traces.add(trace),
    accept: (request, component) => this.finish(request, 'success', component, false),
    reject: (request, component) => this.finish(request, 'queue-full', component),
  })

  constructor(input: unknown, matchTrace?: TraceMatch) {
    this.scenario = parseScenario(input)
    this.traces = new TraceHistory(matchTrace)
    this.latencies = new LatencyHistogram(Math.min(60_000, this.scenario.durationMs))
    for (const spec of this.scenario.nodes) {
      const state = nodeState(spec)
      this.nodes.set(spec.id, state)
      if (spec.type === 'traffic') this.schedule(0, { type: 'arrival', node: spec.id })
      this.cache.register(state)
      this.replication.register(state)
      if (spec.type === 'app' && spec.autoscaling) {
        this.schedule(spec.autoscaling.periodMs, { type: 'autoscale', node: spec.id })
      }
    }
    for (const spec of this.scenario.edges) {
      const link = linkState(spec)
      this.edges.set(spec.id, link)
      const list = this.downstream.get(spec.source) ?? []
      list.push(link)
      this.downstream.set(spec.source, list)
    }
    this.scenario.faults.forEach((fault) => this.schedule(fault.atMs, { type: 'fault', fault }))
  }

  get time() {
    return this.clock
  }
  get processed() {
    return this.eventCount
  }
  get state() {
    return this.status
  }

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
    while (this.status === 'running') {
      const next = this.scheduler.peek()
      if (!next || next.time > target) {
        this.clock = target
        if (target === this.scenario.durationMs) this.status = 'finished'
        break
      }
      if (count === maxSteps || !this.step()) break
      count++
    }
    return count
  }

  checkpoint(): Checkpoint {
    return {
      scenario: structuredClone(this.scenario),
      processed: this.eventCount,
      time: this.clock,
      state: this.status,
    }
  }

  static restore(checkpoint: Checkpoint): Simulation {
    const result = new Simulation(checkpoint.scenario)
    if (
      !Number.isSafeInteger(checkpoint.processed) ||
      checkpoint.processed < 0 ||
      checkpoint.processed > result.scenario.eventBudget ||
      !Number.isSafeInteger(checkpoint.time) ||
      checkpoint.time < 0 ||
      checkpoint.time > result.scenario.durationMs
    ) {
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
    if (checkpoint.state === 'finished' && !next && result.clock === result.scenario.durationMs)
      result.status = 'finished'
    if (result.status !== checkpoint.state)
      throw new Error('Checkpoint state conflicts with its event position')
    return result
  }

  trace(id: string): Trace | undefined {
    const trace = this.pending.get(id)?.trace ?? this.backgroundJobs.trace(id) ?? this.traces.get(id)
    return trace && structuredClone(trace)
  }

  matchingRequests() {
    return this.traces.match()
  }

  canvasSnapshot(): Pick<EngineView, 'time' | 'components' | 'links'> {
    return {
      time: this.clock,
      components: Array.from(this.nodes.values(), (node) => this.componentMetrics(node)),
      links: Array.from(this.edges.values(), (link) => ({
        id: link.spec.id,
        active: link.inFlight,
        transferred: link.transferred,
        dropped: link.dropped,
        partitioned: link.partitioned,
        latencyMs: link.latencyMs,
        loss: link.loss,
      })),
    }
  }

  snapshot(includeTimeline = true): EngineView {
    const metrics = this.metrics()
    const { time, components, links } = this.canvasSnapshot()
    return {
      time,
      processed: this.eventCount,
      state: this.status,
      metrics,
      components,
      links,
      timeline: includeTimeline ? this.history.last(300) : [],
      failureTimeline: includeTimeline
        ? [...this.faultHistory.last(limits.faults + 100), ...this.failureHistory.last(300)].sort(
            (a, b) => a.time - b.time,
          )
        : [],
      traces: includeTimeline
        ? this.traces.summaries(this.pending.values(), this.backgroundJobs.pending())
        : [],
    }
  }

  private dispatch(event: Event) {
    switch (event.type) {
      case 'fault':
        this.applyFault(event.fault)
        break
      case 'arrival':
        this.arrive(this.nodes.get(event.node)!)
        break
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
        if (request) this.service.complete(request, this.nodes.get(event.node)!)
        break
      }
      case 'wake': {
        const node = this.nodes.get(event.node)!
        if (node.wakeAt !== this.clock) break
        node.wakeAt = undefined
        this.service.drain(node)
        break
      }
      case 'autoscale':
        this.autoscale(this.nodes.get(event.node)!)
        break
      case 'job-retry':
      case 'job-receive':
      case 'job-complete':
        this.backgroundJobs.dispatch(event)
        break
      case 'replicate':
        this.replication.deliver(event)
        break
    }
  }

  private arrive(node: NodeState) {
    const spec = node.spec
    if (spec.type !== 'traffic' || this.clock >= this.scenario.durationMs) return
    const fraction = this.clock / this.scenario.durationMs
    const rate =
      spec.pattern === 'burst'
        ? node.rate * (fraction >= 0.3 && fraction < 0.55 ? 4 : 1)
        : spec.pattern === 'ramp'
          ? node.rate * (0.25 + 1.5 * fraction)
          : node.rate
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
        ordinal,
        sourceHash: node.hash,
        hops: 0,
        fills: [],
        bytes: spec.payloadBytes ?? 1024,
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
      case 'balancer':
        this.forward(request, node)
        break
      case 'gateway':
        this.rateLimit(request, node)
        break
      case 'queue':
        this.backgroundJobs.enqueue(request, node)
        break
      case 'app':
      case 'database':
      case 'object-store':
      case 'serverless':
      case 'compressor':
      case 'shaper':
        this.service.admit(request, node)
        break
      case 'replica':
        if (request.trace.kind === 'write') this.finish(request, 'read-only', node.spec.id)
        else this.service.admit(request, node)
        break
      case 'cache':
      case 'cdn':
        this.record('processing', node.spec.id, request, `Cache lookup: ${node.spec.lookupMs} ms`)
        request.location = node.spec.id
        node.active.add(request.trace.id)
        this.schedule(this.clock + node.spec.lookupMs, {
          type: 'complete',
          request: request.trace.id,
          node: node.spec.id,
        })
        break
      case 'traffic':
      case 'worker':
        throw new Error('This component cannot receive client requests directly')
    }
  }

  private rateLimit(request: Request, node: NodeState) {
    const spec = node.spec
    if (spec.type !== 'gateway') return
    node.tokens = Math.min(spec.burst * 1_000, node.tokens + (this.clock - node.tokensAt) * spec.rate)
    node.tokensAt = this.clock
    if (node.tokens < 1_000) {
      node.rejected++
      this.finish(request, 'rate-limit', spec.id)
      return
    }
    node.tokens -= 1_000
    node.finished++
    this.forward(request, node)
  }

  private forward(request: Request, node: NodeState) {
    const links = this.downstream.get(node.spec.id) ?? []
    if (!links.length) return this.finish(request, 'success', node.spec.id)
    let selected = links[0]
    if (node.spec.type === 'balancer') {
      const { healthAware } = node.spec
      const eligible = links.filter((link) => {
        const target = this.nodes.get(link.spec.target)!
        return (
          (request.trace.kind === 'read' || target.spec.type !== 'replica') &&
          (!healthAware || (!link.partitioned && !target.offline))
        )
      })
      if (!eligible.length) return this.finish(request, 'unroutable', node.spec.id)
      switch (node.spec.strategy) {
        case 'round-robin':
          selected = eligible[node.cursor++ % eligible.length]
          break
        case 'least-connections':
          selected = eligible.reduce((best, link) => (this.load(link) < this.load(best) ? link : best))
          break
        case 'random':
          selected = eligible[Math.floor(this.sample(request, node.hash, 3) * eligible.length)]
          break
      }
    }
    request.hops++
    if (selected.partitioned) {
      selected.dropped++
      return this.finish(request, 'partition', selected.spec.id)
    }
    if (this.sample(request, selected.hash, 4) < selected.loss) {
      selected.dropped++
      return this.finish(request, 'packet-loss', selected.spec.id)
    }
    const jitter =
      Math.floor(this.sample(request, selected.hash, 5) * (selected.spec.jitterMs * 2 + 1)) -
      selected.spec.jitterMs
    const { delay, description } = this.transferTiming(selected, request.bytes, jitter)
    this.record(
      'transfer',
      selected.spec.id,
      request,
      `${selected.spec.source} → ${selected.spec.target} · ${description}`,
    )
    selected.inFlight++
    selected.transferred++
    request.location = selected.spec.id
    this.transit.set(request.trace.id, selected)
    this.schedule(this.clock + delay, {
      type: 'receive',
      request: request.trace.id,
      edge: selected.spec.id,
      epoch: selected.epoch,
    })
  }

  private transferTiming(link: LinkState, bytes: number, jitter: number) {
    const propagation = Math.max(0, link.latencyMs + jitter)
    const bandwidth = link.spec.bandwidthKbps ?? 0
    if (!bandwidth) return { delay: propagation, description: `${propagation} ms propagation` }
    const waiting = Math.max(0, link.nextTransmission - this.clock)
    const serialization = Math.ceil((bytes * 8) / bandwidth)
    link.nextTransmission = this.clock + waiting + serialization
    return {
      delay: waiting + serialization + propagation,
      description: `${waiting} ms link queue · ${serialization} ms serialization · ${propagation} ms propagation`,
    }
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

  private autoscale(node: NodeState) {
    if (node.spec.type !== 'app' || !node.spec.autoscaling) return
    const { minimum, maximum, target, cooldownMs, periodMs } = node.spec.autoscaling
    this.service.account(node)
    const utilization = (node.utilizationMs - node.windowUtilization) / (this.clock - node.windowAt)
    node.windowAt = this.clock
    node.windowUtilization = node.utilizationMs
    if (!node.offline && this.clock >= node.scaleAt) {
      const change = utilization >= target ? 1 : utilization < target / 2 ? -1 : 0
      const instances = Math.max(minimum, Math.min(maximum, node.instances + change))
      if (instances !== node.instances) {
        this.record(
          'fault',
          node.spec.id,
          undefined,
          `Autoscaled to ${instances} · utilization ${Math.round(utilization * 100)}%`,
        )
        this.scale(node, instances, cooldownMs)
      }
    }
    this.schedule(this.clock + periodMs, { type: 'autoscale', node: node.spec.id })
  }

  private scale(node: NodeState, instances: number, cooldownMs: number) {
    this.service.account(node)
    node.instances = instances
    node.scaleAt = this.clock + cooldownMs
    this.service.drain(node)
  }

  private recordProcessed(request: Request, node: NodeState) {
    const replicationDetail = this.observeDataAccess(node, request)
    if (node.spec.type === 'compressor') {
      const previousBytes = request.bytes
      request.bytes = Math.max(1, Math.ceil(previousBytes * node.spec.outputRatio))
      this.record('processed', node.spec.id, request, `${previousBytes} → ${request.bytes} bytes`)
    } else {
      this.record('processed', node.spec.id, request, replicationDetail)
    }
  }

  private routeAfterService(request: Request, node: NodeState) {
    const lookup = this.cache.lookup(node, request, this.clock)
    if (lookup) {
      this.record(lookup.stage, node.spec.id, request, lookup.detail)
      if (lookup.stage === 'hit') return this.finish(request, 'success', node.spec.id)
    }
    this.forward(request, node)
  }

  private observeDataAccess(node: NodeState, request: Request): string | undefined {
    const key = request.trace.key
    if (node.spec.type === 'database' && request.trace.kind === 'write') {
      const version = this.replication.write(node, key, this.clock)
      if (version !== undefined) return `Primary version ${version}`
    }
    if (node.spec.type === 'replica') {
      const { version, latest, stale } = this.replication.read(node, key)
      if (stale) {
        request.fills.length = 0
        return `Stale read: replica version ${version}, primary version ${latest}`
      }
      return `Replica version ${version}`
    }
  }

  private finish(request: Request, outcome: 'success' | Failure, component: string, dataAccess = true) {
    const { trace } = request
    if (!this.pending.delete(trace.id)) return
    this.leaveLink(trace.id)
    const node = request.location && this.nodes.get(request.location)
    if (node && (node.active.has(trace.id) || node.queue.has(trace.id))) {
      this.service.account(node)
      node.active.delete(trace.id)
      node.queue.delete(trace.id)
      this.service.drain(node)
    }
    trace.outcome = outcome
    trace.finished = this.clock
    if (outcome === 'success') {
      this.succeeded++
      this.latencies.record(this.clock - trace.started)
      if (dataAccess) {
        if (trace.kind === 'read') this.cache.fill(request, this.clock)
        else this.cache.invalidate(trace.key)
      }
    } else {
      this.failed++
      this.failures[outcome]++
    }
    this.record(outcome === 'success' ? 'completed' : 'failed', component, request, outcome)
    this.traces.add(trace)
  }

  private applyFault(fault: Fault) {
    const node = this.nodes.get(fault.target)
    const link = this.edges.get(fault.target)
    this.record(
      'fault',
      fault.target,
      undefined,
      'value' in fault ? `${fault.kind}: ${fault.value}` : fault.kind,
    )
    switch (fault.kind) {
      case 'down':
        if (!node || node.offline) break
        this.service.account(node)
        node.offline = true
        node.epoch++
        node.entries.clear()
        node.warmUntil = undefined
        for (const id of [...node.active, ...node.queue]) {
          const request = this.pending.get(id)
          if (request) this.finish(request, 'offline', fault.target)
          this.backgroundJobs.interruptWorker(id, node)
        }
        break
      case 'up':
        if (node) {
          const recovering = node.offline
          this.service.account(node)
          node.offline = false
          if (recovering && node.spec.type === 'replica') this.replication.recover(node, this.clock)
          this.service.drain(node)
        }
        break
      case 'scale':
        if (node) {
          const config = node.spec.type === 'app' ? node.spec.autoscaling : undefined
          this.scale(node, fault.value, config?.cooldownMs ?? 0)
        }
        break
      case 'traffic':
        if (node) node.rate = fault.value
        break
      case 'partition':
        if (link && !link.partitioned) {
          link.epoch++
          link.partitioned = true
          link.nextTransmission = this.clock
          for (const [id, current] of this.transit) {
            if (current !== link) continue
            link.dropped++
            const request = this.pending.get(id)
            if (request) this.finish(request, 'partition', fault.target)
            this.backgroundJobs.interruptTransfer(id, link)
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

  private record(stage: Stage, component: string, request?: { trace: Trace }, detail?: string) {
    const entry: TimelineEvent = { time: this.clock, stage, component, request: request?.trace.id, detail }
    this.history.push(entry)
    if (stage === 'fault') this.faultHistory.push(entry)
    if (stage === 'failed') this.failureHistory.push(entry)
    request?.trace.events.push(entry)
  }

  private componentMetrics(node: NodeState): ComponentMetrics {
    const capacity = this.service.capacity(node)
    const current = !node.offline && capacity ? Math.min(1, node.active.size / capacity) : 0
    const utilization = this.clock
      ? (node.utilizationMs + (this.clock - node.lastChanged) * current) / this.clock
      : 0
    return {
      id: node.spec.id,
      type: node.spec.type,
      active: node.active.size,
      queue: node.queue.size + node.jobs.size,
      status: node.offline
        ? 'failed'
        : node.queue.size || (capacity > 0 && node.active.size >= capacity)
          ? 'overloaded'
          : 'healthy',
      peakQueue: node.peakQueue,
      capacity,
      utilization,
      instances: node.instances,
      received: node.received,
      rejected: node.rejected,
      finished: node.finished,
      hits: node.hits,
      misses: node.misses,
      replicaReads: node.replicaReads,
      staleReads: node.staleReads,
      replicationLagMs: this.replication.lag(node, this.clock),
    }
  }

  private metrics(): Metrics {
    const resolved = this.succeeded + this.failed
    return {
      arrived: this.arrived,
      succeeded: this.succeeded,
      failed: this.failed,
      pending: this.pending.size,
      timeouts: this.failures.timeout,
      dropped:
        this.failures.partition +
        this.failures['packet-loss'] +
        this.failures['queue-full'] +
        this.failures['rate-limit'],
      errorRate: resolved ? this.failed / resolved : 0,
      incomingRps: this.clock ? (this.arrived * 1_000) / this.clock : 0,
      throughput: this.clock ? (this.succeeded * 1_000) / this.clock : 0,
      ...this.latencies.metrics(this.succeeded),
      cacheHitRatio: this.cache.hitRatio(),
      ...this.backgroundJobs.metrics(),
      ...this.replication.metrics(this.clock),
      failures: { ...this.failures },
    }
  }
}
