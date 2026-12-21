import type { Failure, Metrics } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import { ArrowDownToLine } from 'lucide-react'
import type { IncidentReport } from '../simulation/protocol'
import { Button, Modal, downloadJson, integer, milliseconds, seconds } from './ui'

const outcomeRows = [
  ['Arrived requests', 'arrived', integer.format],
  ['Successful requests', 'succeeded', integer.format],
  ['Failed requests', 'failed', integer.format],
  ['Pending requests', 'pending', integer.format],
  ['P95 latency', 'p95Ms', milliseconds],
  ['Failed background jobs', 'jobsFailed', integer.format],
] satisfies [string, keyof Metrics, (value: number) => string][]

export function IncidentDialog({
  scenario,
  report,
  busy,
  error,
  run,
  replay,
  close,
}: {
  scenario: Scenario
  report?: IncidentReport
  busy: boolean
  error: string
  run: () => void
  replay: (time: number, target: string) => void
  close: () => void
}) {
  const failureRows = report
    ? (Object.keys(report.withSchedule.metrics.failures) as Failure[]).filter(
        (reason) =>
          report.withSchedule.metrics.failures[reason] || report.withoutSchedule.metrics.failures[reason],
      )
    : []
  return (
    <Modal title="Incident report" onClose={close}>
      <p className="dialog-copy">
        Measure how the scheduled changes affected this simulation. Both runs start from the same
        architecture, configuration, and seed. One runs without the schedule.
      </p>
      <div className="dialog-actions">
        <Button className="primary" onClick={run} disabled={busy || !scenario.faults.length}>
          {busy ? 'Generating report…' : report ? 'Regenerate report' : 'Generate report'}
        </Button>
        {report && (
          <Button onClick={() => downloadJson({ version: 1, scenario, ...report }, 'incident-report.json')}>
            <ArrowDownToLine size={15} /> Export report
          </Button>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <div className="comparison-result">
          {(report.withSchedule.state !== 'finished' || report.withoutSchedule.state !== 'finished') && (
            <p className="field-error">
              A run reached a resource limit. Results are partial through{' '}
              {seconds(report.withoutSchedule.time)} without the schedule and{' '}
              {seconds(report.withSchedule.time)} with it.
            </p>
          )}
          <p className="dialog-copy">P95 latency covers successful requests.</p>
          <table className="telemetry-table" aria-label="Effect of scheduled changes">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Without schedule</th>
                <th>With schedule</th>
                <th>Difference</th>
              </tr>
            </thead>
            <tbody>
              {outcomeRows.map(([label, metric, format]) => {
                const before = report.withoutSchedule.metrics[metric]
                const after = report.withSchedule.metrics[metric]
                const hasBefore = metric !== 'p95Ms' || report.withoutSchedule.metrics.succeeded > 0
                const hasAfter = metric !== 'p95Ms' || report.withSchedule.metrics.succeeded > 0
                const delta = after - before
                return (
                  <tr key={metric}>
                    <th scope="row">{label}</th>
                    <td>{hasBefore ? format(before) : '—'}</td>
                    <td>{hasAfter ? format(after) : '—'}</td>
                    <td>{hasBefore && hasAfter ? `${delta > 0 ? '+' : ''}${format(delta)}` : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {failureRows.length > 0 && (
            <table className="telemetry-table" aria-label="Request failure breakdown">
              <thead>
                <tr>
                  <th>Failure reason</th>
                  <th>Without schedule</th>
                  <th>With schedule</th>
                </tr>
              </thead>
              <tbody>
                {failureRows.map((reason) => (
                  <tr key={reason}>
                    <th scope="row">{reason}</th>
                    <td>{integer.format(report.withoutSchedule.metrics.failures[reason])}</td>
                    <td>{integer.format(report.withSchedule.metrics.failures[reason])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <table className="telemetry-table" aria-label="Recorded changes">
            <thead>
              <tr>
                <th>Virtual time</th>
                <th>Target</th>
                <th>Observed change</th>
              </tr>
            </thead>
            <tbody>
              {report.changes.length ? (
                report.changes.map((change, index) => (
                  <tr key={index}>
                    <td>
                      <button
                        type="button"
                        className="text-button mono"
                        aria-label={`Replay ${change.detail ?? change.component} at ${seconds(change.time)}`}
                        onClick={() => replay(change.time, change.component)}
                      >
                        {seconds(change.time)}
                      </button>
                    </td>
                    <td>
                      {scenario.nodes.find((node) => node.id === change.component)?.name ?? change.component}
                    </td>
                    <td>{change.detail}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={3}>No recorded changes in this run.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
