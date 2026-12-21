import type { FailureReproduction, Scenario } from '@scalelab/schema'
import { requestPath } from './fault-reduction'
import type { Trace } from './model'
import { Simulation } from './simulation'

export function createFailureReproduction(scenario: Scenario, trace: Trace): FailureReproduction {
  const terminal = trace.events.at(-1)
  if (
    trace.parent ||
    terminal?.stage !== 'failed' ||
    trace.outcome === 'success' ||
    trace.outcome === 'pending'
  ) {
    throw new Error('Select a completed client failure to export')
  }
  return {
    kind: 'scalelab-failure',
    version: 1,
    scenario,
    expected: {
      requestId: trace.id,
      outcome: trace.outcome,
      target: terminal.component,
      path: requestPath(trace),
      finishedMs: terminal.time,
    },
  }
}

export function verifyFailureReproduction({ scenario, expected }: FailureReproduction) {
  // Watch the exact ID so verification survives eviction from the recent trace list.
  const simulation = new Simulation(scenario, (trace) => trace.id === expected.requestId)
  simulation.advance()
  const trace = simulation.matchingRequests().witness ?? simulation.trace(expected.requestId)
  const path = trace ? requestPath(trace) : []
  const differs = {
    outcome: trace?.outcome !== expected.outcome,
    target: trace?.events.at(-1)?.component !== expected.target,
    path: path.length !== expected.path.length || path.some((id, index) => id !== expected.path[index]),
    finishedMs: trace?.finished !== expected.finishedMs,
  }
  const pass = simulation.state === 'finished' && !Object.values(differs).some(Boolean)
  return { pass, state: simulation.state, expected, trace: trace ?? null, differs }
}
