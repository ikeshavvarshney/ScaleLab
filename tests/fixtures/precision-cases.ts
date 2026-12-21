import type { Scenario } from '@scalelab/schema'
import { component, link } from '@scalelab/scenarios'
import { budgetBoundaryScenario } from './event-budget'

export function replicaRecoveryScenario(): Scenario {
  return {
    version: 1,
    name: 'Replica recovery restarts the delivery delay',
    seed: 42,
    durationMs: 225,
    eventBudget: 1_000,
    nodes: [
      { ...component('traffic', 'writes', 80, 80), rate: 100, readRatio: 0, keySpace: 1 },
      { ...component('traffic', 'reads', 80, 320), rate: 9, readRatio: 1, keySpace: 1 },
      { ...component('database', 'primary', 390, 80), writeMs: 1 },
      { ...component('replica', 'replica', 390, 320), primary: 'primary', lagMs: 100, readMs: 1 },
    ],
    edges: [
      { ...link('writes', 'primary'), latencyMs: 0, jitterMs: 0 },
      { ...link('reads', 'replica'), latencyMs: 0, jitterMs: 0 },
    ],
    faults: [
      { kind: 'traffic', target: 'writes', atMs: 10, value: 1 },
      { kind: 'down', target: 'replica', atMs: 20 },
      { kind: 'up', target: 'replica', atMs: 90 },
    ],
  }
}

export function noLatencySamplesScenario(): Scenario {
  return {
    ...budgetBoundaryScenario(10),
    name: 'All requests fail before producing a latency sample',
    faults: [{ kind: 'down', target: 'app', atMs: 0 }],
    invariants: [{ metric: 'p95Ms', operator: '<=', value: 10 }],
  }
}
