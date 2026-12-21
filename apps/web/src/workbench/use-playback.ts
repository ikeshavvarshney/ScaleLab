import { useCallback, useEffect, useRef, useState } from 'react'
import type { Checkpoint, EngineView, Trace } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import type { CanvasFrame, WorkerCommand, WorkerUpdate } from '../simulation/protocol'
import type { Sample } from './charts'

const noTraffic = new Map<string, number>()

function linkActivity(frame: CanvasFrame, previous?: CanvasFrame | null) {
  const earlier = new Map(previous?.links.map((link) => [link.id, link.transferred]))
  const activity = new Map<string, number>()
  for (const link of frame.links) {
    const count = Math.max(link.active, link.transferred - (earlier.get(link.id) ?? 0))
    if (!link.partitioned && count > 0) activity.set(link.id, count)
  }
  return activity
}

export function usePlayback(notice: (message: string) => void, reducedMotion: boolean) {
  const [view, setView] = useState<EngineView>()
  const [trace, setTrace] = useState<Trace>()
  const [samples, setSamples] = useState<Sample[]>([])
  const [playing, setPlaying] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [activeLinks, setActiveLinks] = useState(noTraffic)
  const [canvasLoop, setCanvasLoop] = useState<{
    frame: CanvasFrame
    playing: boolean
    traffic: ReadonlyMap<string, number>
  }>()
  const [speed, setSpeed] = useState(2)
  const settings = useRef({ speed, reducedMotion })
  const worker = useRef<Worker>(null)
  const checkpoint = useRef<Checkpoint>(null)
  const previousView = useRef<EngineView>(null)
  const previousLoop = useRef<CanvasFrame>(null)
  const send = useCallback((command: WorkerCommand) => worker.current?.postMessage(command), [])
  const requestTrace = useCallback((id: string) => send({ type: 'trace', id }), [send])
  const seek = useCallback((time: number) => send({ type: 'seek', time }), [send])
  const dispose = useCallback(() => {
    worker.current?.terminate()
    worker.current = null
  }, [])

  const load = useCallback(
    (scenario: Scenario | undefined) => {
      dispose()
      checkpoint.current = null
      previousView.current = null
      previousLoop.current = null
      setView(undefined)
      setTrace(undefined)
      setSamples([])
      setPlaying(false)
      setStopped(false)
      setActiveLinks(noTraffic)
      setCanvasLoop(undefined)
      if (!scenario) return

      const instance = new Worker(new URL('../simulation/simulation.worker.ts', import.meta.url), {
        type: 'module',
      })
      worker.current = instance
      instance.onmessage = ({ data }: MessageEvent<WorkerUpdate>) => {
        if (worker.current !== instance) return
        switch (data.type) {
          case 'view':
            setActiveLinks(data.playing ? linkActivity(data.view, previousView.current) : noTraffic)
            previousView.current = data.view
            checkpoint.current = data.checkpoint
            setView(data.view)
            setPlaying(data.playing)
            setStopped(data.stopped)
            setSamples((previous) => {
              if (!data.view.time) return []
              const retained = previous.filter((sample) => sample.time < data.view.time)
              return [...retained.slice(-119), { time: data.view.time, metrics: data.view.metrics }]
            })
            break
          case 'canvas-frame':
            setCanvasLoop(
              data.frame
                ? {
                    frame: data.frame,
                    playing: data.playing,
                    traffic: data.playing
                      ? linkActivity(data.frame, data.restarted ? null : previousLoop.current)
                      : noTraffic,
                  }
                : undefined,
            )
            previousLoop.current = data.frame ?? null
            break
          case 'trace':
            setTrace(data.trace)
            if (!data.trace) notice('Request is outside the retained trace window or does not exist.')
            break
          case 'comparison':
          case 'compared-request':
          case 'incident-reported':
          case 'minimized':
            break
          case 'error':
            notice(data.message)
            break
        }
      }
      instance.onerror = () => {
        if (worker.current !== instance) return
        notice('Simulation worker failed. Reload the workspace to retry.')
        setPlaying(false)
        setCanvasLoop(undefined)
      }
      send({ type: 'speed', value: settings.current.speed })
      send({ type: 'reduced-motion', enabled: settings.current.reducedMotion })
      send({ type: 'load', scenario })
    },
    [dispose, notice, send],
  )
  useEffect(() => dispose, [dispose])
  useEffect(() => {
    settings.current.speed = speed
    send({ type: 'speed', value: speed })
  }, [speed, send])
  useEffect(() => {
    settings.current.reducedMotion = reducedMotion
    send({ type: 'reduced-motion', enabled: reducedMotion })
  }, [reducedMotion, send])

  return {
    view,
    trace,
    samples,
    playing,
    stopped,
    activeLinks,
    canvasLoop,
    speed,
    setSpeed,
    checkpoint,
    send,
    requestTrace,
    seek,
    load,
  }
}
