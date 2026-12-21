import { useState } from 'react'
import { Zap } from 'lucide-react'
import type { EngineView } from '@scalelab/engine'
import { checkInvariants } from '@scalelab/engine'
import { invariantSchema, limits } from '@scalelab/schema'
import type { ArchitectureNode, Fault, Link, Scenario } from '@scalelab/schema'
import { Button, Modal, number } from './ui'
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

export function FaultDialog({
  scenario,
  time,
  node,
  edge,
  defaultKind,
  add,
  remove,
  close,
}: {
  scenario: Scenario
  time: number
  node?: ArchitectureNode
  edge?: Link
  defaultKind?: Fault['kind']
  add: (fault: Fault) => void
  remove: (index: number) => void
  close: () => void
}) {
  const initialKind = defaultKind ?? (edge ? 'partition' : node?.type === 'traffic' ? 'traffic' : 'down')
  const [kind, setKind] = useState<Fault['kind']>(initialKind)
  const [target, setTarget] = useState(node?.id ?? edge?.id ?? '')
  const [atMs, setAtMs] = useState(Math.min(Math.max(time, 1), scenario.durationMs))
  const [value, setValue] = useState(1)
  const accepts = faultTypes.find((item) => item.kind === kind)!.accepts
  const options =
    accepts === 'link'
      ? scenario.edges.map((link) => ({ id: link.id, name: `${link.source} → ${link.target}` }))
      : scenario.nodes.filter((node) =>
          accepts === 'node' ? node.type !== 'traffic' : node.type === accepts,
        )
  const selected = options.find((option) => option.id === target)?.id ?? options[0]?.id
  const valueRange =
    kind === 'scale'
      ? { min: 1, max: 32, step: 1, label: 'Instances' }
      : kind === 'traffic'
        ? { min: 1, max: 10_000, step: 1, label: 'Requests per second' }
        : kind === 'latency'
          ? { min: 0, max: 60_000, step: 1, label: 'Latency (ms)' }
          : kind === 'loss'
            ? { min: 0, max: 1, step: 0.01, label: 'Loss probability' }
            : undefined

  return (
    <Modal title="Fault schedule" onClose={close}>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault()
          if (!selected) return
          const fault = valueRange
            ? { kind, target: selected, atMs, value }
            : { kind, target: selected, atMs }
          add(fault as Fault)
        }}
      >
        <label className="field">
          <span>Action</span>
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as Fault['kind'])
              setValue(1)
            }}
          >
            {faultTypes.map((item) => (
              <option key={item.kind} value={item.kind}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Target</span>
          <select value={selected ?? ''} onChange={(event) => setTarget(event.target.value)}>
            {!options.length && <option value="">No eligible targets</option>}
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <NumberField label="Virtual time (ms)" value={atMs} min={0} max={scenario.durationMs} set={setAtMs} />
        {valueRange && <NumberField {...valueRange} value={value} set={setValue} />}
        <button
          type="submit"
          className="button primary"
          disabled={!selected || scenario.faults.length >= limits.faults}
        >
          Add to schedule
        </button>
      </form>
      <ul className="schedule-list">
        {scenario.faults.map((item, index) => (
          <li key={index}>
            <span className="mono">{item.atMs} ms</span>
            <span>
              {item.kind} · {item.target}
              {'value' in item ? ` · ${item.value}` : ''}
            </span>
            <Button onClick={() => remove(index)}>Remove</Button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export function RegressionRules({
  scenario,
  view,
  apply,
}: {
  scenario: Scenario
  view?: EngineView
  apply: (rules: NonNullable<Scenario['invariants']>) => void
}) {
  const [metric, setMetric] = useState<NonNullable<Scenario['invariants']>[number]['metric']>('failed')
  const [operator, setOperator] = useState<NonNullable<Scenario['invariants']>[number]['operator']>('==')
  const [value, setValue] = useState(0)
  const rules = scenario.invariants ?? []
  const results = view?.state === 'finished' ? checkInvariants(scenario, view) : undefined
  return (
    <section className="regression-rules">
      <h3>Regression assertions</h3>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault()
          apply([...rules, { metric, operator, value }])
        }}
      >
        <label className="field">
          <span>Metric</span>
          <select
            value={metric}
            onChange={(event) => {
              const next = invariantSchema.shape.metric.safeParse(event.target.value)
              if (next.success) setMetric(next.data)
            }}
          >
            {invariantSchema.shape.metric.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Operator</span>
          <select
            value={operator}
            onChange={(event) => {
              const next = invariantSchema.shape.operator.safeParse(event.target.value)
              if (next.success) setOperator(next.data)
            }}
          >
            {invariantSchema.shape.operator.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <NumberField
          label="Expected value"
          value={value}
          min={0}
          max={Number.MAX_SAFE_INTEGER}
          step={0.001}
          set={setValue}
        />
        <button type="submit" className="button" disabled={rules.length >= 30}>
          Add assertion
        </button>
      </form>
      <ul className="schedule-list">
        {rules.map((rule, index) => {
          const result = results?.[index]
          return (
            <li key={index}>
              <span className="mono">
                {rule.metric} {rule.operator} {rule.value}
              </span>
              {result && (
                <span className={result.pass ? 'green' : 'error'}>
                  {result.actual === null
                    ? 'Fail · no successful requests to measure'
                    : `${result.pass ? 'Pass' : 'Fail'} · observed ${number.format(result.actual)}`}
                </span>
              )}
              <Button onClick={() => apply(rules.filter((_, position) => position !== index))}>Remove</Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function SimulationSettings({
  scenario,
  view,
  edit,
  openReduction,
  close,
}: {
  scenario: Scenario
  view?: EngineView
  edit: (update: (scenario: Scenario) => Scenario) => void
  openReduction: () => void
  close: () => void
}) {
  return (
    <Modal title="Simulation settings" onClose={close}>
      <div className="form-grid">
        <NumberField
          label="Duration (ms)"
          value={scenario.durationMs}
          min={1}
          max={limits.durationMs}
          set={(durationMs) => edit((current) => ({ ...current, durationMs }))}
        />
        <NumberField
          label="Seed"
          value={scenario.seed}
          min={0}
          max={0xffff_ffff}
          set={(seed) => edit((current) => ({ ...current, seed }))}
        />
        <NumberField
          label="Event budget"
          value={scenario.eventBudget}
          min={1}
          max={limits.events}
          set={(eventBudget) => edit((current) => ({ ...current, eventBudget }))}
        />
      </div>
      <RegressionRules
        scenario={scenario}
        view={view}
        apply={(invariants) => edit((current) => ({ ...current, invariants }))}
      />
      <div className="dialog-actions">
        <Button onClick={openReduction}>
          <Zap size={15} /> Minimize failure scenario
        </Button>
      </div>
    </Modal>
  )
}
