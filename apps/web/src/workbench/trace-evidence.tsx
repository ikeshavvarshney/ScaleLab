import type { Trace } from '@scalelab/engine'
import { milliseconds } from './ui'

export function TraceEvidence({ trace }: { trace: Trace }) {
  return (
    <>
      <p>
        {trace.id} · {trace.kind} · key {trace.key} · {trace.outcome}
      </p>
      <ol className="evidence-events">
        {trace.events.map((event, index) => (
          <li key={index}>
            <span className="mono">{milliseconds(event.time - trace.started)}</span>{' '}
            <strong>{event.stage}</strong> {event.component} {event.detail}
          </li>
        ))}
      </ol>
    </>
  )
}
