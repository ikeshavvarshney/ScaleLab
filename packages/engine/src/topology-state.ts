import type { ArchitectureNode, Link } from '@scalelab/schema'
import { stableId } from './scheduler'

export interface NodeState {
  spec: ArchitectureNode
  hash: number
  offline: boolean
  epoch: number
  instances: number
  active: Set<string>
  queue: Set<string>
  utilizationMs: number
  lastChanged: number
  peakQueue: number
  received: number
  finished: number
  rejected: number
  cursor: number
  nextStart: number
  wakeAt?: number
  warmUntil?: number[]
  entries: Map<number, number>
  hits: number
  misses: number
  ordinal: number
  carry: number
  rate: number
  tokens: number
  tokensAt: number
  scaleAt: number
  windowAt: number
  windowUtilization: number
  jobs: Set<string>
  versions: Map<number, number>
  replication: Map<number, { version: number; issued: number }>
  replicaReads: number
  staleReads: number
}

export interface LinkState {
  spec: Link
  hash: number
  latencyMs: number
  loss: number
  partitioned: boolean
  epoch: number
  inFlight: number
  transferred: number
  dropped: number
  nextTransmission: number
}

export function nodeState(spec: ArchitectureNode): NodeState {
  return {
    spec,
    hash: stableId(spec.id),
    offline: false,
    epoch: 0,
    instances: spec.type === 'app' ? spec.instances : 1,
    active: new Set(),
    queue: new Set(),
    utilizationMs: 0,
    lastChanged: 0,
    peakQueue: 0,
    received: 0,
    finished: 0,
    rejected: 0,
    cursor: 0,
    nextStart: 0,
    entries: new Map(),
    hits: 0,
    misses: 0,
    ordinal: 0,
    carry: 0,
    rate: spec.type === 'traffic' ? spec.rate : 0,
    tokens: spec.type === 'gateway' ? spec.burst * 1_000 : 0,
    tokensAt: 0,
    scaleAt: 0,
    windowAt: 0,
    windowUtilization: 0,
    jobs: new Set(),
    versions: new Map(),
    replication: new Map(),
    replicaReads: 0,
    staleReads: 0,
  }
}

export function linkState(spec: Link): LinkState {
  return {
    spec,
    hash: stableId(spec.id),
    partitioned: false,
    epoch: 0,
    latencyMs: spec.latencyMs,
    loss: spec.loss,
    inFlight: 0,
    transferred: 0,
    dropped: 0,
    nextTransmission: 0,
  }
}
