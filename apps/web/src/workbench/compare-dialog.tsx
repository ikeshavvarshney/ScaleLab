import { useRef, useState } from 'react'
import { comparisonFaultTargets, difference, measuredMetric } from '@scalelab/engine'
import type { FaultTargetMapping, Scenario } from '@scalelab/schema'
import type { Comparison, PairedTrace } from '../simulation/protocol'
import { TraceEvidence } from './trace-evidence'
import { Button, Modal, downloadJson, milliseconds, number, percent } from './ui'

export function CompareDialog({
  baseline,
  candidate,
  result,
  pairedTrace,
  busy,
  error,
  pin,
  run,
  inspect,
  clearResult,
  close,
}: {
  baseline?: Scenario
  candidate?: Scenario
  result?: Comparison
  pairedTrace?: PairedTrace
  busy: boolean
  error: string
  pin: () => void
  run: (seedCount: number, faultTargets: FaultTargetMapping[]) => void
  inspect: (requestId: string, seed: number) => void
  clearResult: () => void
  close: () => void
}) {
  const [multipleSeeds, setMultipleSeeds] = useState((result?.seeds.length ?? 0) > 1)
  const [requestId, setRequestId] = useState<string>()
  const [seed, setSeed] = useState<number>()
  const [mappedTargets, setMappedTargets] = useState(
    () => new Map(result?.experiment.faultTargets.map(({ from, to }) => [from, to])),
  )
  const requirements = baseline && candidate ? comparisonFaultTargets(baseline, candidate) : []
  const faultTargets = requirements.flatMap(({ from, choices }) => {
    const to = mappedTargets.get(from)
    return to && choices.some(({ id }) => id === to) ? [{ from, to }] : []
  })
  const missingMappings = faultTargets.length !== requirements.length
  const duplicateMappings = new Set(faultTargets.map(({ to }) => to)).size !== faultTargets.length
  const requestSection = useRef<HTMLElement>(null)
  const completeSeeds =
    result?.seeds.filter(
      ({ baseline, variant }) => baseline.state === 'finished' && variant.state === 'finished',
    ) ?? []
  const failureDeltas = completeSeeds.map(({ baseline, variant }) => variant.failed - baseline.failed)
  const metrics = [
    ['Successful throughput', 'throughput'],
    ['Mean latency (ms)', 'averageMs'],
    ['P50 latency (ms)', 'p50Ms'],
    ['P95 latency (ms)', 'p95Ms'],
    ['P99 latency (ms)', 'p99Ms'],
    ['Failed requests', 'failed'],
    ['Timed out', 'timeouts'],
    ['Pending requests', 'pending'],
    ['Cache hit ratio', 'cacheHitRatio'],
    ['Stale replica reads', 'staleReads'],
    ['Failed background jobs', 'jobsFailed'],
  ] as const
  return (
    <Modal title="Compare architectures" onClose={close}>
      <p className="dialog-copy">
        {baseline
          ? `Baseline: ${baseline.name}. The candidate inherits its traffic, seed, duration, and fault schedule.`
          : 'Pin the current architecture, change the candidate on the canvas, then compare both against the same workload.'}
      </p>
      {requirements.length > 0 && (
        <fieldset className="fault-mappings" disabled={busy}>
          <legend>Map baseline fault targets</legend>
          {requirements.map(({ from, name, kinds, choices }) => (
            <label key={from} className="field">
              {name}
              {name !== from && ` (${from})`} · {kinds.join(', ')}
              <select
                aria-label={`Replacement for ${from}`}
                value={faultTargets.find((mapping) => mapping.from === from)?.to ?? ''}
                onChange={(event) => {
                  const to = event.target.value
                  setMappedTargets((current) => new Map(current).set(from, to))
                  clearResult()
                }}
              >
                <option value="">
                  {choices.length ? 'Choose a candidate target' : 'No compatible candidate target'}
                </option>
                {choices.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name === id ? id : `${name} (${id})`}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {duplicateMappings && (
            <p className="field-error">Choose a different replacement for each baseline target.</p>
          )}
        </fieldset>
      )}
      <div className="dialog-actions">
        <Button onClick={pin} disabled={busy}>
          {baseline ? 'Replace baseline' : 'Pin current as baseline'}
        </Button>
        <label className="check-field">
          <input
            type="checkbox"
            checked={multipleSeeds}
            onChange={(event) => setMultipleSeeds(event.target.checked)}
            disabled={busy}
          />
          Compare five seeds
        </label>
        <Button
          className="primary"
          onClick={() => {
            setRequestId(undefined)
            setSeed(undefined)
            run(multipleSeeds ? 5 : 1, faultTargets)
          }}
          disabled={busy || !baseline || !candidate || missingMappings || duplicateMappings}
        >
          {busy ? 'Comparing…' : 'Run comparison'}
        </Button>
        {result && (
          <Button onClick={() => downloadJson(result.experiment, 'scalelab-comparison.json')}>
            Export comparison
          </Button>
        )}
      </div>
      {error && (
        <pre className="field-error" role="alert">
          {error}
        </pre>
      )}
      {result && (
        <div className="comparison-result">
          {completeSeeds.length !== result.seeds.length && (
            <p className="field-error">A run exhausted its resource budget. These results are partial.</p>
          )}
          {(!result.baseline.metrics.succeeded || !result.variant.metrics.succeeded) && (
            <p className="dialog-copy">Latency is unavailable for runs with no successful requests.</p>
          )}
          <table className="telemetry-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Baseline</th>
                <th>Candidate</th>
                <th>Δ</th>
                <th>Δ %</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([label, key]) => {
                const a = measuredMetric(result.baseline.metrics, key)
                const b = measuredMetric(result.variant.metrics, key)
                const delta = a === null || b === null ? null : difference(a, b)
                const format = key === 'cacheHitRatio' ? percent : number.format
                return (
                  <tr key={key}>
                    <th>{label}</th>
                    <td>{a === null ? '—' : format(a)}</td>
                    <td>{b === null ? '—' : format(b)}</td>
                    <td>{delta ? format(delta.absolute) : '—'}</td>
                    <td>{delta?.percentage == null ? '—' : `${number.format(delta.percentage)}%`}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <table className="telemetry-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Utilization A → B</th>
                <th>Peak queue A → B</th>
                <th>Rejections A → B</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...new Set(
                  [...result.baseline.components, ...result.variant.components].map(
                    (component) => component.id,
                  ),
                ),
              ].map((id) => {
                const a = result.baseline.components.find((component) => component.id === id)
                const b = result.variant.components.find((component) => component.id === id)
                const utilization = a && b && difference(a.utilization, b.utilization)
                const queue = a && b && difference(a.peakQueue, b.peakQueue)
                const rejected = a && b && b.rejected - a.rejected
                const sample = result.componentRequests.get(id)
                return (
                  <tr key={id}>
                    <th>{id}</th>
                    <td>
                      {a ? percent(a.utilization) : '—'} → {b ? percent(b.utilization) : '—'}
                      {utilization && (
                        <small className="delta-detail">
                          Δ {number.format(utilization.absolute * 100)} pp
                          {utilization.percentage === null
                            ? ''
                            : ` · ${number.format(utilization.percentage)}% relative`}
                        </small>
                      )}
                    </td>
                    <td>
                      {a?.peakQueue ?? '—'} → {b?.peakQueue ?? '—'}
                      {queue && (
                        <small className="delta-detail">
                          Δ {number.format(queue.absolute)}
                          {queue.percentage === null ? '' : ` · ${number.format(queue.percentage)}% relative`}
                        </small>
                      )}
                    </td>
                    <td>
                      {a?.rejected ?? '—'} → {b?.rejected ?? '—'}
                      {rejected !== undefined && (
                        <small className="delta-detail">Δ {number.format(rejected)}</small>
                      )}
                      {sample && (
                        <button
                          type="button"
                          className="text-button"
                          aria-label={`Compare request at ${id}`}
                          disabled={busy}
                          onClick={() => {
                            const baselineSeed = result.seeds[0].seed
                            setRequestId(sample)
                            setSeed(baselineSeed)
                            inspect(sample, baselineSeed)
                            requestSection.current?.scrollIntoView({ block: 'nearest' })
                          }}
                        >
                          Trace {sample}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {result.seeds.length > 1 && (
            <section aria-label="Paired seed results">
              <h3>Paired seed results</h3>
              {!!failureDeltas.length && (
                <p>
                  Candidate failure change ranged from {Math.min(...failureDeltas)} to{' '}
                  {Math.max(...failureDeltas)} across {failureDeltas.length} complete pairs.
                </p>
              )}
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Seed</th>
                    <th>Failures A → B</th>
                    <th>Throughput A → B</th>
                    <th>P95 ms A → B</th>
                  </tr>
                </thead>
                <tbody>
                  {result.seeds.map(({ seed, baseline: a, variant: b }) => (
                    <tr key={seed}>
                      <th>
                        {seed}
                        {(a.state !== 'finished' || b.state !== 'finished') && ' (partial)'}
                      </th>
                      <td>
                        {a.failed} → {b.failed}
                      </td>
                      <td>
                        {number.format(a.throughput)} → {number.format(b.throughput)}
                      </td>
                      <td>
                        {a.p95Ms ?? '—'} → {b.p95Ms ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <section ref={requestSection} aria-label="Request comparison">
            <RequestComparison
              result={result}
              pairedTrace={pairedTrace}
              inspect={inspect}
              busy={busy}
              requestId={requestId ?? pairedTrace?.requestId ?? result.exampleRequest ?? ''}
              seed={seed ?? pairedTrace?.seed ?? result.seeds[0].seed}
              setRequestId={setRequestId}
              setSeed={setSeed}
            />
          </section>
        </div>
      )}
    </Modal>
  )
}

function RequestComparison({
  result,
  pairedTrace,
  inspect,
  busy,
  requestId,
  seed,
  setRequestId,
  setSeed,
}: {
  result: Comparison
  pairedTrace?: PairedTrace
  inspect: (requestId: string, seed: number) => void
  busy: boolean
  requestId: string
  seed: number
  setRequestId: (value: string) => void
  setSeed: (value: number) => void
}) {
  return (
    <>
      <h3>Compare a request</h3>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault()
          inspect(requestId.trim(), seed)
        }}
      >
        <label className="field">
          Request ID
          <input
            value={requestId}
            maxLength={55}
            onChange={(event) => setRequestId(event.target.value)}
            disabled={busy}
          />
        </label>
        <label className="field">
          Trace seed
          <select value={seed} onChange={(event) => setSeed(Number(event.target.value))} disabled={busy}>
            {result.seeds.map(({ seed }) => (
              <option key={seed}>{seed}</option>
            ))}
          </select>
        </label>
        <Button type="submit" disabled={!requestId.trim() || busy}>
          Compare request
        </Button>
      </form>
      {pairedTrace && pairedTrace.requestId === requestId.trim() && pairedTrace.seed === seed && (
        <>
          <section aria-label="First trace difference">
            {pairedTrace.divergence ? (
              <>
                <h4>First trace difference · event {pairedTrace.divergence.step}</h4>
                <dl className="details">
                  {(
                    [
                      ['Baseline', pairedTrace.divergence.baseline],
                      ['Candidate', pairedTrace.divergence.candidate],
                    ] as const
                  ).map(([label, event]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        {event
                          ? `${milliseconds(event.time)} · ${event.stage} · ${event.component}${event.detail ? ` · ${event.detail}` : ''}`
                          : 'No corresponding event'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : (
              <p className="dialog-copy">
                {pairedTrace.baseline.trace
                  ? 'The recorded traces match.'
                  : 'Neither run recorded the requested trace.'}
              </p>
            )}
          </section>
          <div className="paired-traces">
            {(
              [
                ['Baseline trace', pairedTrace.baseline],
                ['Candidate trace', pairedTrace.variant],
              ] as const
            ).map(([label, run]) => (
              <section key={label} aria-label={label}>
                <h4>{label}</h4>
                {run.state !== 'finished' && <p>Partial run</p>}
                {run.trace ? <TraceEvidence trace={run.trace} /> : <p>Request did not arrive in this run.</p>}
              </section>
            ))}
          </div>
        </>
      )}
    </>
  )
}
