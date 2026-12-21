import { GitCompareArrows, Pause, Play, RotateCcw, Settings2, SkipForward, Square, Zap } from 'lucide-react'
import { MetricsBar } from './observability'
import type { usePlayback } from './use-playback'
import { Button, IconButton } from './ui'

export function RunControls({
  playback,
  valid,
  faultCount,
  run,
  openFault,
  openCompare,
  openSettings,
}: {
  playback: Pick<
    ReturnType<typeof usePlayback>,
    'view' | 'playing' | 'stopped' | 'canvasLoop' | 'speed' | 'setSpeed' | 'send'
  >
  valid: boolean
  faultCount: number
  run: () => void
  openFault: () => void
  openCompare: () => void
  openSettings: () => void
}) {
  const { view, playing, stopped, canvasLoop, speed, setSpeed, send } = playback
  return (
    <section className="command-deck" aria-label="Simulation controls and metrics">
      <div className="runbar">
        <Button className="primary run-button" onClick={run} disabled={!valid}>
          {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          {playing
            ? 'Pause'
            : stopped || view?.state === 'finished' || view?.state === 'budget'
              ? 'Run again'
              : view?.processed
                ? 'Resume'
                : 'Run'}
        </Button>
        <IconButton label="Step one event" disabled={!valid} onClick={() => send({ type: 'step' })}>
          <SkipForward size={16} />
        </IconButton>
        <IconButton
          label="Stop simulation"
          disabled={!valid || stopped || (!playing && !canvasLoop?.playing)}
          onClick={() => send({ type: 'stop' })}
        >
          <Square size={14} />
        </IconButton>
        <IconButton label="Reset simulation" disabled={!valid} onClick={() => send({ type: 'reset' })}>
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
          <Zap size={15} /> <span>Faults{faultCount ? ` (${faultCount})` : ''}</span>
        </Button>
        <Button onClick={openCompare}>
          <GitCompareArrows size={15} /> <span>Compare</span>
        </Button>
        <IconButton label="Simulation settings" onClick={openSettings}>
          <Settings2 size={16} />
        </IconButton>
      </div>
      <MetricsBar view={valid ? view : undefined} />
    </section>
  )
}
