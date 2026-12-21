import type { Request } from './service-stations'
import type { NodeState } from './topology-state'

export class CacheModel {
  private readonly caches = new Map<string, NodeState>()
  private readonly revisions = new Map<number, number>()

  register(node: NodeState) {
    if (node.spec.type === 'cache' || node.spec.type === 'cdn') this.caches.set(node.spec.id, node)
  }

  lookup(node: NodeState, request: Request, time: number) {
    const spec = node.spec
    if (request.trace.kind !== 'read' || (spec.type !== 'cache' && spec.type !== 'cdn')) return
    if (spec.type === 'cdn' && request.bytes > spec.maxObjectBytes) {
      node.misses++
      return { stage: 'miss', detail: 'Payload exceeds CDN cache limit · bypassed' } as const
    }
    const key = request.trace.key
    const expiry = node.entries.get(key)
    node.entries.delete(key)
    if (expiry !== undefined && expiry > time) {
      node.entries.set(key, expiry)
      node.hits++
      return { stage: 'hit' } as const
    }
    node.misses++
    request.fills.push({ node: spec.id, epoch: node.epoch, revision: this.revisions.get(key) ?? 0 })
    return { stage: 'miss' } as const
  }

  fill(request: Request, time: number) {
    const key = request.trace.key
    const revision = this.revisions.get(key) ?? 0
    for (const fill of request.fills) {
      const node = this.caches.get(fill.node)!
      const spec = node.spec
      if (spec.type !== 'cache' && spec.type !== 'cdn') continue
      // A write or crash can invalidate a miss while the downstream read is still in flight.
      if (fill.revision !== revision || node.offline || node.epoch !== fill.epoch) continue
      node.entries.delete(key)
      node.entries.set(key, time + spec.ttlMs)
      if (node.entries.size > spec.entries) node.entries.delete(node.entries.keys().next().value!)
    }
  }

  invalidate(key: number) {
    for (const cache of this.caches.values()) cache.entries.delete(key)
    if (this.caches.size) this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1)
  }

  hitRatio() {
    let hits = 0
    let misses = 0
    for (const cache of this.caches.values()) {
      hits += cache.hits
      misses += cache.misses
    }
    return hits + misses ? hits / (hits + misses) : 0
  }
}
