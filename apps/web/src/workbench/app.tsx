import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  AudioLines,
  Braces,
  Check,
  CircleHelp,
  Clock3,
  Code2,
  Database,
  FolderOpen,
  GitCompareArrows,
  Layers3,
  Moon,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  Settings2,
  SkipForward,
  Square,
  Sun,
  Undo2,
  X,
  Zap,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { importScenario, limits, parseScenario } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Scenario } from '@scalelab/schema'
import type { Checkpoint, EngineView, Failure, Trace } from '@scalelab/engine'
import { addCatalogCache, component, example, exampleNames, link } from '@scalelab/scenarios'
import { AnimatedNumber } from './animated-number'
import { Canvas, componentDragPrefix, componentDragType, componentLibrary } from './canvas'
import type { GraphHighlight } from './canvas'
import { CompareDialog, FaultDialog, RegressionRules, failureOptions } from './dialogs'
import { Inspector, NumberField } from './inspector'
import { IncidentDialog } from './incident-dialog'
import { MetricsBar, Observability } from './observability'
import type { Sample } from './charts'
import type { CanvasFrame, IncidentReport, WorkerCommand, WorkerUpdate } from '../simulation/protocol'
import { projects, useEditor } from './store'
import type { SavedProject } from './store'
import { readTheme } from '../theme'
import { Button, IconButton, Modal, downloadJson, seconds } from './ui'

type Pane = 'components' | 'examples' | 'projects'
type Dialog = 'faults' | 'json' | 'compare' | 'settings' | 'help' | 'minimize' | 'incident'
const noTraffic = new Map<string, number>()
const emptyMetrics: EngineView['components'] = []
const JsonDialog = lazy(() => import('./json-dialog'))

function linkActivity(frame: CanvasFrame, previous?: CanvasFrame | null) {
  const earlier = new Map(previous?.links.map((link) => [link.id, link.transferred]))
  const activity = new Map<string, number>()
  for (const link of frame.links) {
    const count = Math.max(link.active, link.transferred - (earlier.get(link.id) ?? 0))
    if (!link.partitioned && count > 0) activity.set(link.id, count)
  }
  return activity
}

function simulationSignature(scenario: Scenario) {
  return JSON.stringify({
    seed: scenario.seed,
    durationMs: scenario.durationMs,
    eventBudget: scenario.eventBudget,
    faults: scenario.faults,
    edges: scenario.edges,
    nodes: scenario.nodes.map((node) => ({ ...node, name: '', x: 0, y: 0 })),
  })
}

export function App({ draftStorage }: { draftStorage: RefObject<boolean | null> }) {
  const { scenario, edit, undo, redo, past, future, open } = useEditor()
  const [theme, setTheme] = useState<'dark' | 'light'>(readTheme)
  const [pane, setPane] = useState<Pane>('components')
  const [telemetryOpen, setTelemetryOpen] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, select] = useState<string | undefined>('traffic')
  const [highlighted, setHighlighted] = useState<GraphHighlight>()
  const [fitKey, setFitKey] = useState(0)
  const [dialog, setDialog] = useState<Dialog>()
  const [faultKind, setFaultKind] = useState<Fault['kind']>()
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
  const [status, setStatus] = useState('Loading draft')
  const [ready, setReady] = useState(false)
  const [saved, setSaved] = useState<SavedProject[]>([])
  const [notice, setNotice] = useState('')
  const [baseline, setBaseline] = useState<Scenario>()
  const [comparison, setComparison] = useState<{ baseline: EngineView; variant: EngineView }>()
  const [incidentReport, setIncidentReport] = useState<IncidentReport>()
  const [failure, setFailure] = useState<Failure>('offline')
  const [minimized, setMinimized] = useState<{
    scenario: Scenario
    attempts: number
    localMinimum: boolean
  }>()
  const [busy, setBusy] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const worker = useRef<Worker>(null)
  const analysisWorker = useRef<Worker>(null)
  const checkpoint = useRef<Checkpoint>(null)
  const loadedSignature = useRef<string>(null)
  const previousView = useRef<EngineView>(null)
  const previousLoop = useRef<CanvasFrame>(null)
  const [bookmark, setBookmark] = useState<Checkpoint>()
  const file = useRef<HTMLInputElement>(null)
  const idCounter = useRef(0)
  const storage = useRef(true)
  const validation = useMemo(() => {
    try {
      return { data: parseScenario(scenario), error: '' }
    } catch (error) {
      return { data: undefined, error: error instanceof Error ? error.message : String(error) }
    }
  }, [scenario])
  const send = useCallback((command: WorkerCommand) => worker.current?.postMessage(command), [])
  const requestTrace = useCallback((id: string) => send({ type: 'trace', id }), [send])
  const seek = useCallback((time: number) => send({ type: 'seek', time }), [send])
  const openIncident = useCallback(() => setDialog('incident'), [])

  useEffect(() => {
    const instance = new Worker(new URL('../simulation/simulation.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.current = instance
    instance.onmessage = ({ data }: MessageEvent<WorkerUpdate>) => {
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
          if (!data.trace) setNotice('Request is outside the retained trace window or does not exist.')
          break
        case 'comparison':
        case 'incident-reported':
        case 'minimized':
          break
        case 'error':
          setNotice(data.message)
          setBusy(false)
          break
      }
    }
    instance.onerror = () => {
      setNotice('Simulation worker failed. Reload the workspace to retry.')
      setPlaying(false)
      setCanvasLoop(undefined)
      setBusy(false)
    }
    return () => {
      instance.terminate()
      analysisWorker.current?.terminate()
    }
  }, [])

  useEffect(() => {
    if (draftStorage.current !== null) {
      storage.current = draftStorage.current
      if (!storage.current) setStatus('Local storage unavailable')
      setReady(true)
      return
    }
    let active = true
    projects
      .load()
      .then((project) => {
        if (!active || !project) return
        try {
          open(parseScenario(project.scenario))
          setFitKey((key) => key + 1)
        } catch {
          setNotice('The saved draft is invalid. The built-in example is available.')
        }
      })
      .catch(() => {
        storage.current = false
        if (active) setStatus('Local storage unavailable')
      })
      .finally(() => {
        if (active) {
          draftStorage.current = storage.current
          setReady(true)
        }
      })
    return () => {
      active = false
    }
  }, [draftStorage, open])

  useEffect(() => {
    if (validation.data) {
      const signature = simulationSignature(validation.data)
      if (signature === loadedSignature.current) return
      loadedSignature.current = signature
      send({ type: 'load', scenario: validation.data })
    } else {
      loadedSignature.current = null
      send({ type: 'pause' })
      setView(undefined)
      setSamples([])
    }
    setTrace(undefined)
    setHighlighted(undefined)
    setBookmark(undefined)
    setComparison(undefined)
    setIncidentReport(undefined)
  }, [validation, send])

  useEffect(() => {
    setMinimized(undefined)
  }, [scenario])

  useEffect(() => {
    if (!ready || !storage.current) return
    if (!validation.data) {
      setStatus('Draft has validation errors')
      return
    }
    setStatus('Saving draft')
    const snapshot = validation.data
    const timer = setTimeout(() => {
      projects
        .save(snapshot)
        .then(() => setStatus('Saved locally'))
        .catch(() => {
          storage.current = false
          setStatus('Local storage unavailable')
        })
    }, 350)
    return () => clearTimeout(timer)
  }, [ready, validation])

  useEffect(() => {
    send({ type: 'speed', value: speed })
  }, [speed, send])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('scalelab-theme', theme)
    } catch {
      /* The theme still applies for this session. */
    }
  }, [theme])

  const run = useCallback(() => {
    if (!validation.data) return
    if (playing) send({ type: 'pause' })
    else {
      if (stopped || view?.state === 'finished' || view?.state === 'budget') send({ type: 'reset' })
      send({ type: 'play' })
    }
  }, [playing, send, stopped, validation, view?.state])

  const node = scenario.nodes.find((item) => item.id === selected)
  const edge = scenario.edges.find((item) => item.id === selected)
  const metric = view?.components.find((item) => item.id === selected)
  const graph = canvasLoop?.frame ?? view
  const graphPlaying = Boolean(validation.data && (playing || canvasLoop?.playing))
  const graphTraffic = canvasLoop?.traffic ?? activeLinks
  const recordedTime = Math.min(view?.time ?? 0, scenario.durationMs)
  const refreshProjects = () =>
    projects
      .list()
      .then(setSaved)
      .catch(() => setNotice('Local projects are unavailable. Export a JSON backup.'))
  const openProject = (value: Scenario) => {
    loadedSignature.current = null
    open(value)
    select(value.nodes.find((node) => node.type === 'traffic')?.id)
    setHighlighted(undefined)
    setFitKey((key) => key + 1)
  }
  const applyJson = (value: Scenario) => {
    edit((current) => (JSON.stringify(current) === JSON.stringify(value) ? current : value))
    if (
      !value.nodes.some((node) => node.id === selected) &&
      !value.edges.some((edge) => edge.id === selected)
    ) {
      select(value.nodes.find((node) => node.type === 'traffic')?.id)
    }
    setHighlighted(undefined)
    setFitKey((key) => key + 1)
  }
  const remove = useCallback(
    (id: string) => {
      edit((current) => {
        const nodes = current.nodes.filter((item) => item.id !== id)
        const edges = current.edges.filter(
          (edge) => edge.id !== id && edge.source !== id && edge.target !== id,
        )
        const valid = new Set([...nodes.map((item) => item.id), ...edges.map((item) => item.id)])
        return { ...current, nodes, edges, faults: current.faults.filter((item) => valid.has(item.target)) }
      })
      select((current) => (current === id ? undefined : current))
    },
    [edit],
  )
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : undefined
      if (dialog || event.defaultPrevented || target?.closest('input,textarea,select,[contenteditable]'))
        return
      if (event.code === 'Space' && !target?.closest('button,a')) {
        event.preventDefault()
        run()
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      }
      if (selected && !event.repeat && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault()
        remove(selected)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [dialog, redo, remove, run, selected, undo])
  const add = (type: ArchitectureNode['type'], position?: { x: number; y: number }) => {
    if (scenario.nodes.length >= limits.nodes) {
      setNotice('Component limit reached.')
      return
    }
    let id: string
    do {
      id = `${type}-${++idCounter.current}`
    } while ([...scenario.nodes, ...scenario.edges].some((item) => item.id === id))
    const created = component(type, id, position?.x ?? 150 + scenario.nodes.length * 43, position?.y ?? 360)
    const newNode =
      created.type === 'replica'
        ? {
            ...created,
            primary: scenario.nodes.find((node) => node.type === 'database')?.id ?? created.primary,
          }
        : created
    edit((current) => ({ ...current, nodes: [...current.nodes, newNode] }))
    select(id)
    if (!position) setFitKey((key) => key + 1)
  }
  const connect = (source: string, target: string) => {
    if (source === target || scenario.edges.some((item) => item.source === source && item.target === target))
      return
    if (scenario.edges.length >= limits.edges) {
      setNotice('Link limit reached.')
      return
    }
    let id: string
    do {
      id = `edge-${++idCounter.current}`
    } while ([...scenario.nodes, ...scenario.edges].some((item) => item.id === id))
    edit((current) => ({ ...current, edges: [...current.edges, link(source, target, id)] }))
    select(id)
  }
  const move = (id: string, x: number, y: number) => {
    const nextX = Math.round(Math.max(-50_000, Math.min(50_000, x)))
    const nextY = Math.round(Math.max(-50_000, Math.min(50_000, y)))
    edit((current) => {
      const node = current.nodes.find((item) => item.id === id)
      if (!node || (node.x === nextX && node.y === nextY)) return current
      return {
        ...current,
        nodes: current.nodes.map((item) => (item.id === id ? { ...item, x: nextX, y: nextY } : item)),
      }
    })
  }
  const update = (patch: object) =>
    edit((current) => ({
      ...current,
      nodes: current.nodes.map((item) => (item.id === selected ? { ...item, ...patch } : item)),
      edges: current.edges.map((item) => (item.id === selected ? { ...item, ...patch } : item)),
    }))
  const openFault = (kind?: Fault['kind']) => {
    setFaultKind(kind)
    setDialog('faults')
  }
  const close = () => {
    analysisWorker.current?.terminate()
    analysisWorker.current = null
    setBusy(false)
    setAnalysisError('')
    setDialog(undefined)
  }
  const analyze = (command: Extract<WorkerCommand, { type: 'compare' | 'minimize' | 'incident-report' }>) => {
    analysisWorker.current?.terminate()
    if (command.type === 'compare') setComparison(undefined)
    if (command.type === 'incident-report') setIncidentReport(undefined)
    setBusy(true)
    setAnalysisError('')
    const instance = new Worker(new URL('../simulation/simulation.worker.ts', import.meta.url), {
      type: 'module',
    })
    analysisWorker.current = instance
    const done = () => {
      instance.terminate()
      analysisWorker.current = null
      setBusy(false)
    }
    instance.onmessage = ({ data }: MessageEvent<WorkerUpdate>) => {
      switch (data.type) {
        case 'comparison':
          setComparison(data)
          done()
          break
        case 'incident-reported':
          setIncidentReport(data.report)
          done()
          break
        case 'minimized':
          setMinimized(data)
          done()
          break
        case 'error':
          setAnalysisError(data.message)
          done()
          break
        default:
          break
      }
    }
    instance.onerror = () => {
      setAnalysisError('The analysis worker failed. Try the run again.')
      done()
    }
    instance.postMessage(command)
  }
  const highlight = useCallback((ids: string[], kind: GraphHighlight['kind'] = 'context') => {
    setHighlighted({ ids: new Set(ids), kind })
    if (kind === 'context' && ids.length === 1) select(ids[0])
  }, [])
  const projectFileName = `${
    scenario.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'scenario'
  }.json`
  const saveNamed = () => {
    if (!validation.data) return
    projects
      .save(validation.data, crypto.randomUUID())
      .then(() => {
        setNotice('Project copy saved locally.')
        void refreshProjects()
      })
      .catch(() => setNotice('Local projects are unavailable. Export a JSON backup.'))
  }

  return (
    <main className="app" data-theme={theme}>
      <header className="topbar">
        <a className="brand" href="#" aria-label="ScaleLab home">
          <img src="/favicon.svg" width="31" height="31" alt="" />
          <strong>ScaleLab</strong>
        </a>
        <span className="top-divider" />
        <div className="project-title">
          <input
            aria-label="Project name"
            key={scenario.name}
            defaultValue={scenario.name}
            maxLength={96}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            onBlur={(event) => {
              const name = event.currentTarget.value.trim()
              if (name && name !== scenario.name) edit((current) => ({ ...current, name }))
              else event.currentTarget.value = scenario.name
            }}
          />
        </div>
        <span className="save-status" title={status}>
          <Check size={13} />
          {status}
        </span>
        <div className="top-actions">
          <IconButton label="Undo" onClick={undo} disabled={!past.length}>
            <Undo2 size={17} />
          </IconButton>
          <IconButton label="Redo" onClick={redo} disabled={!future.length}>
            <Redo2 size={17} />
          </IconButton>
          <span className="top-divider" />
          <IconButton label="Import scenario" onClick={() => file.current?.click()}>
            <ArrowUpFromLine size={17} />
          </IconButton>
          <IconButton label="Export scenario" onClick={() => downloadJson(scenario, projectFileName)}>
            <ArrowDownToLine size={17} />
          </IconButton>
          <IconButton label="Scenario JSON" onClick={() => setDialog('json')}>
            <Braces size={17} />
          </IconButton>
          <IconButton
            label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </IconButton>
          <IconButton label="Help" onClick={() => setDialog('help')}>
            <CircleHelp size={17} />
          </IconButton>
        </div>
        <input
          hidden
          ref={file}
          aria-label="Import scenario file"
          type="file"
          accept=".json,application/json"
          onChange={async (event) => {
            const input = event.currentTarget
            const uploaded = input.files?.[0]
            input.value = ''
            if (!uploaded) return
            try {
              if (uploaded.size > limits.bytes) throw new Error(`Scenario exceeds ${limits.bytes} bytes`)
              openProject(importScenario(await uploaded.text()))
              setNotice('Scenario imported.')
            } catch (error) {
              setNotice(error instanceof Error ? error.message : String(error))
            }
          }}
        />
      </header>

      <section className="command-deck" aria-label="Simulation controls and metrics">
        <div className="runbar">
          <Button className="primary run-button" onClick={run} disabled={!validation.data}>
            {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            {playing
              ? 'Pause'
              : stopped || view?.state === 'finished' || view?.state === 'budget'
                ? 'Run again'
                : view?.processed
                  ? 'Resume'
                  : 'Run'}
          </Button>
          <IconButton
            label="Step one event"
            disabled={!validation.data}
            onClick={() => send({ type: 'step' })}
          >
            <SkipForward size={16} />
          </IconButton>
          <IconButton
            label="Stop simulation"
            disabled={!validation.data || stopped || (!playing && !canvasLoop?.playing)}
            onClick={() => send({ type: 'stop' })}
          >
            <Square size={14} />
          </IconButton>
          <IconButton
            label="Reset simulation"
            disabled={!validation.data}
            onClick={() => send({ type: 'reset' })}
          >
            <RotateCcw size={15} />
          </IconButton>
          <select
            className="speed"
            aria-label="Simulation speed"
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
          >
            {[0.25, 0.5, 1, 2, 4, 8].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
          <span className="runbar-divider" aria-hidden="true" />
          <Button onClick={() => openFault()}>
            <Zap size={15} />{' '}
            <span>Faults{scenario.faults.length ? ` (${scenario.faults.length})` : ''}</span>
          </Button>
          <Button onClick={() => setDialog('compare')}>
            <GitCompareArrows size={15} /> <span>Compare</span>
          </Button>
          <IconButton label="Simulation settings" onClick={() => setDialog('settings')}>
            <Settings2 size={16} />
          </IconButton>
        </div>
        <MetricsBar view={validation.data ? view : undefined} />
      </section>

      <div className="main-grid" data-telemetry-open={telemetryOpen}>
        <div className="center">
          <div className="canvas">
            <div className="canvas-label">
              <span className="canvas-tag">
                <Code2 size={13} /> Architecture
              </span>
              <span>
                {scenario.nodes.length} components · {scenario.edges.length} links
              </span>
              {graphPlaying && graphTraffic.size > 0 && (
                <span className="canvas-traffic-label" title="Arrows sample observed link activity">
                  <span />
                  Request flow
                </span>
              )}
              {validation.data && view?.state === 'finished' && (
                <button
                  type="button"
                  className="text-button canvas-action"
                  onClick={() => send({ type: 'toggle-canvas-loop' })}
                >
                  {canvasLoop?.playing ? <Pause size={12} /> : <Play size={12} />}
                  {canvasLoop?.playing ? 'Pause canvas loop' : 'Play canvas loop'}
                </button>
              )}
              {canvasLoop && (
                <span className="mono" aria-label="Canvas replay time" data-time={canvasLoop.frame.time}>
                  <AnimatedNumber value={canvasLoop.frame.time} format={seconds} />
                </span>
              )}
              {highlighted && (
                <button
                  type="button"
                  className="text-button canvas-action"
                  onClick={() => setHighlighted(undefined)}
                >
                  <X size={12} /> Clear highlight
                </button>
              )}
            </div>
            <ReactFlowProvider>
              <Canvas
                scenario={scenario}
                metrics={validation.data ? (graph?.components ?? emptyMetrics) : emptyMetrics}
                selected={selected}
                playing={graphPlaying}
                highlighted={highlighted}
                structuralKey={fitKey}
                select={select}
                links={validation.data ? (graph?.links ?? []) : []}
                traffic={graphTraffic}
                theme={theme}
                move={move}
                add={add}
                connect={connect}
              />
            </ReactFlowProvider>
            {validation.error && (
              <details className="validation">
                <summary>Architecture needs attention</summary>
                <pre>{validation.error}</pre>
              </details>
            )}
          </div>
          <div className="scrubber">
            <Clock3 size={14} />
            <span className="mono recorded-time" title="Recorded run time">
              <AnimatedNumber value={recordedTime} format={seconds} />
            </span>
            <div
              className="recorded-progress"
              style={{ '--position': recordedTime / scenario.durationMs } as CSSProperties}
            >
              <div className="recorded-progress-track" aria-hidden="true">
                <span className="recorded-progress-fill" />
                <span className="recorded-progress-thumb" />
              </div>
              <input
                type="range"
                aria-label="Seek virtual time"
                min={0}
                max={scenario.durationMs}
                step={1}
                value={recordedTime}
                disabled={!validation.data}
                onChange={(event) => seek(Number(event.target.value))}
              />
            </div>
            <span className="mono">{seconds(scenario.durationMs)}</span>
            <IconButton
              label="Save replay checkpoint"
              onClick={() => {
                if (checkpoint.current) {
                  setBookmark(checkpoint.current)
                  setNotice('Replay checkpoint saved for this run.')
                }
              }}
              disabled={!validation.data || !view?.processed}
            >
              <Save size={14} />
            </IconButton>
            <IconButton
              label="Restore replay checkpoint"
              disabled={!bookmark}
              onClick={() => bookmark && send({ type: 'restore', checkpoint: bookmark })}
            >
              <Undo2 size={14} />
            </IconButton>
          </div>
        </div>

        <Observability
          scenario={scenario}
          view={validation.data ? view : undefined}
          trace={trace}
          getTrace={requestTrace}
          seek={seek}
          highlight={highlight}
          openIncident={validation.data && scenario.faults.length ? openIncident : undefined}
          expanded={telemetryOpen}
          onExpandedChange={setTelemetryOpen}
          samples={samples}
          light={theme === 'light'}
        />

        <aside className="library pane">
          <div className="pane-heading">
            <Layers3 size={15} />
            <h2>Workspace</h2>
          </div>
          <div className="library-tabs" aria-label="Workspace navigation">
            <Button
              className={pane === 'components' ? 'active' : ''}
              onClick={() => setPane('components')}
              aria-pressed={pane === 'components'}
              aria-label="Build components"
            >
              <Layers3 size={14} /> <span>Build</span>
            </Button>
            <Button
              className={pane === 'examples' ? 'active' : ''}
              onClick={() => setPane('examples')}
              aria-pressed={pane === 'examples'}
              aria-label="Examples"
            >
              <ScanLine size={14} /> <span>Examples</span>
            </Button>
            <Button
              className={pane === 'projects' ? 'active' : ''}
              onClick={() => {
                setPane('projects')
                void refreshProjects()
              }}
              aria-pressed={pane === 'projects'}
              aria-label="Saved projects"
            >
              <FolderOpen size={14} /> <span>Saved</span>
            </Button>
          </div>
          {pane === 'components' && (
            <>
              <label className="search">
                <Search size={14} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Find a component"
                  aria-label="Find a component"
                />
              </label>
              <h3>Components</h3>
              <div className="component-list">
                {(
                  Object.entries(componentLibrary) as [
                    ArchitectureNode['type'],
                    typeof componentLibrary.app,
                  ][]
                )
                  .filter(([, item]) => item.label.toLowerCase().includes(search.toLowerCase().trim()))
                  .map(([type, item]) => (
                    <button
                      type="button"
                      key={type}
                      draggable
                      onClick={() => add(type)}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(componentDragType, type)
                        // WebKit on Windows exposes only standard MIME types on the drop target.
                        event.dataTransfer.setData('text/plain', `${componentDragPrefix}${type}`)
                        event.dataTransfer.effectAllowed = 'copy'
                      }}
                    >
                      <span className={`component-icon ${item.color}`}>
                        <item.icon size={15} />
                      </span>
                      <span>{item.label}</span>
                      <Plus size={13} className="add-icon" />
                    </button>
                  ))}
              </div>
              <h3>Examples</h3>
              <div className="example-list">
                {exampleNames.slice(0, 3).map((name, index) => (
                  <button
                    type="button"
                    key={name}
                    className={scenario.name === name ? 'active' : ''}
                    onClick={() => openProject(example(index))}
                  >
                    <FolderOpen size={14} />
                    {name}
                  </button>
                ))}
              </div>
              <Button className="all-examples" onClick={() => setPane('examples')}>
                All examples
              </Button>
            </>
          )}
          {pane === 'examples' && (
            <>
              <h3>Built-in examples</h3>
              <div className="example-list">
                {exampleNames.map((name, index) => (
                  <button
                    key={name}
                    type="button"
                    className={scenario.name === name ? 'active' : ''}
                    onClick={() => openProject(example(index))}
                  >
                    <FolderOpen size={14} />
                    {name}
                  </button>
                ))}
              </div>
              {(scenario.description || Boolean(scenario.experiments?.length)) && (
                <section className="scenario-guide" aria-labelledby="scenario-guide-title">
                  <h3 id="scenario-guide-title">Scenario guide</h3>
                  {scenario.description && <p>{scenario.description}</p>}
                  {Boolean(scenario.experiments?.length) && (
                    <ol>
                      {scenario.experiments?.map((experiment, index) => (
                        <li key={index}>{experiment}</li>
                      ))}
                    </ol>
                  )}
                </section>
              )}
            </>
          )}
          {pane === 'projects' && (
            <>
              <h3>Saved projects</h3>
              <Button className="save-project" onClick={saveNamed} disabled={!validation.data}>
                <Save size={14} />
                Save project copy
              </Button>
              <div className="project-list">
                {saved.map((project) => (
                  <div key={project.id}>
                    <button type="button" onClick={() => openProject(project.scenario)}>
                      <FolderOpen size={14} />
                      {project.name}
                    </button>
                    <IconButton
                      label={`Delete ${project.name}`}
                      onClick={() => {
                        void projects
                          .remove(project.id)
                          .then(refreshProjects)
                          .catch(() => setNotice('Unable to delete this project.'))
                      }}
                    >
                      <X size={13} />
                    </IconButton>
                  </div>
                ))}
              </div>
              {!saved.length && (
                <p className="library-copy">
                  Save a copy to keep an experiment alongside your current draft.
                </p>
              )}
            </>
          )}
          <div className="library-foot">
            <span className="status-dot healthy" />
            Local workspace
          </div>
        </aside>

        <Inspector
          scenario={scenario}
          node={node}
          edge={edge}
          metric={validation.data ? metric : undefined}
          update={update}
          linkMetric={validation.data ? view?.links.find((link) => link.id === selected) : undefined}
          remove={() => selected && remove(selected)}
          fault={() => openFault()}
          scale={() => openFault('scale')}
          cache={() => {
            const next = addCatalogCache(scenario, selected)
            if (next === scenario)
              setNotice(
                'No uncached service-to-database path is available, or the graph is at its size limit.',
              )
            else {
              edit(() => next)
              select(next.nodes.at(-1)?.id)
              setFitKey((key) => key + 1)
            }
          }}
        />
      </div>

      <footer className="statusbar">
        <span>
          <AudioLines size={14} />
          {!validation.data
            ? 'Invalid architecture'
            : playing
              ? 'Running'
              : stopped
                ? 'Stopped'
                : view?.state === 'budget'
                  ? 'Resource limit reached'
                  : view?.state === 'finished'
                    ? 'Run complete'
                    : view?.processed
                      ? 'Paused'
                      : 'Ready'}
        </span>
        <span className="status-center">
          Simulated measurements · deterministic seed <b>{scenario.seed}</b>
        </span>
        <span>
          <Database size={13} />
          Browser only
        </span>
      </footer>

      <AnimatePresence>
        {notice && (
          <motion.div
            className="toast"
            role="status"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            <span>{notice}</span>
            <IconButton label="Dismiss notification" onClick={() => setNotice('')}>
              <X size={15} />
            </IconButton>
          </motion.div>
        )}
      </AnimatePresence>

      {dialog === 'faults' && (
        <FaultDialog
          scenario={scenario}
          time={view?.time ?? 0}
          node={node}
          edge={edge}
          defaultKind={faultKind}
          close={close}
          add={(fault) => {
            edit((current) => ({ ...current, faults: [...current.faults, fault] }))
            close()
            setNotice('Fault scheduled. Run to observe its effect.')
          }}
          remove={(index) =>
            edit((current) => ({
              ...current,
              faults: current.faults.filter((_, position) => position !== index),
            }))
          }
        />
      )}
      {dialog === 'json' && (
        <Suspense
          fallback={
            <Modal title="Scenario JSON" onClose={close}>
              Loading editor
            </Modal>
          }
        >
          <JsonDialog scenario={scenario} close={close} open={applyJson} />
        </Suspense>
      )}
      {dialog === 'compare' && (
        <CompareDialog
          baseline={baseline}
          result={comparison}
          busy={busy}
          error={analysisError}
          close={close}
          pin={() => {
            if (!validation.data) {
              setAnalysisError(validation.error)
              return
            }
            setBaseline(validation.data)
            setComparison(undefined)
            close()
            setNotice('Baseline pinned. Edit the architecture and open Compare again.')
          }}
          run={() => {
            if (!baseline || !validation.data) {
              setAnalysisError(validation.error)
              return
            }
            analyze({ type: 'compare', baseline, candidate: validation.data })
          }}
        />
      )}
      {dialog === 'incident' && (
        <IncidentDialog
          scenario={scenario}
          report={incidentReport}
          busy={busy}
          error={analysisError}
          close={close}
          run={() => validation.data && analyze({ type: 'incident-report', scenario: validation.data })}
          replay={(time, target) => {
            close()
            highlight([target])
            send({ type: 'seek', time })
          }}
        />
      )}
      {dialog === 'settings' && (
        <Modal title="Simulation settings" onClose={close}>
          <div className="form-grid">
            <NumberField
              label="Duration (ms)"
              value={scenario.durationMs}
              min={1}
              max={limits.durationMs}
              set={(durationMs) => edit((current) => ({ ...current, durationMs }))}
            />
            <NumberField
              label="Seed"
              value={scenario.seed}
              min={0}
              max={0xffff_ffff}
              set={(seed) => edit((current) => ({ ...current, seed }))}
            />
            <NumberField
              label="Event budget"
              value={scenario.eventBudget}
              min={1}
              max={limits.events}
              set={(eventBudget) => edit((current) => ({ ...current, eventBudget }))}
            />
          </div>
          <RegressionRules
            scenario={scenario}
            view={validation.data ? view : undefined}
            apply={(invariants) => edit((current) => ({ ...current, invariants }))}
          />
          <div className="dialog-actions">
            <Button onClick={() => setDialog('minimize')}>
              <Zap size={15} /> Minimize failure scenario
            </Button>
          </div>
        </Modal>
      )}
      {dialog === 'minimize' && (
        <Modal title="Minimize failure scenario" onClose={close}>
          <p className="dialog-copy">
            Reduce the fault schedule while preserving at least one occurrence of the selected failure under
            the same seed and workload.
          </p>
          <label className="field">
            <span>Failure condition</span>
            <select
              value={failure}
              onChange={(event) => {
                setFailure(event.target.value as Failure)
                setMinimized(undefined)
              }}
            >
              {failureOptions.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          <div className="dialog-actions">
            <Button
              className="primary"
              disabled={!validation.data || busy}
              onClick={() => {
                if (validation.data) {
                  setMinimized(undefined)
                  analyze({ type: 'minimize', scenario: validation.data, failure })
                }
              }}
            >
              {busy ? 'Reducing…' : 'Reduce schedule'}
            </Button>
          </div>
          {analysisError && (
            <p className="field-error" role="alert">
              {analysisError}
            </p>
          )}
          {minimized && (
            <>
              <p className="dialog-copy">
                {minimized.scenario.faults.length} faults retained after {minimized.attempts} runs.
                {minimized.localMinimum
                  ? ' Removing any single remaining fault breaks the selected condition.'
                  : ' Reached the search limit.'}
              </p>
              <Button onClick={() => downloadJson(minimized.scenario, 'reduced-scenario.json')}>
                Export reduced scenario
              </Button>
            </>
          )}
        </Modal>
      )}
      {dialog === 'help' && (
        <Modal title="ScaleLab workspace" onClose={close}>
          <div className="help-copy">
            <p>
              Build a directed architecture by adding components from the left and connecting their handles.
              Select a component or link to configure it.
            </p>
            <p>
              Choose Run to simulate traffic. Use Timeline or the seek bar to replay deterministic events,
              then inspect individual requests in Traces.
            </p>
            <p>
              The engine runs locally in a browser worker. Measurements describe the model and its configured
              assumptions.
            </p>
            <dl className="details">
              <div>
                <dt>Play or pause</dt>
                <dd>Space</dd>
              </div>
              <div>
                <dt>Undo / redo</dt>
                <dd>Ctrl/Cmd Z / Shift Z</dd>
              </div>
              <div>
                <dt>Delete selection</dt>
                <dd>Delete</dd>
              </div>
            </dl>
          </div>
        </Modal>
      )}
    </main>
  )
}
