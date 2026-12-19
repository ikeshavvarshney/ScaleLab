import { parseScenario } from '@scalelab/schema'
import type { Scenario } from '@scalelab/schema'
import { Simulation } from './simulation'
import type { EngineView, Failure } from './model'

export function runScenario(input: unknown): EngineView {
  const simulation = new Simulation(input)
  simulation.advance()
  return simulation.snapshot(false)
}

export function checkInvariants(scenario: Scenario, result: EngineView) {
  return (scenario.invariants ?? []).map((rule) => {
    const actual = result.metrics[rule.metric]
    const pass =
      result.state === 'finished' &&
      (rule.operator === '>='
        ? actual >= rule.value
        : rule.operator === '<='
          ? actual <= rule.value
          : actual === rule.value)
    return { ...rule, actual, pass }
  })
}

export function findings(view: EngineView) {
  return view.components
    .flatMap((node) => {
      if (!node.rejected && !node.peakQueue && node.utilization < 0.8) return []
      return [
        {
          id: node.id,
          severity: node.rejected > 0 || node.utilization >= 0.9 ? 'critical' : 'warning',
          evidence:
            node.type === 'gateway'
              ? `${node.rejected} rate-limit rejections`
              : `${Math.round(node.utilization * 100)}% average utilization · peak queue ${node.peakQueue} · ${node.rejected} queue rejections`,
          recommendation:
            node.type === 'database'
              ? 'Check the connection and rate limits. Try caching repeated reads before increasing database capacity.'
              : node.type === 'gateway'
                ? 'Check whether the downstream services can handle a higher refill rate or burst limit.'
                : 'Increase service capacity or distribute the load, then rerun the same workload.',
        },
      ]
    })
    .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'))
}

export function compareScenarios(reference: Scenario, candidate: Scenario) {
  const traffic = reference.nodes.filter((node) => node.type === 'traffic')
  const referenceIds = new Set(traffic.map((node) => node.id))
  const candidateIds = new Set(
    candidate.nodes.filter((node) => node.type === 'traffic').map((node) => node.id),
  )
  if (referenceIds.size !== candidateIds.size || [...referenceIds].some((id) => !candidateIds.has(id))) {
    throw new Error('Both architectures need the same traffic generator IDs')
  }
  const shared = parseScenario({
    ...candidate,
    seed: reference.seed,
    durationMs: reference.durationMs,
    eventBudget: reference.eventBudget,
    faults: reference.faults,
    nodes: candidate.nodes.map((node) => traffic.find((source) => source.id === node.id) ?? node),
  })
  const baseline = runScenario(reference)
  const variant = runScenario(shared)
  return { baseline, variant }
}

export function difference(baseline: number, variant: number) {
  const absolute = variant - baseline
  return { absolute, percentage: baseline ? (100 * absolute) / baseline : absolute === 0 ? 0 : null }
}

export function minimizeFaults(scenario: Scenario, failure: Failure, minimum = 1) {
  if (!Number.isSafeInteger(minimum) || minimum < 1)
    throw new Error('Minimum failures must be a positive integer')
  let attempts = 0
  const preserves = (candidate: Scenario) => {
    attempts++
    const result = runScenario(candidate)
    return result.state === 'finished' && result.metrics.failures[failure] >= minimum
  }
  if (!preserves(scenario))
    throw new Error('The original run does not reproduce the requested failure condition')
  let reduced = scenario
  let granularity = 2
  const attemptLimit = 32
  while (attempts < attemptLimit && reduced.faults.length) {
    const width = Math.ceil(reduced.faults.length / granularity)
    let shrunk = false
    for (let start = 0; attempts < attemptLimit && start < reduced.faults.length; start += width) {
      const candidate = {
        ...reduced,
        faults: reduced.faults.filter((_, index) => index < start || index >= start + width),
      }
      if (!preserves(candidate)) continue
      reduced = candidate
      granularity = 2
      shrunk = true
      break
    }
    if (shrunk) continue
    if (width === 1) break
    granularity *= 2
  }
  return { scenario: reduced, attempts, localMinimum: attempts < attemptLimit || reduced.faults.length === 0 }
}
