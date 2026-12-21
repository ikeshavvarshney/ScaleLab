import { Simulation, compareRequest, compareScenarios, minimizeFaults, runScenario } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import type { WorkerCommand, WorkerUpdate } from './protocol'

let simulation: Simulation | undefined
let scenario: Scenario | undefined
let timer: ReturnType<typeof setInterval> | undefined
let generation = 0
let speed = 1
let reducedMotion = false
let stopped = false
let loop: Simulation | undefined
let loopTimer: ReturnType<typeof setInterval> | undefined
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

function pauseLoop(clear = false) {
  if (loopTimer !== undefined) clearInterval(loopTimer)
  loopTimer = undefined
  if (clear) loop = undefined
  send({ type: 'canvas-frame', frame: loop?.canvasSnapshot(), playing: false, restarted: false })
}

function playLoop() {
  if (!scenario || simulation?.state !== 'finished' || loopTimer !== undefined) return
  const configuration = scenario
  const tick = () => {
    const restarted = loop?.state !== 'running'
    if (restarted) loop = new Simulation(configuration)
    if (!loop) return
    loop.advance(loop.time + frame * speed, 6_000)
    send({ type: 'canvas-frame', frame: loop.canvasSnapshot(), playing: true, restarted })
  }
  loopTimer = setInterval(tick, frame)
  tick()
}

function play() {
  if (timer !== undefined || simulation?.state !== 'running') return
  generation++
  timer = setInterval(() => {
    simulation?.advance(simulation.time + frame * speed, 6_000)
    if (simulation?.state !== 'running') pause()
    publish()
    if (simulation?.state === 'finished' && !reducedMotion) playLoop()
  }, frame)
}

function seek(time: number) {
  if (!scenario) return
  pause()
  pauseLoop(true)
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
        pauseLoop(true)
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
        if (loop) pauseLoop(true)
        publish()
        break
      case 'toggle-canvas-loop':
        if (loopTimer === undefined) playLoop()
        else pauseLoop()
        break
      case 'reduced-motion':
        reducedMotion = command.enabled
        if (reducedMotion && loopTimer !== undefined) pauseLoop(true)
        break
      case 'step':
        pause()
        pauseLoop(true)
        stopped = false
        simulation?.step()
        publish()
        break
      case 'stop':
        pause()
        pauseLoop(true)
        stopped = true
        publish()
        break
      case 'reset':
        pause()
        pauseLoop(true)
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
        pauseLoop(true)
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
        send({
          type: 'comparison',
          ...compareScenarios(command.baseline, command.candidate, command.seedCount, command.faultTargets),
        })
        break
      case 'compare-request':
        send({
          type: 'compared-request',
          result: compareRequest(
            command.baseline,
            command.candidate,
            command.requestId,
            command.seed,
            command.faultTargets,
          ),
        })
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
        send({ type: 'minimized', ...minimizeFaults(command.scenario, command.failure, 1, command.scope) })
        break
    }
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
