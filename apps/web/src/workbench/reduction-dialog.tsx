import type { Failure } from '@scalelab/engine'
import { createFailureReproduction } from '@scalelab/engine'
import { failureOutcome, type Scenario } from '@scalelab/schema'
import type { Reduction } from '../simulation/protocol'
import { TraceEvidence } from './trace-evidence'
import { Button, Modal, downloadJson } from './ui'

export interface ReductionFilter {
  failure: Failure
  target: string
  requestId: string
  path?: string[]
  keepPath?: boolean
}

export function ReductionDialog({
  scenario,
  filter,
  result,
  busy,
  error,
  change,
  run,
  apply,
  close,
}: {
  scenario: Scenario
  filter: ReductionFilter
  result?: Reduction
  busy: boolean
  error: string
  change: (filter: ReductionFilter) => void
  run: () => void
  apply: (scenario: Scenario) => void
  close: () => void
}) {
  return (
    <Modal title="Minimize failure scenario" onClose={close}>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault()
          run()
        }}
      >
        <label className="field">
          Failure condition
          <select
            value={filter.failure}
            disabled={busy}
            onChange={(event) => change({ ...filter, failure: event.target.value as Failure })}
          >
            {failureOutcome.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Failure location
          <select
            value={filter.target}
            disabled={busy}
            onChange={(event) => change({ ...filter, target: event.target.value })}
          >
            <option value="">Any component or link</option>
            {scenario.nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.name} ({node.id})
              </option>
            ))}
            {scenario.edges.map((edge) => (
              <option key={edge.id} value={edge.id}>
                {edge.id}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Request ID (optional)
          <input
            value={filter.requestId}
            disabled={busy}
            onChange={(event) => change({ ...filter, requestId: event.target.value })}
          />
        </label>
        {filter.path && (
          <label className="check-field">
            <input
              type="checkbox"
              checked={filter.keepPath ?? false}
              disabled={busy}
              onChange={(event) => change({ ...filter, keepPath: event.target.checked })}
            />
            Preserve observed route
          </label>
        )}
        <Button className="primary" type="submit" disabled={busy}>
          {busy ? 'Reducing…' : 'Reduce schedule'}
        </Button>
      </form>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="dialog-copy">
            {result.scenario.faults.length} faults retained after {result.attempts} runs.{' '}
            {result.limitReached
              ? 'Reached the search limit. Additional faults may be removable.'
              : 'Removing any single remaining fault breaks the selected condition.'}
          </p>
          {result.scenario.faults.length > 0 && (
            <section aria-label="Retained faults">
              <h4>Retained faults</h4>
              <ul className="schedule-list">
                {result.scenario.faults.map((fault, index) => (
                  <li key={index}>
                    <span className="mono">{fault.atMs} ms</span>
                    <span>
                      {fault.kind} · {fault.target}
                      {'value' in fault && ` · ${fault.value}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <details open>
            <summary>Matching failure trace</summary>
            <TraceEvidence trace={result.witness} />
          </details>
          <div className="dialog-actions">
            <Button onClick={() => apply(result.scenario)}>Apply reduced schedule</Button>
            <Button onClick={() => downloadJson(result.scenario, 'reduced-scenario.json')}>
              Export reduced scenario
            </Button>
            <Button
              onClick={() =>
                downloadJson(
                  createFailureReproduction(result.scenario, result.witness),
                  'scalelab-failure.json',
                )
              }
            >
              Export failure evidence
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}
