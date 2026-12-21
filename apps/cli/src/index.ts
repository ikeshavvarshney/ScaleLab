import { readFile, stat } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { checkInvariants, runComparison, runScenario, verifyFailureReproduction } from '@scalelab/engine'
import {
  comparisonByteLimit,
  failureReproductionByteLimit,
  importComparison,
  importFailureReproduction,
  importScenario,
  limits,
} from '@scalelab/schema'
import { example, exampleNames } from '@scalelab/scenarios'

async function readInput(path: string, maxBytes: number, label: string) {
  if ((await stat(path)).size > maxBytes) throw new Error(`${label} exceeds ${maxBytes} bytes`)
  return readFile(path, 'utf8')
}

async function main(args: string[]) {
  const [command, value] = args
  if (command === 'examples') {
    console.log(JSON.stringify(exampleNames, null, 2))
    return
  }
  if (command === 'verify-failure' && value) {
    const artifact = importFailureReproduction(
      await readInput(value, failureReproductionByteLimit, 'Failure reproduction'),
    )
    const result = verifyFailureReproduction(artifact)
    console.log(JSON.stringify(result, null, 2))
    if (!result.pass) process.exitCode = 1
    return
  }
  if (command === 'compare' && value) {
    const { results: recorded, ...plan } = importComparison(
      await readInput(value, comparisonByteLimit, 'Comparison'),
    )
    const { experiment } = runComparison(plan)
    const differingSeeds = experiment.results
      .filter((row, index) => !isDeepStrictEqual(row, recorded[index]))
      .map(({ seed }) => seed)
    const partialSeeds = experiment.results
      .filter(({ baseline, variant }) => baseline.state !== 'finished' || variant.state !== 'finished')
      .map(({ seed }) => seed)
    const matchesRecordedResults = differingSeeds.length === 0
    const pass = matchesRecordedResults && partialSeeds.length === 0
    console.log(
      JSON.stringify({ ...experiment, pass, matchesRecordedResults, differingSeeds, partialSeeds }, null, 2),
    )
    if (!pass) process.exitCode = 1
    return
  }
  if (command !== 'run' || !value) {
    console.log(
      [
        'Usage: pnpm cli run <scenario.json | example:index>',
        '       pnpm cli compare <comparison.json>',
        '       pnpm cli verify-failure <failure.json>',
        '       pnpm cli examples',
      ].join('\n'),
    )
    process.exitCode = args.length ? 2 : 0
    return
  }
  let scenario
  if (value.startsWith('example:')) {
    const index = Number(value.slice(8))
    if (!/^example:\d+$/.test(value) || index >= exampleNames.length) throw new Error('Unknown example index')
    scenario = example(index)
  } else {
    scenario = importScenario(await readInput(value, limits.bytes, 'Scenario'))
  }
  const result = runScenario(scenario)
  const invariants = checkInvariants(scenario, result)
  const pass = result.state === 'finished' && invariants.every((rule) => rule.pass)
  console.log(
    JSON.stringify({ scenario: scenario.name, seed: scenario.seed, pass, result, invariants }, null, 2),
  )
  if (!pass) process.exitCode = 1
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
})
