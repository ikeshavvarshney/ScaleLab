import type {
  Checkpoint,
  EngineView,
  Failure,
  FailureScope,
  TimelineEvent,
  Trace,
  compareRequest,
  compareScenarios,
  minimizeFaults,
} from '@scalelab/engine'
import type { FaultTargetMapping, Scenario } from '@scalelab/schema'

type RunSummary = Pick<EngineView, 'time' | 'state' | 'metrics'>
export type CanvasFrame = Pick<EngineView, 'time' | 'components' | 'links'>

export interface IncidentReport {
  withoutSchedule: RunSummary
  withSchedule: RunSummary
  changes: TimelineEvent[]
}

export type Comparison = ReturnType<typeof compareScenarios>
export type PairedTrace = ReturnType<typeof compareRequest>
export type Reduction = ReturnType<typeof minimizeFaults>

export type AnalysisCommand =
  | {
      type: 'compare'
      baseline: Scenario
      candidate: Scenario
      seedCount: number
      faultTargets: FaultTargetMapping[]
    }
  | {
      type: 'compare-request'
      baseline: Scenario
      candidate: Scenario
      requestId: string
      seed: number
      faultTargets: FaultTargetMapping[]
    }
  | { type: 'incident-report'; scenario: Scenario }
  | { type: 'minimize'; scenario: Scenario; failure: Failure; scope: FailureScope }

export type WorkerCommand =
  | { type: 'load'; scenario: Scenario }
  | { type: 'play' | 'pause' | 'step' | 'stop' | 'reset' }
  | { type: 'toggle-canvas-loop' }
  | { type: 'reduced-motion'; enabled: boolean }
  | { type: 'speed'; value: number }
  | { type: 'seek'; time: number }
  | { type: 'restore'; checkpoint: Checkpoint }
  | { type: 'trace'; id: string }
  | AnalysisCommand

export type WorkerUpdate =
  | { type: 'view'; view: EngineView; playing: boolean; stopped: boolean; checkpoint: Checkpoint }
  | { type: 'canvas-frame'; frame?: CanvasFrame; playing: boolean; restarted: boolean }
  | { type: 'trace'; trace?: Trace }
  | ({ type: 'comparison' } & Comparison)
  | { type: 'compared-request'; result: PairedTrace }
  | { type: 'incident-reported'; report: IncidentReport }
  | ({ type: 'minimized' } & Reduction)
  | { type: 'error'; message: string }
