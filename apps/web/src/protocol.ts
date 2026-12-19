import type { Checkpoint, EngineView, Failure, Trace } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'

export type WorkerCommand =
  | { type: 'load'; scenario: Scenario }
  | { type: 'play' | 'pause' | 'step' | 'stop' | 'reset' }
  | { type: 'speed'; value: number }
  | { type: 'seek'; time: number }
  | { type: 'restore'; checkpoint: Checkpoint }
  | { type: 'trace'; id: string }
  | { type: 'compare'; baseline: Scenario; candidate: Scenario }
  | { type: 'minimize'; scenario: Scenario; failure: Failure }

export type WorkerUpdate =
  | { type: 'view'; view: EngineView; playing: boolean; stopped: boolean; checkpoint: Checkpoint }
  | { type: 'trace'; trace?: Trace }
  | { type: 'comparison'; baseline: EngineView; variant: EngineView }
  | { type: 'minimized'; scenario: Scenario; attempts: number; localMinimum: boolean }
  | { type: 'error'; message: string }
