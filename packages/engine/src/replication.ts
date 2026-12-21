import type { NodeState } from './topology-state'

export interface ReplicationEvent {
  type: 'replicate'
  node: string
  key: number
  version: number
  epoch: number
}

export class Replication {
  private readonly replicasByPrimary = new Map<string, NodeState[]>()

  constructor(
    private readonly nodes: ReadonlyMap<string, NodeState>,
    private readonly schedule: (time: number, event: ReplicationEvent) => void,
  ) {}

  register(node: NodeState) {
    if (node.spec.type !== 'replica') return
    const group = this.replicasByPrimary.get(node.spec.primary) ?? []
    group.push(node)
    this.replicasByPrimary.set(node.spec.primary, group)
  }

  write(primary: NodeState, key: number, time: number): number | undefined {
    const replicas = this.replicasByPrimary.get(primary.spec.id)
    if (!replicas?.length) return
    const version = (primary.versions.get(key) ?? 0) + 1
    primary.versions.set(key, version)
    for (const replica of replicas) {
      replica.replication.set(key, { version, issued: time })
      if (!replica.offline) this.send(replica, key, version, time)
    }
    return version
  }

  read(replica: NodeState, key: number) {
    if (replica.spec.type !== 'replica') throw new Error('Expected a read replica')
    const version = replica.versions.get(key) ?? 0
    const latest = this.nodes.get(replica.spec.primary)!.versions.get(key) ?? 0
    const stale = version < latest
    replica.replicaReads++
    if (stale) replica.staleReads++
    return { version, latest, stale }
  }

  recover(node: NodeState, time: number) {
    for (const [key, { version }] of node.replication) this.send(node, key, version, time)
  }

  deliver({ node, key, version, epoch }: ReplicationEvent) {
    const replica = this.nodes.get(node)!
    if (replica.offline || replica.epoch !== epoch || version <= (replica.versions.get(key) ?? 0)) return
    replica.versions.set(key, version)
    if (replica.replication.get(key)?.version === version) replica.replication.delete(key)
  }

  lag(node: NodeState, time: number) {
    let oldest = time
    for (const update of node.replication.values()) oldest = Math.min(oldest, update.issued)
    return time - oldest
  }

  metrics(time: number) {
    let replicaReads = 0
    let staleReads = 0
    let replicationLagMs = 0
    for (const replicas of this.replicasByPrimary.values())
      for (const replica of replicas) {
        replicaReads += replica.replicaReads
        staleReads += replica.staleReads
        replicationLagMs = Math.max(replicationLagMs, this.lag(replica, time))
      }
    return { replicaReads, staleReads, replicationLagMs }
  }

  private send(replica: NodeState, key: number, version: number, time: number) {
    if (replica.spec.type !== 'replica') return
    this.schedule(time + replica.spec.lagMs, {
      type: 'replicate',
      node: replica.spec.id,
      key,
      version,
      // An outage invalidates deliveries from the previous online interval.
      epoch: replica.epoch,
    })
  }
}
