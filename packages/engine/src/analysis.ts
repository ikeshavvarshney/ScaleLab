import type { Scenario } from '@scalelab/schema'
import { Simulation } from './simulation'
import type { EngineView, Metrics } from './model'

export function measuredMetric(metrics: Metrics | undefined, metric: Exclude<keyof Metrics, 'failures'>) {
  if (!metrics) return null
  if (
    !metrics.succeeded &&
    (metric === 'averageMs' || metric === 'p50Ms' || metric === 'p95Ms' || metric === 'p99Ms')
  ) {
    return null
  }
  return metrics[metric]
}

export function runScenario(input: unknown): EngineView {
  const simulation = new Simulation(input)
  simulation.advance()
  return simulation.snapshot(false)
}

export function checkInvariants(scenario: Scenario, result: EngineView) {
  return (scenario.invariants ?? []).map((rule) => {
    const actual = measuredMetric(result.metrics, rule.metric)
    const pass =
      actual !== null &&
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

export function difference(baseline: number, variant: number) {
  const absolute = variant - baseline
  return { absolute, percentage: baseline ? (100 * absolute) / baseline : absolute === 0 ? 0 : null }
}
