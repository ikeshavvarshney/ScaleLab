import type { ArchitectureNode, Link } from '../packages/schema/src/index'

export function component<T extends ArchitectureNode['type']>(
  type: T,
  id: string,
  x?: number,
  y?: number,
): Extract<ArchitectureNode, { type: T }>
export function component(type: ArchitectureNode['type'], id: string, x = 0, y = 0): ArchitectureNode {
  const base = { id, x, y }
  switch (type) {
    case 'traffic':
      return {
        ...base,
        type,
        name: 'Traffic generator',
        rate: 80,
        pattern: 'constant',
        readRatio: 0.92,
        timeoutMs: 900,
        keySpace: 24,
      }
    case 'balancer':
      return { ...base, type, name: 'Load balancer', strategy: 'round-robin', healthAware: true }
    case 'gateway':
      return { ...base, type, name: 'API gateway', rate: 150, burst: 30 }
    case 'app':
      return {
        ...base,
        type,
        name: 'Application server',
        capacity: 6,
        queue: 40,
        serviceMs: 32,
        instances: 1,
      }
    case 'database':
      return {
        ...base,
        type,
        name: 'Postgres primary',
        capacity: 8,
        queue: 55,
        readMs: 32,
        writeMs: 70,
        maxRps: 0,
      }
    case 'replica':
      return {
        ...base,
        type,
        name: 'Read replica',
        capacity: 8,
        queue: 40,
        readMs: 10,
        lagMs: 180,
        primary: 'database',
      }
    case 'cache':
      return { ...base, type, name: 'Catalog cache', entries: 48, ttlMs: 3600, lookupMs: 3 }
    case 'queue':
      return { ...base, type, name: 'Job queue', backlog: 50, retries: 3, retryMs: 150 }
    case 'worker':
      return { ...base, type, name: 'Background worker', capacity: 8, serviceMs: 55 }
    case 'cdn':
      return {
        ...base,
        type,
        name: 'CDN edge cache',
        entries: 100,
        ttlMs: 5000,
        lookupMs: 2,
        maxObjectBytes: 65_536,
      }
    case 'object-store':
      return {
        ...base,
        type,
        name: 'Object storage',
        capacity: 8,
        queue: 40,
        readMs: 20,
        writeMs: 45,
        bytesPerMs: 2048,
      }
    case 'serverless':
      return {
        ...base,
        type,
        name: 'Serverless function',
        capacity: 8,
        queue: 25,
        serviceMs: 25,
        coldStartMs: 160,
        idleMs: 500,
      }
    case 'compressor':
      return {
        ...base,
        type,
        name: 'Payload compressor',
        capacity: 8,
        queue: 20,
        serviceMs: 6,
        outputRatio: 0.4,
      }
    case 'shaper':
      return { ...base, type, name: 'Traffic shaper', rate: 90, queue: 40 }
  }
}

export function link(source: string, target: string, id = `link-${source}-${target}`): Link {
  return { id, source, target, latencyMs: 3, jitterMs: 1, loss: 0 }
}
