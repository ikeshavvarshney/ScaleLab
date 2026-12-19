import type { ArchitectureNode, Scenario } from '@scalelab/schema'

export type Failure =
  | 'timeout'
  | 'offline'
  | 'unroutable'
  | 'partition'
  | 'packet-loss'
  | 'queue-full'
  | 'rate-limit'
  | 'read-only'
export type Outcome = 'pending' | 'success' | Failure
export type Stage =
  | 'arrival'
  | 'transfer'
  | 'received'
  | 'queued'
  | 'processing'
  | 'processed'
  | 'hit'
  | 'miss'
  | 'completed'
  | 'failed'
  | 'fault'
export interface TimelineEvent {
  time: number
  stage: Stage
  component: string
  request?: string
  detail?: string
}
export interface Trace {
  id: string
  kind: 'read' | 'write'
  key: number
  started: number
  finished?: number
  outcome: Outcome
  parent?: string
  events: TimelineEvent[]
}
export interface ComponentMetrics {
  id: string
  type: ArchitectureNode['type']
  status: 'healthy' | 'overloaded' | 'failed'
  active: number
  queue: number
  peakQueue: number
  capacity: number
  utilization: number
  instances: number
  received: number
  finished: number
  rejected: number
  hits: number
  misses: number
  replicaReads: number
  staleReads: number
  replicationLagMs: number
}
export interface Metrics {
  arrived: number
  succeeded: number
  failed: number
  pending: number
  timeouts: number
  dropped: number
  errorRate: number
  incomingRps: number
  throughput: number
  averageMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  cacheHitRatio: number
  jobsAccepted: number
  jobsCompleted: number
  jobsFailed: number
  jobsPending: number
  replicaReads: number
  staleReads: number
  replicationLagMs: number
  failures: Record<Failure, number>
}
export interface LinkMetrics {
  id: string
  active: number
  transferred: number
  dropped: number
  partitioned: boolean
  latencyMs: number
  loss: number
}
export interface EngineView {
  time: number
  processed: number
  state: 'running' | 'finished' | 'budget'
  metrics: Metrics
  components: ComponentMetrics[]
  links: LinkMetrics[]
  timeline: TimelineEvent[]
  failureTimeline: TimelineEvent[]
  traces: Omit<Trace, 'events'>[]
}
export interface Checkpoint {
  scenario: Scenario
  time: number
  processed: number
  state: EngineView['state']
}
