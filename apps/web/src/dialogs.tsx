import { useEffect, useRef, useState } from 'react'
import { json } from '@codemirror/lang-json'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { EngineView, Failure } from '@scalelab/engine'
import { difference } from '@scalelab/engine'
import { importScenario, limits } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Link, Scenario } from '@scalelab/schema'
import { Button, Modal, number, percent } from './ui'
import { NumberField } from './inspector'

const faultTypes: { kind: Fault['kind']; label: string; accepts: string }[] = [
  { kind: 'down', label: 'Component outage', accepts: 'node' },
  { kind: 'up', label: 'Component recovery', accepts: 'node' },
  { kind: 'partition', label: 'Partition link', accepts: 'link' },
  { kind: 'restore', label: 'Restore link', accepts: 'link' },
  { kind: 'latency', label: 'Set link latency', accepts: 'link' },
  { kind: 'loss', label: 'Set packet loss', accepts: 'link' },
  { kind: 'scale', label: 'Scale instances', accepts: 'app' },
  { kind: 'traffic', label: 'Change traffic rate', accepts: 'traffic' },
]

export function FaultDialog({ scenario, time, node, edge, defaultKind, add, remove, close }: {
  scenario: Scenario; time: number; node?: ArchitectureNode; edge?: Link; defaultKind?: Fault['kind'];
  add: (fault: Fault) => void; remove: (index: number) => void; close: () => void
}) {
  const initialKind = defaultKind ?? (edge ? 'partition' : node?.type === 'traffic' ? 'traffic' : 'down')
  const [kind, setKind] = useState<Fault['kind']>(initialKind)
  const [target, setTarget] = useState(node?.id ?? edge?.id ?? '')
  const [atMs, setAtMs] = useState(Math.min(Math.max(time, 1), scenario.durationMs))
  const [value, setValue] = useState(1)
  const accepts = faultTypes.find(item => item.kind === kind)!.accepts
  const options = accepts === 'link' ? scenario.edges.map(link => ({ id: link.id, name: `${link.source} → ${link.target}` }))
    : scenario.nodes.filter(node => accepts === 'node' ? node.type !== 'traffic' : node.type === accepts)
  const selected = options.find(option => option.id === target)?.id ?? options[0]?.id
  const valueRange = kind === 'scale' ? { min: 1, max: 32, step: 1, label: 'Instances' }
    : kind === 'traffic' ? { min: 1, max: 10_000, step: 1, label: 'Requests per second' }
    : kind === 'latency' ? { min: 0, max: 60_000, step: 1, label: 'Latency (ms)' }
    : kind === 'loss' ? { min: 0, max: 1, step: 0.01, label: 'Loss probability' } : undefined

  return <Modal title="Fault schedule" onClose={close}>
    <form className="form-grid" onSubmit={event => {
      event.preventDefault()
      if (!selected) return
      const fault = valueRange ? { kind, target: selected, atMs, value } : { kind, target: selected, atMs }
      add(fault as Fault)
    }}>
      <label className="field"><span>Action</span><select value={kind} onChange={event => {
        setKind(event.target.value as Fault['kind'])
        setValue(1)
      }}>{faultTypes.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}</select></label>
      <label className="field"><span>Target</span><select value={selected ?? ''} onChange={event => setTarget(event.target.value)}>
        {!options.length && <option value="">No eligible targets</option>}
        {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select></label>
      <NumberField label="Virtual time (ms)" value={atMs} min={0} max={scenario.durationMs} set={setAtMs} />
      {valueRange && <NumberField {...valueRange} value={value} set={setValue} />}
      <button type="submit" className="button primary" disabled={!selected || scenario.faults.length >= limits.faults}>Add to schedule</button>
    </form>
    <ul className="schedule-list">{scenario.faults.map((item, index) => <li key={index}>
      <span className="mono">{item.atMs} ms</span><span>{item.kind} · {item.target}{'value' in item ? ` · ${item.value}` : ''}</span>
      <Button onClick={() => remove(index)}>Remove</Button>
    </li>)}</ul>
  </Modal>
}

export function JsonDialog({ scenario, close, open }: {
  scenario: Scenario; close: () => void; open: (scenario: Scenario) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: JSON.stringify(scenario, null, 2),
        extensions: [json(), keymap.of([]), EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Scenario JSON' })],
      }),
    })
    view.current = editor
    return () => editor.destroy()
  }, [scenario])
  return <Modal title="Scenario JSON" onClose={close}>
    <div className="json-editor" ref={host} />
    {error && <pre className="field-error" role="alert">{error}</pre>}
    <div className="dialog-actions">
      <Button onClick={close}>Cancel</Button>
      <Button className="primary" onClick={() => {
        try {
          open(importScenario(view.current?.state.doc.toString() ?? ''))
          close()
        } catch (error) {
          setError(error instanceof Error ? error.message : String(error))
        }
      }}>Apply JSON</Button>
    </div>
  </Modal>
}

export function CompareDialog({ baseline, result, busy, pin, run, close }: {
  baseline?: Scenario; result?: { baseline: EngineView; variant: EngineView };
  busy: boolean; pin: () => void; run: () => void; close: () => void;
}) {
  const metrics = [
    ['Successful throughput', 'throughput'], ['P95 latency (ms)', 'p95Ms'],
    ['P99 latency (ms)', 'p99Ms'], ['Failed requests', 'failed'], ['Timed out', 'timeouts'],
    ['Pending requests', 'pending'], ['Cache hit ratio', 'cacheHitRatio'],
  ] as const
  return <Modal title="Compare architectures" onClose={close}>
    <p className="dialog-copy">{baseline ? `Baseline: ${baseline.name}. The candidate inherits its traffic, seed, duration, and fault schedule.`
      : 'Pin the current architecture, change the candidate on the canvas, then compare both against the same workload.'}</p>
    <div className="dialog-actions"><Button onClick={pin} disabled={busy}>{baseline ? 'Replace baseline' : 'Pin current as baseline'}</Button>
      <Button className="primary" onClick={run} disabled={busy || !baseline}>{busy ? 'Comparing…' : 'Run comparison'}</Button></div>
    {result && <div className="comparison-result">
      {(result.baseline.state !== 'finished' || result.variant.state !== 'finished') &&
        <p className="field-error">A run exhausted its resource budget. These results are partial.</p>}
      <table className="telemetry-table"><thead><tr><th>Metric</th><th>Baseline</th><th>Candidate</th><th>Δ</th><th>Δ %</th></tr></thead>
        <tbody>{metrics.map(([label, key]) => {
          const a = result.baseline.metrics[key]
          const b = result.variant.metrics[key]
          const delta = difference(a, b)
          const format = key === 'cacheHitRatio' ? percent : number.format
          return <tr key={key}><th>{label}</th><td>{format(a)}</td><td>{format(b)}</td>
            <td>{format(delta.absolute)}</td><td>{delta.percentage === null ? '—' : `${number.format(delta.percentage)}%`}</td></tr>
        })}</tbody></table>
      <table className="telemetry-table"><thead><tr><th>Component</th><th>Utilization A → B</th><th>Peak queue A → B</th></tr></thead>
        <tbody>{[...new Set([...result.baseline.components, ...result.variant.components].map(component => component.id))].map(id => {
          const a = result.baseline.components.find(component => component.id === id)
          const b = result.variant.components.find(component => component.id === id)
          return <tr key={id}><th>{id}</th><td>{a ? percent(a.utilization) : '—'} → {b ? percent(b.utilization) : '—'}</td>
            <td>{a?.peakQueue ?? '—'} → {b?.peakQueue ?? '—'}</td></tr>
        })}</tbody></table>
    </div>}
  </Modal>
}

export const failureOptions: Failure[] = ['offline', 'partition', 'packet-loss', 'queue-full', 'timeout', 'unroutable', 'rate-limit', 'read-only']
