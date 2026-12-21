import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { AudioLines, Clock3, Code2, Database, Pause, Play, Save, Undo2, X, Zap } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { limits, parseScenario } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Scenario } from '@scalelab/schema'
import type { Checkpoint, EngineView, Trace } from '@scalelab/engine'
import { requestPath } from '@scalelab/engine'
import { addCatalogCache, component, link } from '@scalelab/scenarios'
import { AnimatedNumber } from './animated-number'
import { Canvas } from './canvas'
import type { GraphHighlight } from './canvas'
import { FaultDialog, RegressionRules } from './dialogs'
import { CompareDialog } from './compare-dialog'
import { ReductionDialog } from './reduction-dialog'
import type { ReductionFilter } from './reduction-dialog'
import { useAnalysis } from './use-analysis'
import { Inspector, NumberField } from './inspector'
import { IncidentDialog } from './incident-dialog'
import { Observability } from './observability'
import { usePlayback } from './use-playback'
import { ProjectToolbar } from './project-toolbar'
import { RunControls } from './run-controls'
import { useEditor } from './store'
import { useDraft } from './use-draft'
import { WorkspaceLibrary } from './workspace-library'
import { readTheme } from '../theme'
import { Button, IconButton, Modal, seconds } from './ui'

type Dialog = 'faults' | 'json' | 'compare' | 'settings' | 'help' | 'minimize' | 'incident'
const emptyMetrics: EngineView['components'] = []
const JsonDialog = lazy(() => import('./json-dialog'))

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
  const [telemetryOpen, setTelemetryOpen] = useState(true)
  const [selected, select] = useState<string | undefined>('traffic')
  const [highlighted, setHighlighted] = useState<GraphHighlight>()
  const [fitKey, setFitKey] = useState(0)
  const [dialog, setDialog] = useState<Dialog>()
  const [faultKind, setFaultKind] = useState<Fault['kind']>()
  const [notice, setNotice] = useState('')
  const [baseline, setBaseline] = useState<Scenario>()
  const [reductionFilter, setReductionFilter] = useState<ReductionFilter>({
    failure: 'offline',
    target: '',
    requestId: '',
  })
  const {
    comparison,
    pairedTrace,
    incidentReport,
    minimized,
    busy,
    error: analysisError,
    setError: setAnalysisError,
    run: analyze,
    cancel: cancelAnalysis,
    clearResults,
    clearComparison,
    clearReduction: setMinimized,
  } = useAnalysis()
  const loadedSignature = useRef<string>(null)
  const [bookmark, setBookmark] = useState<Checkpoint>()
  const idCounter = useRef(0)
  const validation = useMemo(() => {
    try {
      return { data: parseScenario(scenario), error: '' }
    } catch (error) {
      return { data: undefined, error: error instanceof Error ? error.message : String(error) }
    }
  }, [scenario])
  const restoreDraft = useCallback(
    (draft: Scenario) => {
      open(draft)
      setFitKey((key) => key + 1)
    },
    [open],
  )
  const status = useDraft(draftStorage, validation.data, restoreDraft, setNotice)
  const playback = usePlayback(setNotice)
  const {
    view,
    trace,
    samples,
    playing,
    stopped,
    activeLinks,
    canvasLoop,
    checkpoint,
    send,
    requestTrace,
    seek,
    clearRecording,
    setTrace,
  } = playback
  const openIncident = useCallback(() => setDialog('incident'), [])

  useEffect(() => {
    if (validation.data) {
      const signature = simulationSignature(validation.data)
      if (signature === loadedSignature.current) return
      loadedSignature.current = signature
      send({ type: 'load', scenario: validation.data })
    } else {
      loadedSignature.current = null
      send({ type: 'pause' })
      clearRecording()
    }
    setTrace(undefined)
    setHighlighted(undefined)
    setBookmark(undefined)
    clearResults()
  }, [validation, send, clearResults, clearRecording, setTrace])

  useEffect(() => {
    setMinimized(undefined)
  }, [scenario, setMinimized])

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
    cancelAnalysis()
    setDialog(undefined)
  }
  const reduceTrace = (request: Trace) => {
    if (request.outcome === 'success' || request.outcome === 'pending' || request.parent) return
    const component = request.events.at(-1)?.component
    const target = [...scenario.nodes, ...scenario.edges].find(({ id }) => id === component)?.id ?? ''
    setReductionFilter({
      failure: request.outcome,
      target,
      requestId: request.id,
      path: requestPath(request),
      keepPath: true,
    })
    setMinimized(undefined)
    setDialog('minimize')
  }
  const highlight = useCallback((ids: string[], kind: GraphHighlight['kind'] = 'context') => {
    setHighlighted({ ids: new Set(ids), kind })
    if (kind === 'context' && ids.length === 1) select(ids[0])
  }, [])
  return (
    <main className="app" data-theme={theme}>
      <ProjectToolbar
        scenario={scenario}
        status={status}
        theme={theme}
        canUndo={Boolean(past.length)}
        canRedo={Boolean(future.length)}
        undo={undo}
        redo={redo}
        rename={(name) => edit((current) => ({ ...current, name }))}
        openProject={openProject}
        editJson={() => setDialog('json')}
        toggleTheme={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
        openHelp={() => setDialog('help')}
        notify={setNotice}
      />

      <RunControls
        playback={playback}
        valid={Boolean(validation.data)}
        faultCount={scenario.faults.length}
        run={run}
        openFault={openFault}
        openCompare={() => setDialog('compare')}
        openSettings={() => setDialog('settings')}
      />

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
          reduceTrace={scenario.faults.length ? reduceTrace : undefined}
          seek={seek}
          highlight={highlight}
          openIncident={validation.data && scenario.faults.length ? openIncident : undefined}
          expanded={telemetryOpen}
          onExpandedChange={setTelemetryOpen}
          samples={samples}
          light={theme === 'light'}
        />

        <WorkspaceLibrary
          scenario={scenario}
          validScenario={validation.data}
          add={add}
          openProject={openProject}
          notify={setNotice}
        />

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
          candidate={validation.data}
          result={comparison}
          pairedTrace={pairedTrace}
          busy={busy}
          error={analysisError || (baseline && !validation.data ? validation.error : '')}
          close={close}
          clearResult={clearComparison}
          pin={() => {
            if (!validation.data) {
              setAnalysisError(validation.error)
              return
            }
            setBaseline(validation.data)
            clearComparison()
            close()
            setNotice('Baseline pinned. Edit the architecture and open Compare again.')
          }}
          run={(seedCount, faultTargets) => {
            if (!baseline || !validation.data) {
              setAnalysisError(validation.error)
              return
            }
            analyze({ type: 'compare', baseline, candidate: validation.data, seedCount, faultTargets })
          }}
          inspect={(requestId, seed) => {
            if (comparison) {
              const { baseline, candidate, faultTargets } = comparison.experiment
              analyze({ type: 'compare-request', baseline, candidate, requestId, seed, faultTargets })
            }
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
        <ReductionDialog
          scenario={scenario}
          filter={reductionFilter}
          result={minimized}
          busy={busy}
          error={analysisError}
          change={(filter) => {
            setReductionFilter(filter)
            setMinimized(undefined)
            setAnalysisError('')
          }}
          run={() => {
            if (!validation.data) {
              setAnalysisError(validation.error)
              return
            }
            const { failure, target, requestId, keepPath, path } = reductionFilter
            analyze({
              type: 'minimize',
              scenario: validation.data,
              failure,
              scope: { target, requestId: requestId.trim(), path: keepPath ? path : undefined },
            })
          }}
          apply={(reduced) => {
            edit((current) => ({ ...current, faults: reduced.faults }))
            close()
            setNotice('Reduced schedule applied. Run the simulation to replay it.')
          }}
          close={close}
        />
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
