import { comparisonPlanSchema, parseScenario, supportsFaultTarget } from '@scalelab/schema'
import type { ComparisonPlan, Fault, FaultTargetMapping, Scenario } from '@scalelab/schema'
import type { EngineView, Trace } from './model'
import { measuredMetric, runScenario } from './analysis'
import { Simulation } from './simulation'

export function comparisonFaultTargets(reference: Scenario, candidate: Scenario) {
  const kindsByTarget = new Map<string, Set<Fault['kind']>>()
  for (const { target, kind } of reference.faults) {
    const kinds = kindsByTarget.get(target) ?? new Set<Fault['kind']>()
    kinds.add(kind)
    kindsByTarget.set(target, kinds)
  }
  const targets = [
    ...candidate.nodes.map(({ id, name, type }) => ({ id, name, type, link: false })),
    ...candidate.edges.map(({ id }) => ({ id, name: id, type: undefined, link: true })),
  ]
  const existing = new Set<string>()
  const missing = [...kindsByTarget].flatMap(([from, kinds]) => {
    const choices = targets.filter(({ type, link }) =>
      [...kinds].every((kind) => supportsFaultTarget(kind, type, link)),
    )
    if (choices.some(({ id }) => id === from)) {
      existing.add(from)
      return []
    }
    const name = reference.nodes.find(({ id }) => id === from)?.name ?? from
    return [{ from, name, kinds: [...kinds], choices }]
  })
  return missing.map((target) => ({
    ...target,
    choices: target.choices.filter(({ id }) => !existing.has(id)),
  }))
}

function matchedCandidate(
  reference: Scenario,
  candidate: Scenario,
  mappings: FaultTargetMapping[],
): Scenario {
  const traffic = reference.nodes.filter((node) => node.type === 'traffic')
  const candidateIds = new Set(
    candidate.nodes.filter((node) => node.type === 'traffic').map((node) => node.id),
  )
  if (traffic.length !== candidateIds.size || traffic.some((node) => !candidateIds.has(node.id))) {
    throw new Error('Both architectures need the same traffic generator IDs')
  }
  const requirements = comparisonFaultTargets(reference, candidate)
  const mapped = new Map(mappings.map(({ from, to }) => [from, to]))
  if (mapped.size !== mappings.length || new Set(mapped.values()).size !== mappings.length) {
    throw new Error('Fault mappings must use distinct baseline targets and distinct candidate targets')
  }
  for (const { from, choices } of requirements) {
    const to = mapped.get(from)
    if (!to) throw new Error(`Map baseline fault target ${from} to a candidate target`)
    if (!choices.some(({ id }) => id === to))
      throw new Error(`Fault target ${from} cannot be mapped to ${to}`)
  }
  if (mapped.size !== requirements.length)
    throw new Error('Only missing or incompatible fault targets can be mapped')
  return parseScenario({
    ...candidate,
    seed: reference.seed,
    durationMs: reference.durationMs,
    eventBudget: reference.eventBudget,
    faults: reference.faults.map((fault) => ({ ...fault, target: mapped.get(fault.target) ?? fault.target })),
    nodes: [...traffic, ...candidate.nodes.filter((node) => node.type !== 'traffic')],
  })
}

function seedMetrics(view: EngineView) {
  const { failed, throughput } = view.metrics
  return { state: view.state, failed, throughput, p95Ms: measuredMetric(view.metrics, 'p95Ms') }
}

export function compareScenarios(
  reference: Scenario,
  candidate: Scenario,
  seedCount = 1,
  faultTargets: FaultTargetMapping[] = [],
) {
  if (!Number.isInteger(seedCount) || seedCount < 1 || seedCount > 5) {
    throw new Error('Compare between one and five seeds')
  }
  return runComparison({
    kind: 'scalelab-comparison',
    version: 1,
    baseline: reference,
    candidate,
    faultTargets,
    seeds: Array.from({ length: seedCount }, (_, offset) => (reference.seed + offset) >>> 0),
  })
}

export function runComparison(input: ComparisonPlan) {
  const plan = comparisonPlanSchema.parse(input)
  const { baseline: reference, candidate } = plan
  const shared = matchedCandidate(reference, candidate, plan.faultTargets)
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
  for (const seed of plan.seeds.slice(1)) {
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
    experiment: { ...plan, results: seeds },
    exampleRequest: first.failedRequest ?? second.failedRequest ?? (source && `${source.id}:1`),
    componentRequests: new Map([...second.requests, ...first.requests]),
  }
}

export function compareRequest(
  reference: Scenario,
  candidate: Scenario,
  requestId: string,
  seed = reference.seed,
  faultTargets: FaultTargetMapping[] = [],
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
  const shared = matchedCandidate(reference, candidate, faultTargets)
  const baseline = match(reference)
  const variant = match(shared)
  return { requestId, seed, baseline, variant, divergence: firstDivergence(baseline.trace, variant.trace) }
}

function firstDivergence(baseline?: Trace, candidate?: Trace) {
  const steps = Math.max(baseline?.events.length ?? 0, candidate?.events.length ?? 0)
  for (let index = 0; index < steps; index++) {
    const before = baseline?.events[index]
    const after = candidate?.events[index]
    if (
      before?.stage !== after?.stage ||
      before?.component !== after?.component ||
      before?.time !== after?.time ||
      before?.detail !== after?.detail
    ) {
      return { step: index + 1, baseline: before, candidate: after }
    }
  }
  return null
}
