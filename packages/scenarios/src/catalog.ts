import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { limits } from '@scalelab/schema'

import { component, link } from './components'
import { advancedExamples } from './advanced'
import { overlappingFaultExamples } from './overlapping-faults'

export { component, link } from './components'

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
  ...advancedExamples,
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
  ...overlappingFaultExamples,
]
export const exampleNames = scenarios.map((scenario) => scenario.name)
export function example(index = 0): Scenario {
  return structuredClone(scenarios[index] ?? scenarios[0])
}
