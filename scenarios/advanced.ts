import type { ArchitectureNode, Scenario } from '../packages/schema/src/index'
import { component, link } from './components'

function named<T extends ArchitectureNode['type']>(type: T, id: string, name: string) {
  return { ...component(type, id), name }
}

function layers(...columns: ArchitectureNode[][]): ArchitectureNode[] {
  return columns.flatMap((column, index) =>
    column.map((node, row) => ({
      ...node,
      x: index * 230,
      y: (row - (column.length - 1) / 2) * 142,
    })),
  )
}

const regionalApi: Scenario = {
  version: 1,
  name: 'Multi-region API failover',
  seed: 4271,
  durationMs: 12_000,
  eventBudget: 180_000,
  description:
    'Two regional gateways route web and mobile traffic to overlapping API pools. Each pool has its own cache and read router. Replay an API outage followed by a partition between the eastern cache and its read router.',
  experiments: [
    'Inspect both ingress routers during the API outage and see which healthy servers receive traffic.',
    'Compare eastern and western cache hit rates during the partition.',
    'Reduce replica lag and compare the stale-read count using the same seed.',
  ],
  nodes: layers(
    [
      { ...named('traffic', 'east', 'Eastern web traffic'), pattern: 'burst', rate: 105, keySpace: 70 },
      { ...named('traffic', 'west', 'Western mobile traffic'), pattern: 'ramp', rate: 95, keySpace: 55 },
    ],
    [
      { ...named('gateway', 'east-gw', 'East gateway'), rate: 220 },
      { ...named('gateway', 'west-gw', 'West gateway'), rate: 180 },
    ],
    [
      { ...named('balancer', 'east-lb', 'East ingress router'), strategy: 'least-connections' },
      { ...named('balancer', 'west-lb', 'West ingress router'), strategy: 'least-connections' },
    ],
    [
      named('app', 'east-a', 'East API A'),
      named('app', 'east-b', 'East API B'),
      named('app', 'west-a', 'West API A'),
      named('app', 'west-b', 'West API B'),
    ],
    [
      { ...named('cache', 'east-cache', 'East session cache'), entries: 40, ttlMs: 1100 },
      { ...named('cache', 'west-cache', 'West session cache'), entries: 55, ttlMs: 1800 },
    ],
    [named('balancer', 'east-data', 'East read router'), named('balancer', 'west-data', 'West read router')],
    [
      { ...named('replica', 'east-replica', 'East read replica'), primary: 'primary', lagMs: 380 },
      { ...named('database', 'primary', 'Session primary'), capacity: 12 },
      { ...named('replica', 'west-replica', 'West read replica'), primary: 'primary', lagMs: 650 },
    ],
  ),
  edges: [
    link('east', 'east-gw'),
    link('west', 'west-gw'),
    link('east-gw', 'east-lb'),
    link('west-gw', 'west-lb'),
    link('east-lb', 'east-a'),
    link('east-lb', 'east-b'),
    { ...link('east-lb', 'west-a'), latencyMs: 23 },
    { ...link('west-lb', 'east-b'), latencyMs: 21 },
    link('west-lb', 'west-a'),
    link('west-lb', 'west-b'),
    link('east-a', 'east-cache'),
    link('east-b', 'east-cache'),
    link('west-a', 'west-cache'),
    link('west-b', 'west-cache'),
    link('east-cache', 'east-data'),
    link('west-cache', 'west-data'),
    link('east-data', 'east-replica'),
    link('east-data', 'primary'),
    { ...link('west-data', 'primary'), latencyMs: 18 },
    link('west-data', 'west-replica'),
  ],
  faults: [
    { atMs: 3400, kind: 'down', target: 'east-a' },
    { atMs: 6000, kind: 'up', target: 'east-a' },
    { atMs: 7100, kind: 'partition', target: 'link-east-cache-east-data' },
    { atMs: 8600, kind: 'restore', target: 'link-east-cache-east-data' },
  ],
  invariants: [{ metric: 'succeeded', operator: '>=', value: 1000 }],
}

const mediaPipeline: Scenario = {
  version: 1,
  name: 'Media processing pipeline',
  seed: 5729,
  durationMs: 13_000,
  eventBudget: 200_000,
  description:
    'Three upload feeds reach separate rate limits before two ingress routers distribute work across four intake services. Each service has its own bounded queue and worker. Two worker outages overlap a batch import.',
  experiments: [
    'Replay the dual-worker outage and compare queue rejections with jobs that failed after acceptance.',
    'Raise the capacity of a queue affected by the outage, then compare completed jobs and failures.',
    'Increase retry delay and trace which jobs survive until the workers return.',
  ],
  nodes: layers(
    [
      { ...named('traffic', 'web', 'Web uploads'), rate: 75 },
      { ...named('traffic', 'mobile', 'Mobile uploads'), rate: 60, pattern: 'burst' },
      { ...named('traffic', 'batch', 'Batch import'), rate: 42, pattern: 'ramp' },
    ],
    [
      { ...named('gateway', 'web-gw', 'Web upload gateway'), rate: 95 },
      { ...named('gateway', 'mobile-gw', 'Mobile upload gateway'), rate: 135 },
      { ...named('gateway', 'batch-gw', 'Batch import gateway'), rate: 90 },
    ],
    [named('balancer', 'upload-lb', 'Upload router'), named('balancer', 'batch-lb', 'Batch router')],
    [
      named('app', 'intake-a', 'Intake A'),
      named('app', 'intake-b', 'Intake B'),
      named('app', 'intake-c', 'Intake C'),
      named('app', 'intake-d', 'Intake D'),
    ],
    [
      { ...named('queue', 'jobs-a', 'Media queue A'), backlog: 32, retryMs: 210 },
      { ...named('queue', 'jobs-b', 'Media queue B'), backlog: 45, retryMs: 240 },
      { ...named('queue', 'jobs-c', 'Media queue C'), backlog: 56, retryMs: 270 },
      { ...named('queue', 'jobs-d', 'Media queue D'), backlog: 65, retryMs: 220 },
    ],
    [
      { ...named('worker', 'worker-a', 'Media worker A'), capacity: 12, serviceMs: 130 },
      { ...named('worker', 'worker-b', 'Media worker B'), capacity: 11, serviceMs: 145 },
      { ...named('worker', 'worker-c', 'Media worker C'), capacity: 12, serviceMs: 130 },
      { ...named('worker', 'worker-d', 'Media worker D'), capacity: 12, serviceMs: 140 },
    ],
  ),
  edges: [
    link('web', 'web-gw'),
    link('mobile', 'mobile-gw'),
    link('batch', 'batch-gw'),
    link('web-gw', 'upload-lb'),
    link('mobile-gw', 'upload-lb'),
    link('batch-gw', 'batch-lb'),
    link('upload-lb', 'intake-a'),
    link('upload-lb', 'intake-b'),
    link('batch-lb', 'intake-b'),
    link('batch-lb', 'intake-c'),
    link('batch-lb', 'intake-d'),
    link('intake-a', 'jobs-a'),
    link('intake-b', 'jobs-b'),
    link('intake-c', 'jobs-c'),
    link('intake-d', 'jobs-d'),
    link('jobs-a', 'worker-a'),
    link('jobs-b', 'worker-b'),
    link('jobs-c', 'worker-c'),
    link('jobs-d', 'worker-d'),
  ],
  faults: [
    { atMs: 3900, kind: 'traffic', target: 'batch', value: 150 },
    { atMs: 4400, kind: 'down', target: 'worker-b' },
    { atMs: 4500, kind: 'down', target: 'worker-c' },
    { atMs: 5500, kind: 'up', target: 'worker-b' },
    { atMs: 6700, kind: 'up', target: 'worker-c' },
  ],
  invariants: [{ metric: 'succeeded', operator: '>=', value: 1000 }],
}

const marketplace: Scenario = {
  version: 1,
  name: 'Marketplace peak traffic',
  seed: 6833,
  durationMs: 14_000,
  eventBudget: 230_000,
  description:
    'Storefront, checkout, and seller workloads run together. The catalog uses two caches and a capped database, checkout has autoscaling and a separate order database, and seller updates use dedicated queues and workers.',
  experiments: [
    'Watch checkout autoscale during the burst and compare its API queues with the order database queue.',
    'Replay the slowdown between catalog cache A and the database, then compare both cache paths.',
    'Increase seller worker capacity and check whether it reduces backlog without changing checkout latency.',
  ],
  nodes: layers(
    [
      { ...named('traffic', 'shop', 'Storefront browsing'), rate: 110, pattern: 'burst', keySpace: 80 },
      { ...named('traffic', 'buy', 'Checkout sessions'), rate: 90, pattern: 'burst', readRatio: 0.4 },
      { ...named('traffic', 'seller', 'Seller updates'), rate: 65, pattern: 'ramp', readRatio: 0.15 },
    ],
    [
      { ...named('gateway', 'shop-gw', 'Storefront gateway'), rate: 230 },
      { ...named('gateway', 'buy-gw', 'Checkout gateway'), rate: 220 },
      { ...named('gateway', 'seller-gw', 'Seller gateway'), rate: 100 },
    ],
    [
      named('balancer', 'shop-lb', 'Catalog router'),
      { ...named('balancer', 'buy-lb', 'Checkout router'), strategy: 'least-connections' },
      named('balancer', 'seller-lb', 'Seller router'),
    ],
    [
      named('app', 'shop-a', 'Catalog API A'),
      named('app', 'shop-b', 'Catalog API B'),
      {
        ...named('app', 'buy-a', 'Checkout API A'),
        capacity: 3,
        autoscaling: { minimum: 1, maximum: 4, target: 0.65, periodMs: 500, cooldownMs: 1000 },
      },
      {
        ...named('app', 'buy-b', 'Checkout API B'),
        capacity: 3,
        autoscaling: { minimum: 1, maximum: 4, target: 0.65, periodMs: 500, cooldownMs: 1000 },
      },
      named('app', 'seller-a', 'Seller API A'),
      named('app', 'seller-b', 'Seller API B'),
    ],
    [
      { ...named('cache', 'catalog-a', 'Catalog cache A'), entries: 42, ttlMs: 1250 },
      { ...named('cache', 'catalog-b', 'Catalog cache B'), entries: 65, ttlMs: 2100 },
      { ...named('database', 'orders', 'Order database'), capacity: 7, maxRps: 125 },
      { ...named('queue', 'seller-jobs-a', 'Seller queue A'), backlog: 48, retryMs: 230 },
      { ...named('queue', 'seller-jobs-b', 'Seller queue B'), backlog: 48, retryMs: 230 },
    ],
    [
      { ...named('database', 'catalog', 'Catalog database'), capacity: 9, maxRps: 145 },
      { ...named('worker', 'seller-w1', 'Seller worker 1'), capacity: 5, serviceMs: 105 },
      { ...named('worker', 'seller-w2', 'Seller worker 2'), capacity: 5, serviceMs: 115 },
    ],
  ),
  edges: [
    link('shop', 'shop-gw'),
    link('buy', 'buy-gw'),
    link('seller', 'seller-gw'),
    link('shop-gw', 'shop-lb'),
    link('buy-gw', 'buy-lb'),
    link('seller-gw', 'seller-lb'),
    link('shop-lb', 'shop-a'),
    link('shop-lb', 'shop-b'),
    link('buy-lb', 'buy-a'),
    link('buy-lb', 'buy-b'),
    link('seller-lb', 'seller-a'),
    link('seller-lb', 'seller-b'),
    link('shop-a', 'catalog-a'),
    link('shop-b', 'catalog-b'),
    link('buy-a', 'orders'),
    link('buy-b', 'orders'),
    link('seller-a', 'seller-jobs-a'),
    link('seller-b', 'seller-jobs-b'),
    link('catalog-a', 'catalog'),
    link('catalog-b', 'catalog'),
    link('seller-jobs-a', 'seller-w1'),
    link('seller-jobs-b', 'seller-w2'),
  ],
  faults: [
    { atMs: 4200, kind: 'latency', target: 'link-catalog-a-catalog', value: 145 },
    { atMs: 7600, kind: 'latency', target: 'link-catalog-a-catalog', value: 3 },
    { atMs: 8200, kind: 'loss', target: 'link-seller-jobs-b-seller-w2', value: 0.35 },
    { atMs: 10_300, kind: 'loss', target: 'link-seller-jobs-b-seller-w2', value: 0 },
  ],
  invariants: [{ metric: 'succeeded', operator: '>=', value: 1500 }],
}

export const advancedExamples = [regionalApi, mediaPipeline, marketplace]
