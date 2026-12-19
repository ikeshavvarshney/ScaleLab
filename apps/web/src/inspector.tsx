import { Activity, Crosshair, GitBranch, MousePointer2, Trash2, Zap } from 'lucide-react'
import type { ArchitectureNode, Link, Scenario } from '@scalelab/schema'
import type { ComponentMetrics } from '@scalelab/engine'
import { componentLibrary } from './canvas'
import { Button, IconButton, percent } from './ui'

export function NumberField({ label, value, set, min, max, step = 1 }: {
  label: string; value: number; set: (value: number) => void; min: number; max: number; step?: number
}) {
  return <label className="field"><span>{label}</span><input key={value} type="number" min={min} max={max}
    step={step} defaultValue={value} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
    onBlur={event => {
      if (!event.currentTarget.checkValidity() || !event.currentTarget.value) {
        event.currentTarget.value = String(value)
      } else if (event.currentTarget.valueAsNumber !== value) {
        set(event.currentTarget.valueAsNumber)
      }
    }} /></label>
}

interface InspectorProps {
  scenario: Scenario; node?: ArchitectureNode; edge?: Link; metric?: ComponentMetrics;
  update: (patch: object) => void; remove: () => void;
  fault: () => void; scale: () => void; cache: () => void;
}

export function Inspector({ scenario, node, edge, metric, update, remove, fault, scale, cache }: InspectorProps) {
  const item = node ? componentLibrary[node.type] : undefined
  const Icon = item?.icon ?? (edge ? GitBranch : MousePointer2)
  return <aside className="inspector pane">
    <div className="pane-heading"><Crosshair size={15} /><h2>Inspector</h2></div>
    {node || edge ? <>
      <div className="inspect-title">
        <span className={`component-icon ${item?.color ?? 'blue'}`}><Icon size={18} /></span>
        <div><strong>{node?.name ?? 'Network link'}</strong><small>{item?.label ?? `${edge?.source} → ${edge?.target}`}</small></div>
        <IconButton label="Delete selection" onClick={remove}><Trash2 size={15} /></IconButton>
      </div>
      <div className="inspector-scroll">
        <h3>Configuration</h3>
        {node && <label className="field"><span>Name</span><input key={node.name} defaultValue={node.name}
          maxLength={64} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
          onBlur={event => {
            const name = event.currentTarget.value.trim()
            if (name && name !== node.name) update({ name })
            else event.currentTarget.value = node.name
          }} /></label>}
        {node?.type === 'traffic' && <>
          <NumberField label="Requests per second" value={node.rate} min={1} max={10_000} set={rate => update({ rate })} />
          <label className="field"><span>Waveform</span><select value={node.pattern} onChange={event => update({ pattern: event.target.value })}>
            <option value="constant">Constant</option><option value="burst">Burst</option><option value="ramp">Ramp</option>
          </select></label>
          <NumberField label="Read ratio" value={node.readRatio} min={0} max={1} step={0.01} set={readRatio => update({ readRatio })} />
          <NumberField label="Timeout (ms)" value={node.timeoutMs} min={1} max={60_000} set={timeoutMs => update({ timeoutMs })} />
          <NumberField label="Key space" value={node.keySpace} min={1} max={10_000} set={keySpace => update({ keySpace })} />
        </>}
        {node?.type === 'balancer' && <>
          <label className="field"><span>Routing policy</span><select value={node.strategy} onChange={event => update({ strategy: event.target.value })}>
            <option value="round-robin">Round robin</option><option value="least-connections">Least connections</option><option value="random">Seeded random</option>
          </select></label>
          <label className="checkbox"><input type="checkbox" checked={node.healthAware}
            onChange={event => update({ healthAware: event.target.checked })} /> Health-aware routing</label>
        </>}
        {(node?.type === 'app' || node?.type === 'database') && <>
          <NumberField label={node.type === 'app' ? 'Slots per instance' : 'Connections'} value={node.capacity} min={1} max={256} set={capacity => update({ capacity })} />
          <NumberField label="Queue capacity" value={node.queue} min={0} max={5000} set={queue => update({ queue })} />
        </>}
        {node?.type === 'app' && <>
          <NumberField label="Instances" value={node.instances} min={1} max={32} set={instances => update({ instances })} />
          <NumberField label="Processing (ms)" value={node.serviceMs} min={1} max={60_000} set={serviceMs => update({ serviceMs })} />
        </>}
        {node?.type === 'database' && <>
          <NumberField label="Read time (ms)" value={node.readMs} min={1} max={60_000} set={readMs => update({ readMs })} />
          <NumberField label="Write time (ms)" value={node.writeMs} min={1} max={60_000} set={writeMs => update({ writeMs })} />
          <NumberField label="Max starts/s (0 = unlimited)" value={node.maxRps} min={0} max={10_000} set={maxRps => update({ maxRps })} />
        </>}
        {node?.type === 'cache' && <>
          <NumberField label="Maximum keys" value={node.entries} min={1} max={10_000} set={entries => update({ entries })} />
          <NumberField label="TTL (ms)" value={node.ttlMs} min={1} max={300_000} set={ttlMs => update({ ttlMs })} />
          <NumberField label="Lookup (ms)" value={node.lookupMs} min={1} max={60_000} set={lookupMs => update({ lookupMs })} />
        </>}
        {edge && <>
          <NumberField label="Latency (ms)" value={edge.latencyMs} min={0} max={60_000} set={latencyMs => update({ latencyMs })} />
          <NumberField label="Jitter (ms)" value={edge.jitterMs} min={0} max={60_000} set={jitterMs => update({ jitterMs })} />
          <NumberField label="Packet loss" value={edge.loss} min={0} max={1} step={0.01} set={loss => update({ loss })} />
        </>}
        {metric && <>
          <h3><Activity size={13} /> Component telemetry</h3>
          <dl className="details">
            <div><dt>Status</dt><dd>{metric.status}</dd></div>
            <div><dt>Active / queued</dt><dd>{metric.active} / {metric.queue}</dd></div>
            <div><dt>Peak queue</dt><dd>{metric.peakQueue}</dd></div>
            <div><dt>Average utilization</dt><dd>{percent(metric.utilization)}</dd></div>
            <div><dt>Queue rejections</dt><dd>{metric.rejected}</dd></div>
            {node?.type === 'cache' && <div><dt>Cache hits / misses</dt><dd>{metric.hits} / {metric.misses}</dd></div>}
          </dl>
        </>}
        <div className="inspector-actions">
          {node?.type === 'app' && <Button onClick={scale}>Schedule scaling</Button>}
          {node?.type === 'database' && !scenario.nodes.some(item => item.id === 'catalog-cache') &&
            <Button onClick={cache}>Insert catalog cache</Button>}
          <Button onClick={fault}><Zap size={14} /> {node?.type === 'traffic' ? 'Schedule traffic change' : 'Schedule fault'}</Button>
        </div>
      </div>
    </> : <div className="project-inspector">
      <div className="scenario-description"><strong>{scenario.name}</strong><p>{scenario.description ?? 'Select a component or network link to inspect its configuration.'}</p></div>
      {scenario.experiments?.length ? <><h3>Suggested experiments</h3><ul>{scenario.experiments.map(item => <li key={item}>{item}</li>)}</ul></> : null}
    </div>}
  </aside>
}
