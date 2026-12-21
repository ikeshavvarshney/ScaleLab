import { limits } from '@scalelab/schema'
import type { Stage, TimelineEvent, Trace } from './model'
import { Ring } from './ring'

const recentEvents = 300
const recordedFaults = limits.faults + 100

export class EventHistory {
  private readonly events = new Ring<TimelineEvent>(limits.history)
  private readonly failures = new Ring<TimelineEvent>(recentEvents)
  private readonly faults = new Ring<TimelineEvent>(recordedFaults)

  record(time: number, stage: Stage, component: string, trace?: Trace, detail?: string) {
    const entry = { time, stage, component, request: trace?.id, detail }
    this.events.push(entry)
    if (stage === 'fault') this.faults.push(entry)
    if (stage === 'failed') this.failures.push(entry)
    trace?.events.push(entry)
  }

  timeline() {
    return this.events.last(recentEvents)
  }

  failureTimeline() {
    return [...this.faults.last(recordedFaults), ...this.failures.last(recentEvents)].sort(
      (a, b) => a.time - b.time,
    )
  }
}
