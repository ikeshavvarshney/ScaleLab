import type { Scenario } from '@scalelab/schema'
import { component, link } from './components'

function connection(source: string, target: string, id: string) {
  return { ...link(source, target, id), latencyMs: 0, jitterMs: 0 }
}

const primary = connection('router', 'primary', 'route-primary')
const secondary = connection('router', 'secondary', 'route-secondary')
const reserve = connection('router', 'reserve', 'route-reserve')

const experiment: Omit<Scenario, 'edges' | 'name' | 'description' | 'experiments'> = {
  version: 1,
  seed: 42,
  durationMs: 1250,
  eventBudget: 1000,
  nodes: [
    { ...component('traffic', 'traffic', 20, 210), rate: 10, timeoutMs: 80, readRatio: 1 },
    { ...component('balancer', 'router', 245, 210), strategy: 'least-connections' },
    { ...component('app', 'primary', 470, 60), name: 'Primary API', serviceMs: 5 },
    { ...component('app', 'secondary', 470, 210), name: 'Secondary API', serviceMs: 5 },
    { ...component('app', 'reserve', 470, 360), name: 'Reserve API', serviceMs: 5 },
    { ...component('database', 'database', 700, 210), readMs: 5 },
  ],
  faults: [
    { kind: 'down', target: 'reserve', atMs: 150 },
    { kind: 'up', target: 'reserve', atMs: 250 },
    { kind: 'partition', target: primary.id, atMs: 350 },
    { kind: 'latency', target: 'secondary-db', atMs: 350, value: 120 },
    { kind: 'latency', target: 'secondary-db', atMs: 550, value: 0 },
    { kind: 'latency', target: 'reserve-db', atMs: 550, value: 120 },
    { kind: 'restore', target: primary.id, atMs: 750 },
    { kind: 'latency', target: 'reserve-db', atMs: 750, value: 0 },
  ],
}

const ingress = connection('traffic', 'router', 'ingress')
const databaseLinks = [
  connection('primary', 'database', 'primary-db'),
  connection('secondary', 'database', 'secondary-db'),
  connection('reserve', 'database', 'reserve-db'),
]

export const overlappingFaultExamples: Scenario[] = [
  {
    ...experiment,
    name: 'Overlapping faults — secondary first',
    description: 'The primary route is partitioned while two fallback links slow down in turn.',
    experiments: [
      'Pin this design as the baseline, then load Overlapping faults — reserve first.',
      'Compare the failure totals and inspect traffic:4 in both designs.',
      'Reduce traffic:4 in this design to find the two changes required to reproduce its timeout.',
    ],
    edges: [ingress, primary, secondary, reserve, ...databaseLinks],
  },
  {
    ...experiment,
    name: 'Overlapping faults — reserve first',
    description: 'The reserve wins fallback ties during the same incident.',
    experiments: [
      'Compare against Overlapping faults — secondary first.',
      'Inspect traffic:4 and traffic:6 to see who is affected in each design.',
    ],
    edges: [ingress, primary, reserve, secondary, ...databaseLinks],
  },
]
