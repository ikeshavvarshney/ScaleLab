import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Checkpoint } from '@scalelab/engine'
import { parseScenario, type Scenario } from '@scalelab/schema'
import { useAnalysis } from './use-analysis'
import { usePlayback } from './use-playback'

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

export function useSimulationSession(
  scenario: Scenario,
  reducedMotion: boolean,
  notice: (message: string) => void,
  clearHighlight: () => void,
) {
  const validation = useMemo(() => {
    try {
      return { data: parseScenario(scenario), error: '' }
    } catch (error) {
      return { data: undefined, error: error instanceof Error ? error.message : String(error) }
    }
  }, [scenario])
  const playback = usePlayback(notice, reducedMotion)
  const analysis = useAnalysis()
  const { checkpoint, load, playing, send, stopped, view } = playback
  const { clearResults, clearReduction } = analysis
  const [bookmark, setBookmark] = useState<Checkpoint>()
  const [projectRevision, setProjectRevision] = useState(0)
  const previousRevision = useRef<string>(undefined)

  useEffect(() => {
    const valid = validation.data
    const revision = valid ? simulationSignature(valid) : 'invalid'
    const key = `${projectRevision}:${revision}`
    if (key === previousRevision.current) return
    previousRevision.current = key
    load(valid)
    setBookmark(undefined)
    clearResults()
    clearHighlight()
  }, [validation, projectRevision, load, clearResults, clearHighlight])

  // Reduction exports a complete scenario, including fields outside the simulation signature.
  useEffect(() => clearReduction(undefined), [scenario, clearReduction])

  const run = useCallback(() => {
    if (!validation.data) return
    if (playing) send({ type: 'pause' })
    else {
      if (stopped || view?.state === 'finished' || view?.state === 'budget') send({ type: 'reset' })
      send({ type: 'play' })
    }
  }, [playing, send, stopped, validation.data, view?.state])

  return {
    validation,
    playback,
    analysis,
    run,
    openProject: () => setProjectRevision((revision) => revision + 1),
    canRestore: Boolean(bookmark),
    saveCheckpoint: () => {
      if (!checkpoint.current) return
      setBookmark(checkpoint.current)
      notice('Replay checkpoint saved for this run.')
    },
    restoreCheckpoint: () => bookmark && send({ type: 'restore', checkpoint: bookmark }),
  }
}
