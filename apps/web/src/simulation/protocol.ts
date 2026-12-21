import type { Checkpoint, EngineView, Failure, TimelineEvent, Trace } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'

type RunSummary = Pick<EngineView, 'time' | 'state' | 'metrics'>
export type CanvasFrame = Pick<EngineView, 'time' | 'components' | 'links'>

export interface IncidentReport {
  withoutSchedule: RunSummary
  withSchedule: RunSummary
  changes: TimelineEvent[]
}

export type WorkerCommand =
  | { type: 'load'; scenario: Scenario }
  | { type: 'play' | 'pause' | 'step' | 'stop' | 'reset' }
  | { type: 'toggle-canvas-loop' }
  | { type: 'speed'; value: number }
  | { type: 'seek'; time: number }
  | { type: 'restore'; checkpoint: Checkpoint }
  | { type: 'trace'; id: string }
  | { type: 'compare'; baseline: Scenario; candidate: Scenario }
  | { type: 'incident-report'; scenario: Scenario }
  | { type: 'minimize'; scenario: Scenario; failure: Failure }

export type WorkerUpdate =
  | { type: 'view'; view: EngineView; playing: boolean; stopped: boolean; checkpoint: Checkpoint }
  | { type: 'canvas-frame'; frame?: CanvasFrame; playing: boolean; restarted: boolean }
  | { type: 'trace'; trace?: Trace }
  | { type: 'comparison'; baseline: EngineView; variant: EngineView }
  | { type: 'incident-reported'; report: IncidentReport }
  | { type: 'minimized'; scenario: Scenario; attempts: number; localMinimum: boolean }
  | { type: 'error'; message: string }
