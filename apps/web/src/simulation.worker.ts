import { Simulation, compareScenarios, minimizeFaults, runScenario } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import type { WorkerCommand, WorkerUpdate } from './protocol'

let simulation: Simulation | undefined
let scenario: Scenario | undefined
let timer: ReturnType<typeof setInterval> | undefined
let generation = 0
let speed = 1
let stopped = false
const frame = 250
const send = (update: WorkerUpdate) => self.postMessage(update)

function publish() {
  if (simulation)
    send({
      type: 'view',
      view: simulation.snapshot(),
      playing: timer !== undefined,
      stopped,
      checkpoint: simulation.checkpoint(),
    })
}

function pause() {
  generation++
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
}

function play() {
  if (timer !== undefined || simulation?.state !== 'running') return
  generation++
  timer = setInterval(() => {
    simulation?.advance(simulation.time + frame * speed, 6_000)
    if (simulation?.state !== 'running') pause()
    publish()
  }, frame)
}

function seek(time: number) {
  if (!scenario) return
  pause()
  const token = generation
  const instance = new Simulation(scenario)
  const target = Math.round(time)
  const advance = () => {
    if (token !== generation) return
    const count = instance.advance(target, 6_000)
    if (count === 6_000 && instance.state === 'running') {
      setTimeout(advance, 0)
      return
    }
    simulation = instance
    stopped = false
    publish()
  }
  advance()
}

self.onmessage = (message: MessageEvent<WorkerCommand>) => {
  const command = message.data
  try {
    switch (command.type) {
      case 'load':
        pause()
        stopped = false
        simulation = new Simulation(command.scenario)
        scenario = command.scenario
        publish()
        break
      case 'play':
        play()
        publish()
        break
      case 'pause':
        pause()
        publish()
        break
      case 'step':
        pause()
        stopped = false
        simulation?.step()
        publish()
        break
      case 'stop':
        pause()
        stopped = true
        publish()
        break
      case 'reset':
        pause()
        stopped = false
        if (scenario) simulation = new Simulation(scenario)
        publish()
        break
      case 'seek':
        seek(command.time)
        break
      case 'speed':
        speed = command.value
        break
      case 'restore':
        pause()
        stopped = false
        simulation = Simulation.restore(command.checkpoint)
        scenario = command.checkpoint.scenario
        publish()
        break
      case 'trace':
        send({ type: 'trace', trace: simulation?.trace(command.id) })
        break
      case 'compare':
        pause()
        publish()
        send({ type: 'comparison', ...compareScenarios(command.baseline, command.candidate) })
        break
      case 'incident-report': {
        const without = runScenario({ ...command.scenario, faults: [] })
        const incident = new Simulation(command.scenario)
        incident.advance()
        const withSchedule = incident.snapshot()
        send({
          type: 'incident-reported',
          report: {
            withoutSchedule: { time: without.time, state: without.state, metrics: without.metrics },
            withSchedule: {
              time: withSchedule.time,
              state: withSchedule.state,
              metrics: withSchedule.metrics,
            },
            changes: withSchedule.failureTimeline.filter((event) => event.stage === 'fault'),
          },
        })
        break
      }
      case 'minimize':
        pause()
        publish()
        send({ type: 'minimized', ...minimizeFaults(command.scenario, command.failure) })
        break
    }
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
