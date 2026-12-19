import { cpus, platform, release, totalmem } from 'node:os'
import { performance } from 'node:perf_hooks'
import { runScenario } from '@scalelab/engine'
import { example } from '../scenarios/catalog'

const scenario = example()
const heavy = {
  ...scenario,
  name: 'Flash sale stress run',
  durationMs: 30_000,
  nodes: scenario.nodes.map((node) => (node.type === 'traffic' ? { ...node, rate: 800 } : node)),
  eventBudget: 500_000,
}
console.log(
  `${process.version} · ${platform()} ${release()} · ${cpus()[0]?.model} · ${(totalmem() / 2 ** 30).toFixed(1)} GiB RAM`,
)
for (const input of [scenario, heavy]) {
  runScenario(input)
  const samples = Array.from({ length: 7 }, () => {
    const start = performance.now()
    const result = runScenario(input)
    return {
      elapsed: performance.now() - start,
      events: result.processed,
      requests: result.metrics.arrived,
      state: result.state,
    }
  }).sort((a, b) => a.elapsed - b.elapsed)
  const median = samples[3]
  console.log(
    `${input.name}: ${median.elapsed.toFixed(1)} ms median, ${samples[0].elapsed.toFixed(1)}–${samples[6].elapsed.toFixed(1)} ms range, ${median.events} events, ${median.requests} requests, ${median.state}`,
  )
}
