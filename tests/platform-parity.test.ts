import { expect, it } from 'vitest'
import { runScenario } from '@scalelab/engine'
import { example, exampleNames } from '../scenarios/catalog'

const reference = [
  { arrived: 2100, succeeded: 1677, failed: 417, pending: 6, p95Ms: 507 },
  { arrived: 480, succeeded: 477, failed: 0, pending: 3, p95Ms: 36 },
  { arrived: 1200, succeeded: 1197, failed: 0, pending: 3, p95Ms: 40 },
  { arrived: 2100, succeeded: 1245, failed: 828, pending: 27, p95Ms: 751 },
  { arrived: 2100, succeeded: 1679, failed: 417, pending: 4, p95Ms: 504 },
  { arrived: 2100, succeeded: 1367, failed: 727, pending: 6, p95Ms: 500 },
  { arrived: 480, succeeded: 477, failed: 0, pending: 3, p95Ms: 40, jobsCompleted: 465 },
  { arrived: 360, succeeded: 358, failed: 0, pending: 2, p95Ms: 77, staleReads: 46 },
]

it.each(exampleNames.map((name, index) => ({ name, index })))(
  'matches the fixed platform reference for $name',
  ({ index }) => {
    const output = runScenario(example(index))
    expect(reference[index]).toBeDefined()
    expect(output.state).toBe('finished')
    expect(output.metrics).toMatchObject(reference[index])
  },
)
