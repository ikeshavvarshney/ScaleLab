import type { ArchitectureNode, Link, Scenario } from '../packages/schema/src/index'
import { limits } from '../packages/schema/src/index'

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
  }
}

export function link(source: string, target: string, id = `link-${source}-${target}`): Link {
  return { id, source, target, latencyMs: 3, jitterMs: 1, loss: 0 }
}

const naming = (node: ArchitectureNode, name: string) => ({ ...node, name })
const flash: Scenario = {
  version: 1,
  name: 'E-commerce flash sale',
  seed: 20261219,
  durationMs: 15_000,
  eventBudget: 250_000,
  description:
    'A flash sale sends four times the normal traffic into the checkout API. Follow customer requests from ingress to storage.',
  experiments: [
    'Increase ingress traffic and watch checkout queue growth.',
    'Scale the checkout servers to expose the database bottleneck.',
    'Insert the catalog cache, crash a server, and replay the fault.',
  ],
  nodes: [
    {
      ...component('traffic', 'traffic', 20, 142),
      name: 'Customer traffic',
      pattern: 'burst',
    } as ArchitectureNode,
    naming(component('balancer', 'gateway', 236, 142), 'Load balancer'),
    { ...component('app', 'checkout-a', 452, 70), name: 'Checkout API A', capacity: 3 },
    { ...component('app', 'checkout-b', 452, 216), name: 'Checkout API B', capacity: 3 },
    component('database', 'database', 682, 142),
  ],
  edges: [
    link('traffic', 'gateway'),
    link('gateway', 'checkout-a'),
    link('gateway', 'checkout-b'),
    link('checkout-a', 'database'),
    link('checkout-b', 'database'),
  ],
  faults: [],
  invariants: [{ metric: 'succeeded', operator: '>=', value: 500 }],
}

const basic: Scenario = {
  version: 1,
  name: 'Client and server',
  seed: 16,
  durationMs: 6000,
  eventBudget: 60_000,
  description: 'Measure end-to-end latency across a single link and one application server.',
  experiments: ['Raise network latency and verify the difference in a request trace.'],
  nodes: [component('traffic', 'traffic', 80, 145), component('app', 'app', 340, 145)],
  edges: [link('traffic', 'app')],
  faults: [],
  invariants: [{ metric: 'failed', operator: '==', value: 0 }],
}

export function addCatalogCache(scenario: Scenario, databaseId?: string): Scenario {
  const database = scenario.nodes.find(
    (node) => node.type === 'database' && (databaseId === undefined || node.id === databaseId),
  )
  if (!database || scenario.nodes.length >= limits.nodes || scenario.edges.length >= limits.edges)
    return scenario
  const incoming = scenario.edges.filter(
    (edge) =>
      edge.target === database.id && scenario.nodes.find((node) => node.id === edge.source)?.type !== 'cache',
  )
  if (
    !incoming.length ||
    incoming.some((edge) => scenario.nodes.find((node) => node.id === edge.source)?.type === 'balancer')
  ) {
    return scenario
  }
  const ids = new Set([...scenario.nodes, ...scenario.edges].map((item) => item.id))
  const uniqueId = (base: string) => {
    let id = base
    for (let suffix = 2; ids.has(id); suffix++) id = `${base}-${suffix}`
    return id
  }
  const cacheId = uniqueId('catalog-cache')
  const databaseX = Math.min(50_000, database.x + 210)
  const cacheEdgeId = uniqueId('catalog-cache-link')
  return {
    ...scenario,
    nodes: [
      ...scenario.nodes.map((node) => (node.id === database.id ? { ...node, x: databaseX } : node)),
      component('cache', cacheId, databaseX - 210, database.y),
    ],
    edges: [
      ...scenario.edges.map((edge) => (incoming.includes(edge) ? { ...edge, target: cacheId } : edge)),
      link(cacheId, database.id, cacheEdgeId),
    ],
  }
}

const scenarios: Scenario[] = [
  flash,
  basic,
  {
    ...flash,
    name: 'Load-balanced web application',
    description:
      'Two interchangeable web servers share incoming requests. Compare the three routing policies.',
    experiments: ['Try least connections after slowing down one server.'],
    nodes: flash.nodes
      .filter((node) => node.type !== 'database')
      .map((node) => (node.type === 'traffic' ? { ...node, pattern: 'constant' } : node)),
    edges: flash.edges.filter((edge) => edge.target !== 'database'),
  },
  {
    ...flash,
    name: 'Database bottleneck',
    description: 'Extra checkout capacity shifts saturation to the shared database.',
    experiments: ['Increase database connections, then compare both runs.'],
    nodes: flash.nodes.map((node) =>
      node.type === 'app'
        ? { ...node, instances: 3 }
        : node.type === 'database'
          ? { ...node, capacity: 3 }
          : node,
    ),
  },
  {
    ...addCatalogCache(flash),
    name: 'Cache optimization',
    description: 'Repeated product reads fill a shared cache. Writes invalidate cached keys.',
    experiments: ['Reduce TTL or cache capacity and compare the hit ratio and database utilization.'],
  },
  {
    ...flash,
    name: 'Server crash and recovery',
    description: 'The first checkout server fails during the sale, then recovers.',
    experiments: ['Jump to the outage and inspect one failed request.'],
    faults: [
      { atMs: 5400, kind: 'down', target: 'checkout-a' },
      { atMs: 8800, kind: 'up', target: 'checkout-a' },
    ],
  },
  {
    ...basic,
    name: 'Asynchronous job processing',
    description:
      'The API acknowledges work after enqueueing. Jobs have their own outcomes and retry when the worker is busy or offline.',
    experiments: [
      'Pause the worker during a burst, then inspect which jobs succeed after retrying.',
      'Compare client latency with background job turnaround.',
    ],
    nodes: [...basic.nodes, component('queue', 'jobs', 565, 145), component('worker', 'worker', 790, 145)],
    edges: [...basic.edges, link('app', 'jobs'), link('jobs', 'worker')],
    faults: [
      { atMs: 1800, kind: 'down', target: 'worker' },
      { atMs: 2150, kind: 'up', target: 'worker' },
    ],
  },
  {
    ...basic,
    name: 'Replication lag and stale reads',
    description:
      'The load balancer sends writes to the primary and alternates reads between the primary and replica. Asynchronous replication can yield stale reads.',
    experiments: [
      'Set replication lag to zero and compare the stale read count.',
      'Take the replica offline and inspect catch-up after recovery.',
    ],
    nodes: [
      {
        ...component('traffic', 'traffic', 20, 145),
        type: 'traffic',
        pattern: 'constant',
        readRatio: 0.65,
        keySpace: 8,
        rate: 60,
        timeoutMs: 900,
      },
      component('balancer', 'balancer', 245, 145),
      component('database', 'database', 480, 70),
      component('replica', 'replica', 480, 215),
    ],
    edges: [link('traffic', 'balancer'), link('balancer', 'database'), link('balancer', 'replica')],
  },
]
export const exampleNames = scenarios.map((scenario) => scenario.name)
export function example(index = 0): Scenario {
  return structuredClone(scenarios[index] ?? scenarios[0])
}
