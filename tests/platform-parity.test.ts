import { expect, it } from 'vitest'
import { runScenario } from '@scalelab/engine'
import { example, exampleNames } from '@scalelab/scenarios'

const reference = [
  { arrived: 2100, succeeded: 1677, failed: 417, pending: 6, p95Ms: 507 },
  { arrived: 480, succeeded: 477, failed: 0, pending: 3, p95Ms: 36 },
  { arrived: 3344, succeeded: 2614, failed: 713, pending: 17, p95Ms: 128, staleReads: 141 },
  {
    arrived: 4089,
    succeeded: 2687,
    failed: 1392,
    pending: 10,
    p95Ms: 47,
    jobsCompleted: 2337,
    jobsFailed: 289,
  },
  {
    arrived: 5809,
    succeeded: 4275,
    failed: 1514,
    pending: 20,
    p95Ms: 578,
    jobsCompleted: 820,
    jobsFailed: 41,
  },
  { arrived: 2100, succeeded: 1367, failed: 727, pending: 6, p95Ms: 500 },
  { arrived: 480, succeeded: 477, failed: 0, pending: 3, p95Ms: 40, jobsCompleted: 465 },
  { arrived: 360, succeeded: 358, failed: 0, pending: 2, p95Ms: 77, staleReads: 46 },
  { arrived: 12, succeeded: 10, failed: 2, pending: 0, p95Ms: 10 },
  { arrived: 12, succeeded: 10, failed: 2, pending: 0, p95Ms: 10 },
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
