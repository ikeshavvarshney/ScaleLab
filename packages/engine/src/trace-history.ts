import { limits } from '@scalelab/schema'
import type { EngineView, TimelineEvent, Trace } from './model'

type TraceMatchInput = Readonly<Omit<Trace, 'events'>> & {
  readonly events: readonly Readonly<TimelineEvent>[]
}
export type TraceMatch = (trace: TraceMatchInput) => boolean

export class TraceHistory {
  private readonly retained = new Map<string, Trace>()
  private witness?: Trace
  private count = 0

  constructor(private readonly matches?: TraceMatch) {}

  add(trace: Trace) {
    this.retained.set(trace.id, trace)
    if (this.retained.size > limits.traces) this.retained.delete(this.retained.keys().next().value!)
    if (!trace.parent && this.matches?.(trace)) {
      this.count++
      this.witness ??= trace
    }
  }

  get(id: string) {
    return this.retained.get(id)
  }

  match() {
    return { count: this.count, witness: this.witness && structuredClone(this.witness) }
  }

  summaries(...pending: Iterable<{ trace: Trace }>[]): EngineView['traces'] {
    const traces: EngineView['traces'] = []
    for (const { id, kind, key, started, finished, outcome, parent } of this.retained.values()) {
      traces.push({ id, kind, key, started, finished, outcome, parent })
    }
    for (const group of pending) {
      let count = 0
      for (const {
        trace: { id, kind, key, started, outcome, parent },
      } of group) {
        if (count++ >= 50) break
        traces.push({ id, kind, key, started, outcome, parent })
      }
    }
    return traces
  }
}
