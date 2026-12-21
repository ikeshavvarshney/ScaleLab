import { parseScenario } from '@scalelab/schema'
import type { Scenario } from '@scalelab/schema'
import type { EngineView } from './model'
import { runScenario } from './analysis'
import { Simulation } from './simulation'

function matchedCandidate(reference: Scenario, candidate: Scenario): Scenario {
  const traffic = reference.nodes.filter((node) => node.type === 'traffic')
  const candidateIds = new Set(
    candidate.nodes.filter((node) => node.type === 'traffic').map((node) => node.id),
  )
  if (traffic.length !== candidateIds.size || traffic.some((node) => !candidateIds.has(node.id))) {
    throw new Error('Both architectures need the same traffic generator IDs')
  }
  return parseScenario({
    ...candidate,
    seed: reference.seed,
    durationMs: reference.durationMs,
    eventBudget: reference.eventBudget,
    faults: reference.faults,
    nodes: [...traffic, ...candidate.nodes.filter((node) => node.type !== 'traffic')],
  })
}

function seedMetrics(view: EngineView) {
  const { failed, throughput, p95Ms, succeeded } = view.metrics
  return { state: view.state, failed, throughput, p95Ms: succeeded ? p95Ms : null }
}

export function compareScenarios(reference: Scenario, candidate: Scenario, seedCount = 1) {
  if (!Number.isInteger(seedCount) || seedCount < 1 || seedCount > 5) {
    throw new Error('Compare between one and five seeds')
  }
  const shared = matchedCandidate(reference, candidate)
  const firstFailure = (scenario: Scenario) => {
    const requests = new Map<string, string>()
    const simulation = new Simulation(scenario, (trace) => {
      if (trace.outcome === 'success') return false
      const location = trace.events.at(-1)?.component
      if (location !== undefined && !requests.has(location)) requests.set(location, trace.id)
      return true
    })
    simulation.advance()
    return {
      view: simulation.snapshot(false),
      failedRequest: simulation.matchingRequests().witness?.id,
      requests,
    }
  }
  const first = firstFailure(reference)
  const second = firstFailure(shared)
  const seeds = [
    { seed: reference.seed, baseline: seedMetrics(first.view), variant: seedMetrics(second.view) },
  ]
  for (let offset = 1; offset < seedCount; offset++) {
    const seed = (reference.seed + offset) >>> 0
    seeds.push({
      seed,
      baseline: seedMetrics(runScenario({ ...reference, seed })),
      variant: seedMetrics(runScenario({ ...shared, seed })),
    })
  }
  const source = reference.nodes.find((node) => node.type === 'traffic')
  return {
    baseline: first.view,
    variant: second.view,
    seeds,
    exampleRequest: first.failedRequest ?? second.failedRequest ?? (source && `${source.id}:1`),
    componentRequests: new Map([...second.requests, ...first.requests]),
  }
}

export function compareRequest(
  reference: Scenario,
  candidate: Scenario,
  requestId: string,
  seed = reference.seed,
) {
  const [source, ordinal, extra] = requestId.split(':')
  if (
    extra !== undefined ||
    !/^[1-9]\d{0,5}$/.test(ordinal ?? '') ||
    !reference.nodes.some((node) => node.id === source && node.type === 'traffic')
  ) {
    throw new Error('Use a client request ID such as traffic:1')
  }
  const match = (scenario: Scenario) => {
    const simulation = new Simulation({ ...scenario, seed }, (trace) => trace.id === requestId)
    simulation.advance()
    const trace = simulation.matchingRequests().witness ?? simulation.trace(requestId)
    return { state: simulation.state, trace }
  }
  const shared = matchedCandidate(reference, candidate)
  return { requestId, seed, baseline: match(reference), variant: match(shared) }
}
