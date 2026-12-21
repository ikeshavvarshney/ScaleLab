import { limits, parseScenario } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Link, Scenario } from '@scalelab/schema'
import { randomUnit, Scheduler, stableId } from './scheduler'
import { Ring } from './ring'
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
  | { type: 'job-retry'; job: string }
  | { type: 'job-receive'; job: string; edge: string; epoch: number }
  | { type: 'job-complete'; job: string; node: string; attempt: number }
  | { type: 'replicate'; node: string; key: number; version: number }

interface Request {
  trace: Trace
  ordinal: number
  sourceHash: number
  hops: number
  bytes: number
  location?: string
  fills: { node: string; epoch: number; revision: number }[]
}
interface Job {
  trace: Trace
  broker: string
  attempt: number
  ordinal: number
  sourceHash: number
  bytes: number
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
  warmUntil?: number[]
  entries: Map<number, number>
  hits: number
  misses: number
  ordinal: number
  carry: number
  rate: number
  tokens: number
  tokensAt: number
  scaleAt: number
  windowAt: number
  windowUtilization: number
  jobs: Set<string>
  versions: Map<number, number>
  replication: Map<number, { version: number; issued: number }>
  replicaReads: number
  staleReads: number
}

interface LinkState {
  spec: Link
  hash: number
  latencyMs: number
  loss: number
  partitioned: boolean
  epoch: number
  inFlight: number
  transferred: number
  dropped: number
  nextTransmission: number
}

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
  private readonly caches: NodeState[] = []
  private readonly replicas = new Map<string, NodeState[]>()
  private readonly scheduler = new Scheduler<Event>()
  private readonly pending = new Map<string, Request>()
  private readonly jobs = new Map<string, Job>()
  private readonly transit = new Map<string, LinkState>()
  private readonly retained = new Map<string, Trace>()
  private readonly history = new Ring<TimelineEvent>(limits.history)
  private readonly failureHistory = new Ring<TimelineEvent>(300)
  private readonly faultHistory = new Ring<TimelineEvent>(limits.faults + 100)
  private readonly latencies: Uint32Array
  private readonly failures = failureCounts()
  private readonly keyRevisions = new Map<number, number>()
  private arrived = 0
  private succeeded = 0
  private failed = 0
  private jobsAccepted = 0
  private jobsCompleted = 0
  private jobsFailed = 0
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
        spec,
        hash: stableId(spec.id),
        offline: false,
        epoch: 0,
        instances: spec.type === 'app' ? spec.instances : 1,
        active: new Set(),
        queue: new Set(),
        utilizationMs: 0,
        lastChanged: 0,
        peakQueue: 0,
        received: 0,
        finished: 0,
        rejected: 0,
        cursor: 0,
        nextStart: 0,
        entries: new Map(),
        hits: 0,
        misses: 0,
        ordinal: 0,
        carry: 0,
        rate: spec.type === 'traffic' ? spec.rate : 0,
        tokens: spec.type === 'gateway' ? spec.burst * 1_000 : 0,
        tokensAt: 0,
        scaleAt: 0,
        windowAt: 0,
        windowUtilization: 0,
        jobs: new Set(),
        versions: new Map(),
        replication: new Map(),
        replicaReads: 0,
        staleReads: 0,
      }
      this.nodes.set(spec.id, state)
      if (spec.type === 'traffic') this.schedule(0, { type: 'arrival', node: spec.id })
      if (spec.type === 'cache' || spec.type === 'cdn') this.caches.push(state)
      if (spec.type === 'replica') {
        const group = this.replicas.get(spec.primary) ?? []
        group.push(state)
        this.replicas.set(spec.primary, group)
      }
      if (spec.type === 'app' && spec.autoscaling) {
        this.schedule(spec.autoscaling.periodMs, { type: 'autoscale', node: spec.id })
      }
    }
    for (const spec of this.scenario.edges) {
      const link: LinkState = {
        spec,
        hash: stableId(spec.id),
        partitioned: false,
        epoch: 0,
        latencyMs: spec.latencyMs,
        loss: spec.loss,
        inFlight: 0,
        transferred: 0,
        dropped: 0,
        nextTransmission: 0,
      }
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
    const trace = this.pending.get(id)?.trace ?? this.jobs.get(id)?.trace ?? this.retained.get(id)
    return trace && structuredClone(trace)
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
    const traces: EngineView['traces'] = []
    if (includeTimeline) {
      for (const trace of this.retained.values()) {
        const { id, kind, key, started, finished, outcome, parent } = trace
        traces.push({ id, kind, key, started, finished, outcome, parent })
      }
      for (const pending of [this.pending.values(), this.jobs.values()]) {
        let count = 0
        for (const request of pending) {
          if (count++ >= 50) break
          const { id, kind, key, started, outcome, parent } = request.trace
          traces.push({ id, kind, key, started, outcome, parent })
        }
      }
    }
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
      traces,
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
      case 'autoscale':
        this.autoscale(this.nodes.get(event.node)!)
        break
      case 'job-retry': {
        const job = this.jobs.get(event.job)
        if (job) this.dispatchJob(job)
        break
      }
      case 'job-receive': {
        const job = this.jobs.get(event.job)
        if (job) this.receiveJob(job, this.edges.get(event.edge)!, event.epoch)
        break
      }
      case 'job-complete': {
        const job = this.jobs.get(event.job)
        const worker = this.nodes.get(event.node)!
        if (job?.attempt === event.attempt && worker.active.has(event.job)) this.completeJob(job, worker)
        break
      }
      case 'replicate': {
        const replica = this.nodes.get(event.node)!
        if (!replica.offline) this.replicate(replica, event)
        break
      }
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
        this.enqueueJob(request, node)
        break
      case 'app':
      case 'database':
      case 'object-store':
      case 'serverless':
      case 'compressor':
      case 'shaper':
        this.admit(request, node)
        break
      case 'replica':
        if (request.trace.kind === 'write') this.finish(request, 'read-only', node.spec.id)
        else this.admit(request, node)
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

  private enqueueJob(request: Request, broker: NodeState) {
    if (broker.spec.type !== 'queue') return
    if (broker.jobs.size >= broker.spec.backlog) {
      broker.rejected++
      this.finish(request, 'queue-full', broker.spec.id)
      return
    }
    const id = `${request.trace.id}:job`
    const job: Job = {
      broker: broker.spec.id,
      attempt: 0,
      ordinal: request.ordinal,
      sourceHash: request.sourceHash,
      bytes: request.bytes,
      trace: {
        id,
        parent: request.trace.id,
        kind: request.trace.kind,
        key: request.trace.key,
        started: this.clock,
        outcome: 'pending',
        events: [],
      },
    }
    this.jobs.set(id, job)
    broker.jobs.add(id)
    broker.peakQueue = Math.max(broker.peakQueue, broker.jobs.size)
    broker.finished++
    this.jobsAccepted++
    this.record('queued', broker.spec.id, job, `Accepted from ${request.trace.id}`)
    this.record('processed', broker.spec.id, request, `Enqueued ${id}`)
    this.finish(request, 'success', broker.spec.id, false)
    this.dispatchJob(job)
  }

  private dispatchJob(job: Job) {
    const broker = this.nodes.get(job.broker)!
    const link = this.downstream.get(job.broker)![0]
    job.attempt++
    if (broker.offline) return this.failJobAttempt(job, 'offline', broker.spec.id)
    if (link.partitioned) {
      link.dropped++
      return this.failJobAttempt(job, 'partition', link.spec.id)
    }
    const sample = (purpose: number) =>
      randomUnit(this.scenario.seed, job.sourceHash, job.ordinal, link.hash, job.attempt, purpose)
    if (sample(6) < link.loss) {
      link.dropped++
      return this.failJobAttempt(job, 'packet-loss', link.spec.id)
    }
    const jitter = Math.floor(sample(7) * (link.spec.jitterMs * 2 + 1)) - link.spec.jitterMs
    const { delay, description } = this.transferTiming(link, job.bytes, jitter)
    link.transferred++
    link.inFlight++
    this.transit.set(job.trace.id, link)
    this.record('transfer', link.spec.id, job, `Attempt ${job.attempt} · ${description}`)
    this.schedule(this.clock + delay, {
      type: 'job-receive',
      job: job.trace.id,
      edge: link.spec.id,
      epoch: link.epoch,
    })
  }

  private receiveJob(job: Job, link: LinkState, epoch: number) {
    if (this.transit.get(job.trace.id) !== link || link.epoch !== epoch) return
    this.leaveLink(job.trace.id)
    const worker = this.nodes.get(link.spec.target)!
    if (worker.spec.type !== 'worker') return
    worker.received++
    if (worker.offline) return this.failJobAttempt(job, 'offline', worker.spec.id)
    if (worker.active.size >= worker.spec.capacity) {
      worker.rejected++
      return this.failJobAttempt(job, 'queue-full', worker.spec.id)
    }
    this.account(worker)
    worker.active.add(job.trace.id)
    this.record('processing', worker.spec.id, job, `Attempt ${job.attempt} · ${worker.spec.serviceMs} ms`)
    this.schedule(this.clock + worker.spec.serviceMs, {
      type: 'job-complete',
      job: job.trace.id,
      node: worker.spec.id,
      attempt: job.attempt,
    })
  }

  private completeJob(job: Job, worker: NodeState) {
    this.account(worker)
    worker.active.delete(job.trace.id)
    worker.finished++
    this.jobsCompleted++
    this.settleJob(job, 'success', worker.spec.id)
  }

  private failJobAttempt(job: Job, failure: Failure, component: string) {
    const broker = this.nodes.get(job.broker)!
    if (broker.spec.type !== 'queue') return
    if (job.attempt <= broker.spec.retries) {
      this.record('queued', broker.spec.id, job, `Retry after ${failure} at ${component}`)
      this.schedule(this.clock + broker.spec.retryMs, { type: 'job-retry', job: job.trace.id })
      return
    }
    this.jobsFailed++
    this.settleJob(job, failure, component)
  }

  private settleJob(job: Job, outcome: 'success' | Failure, component: string) {
    this.jobs.delete(job.trace.id)
    this.nodes.get(job.broker)!.jobs.delete(job.trace.id)
    job.trace.outcome = outcome
    job.trace.finished = this.clock
    this.record(outcome === 'success' ? 'completed' : 'failed', component, job, `Background job · ${outcome}`)
    this.retainTrace(job.trace)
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

  private capacity(node: NodeState) {
    const spec = node.spec
    return spec.type === 'app'
      ? spec.capacity * node.instances
      : 'capacity' in spec
        ? spec.capacity
        : spec.type === 'shaper'
          ? 1
          : 0
  }

  private account(node: NodeState) {
    const capacity = this.capacity(node)
    if (capacity && !node.offline) {
      node.utilizationMs += (this.clock - node.lastChanged) * Math.min(1, node.active.size / capacity)
    }
    node.lastChanged = this.clock
  }

  private autoscale(node: NodeState) {
    if (node.spec.type !== 'app' || !node.spec.autoscaling) return
    const { minimum, maximum, target, cooldownMs, periodMs } = node.spec.autoscaling
    this.account(node)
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
    this.account(node)
    node.instances = instances
    node.scaleAt = this.clock + cooldownMs
    this.drain(node)
  }

  private admit(request: Request, node: NodeState) {
    const spec = node.spec
    if (!('queue' in spec)) return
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
    if (!('queue' in spec)) return
    this.account(node)
    node.active.add(request.trace.id)
    if (spec.type === 'database' && spec.maxRps) {
      node.nextStart = this.clock + Math.ceil(1_000 / spec.maxRps)
    }
    let delay: number
    let activity = ''
    switch (spec.type) {
      case 'app':
      case 'compressor':
        delay = spec.serviceMs
        break
      case 'serverless': {
        const warm = node.warmUntil ?? []
        while (warm.length && warm[0] <= this.clock) warm.shift()
        const cold = warm.shift() === undefined
        delay = spec.serviceMs + (cold ? spec.coldStartMs : 0)
        activity = cold ? 'Cold start · ' : 'Warm invocation · '
        break
      }
      case 'shaper':
        node.nextStart = this.clock + Math.ceil(1000 / spec.rate)
        delay = 1
        break
      case 'replica':
        delay = spec.readMs
        break
      case 'database':
      case 'object-store':
        delay = request.trace.kind === 'write' ? spec.writeMs : spec.readMs
        if (spec.type === 'object-store') delay += Math.ceil(request.bytes / spec.bytesPerMs)
        break
    }
    this.record('processing', spec.id, request, `${activity}${delay} ms`)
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
    if (node.spec.type === 'serverless') (node.warmUntil ??= []).push(this.clock + node.spec.idleMs)
    const replicationDetail = this.observeDataAccess(node, request)
    if (node.spec.type === 'compressor') {
      const previousBytes = request.bytes
      request.bytes = Math.max(1, Math.ceil(previousBytes * node.spec.outputRatio))
      this.record('processed', node.spec.id, request, `${previousBytes} → ${request.bytes} bytes`)
    } else {
      this.record('processed', node.spec.id, request, replicationDetail)
    }
    this.drain(node)
    if (
      node.spec.type === 'cdn' &&
      request.trace.kind === 'read' &&
      request.bytes > node.spec.maxObjectBytes
    ) {
      node.misses++
      this.record('miss', node.spec.id, request, 'Payload exceeds CDN cache limit · bypassed')
    } else if (node.spec.type === 'cache' || node.spec.type === 'cdn') {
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
        request.fills.push({
          node: node.spec.id,
          epoch: node.epoch,
          revision: this.keyRevisions.get(key) ?? 0,
        })
        this.record('miss', node.spec.id, request)
      }
    }
    this.forward(request, node)
  }

  private observeDataAccess(node: NodeState, request: Request): string | undefined {
    const key = request.trace.key
    if (node.spec.type === 'database' && request.trace.kind === 'write') {
      const replicas = this.replicas.get(node.spec.id)
      if (!replicas?.length) return
      const version = (node.versions.get(key) ?? 0) + 1
      node.versions.set(key, version)
      for (const replica of replicas) {
        if (replica.spec.type !== 'replica') continue
        replica.replication.set(key, { version, issued: this.clock })
        if (!replica.offline)
          this.schedule(this.clock + replica.spec.lagMs, {
            type: 'replicate',
            node: replica.spec.id,
            key,
            version,
          })
      }
      return `Primary version ${version}`
    }
    if (node.spec.type === 'replica') {
      const primary = this.nodes.get(node.spec.primary)!
      const version = node.versions.get(key) ?? 0
      const latest = primary.versions.get(key) ?? 0
      node.replicaReads++
      if (version < latest) {
        node.staleReads++
        request.fills.length = 0
        return `Stale read: replica version ${version}, primary version ${latest}`
      }
      return `Replica version ${version}`
    }
  }

  private replicate(replica: NodeState, event: Extract<Event, { type: 'replicate' }>) {
    const previous = replica.versions.get(event.key) ?? 0
    if (event.version <= previous) return
    replica.versions.set(event.key, event.version)
    if (replica.replication.get(event.key)?.version === event.version) replica.replication.delete(event.key)
  }

  private replicationLag(node: NodeState) {
    let oldest = this.clock
    for (const update of node.replication.values()) oldest = Math.min(oldest, update.issued)
    return this.clock - oldest
  }

  private finish(request: Request, outcome: 'success' | Failure, component: string, dataAccess = true) {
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
      if (dataAccess) {
        if (trace.kind === 'read') this.fillCaches(request)
        else this.invalidateKey(trace.key)
      }
    } else {
      this.failed++
      this.failures[outcome]++
    }
    this.record(outcome === 'success' ? 'completed' : 'failed', component, request, outcome)
    this.retainTrace(trace)
  }

  private retainTrace(trace: Trace) {
    this.retained.set(trace.id, trace)
    if (this.retained.size > limits.traces) this.retained.delete(this.retained.keys().next().value!)
  }

  private fillCaches(request: Request) {
    for (const fill of request.fills) {
      const node = this.nodes.get(fill.node)!
      if (
        node.offline ||
        node.epoch !== fill.epoch ||
        (node.spec.type !== 'cache' && node.spec.type !== 'cdn')
      )
        continue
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
    this.record(
      'fault',
      fault.target,
      undefined,
      'value' in fault ? `${fault.kind}: ${fault.value}` : fault.kind,
    )
    switch (fault.kind) {
      case 'down':
        if (!node || node.offline) break
        this.account(node)
        node.offline = true
        node.epoch++
        node.entries.clear()
        node.warmUntil = undefined
        for (const id of [...node.active, ...node.queue]) {
          const request = this.pending.get(id)
          if (request) this.finish(request, 'offline', fault.target)
          const job = this.jobs.get(id)
          if (job) {
            node.active.delete(id)
            this.failJobAttempt(job, 'offline', fault.target)
          }
        }
        break
      case 'up':
        if (node) {
          const recovering = node.offline
          this.account(node)
          node.offline = false
          if (recovering && node.spec.type === 'replica') {
            for (const [key, pending] of node.replication)
              this.schedule(this.clock + node.spec.lagMs, {
                type: 'replicate',
                node: node.spec.id,
                key,
                version: pending.version,
              })
          }
          this.drain(node)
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
            const job = this.jobs.get(id)
            if (job) {
              this.leaveLink(id)
              this.failJobAttempt(job, 'partition', fault.target)
            }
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
    const capacity = this.capacity(node)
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
      replicationLagMs: this.replicationLag(node),
    }
  }

  private metrics(): Metrics {
    if (this.latencyRevision !== this.succeeded) {
      this.latencyRevision = this.succeeded
      const ranks = [0.5, 0.95, 0.99].map((percent) => Math.ceil(percent * this.succeeded))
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
    let replicaReads = 0
    let staleReads = 0
    let replicationLagMs = 0
    for (const replicas of this.replicas.values())
      for (const replica of replicas) {
        replicaReads += replica.replicaReads
        staleReads += replica.staleReads
        replicationLagMs = Math.max(replicationLagMs, this.replicationLag(replica))
      }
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
      averageMs: this.succeeded ? this.latencyTotal / this.succeeded : 0,
      p50Ms: this.percentiles[0],
      p95Ms: this.percentiles[1],
      p99Ms: this.percentiles[2],
      cacheHitRatio: hits + misses ? hits / (hits + misses) : 0,
      jobsAccepted: this.jobsAccepted,
      jobsCompleted: this.jobsCompleted,
      jobsFailed: this.jobsFailed,
      jobsPending: this.jobs.size,
      replicaReads,
      staleReads,
      replicationLagMs,
      failures: { ...this.failures },
    }
  }
}
