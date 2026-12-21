import type { Trace } from './model'
import type { NodeState } from './topology-state'

export interface Request {
  trace: Trace
  ordinal: number
  sourceHash: number
  hops: number
  bytes: number
  location?: string
  fills: { node: string; epoch: number; revision: number }[]
}

type ServiceEvent = { type: 'wake'; node: string } | { type: 'complete'; request: string; node: string }

interface ServiceContext {
  time: () => number
  pending: (id: string) => Request | undefined
  schedule: (time: number, event: ServiceEvent) => void
  record: (stage: 'queued' | 'processing', node: string, request: Request, detail: string) => void
  reject: (request: Request, node: string) => void
  processed: (request: Request, node: NodeState) => void
  route: (request: Request, node: NodeState) => void
}

export class ServiceStations {
  constructor(private readonly context: ServiceContext) {}

  capacity(node: NodeState) {
    const spec = node.spec
    return spec.type === 'app'
      ? spec.capacity * node.instances
      : 'capacity' in spec
        ? spec.capacity
        : spec.type === 'shaper'
          ? 1
          : 0
  }

  account(node: NodeState) {
    const capacity = this.capacity(node)
    if (capacity && !node.offline) {
      node.utilizationMs +=
        (this.context.time() - node.lastChanged) * Math.min(1, node.active.size / capacity)
    }
    node.lastChanged = this.context.time()
  }

  admit(request: Request, node: NodeState) {
    const spec = node.spec
    if (!('queue' in spec)) return
    request.location = spec.id
    if (!node.queue.size && node.active.size < this.capacity(node) && node.nextStart <= this.context.time()) {
      this.start(request, node)
      return
    }
    if (node.queue.size >= spec.queue) {
      node.rejected++
      return this.context.reject(request, spec.id)
    }
    node.queue.add(request.trace.id)
    node.peakQueue = Math.max(node.peakQueue, node.queue.size)
    this.context.record('queued', spec.id, request, `Position ${node.queue.size}`)
    this.drain(node)
  }

  private start(request: Request, node: NodeState) {
    const spec = node.spec
    if (!('queue' in spec)) return
    this.account(node)
    node.active.add(request.trace.id)
    if (spec.type === 'database' && spec.maxRps) {
      node.nextStart = this.context.time() + Math.ceil(1_000 / spec.maxRps)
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
        while (warm.length && warm[0] <= this.context.time()) warm.shift()
        const cold = warm.shift() === undefined
        delay = spec.serviceMs + (cold ? spec.coldStartMs : 0)
        activity = cold ? 'Cold start · ' : 'Warm invocation · '
        break
      }
      case 'shaper':
        node.nextStart = this.context.time() + Math.ceil(1000 / spec.rate)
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
    this.context.record('processing', spec.id, request, `${activity}${delay} ms`)
    this.context.schedule(this.context.time() + delay, {
      type: 'complete',
      request: request.trace.id,
      node: spec.id,
    })
  }

  drain(node: NodeState) {
    if (node.offline) return
    while (node.queue.size && node.active.size < this.capacity(node)) {
      if (node.nextStart > this.context.time()) {
        if (node.wakeAt !== node.nextStart) {
          node.wakeAt = node.nextStart
          this.context.schedule(node.nextStart, { type: 'wake', node: node.spec.id })
        }
        break
      }
      const id = node.queue.values().next().value!
      node.queue.delete(id)
      const request = this.context.pending(id)
      if (request) this.start(request, node)
    }
  }

  complete(request: Request, node: NodeState) {
    if (!node.active.has(request.trace.id)) return
    this.account(node)
    node.active.delete(request.trace.id)
    node.finished++
    if (node.spec.type === 'serverless') (node.warmUntil ??= []).push(this.context.time() + node.spec.idleMs)
    this.context.processed(request, node)
    this.drain(node)
    this.context.route(request, node)
  }
}
