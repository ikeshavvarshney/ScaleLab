import type { Failure, Stage, Trace } from './model'
import { randomUnit } from './scheduler'
import type { Request } from './service-stations'
import type { LinkState, NodeState } from './topology-state'

export type JobEvent =
  | { type: 'job-retry'; job: string }
  | { type: 'job-receive'; job: string; edge: string; epoch: number }
  | { type: 'job-complete'; job: string; node: string; attempt: number }

interface Job {
  trace: Trace
  broker: string
  attempt: number
  ordinal: number
  sourceHash: number
  bytes: number
}

interface JobContext {
  nodes: ReadonlyMap<string, NodeState>
  edges: ReadonlyMap<string, LinkState>
  downstream: ReadonlyMap<string, LinkState[]>
  transit: Map<string, LinkState>
  time: () => number
  seed: () => number
  account: (node: NodeState) => void
  transferTiming: (link: LinkState, bytes: number, jitter: number) => { delay: number; description: string }
  leaveLink: (id: string) => void
  record: (stage: Stage, component: string, entity: { trace: Trace }, detail: string) => void
  schedule: (time: number, event: JobEvent) => void
  retain: (trace: Trace) => void
  accept: (request: Request, component: string) => void
  reject: (request: Request, component: string) => void
}

export class BackgroundJobs {
  private readonly jobs = new Map<string, Job>()
  private accepted = 0
  private completed = 0
  private failed = 0

  constructor(private readonly context: JobContext) {}

  trace(id: string) {
    return this.jobs.get(id)?.trace
  }

  pending() {
    return this.jobs.values()
  }

  metrics() {
    return {
      jobsAccepted: this.accepted,
      jobsCompleted: this.completed,
      jobsFailed: this.failed,
      jobsPending: this.jobs.size,
    }
  }

  dispatch(event: JobEvent) {
    const job = this.jobs.get(event.job)
    if (!job) return
    switch (event.type) {
      case 'job-retry':
        this.dispatchJob(job)
        break
      case 'job-receive':
        this.receiveJob(job, this.context.edges.get(event.edge)!, event.epoch)
        break
      case 'job-complete': {
        const worker = this.context.nodes.get(event.node)!
        if (job.attempt === event.attempt && worker.active.has(event.job)) this.completeJob(job, worker)
        break
      }
    }
  }

  interruptWorker(id: string, node: NodeState) {
    const job = this.jobs.get(id)
    if (!job) return
    node.active.delete(id)
    this.failJobAttempt(job, 'offline', node.spec.id)
  }

  interruptTransfer(id: string, link: LinkState) {
    const job = this.jobs.get(id)
    if (!job) return
    this.context.leaveLink(id)
    this.failJobAttempt(job, 'partition', link.spec.id)
  }

  enqueue(request: Request, broker: NodeState) {
    if (broker.spec.type !== 'queue') return
    if (broker.jobs.size >= broker.spec.backlog) {
      broker.rejected++
      this.context.reject(request, broker.spec.id)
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
        started: this.context.time(),
        outcome: 'pending',
        events: [],
      },
    }
    this.jobs.set(id, job)
    broker.jobs.add(id)
    broker.peakQueue = Math.max(broker.peakQueue, broker.jobs.size)
    broker.finished++
    this.accepted++
    this.context.record('queued', broker.spec.id, job, `Accepted from ${request.trace.id}`)
    this.context.record('processed', broker.spec.id, request, `Enqueued ${id}`)
    this.context.accept(request, broker.spec.id)
    this.dispatchJob(job)
  }

  private dispatchJob(job: Job) {
    const broker = this.context.nodes.get(job.broker)!
    const link = this.context.downstream.get(job.broker)![0]
    job.attempt++
    if (broker.offline) return this.failJobAttempt(job, 'offline', broker.spec.id)
    if (link.partitioned) {
      link.dropped++
      return this.failJobAttempt(job, 'partition', link.spec.id)
    }
    const sample = (purpose: number) =>
      randomUnit(this.context.seed(), job.sourceHash, job.ordinal, link.hash, job.attempt, purpose)
    if (sample(6) < link.loss) {
      link.dropped++
      return this.failJobAttempt(job, 'packet-loss', link.spec.id)
    }
    const jitter = Math.floor(sample(7) * (link.spec.jitterMs * 2 + 1)) - link.spec.jitterMs
    const { delay, description } = this.context.transferTiming(link, job.bytes, jitter)
    link.transferred++
    link.inFlight++
    this.context.transit.set(job.trace.id, link)
    this.context.record('transfer', link.spec.id, job, `Attempt ${job.attempt} · ${description}`)
    this.context.schedule(this.context.time() + delay, {
      type: 'job-receive',
      job: job.trace.id,
      edge: link.spec.id,
      epoch: link.epoch,
    })
  }

  private receiveJob(job: Job, link: LinkState, epoch: number) {
    if (this.context.transit.get(job.trace.id) !== link || link.epoch !== epoch) return
    this.context.leaveLink(job.trace.id)
    const worker = this.context.nodes.get(link.spec.target)!
    if (worker.spec.type !== 'worker') return
    worker.received++
    if (worker.offline) return this.failJobAttempt(job, 'offline', worker.spec.id)
    if (worker.active.size >= worker.spec.capacity) {
      worker.rejected++
      return this.failJobAttempt(job, 'queue-full', worker.spec.id)
    }
    this.context.account(worker)
    worker.active.add(job.trace.id)
    this.context.record(
      'processing',
      worker.spec.id,
      job,
      `Attempt ${job.attempt} · ${worker.spec.serviceMs} ms`,
    )
    this.context.schedule(this.context.time() + worker.spec.serviceMs, {
      type: 'job-complete',
      job: job.trace.id,
      node: worker.spec.id,
      attempt: job.attempt,
    })
  }

  private completeJob(job: Job, worker: NodeState) {
    this.context.account(worker)
    worker.active.delete(job.trace.id)
    worker.finished++
    this.completed++
    this.settleJob(job, 'success', worker.spec.id)
  }

  private failJobAttempt(job: Job, failure: Failure, component: string) {
    const broker = this.context.nodes.get(job.broker)!
    if (broker.spec.type !== 'queue') return
    if (job.attempt <= broker.spec.retries) {
      this.context.record('queued', broker.spec.id, job, `Retry after ${failure} at ${component}`)
      this.context.schedule(this.context.time() + broker.spec.retryMs, {
        type: 'job-retry',
        job: job.trace.id,
      })
      return
    }
    this.failed++
    this.settleJob(job, failure, component)
  }

  private settleJob(job: Job, outcome: 'success' | Failure, component: string) {
    this.jobs.delete(job.trace.id)
    this.context.nodes.get(job.broker)!.jobs.delete(job.trace.id)
    job.trace.outcome = outcome
    job.trace.finished = this.context.time()
    this.context.record(
      outcome === 'success' ? 'completed' : 'failed',
      component,
      job,
      `Background job · ${outcome}`,
    )
    this.context.retain(job.trace)
  }
}
