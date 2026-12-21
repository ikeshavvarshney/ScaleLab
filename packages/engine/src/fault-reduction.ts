import type { Scenario } from '@scalelab/schema'
import type { Failure, TimelineEvent } from './model'
import { Simulation } from './simulation'

export interface FailureScope {
  target?: string
  requestId?: string
  path?: readonly string[]
}

export function requestPath(trace: { events: readonly Readonly<TimelineEvent>[] }) {
  return trace.events.filter((event) => event.stage === 'transfer').map((event) => event.component)
}

export function minimizeFaults(scenario: Scenario, failure: Failure, minimum = 1, scope: FailureScope = {}) {
  if (!Number.isSafeInteger(minimum) || minimum < 1)
    throw new Error('Minimum failures must be a positive integer')
  if (scope.target && ![...scenario.nodes, ...scenario.edges].some((item) => item.id === scope.target)) {
    throw new Error('Select a component or link in the scenario')
  }
  let attempts = 0
  const attemptLimit = 32
  const check = (candidate: Scenario) => {
    attempts++
    const simulation = new Simulation(candidate, (trace) => {
      if (
        trace.outcome !== failure ||
        (scope.target && trace.events.at(-1)?.component !== scope.target) ||
        (scope.requestId && trace.id !== scope.requestId)
      )
        return false
      if (!scope.path) return true
      const path = requestPath(trace)
      return path.length === scope.path.length && path.every((id, index) => id === scope.path?.[index])
    })
    simulation.advance()
    const { count, witness } = simulation.matchingRequests()
    return simulation.state === 'finished' && count >= minimum ? witness : undefined
  }
  let witness = check(scenario)
  if (!witness) throw new Error('The original run does not reproduce the requested failure condition')

  let reduced = scenario
  let granularity = 2
  let localMinimum = false
  while (attempts < attemptLimit && reduced.faults.length) {
    const width = Math.ceil(reduced.faults.length / granularity)
    let shrunk = false
    let start = 0
    for (; attempts < attemptLimit && start < reduced.faults.length; start += width) {
      const candidate = {
        ...reduced,
        faults: reduced.faults.filter((_, index) => index < start || index >= start + width),
      }
      const match = check(candidate)
      if (!match) continue
      reduced = candidate
      witness = match
      granularity = 2
      shrunk = true
      break
    }
    if (shrunk) continue
    if (width === 1 || start < reduced.faults.length) {
      localMinimum = width === 1 && start >= reduced.faults.length
      break
    }
    granularity *= 2
  }
  localMinimum ||= reduced.faults.length === 0
  return { scenario: reduced, attempts, localMinimum, limitReached: !localMinimum, witness }
}
