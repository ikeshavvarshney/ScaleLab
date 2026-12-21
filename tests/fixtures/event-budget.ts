import type { Scenario } from '@scalelab/schema'
import { component, link } from '@scalelab/scenarios'

export const eventBudgetCases = [
  { eventBudget: 2, state: 'budget', processed: 2, succeeded: 0 },
  { eventBudget: 3, state: 'finished', processed: 3, succeeded: 1 },
  { eventBudget: 4, state: 'finished', processed: 3, succeeded: 1 },
] as const

export function budgetBoundaryScenario(eventBudget: number): Scenario {
  return {
    version: 1,
    name: 'One request at the event budget boundary',
    seed: 42,
    durationMs: 10,
    eventBudget,
    nodes: [
      { ...component('traffic', 'traffic', 80, 145), type: 'traffic', rate: 100, timeoutMs: 20 },
      { ...component('app', 'app', 340, 145), type: 'app', serviceMs: 3, instances: 1 },
    ],
    edges: [{ ...link('traffic', 'app'), latencyMs: 2, jitterMs: 0 }],
    faults: [],
    invariants: [{ metric: 'succeeded', operator: '==', value: 1 }],
  }
}
