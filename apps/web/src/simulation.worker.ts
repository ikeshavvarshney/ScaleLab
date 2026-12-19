import { Simulation, compareScenarios, minimizeFaults } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import type { WorkerCommand, WorkerUpdate } from './protocol'

let simulation: Simulation | undefined
let scenario: Scenario | undefined
let timer: ReturnType<typeof setInterval> | undefined
let generation = 0
let speed = 1
const frame = 125
const send = (update: WorkerUpdate) => self.postMessage(update)
let lastUpdate = 0

function publish() {
  if (simulation) send({ type: 'view', view: simulation.snapshot(), playing: timer !== undefined,
    checkpoint: simulation.checkpoint() })
}

function pause() {
  generation++
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
}

function play() {
  if (timer !== undefined || simulation?.state !== 'running') return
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
        simulation?.step()
        publish()
        break
      case 'reset':
        pause()
        if (scenario) simulation = new Simulation(scenario)
        publish()
        break
      case 'seek': seek(command.time); break
      case 'speed': speed = command.value; break
      case 'restore':
        pause()
        simulation = Simulation.restore(command.checkpoint)
        scenario = command.checkpoint.scenario
        publish()
        break
      case 'trace': send({ type: 'trace', trace: simulation?.trace(command.id) }); break
      case 'compare':
        pause()
        publish()
        send({ type: 'comparison', ...compareScenarios(command.baseline, command.candidate) })
        break
      case 'minimize':
        pause()
        publish()
        send({ type: 'minimized', ...minimizeFaults(command.scenario, command.failure) })
        break
    }
  } catch (error) {
    const now = performance.now()
    if (!lastUpdate || now - lastUpdate > 100) {
      send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      lastUpdate = now
    }
  }
}
