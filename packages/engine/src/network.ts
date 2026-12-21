import type { Request } from './service-stations'
import type { LinkState, NodeState } from './topology-state'
import { randomUnit } from './scheduler'

export function sampleRequest(seed: number, request: Request, salt: number, purpose: number) {
  return randomUnit(seed, request.sourceHash, request.ordinal, salt, request.hops, purpose)
}

export function selectLink(
  node: NodeState,
  links: LinkState[],
  nodes: ReadonlyMap<string, NodeState>,
  request: Request,
  seed: number,
) {
  if (node.spec.type !== 'balancer') return links[0]
  const { healthAware, strategy } = node.spec
  const eligible = links.filter((link) => {
    const target = nodes.get(link.spec.target)!
    return (
      (request.trace.kind === 'read' || target.spec.type !== 'replica') &&
      (!healthAware || (!link.partitioned && !target.offline))
    )
  })
  if (!eligible.length) return undefined

  switch (strategy) {
    case 'round-robin':
      return eligible[node.cursor++ % eligible.length]
    case 'least-connections': {
      const load = (link: LinkState) => {
        const target = nodes.get(link.spec.target)!
        return target.active.size + target.queue.size + link.inFlight
      }
      return eligible.reduce((best, link) => (load(link) < load(best) ? link : best))
    }
    case 'random':
      return eligible[Math.floor(sampleRequest(seed, request, node.hash, 3) * eligible.length)]
  }
}

function transferTiming(link: LinkState, bytes: number, jitter: number, time: number) {
  const propagation = Math.max(0, link.latencyMs + jitter)
  const bandwidth = link.spec.bandwidthKbps ?? 0
  if (!bandwidth) return { delay: propagation, description: `${propagation} ms propagation` }
  const waiting = Math.max(0, link.nextTransmission - time)
  const serialization = Math.ceil((bytes * 8) / bandwidth)
  link.nextTransmission = time + waiting + serialization
  return {
    delay: waiting + serialization + propagation,
    description: `${waiting} ms link queue · ${serialization} ms serialization · ${propagation} ms propagation`,
  }
}

export class Transfers {
  private readonly active = new Map<string, LinkState>()

  start(id: string, link: LinkState, bytes: number, jitter: number, time: number) {
    const timing = transferTiming(link, bytes, jitter, time)
    link.inFlight++
    link.transferred++
    this.active.set(id, link)
    return timing
  }

  drop(link: LinkState) {
    link.dropped++
  }

  arrive(id: string, link: LinkState, epoch: number) {
    if (this.active.get(id) !== link || link.epoch !== epoch) return false
    this.release(id)
    return true
  }

  release(id: string) {
    const link = this.active.get(id)
    if (!link) return
    this.active.delete(id)
    link.inFlight--
  }

  partition(link: LinkState, time: number) {
    const interrupted: string[] = []
    if (link.partitioned) return interrupted
    link.epoch++
    link.partitioned = true
    link.nextTransmission = time
    for (const [id, current] of this.active) {
      if (current !== link) continue
      this.release(id)
      this.drop(link)
      interrupted.push(id)
    }
    return interrupted
  }
}
