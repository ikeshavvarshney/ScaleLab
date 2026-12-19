import { readFile, stat } from 'node:fs/promises'
import { checkInvariants, runScenario } from '@scalelab/engine'
import { importScenario, limits } from '@scalelab/schema'
import { example, exampleNames } from '../../../scenarios/catalog'

async function main(args: string[]) {
  const [command, value] = args
  if (command === 'examples') {
    console.log(JSON.stringify(exampleNames, null, 2))
    return
  }
  if (command !== 'run' || !value) {
    console.log('Usage: pnpm cli run <scenario.json | example:index> | pnpm cli examples')
    process.exitCode = args.length ? 2 : 0
    return
  }
  let scenario
  if (value.startsWith('example:')) {
    const index = Number(value.slice(8))
    if (!/^example:\d+$/.test(value) || index >= exampleNames.length) throw new Error('Unknown example index')
    scenario = example(index)
  } else {
    if ((await stat(value)).size > limits.bytes) throw new Error(`Scenario exceeds ${limits.bytes} bytes`)
    scenario = importScenario(await readFile(value, 'utf8'))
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
