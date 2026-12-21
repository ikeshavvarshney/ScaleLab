import { Activity, Crosshair, GitBranch, MousePointer2, Trash2, Zap } from 'lucide-react'
import type { ArchitectureNode, Link, Scenario } from '@scalelab/schema'
import type { ComponentMetrics, LinkMetrics } from '@scalelab/engine'
import { AnimatedNumber } from './animated-number'
import { componentLibrary } from './canvas'
import { Button, IconButton, percent } from './ui'

const count = (value: number) => value.toFixed(0)

export function NumberField({
  label,
  value,
  set,
  min,
  max,
  step = 1,
}: {
  label: string
  value: number
  set: (value: number) => void
  min: number
  max: number
  step?: number
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        key={value}
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        onBlur={(event) => {
          if (!event.currentTarget.checkValidity() || !event.currentTarget.value) {
            event.currentTarget.value = String(value)
          } else if (event.currentTarget.valueAsNumber !== value) {
            set(event.currentTarget.valueAsNumber)
          }
        }}
      />
    </label>
  )
}

interface InspectorProps {
  scenario: Scenario
  node?: ArchitectureNode
  edge?: Link
  metric?: ComponentMetrics
  linkMetric?: LinkMetrics
  update: (patch: object) => void
  remove: () => void
  fault: () => void
  scale: () => void
  cache: () => void
}

export function Inspector({
  scenario,
  node,
  edge,
  metric,
  linkMetric,
  update,
  remove,
  fault,
  scale,
  cache,
}: InspectorProps) {
  const item = node ? componentLibrary[node.type] : undefined
  const Icon = item?.icon ?? (edge ? GitBranch : MousePointer2)
  return (
    <aside className="inspector pane">
      <div className="pane-heading">
        <Crosshair size={15} />
        <h2>Inspector</h2>
      </div>
      {node || edge ? (
        <>
          <div className="inspect-title">
            <span className={`component-icon ${item?.color ?? 'blue'}`}>
              <Icon size={18} />
            </span>
            <div>
              <strong>{node?.name ?? 'Network link'}</strong>
              <small>{item?.label ?? `${edge?.source} → ${edge?.target}`}</small>
            </div>
            <IconButton label="Delete selection" onClick={remove}>
              <Trash2 size={15} />
            </IconButton>
          </div>
          <div className="inspector-scroll">
            <h3>Configuration</h3>
            {node && (
              <label className="field">
                <span>Name</span>
                <input
                  key={node.name}
                  defaultValue={node.name}
                  maxLength={64}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  onBlur={(event) => {
                    const name = event.currentTarget.value.trim()
                    if (name && name !== node.name) update({ name })
                    else event.currentTarget.value = node.name
                  }}
                />
              </label>
            )}
            {node?.type === 'traffic' && (
              <>
                <NumberField
                  label="Requests per second"
                  value={node.rate}
                  min={1}
                  max={10_000}
                  set={(rate) => update({ rate })}
                />
                <label className="field">
                  <span>Waveform</span>
                  <select value={node.pattern} onChange={(event) => update({ pattern: event.target.value })}>
                    <option value="constant">Constant</option>
                    <option value="burst">Burst</option>
                    <option value="ramp">Ramp</option>
                  </select>
                </label>
                <NumberField
                  label="Read ratio"
                  value={node.readRatio}
                  min={0}
                  max={1}
                  step={0.01}
                  set={(readRatio) => update({ readRatio })}
                />
                <NumberField
                  label="Timeout (ms)"
                  value={node.timeoutMs}
                  min={1}
                  max={60_000}
                  set={(timeoutMs) => update({ timeoutMs })}
                />
                <NumberField
                  label="Key space"
                  value={node.keySpace}
                  min={1}
                  max={10_000}
                  set={(keySpace) => update({ keySpace })}
                />
                <NumberField
                  label="Payload bytes"
                  value={node.payloadBytes ?? 1024}
                  min={1}
                  max={1_000_000}
                  set={(payloadBytes) => update({ payloadBytes })}
                />
              </>
            )}
            {node?.type === 'balancer' && (
              <>
                <label className="field">
                  <span>Routing policy</span>
                  <select
                    value={node.strategy}
                    onChange={(event) => update({ strategy: event.target.value })}
                  >
                    <option value="round-robin">Round robin</option>
                    <option value="least-connections">Least connections</option>
                    <option value="random">Seeded random</option>
                  </select>
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={node.healthAware}
                    onChange={(event) => update({ healthAware: event.target.checked })}
                  />{' '}
                  Health-aware routing
                </label>
              </>
            )}
            {node?.type === 'gateway' && (
              <>
                <NumberField
                  label="Refill per second"
                  value={node.rate}
                  min={1}
                  max={10_000}
                  set={(rate) => update({ rate })}
                />
                <NumberField
                  label="Burst capacity"
                  value={node.burst}
                  min={1}
                  max={10_000}
                  set={(burst) => update({ burst })}
                />
              </>
            )}
            {node && 'queue' in node && (
              <>
                {'capacity' in node && (
                  <NumberField
                    label={
                      node.type === 'app'
                        ? 'Slots per instance'
                        : node.type === 'database' || node.type === 'replica'
                          ? 'Connections'
                          : 'Concurrent slots'
                    }
                    value={node.capacity}
                    min={1}
                    max={256}
                    set={(capacity) => update({ capacity })}
                  />
                )}
                <NumberField
                  label="Queue capacity"
                  value={node.queue}
                  min={0}
                  max={5000}
                  set={(queue) => update({ queue })}
                />
              </>
            )}
            {(node?.type === 'compressor' || node?.type === 'serverless') && (
              <NumberField
                label="Processing time (ms)"
                value={node.serviceMs}
                min={1}
                max={60_000}
                set={(serviceMs) => update({ serviceMs })}
              />
            )}
            {node?.type === 'compressor' && (
              <NumberField
                label="Output size ratio"
                value={node.outputRatio}
                min={0.01}
                max={1}
                step={0.01}
                set={(outputRatio) => update({ outputRatio })}
              />
            )}
            {node?.type === 'serverless' && (
              <>
                <NumberField
                  label="Cold start (ms)"
                  value={node.coldStartMs}
                  min={0}
                  max={60_000}
                  set={(coldStartMs) => update({ coldStartMs })}
                />
                <NumberField
                  label="Warm reuse window (ms)"
                  value={node.idleMs}
                  min={1}
                  max={300_000}
                  set={(idleMs) => update({ idleMs })}
                />
              </>
            )}
            {node?.type === 'object-store' && (
              <>
                <NumberField
                  label="Base read time (ms)"
                  value={node.readMs}
                  min={1}
                  max={60_000}
                  set={(readMs) => update({ readMs })}
                />
                <NumberField
                  label="Base write time (ms)"
                  value={node.writeMs}
                  min={1}
                  max={60_000}
                  set={(writeMs) => update({ writeMs })}
                />
                <NumberField
                  label="Bytes per millisecond per slot"
                  value={node.bytesPerMs}
                  min={1}
                  max={1_000_000}
                  set={(bytesPerMs) => update({ bytesPerMs })}
                />
              </>
            )}
            {node?.type === 'shaper' && (
              <NumberField
                label="Release rate (req/s)"
                value={node.rate}
                min={1}
                max={1000}
                set={(rate) => update({ rate })}
              />
            )}
            {node?.type === 'app' && (
              <>
                <NumberField
                  label="Instances"
                  value={node.instances}
                  min={1}
                  max={32}
                  set={(instances) => update({ instances })}
                />
                <NumberField
                  label="Processing (ms)"
                  value={node.serviceMs}
                  min={1}
                  max={60_000}
                  set={(serviceMs) => update({ serviceMs })}
                />
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={Boolean(node.autoscaling)}
                    onChange={(event) =>
                      update({
                        autoscaling: event.target.checked
                          ? {
                              minimum: 1,
                              maximum: Math.max(4, node.instances),
                              target: 0.7,
                              periodMs: 500,
                              cooldownMs: 1000,
                            }
                          : undefined,
                      })
                    }
                  />{' '}
                  Autoscaling
                </label>
                {node.autoscaling && (
                  <>
                    <NumberField
                      label="Minimum instances"
                      value={node.autoscaling.minimum}
                      min={1}
                      max={node.instances}
                      set={(minimum) => update({ autoscaling: { ...node.autoscaling, minimum } })}
                    />
                    <NumberField
                      label="Maximum instances"
                      value={node.autoscaling.maximum}
                      min={node.instances}
                      max={32}
                      set={(maximum) => update({ autoscaling: { ...node.autoscaling, maximum } })}
                    />
                    <NumberField
                      label="Target utilization"
                      value={node.autoscaling.target}
                      min={0.1}
                      max={1}
                      step={0.01}
                      set={(target) => update({ autoscaling: { ...node.autoscaling, target } })}
                    />
                    <NumberField
                      label="Sample period (ms)"
                      value={node.autoscaling.periodMs}
                      min={25}
                      max={60_000}
                      set={(periodMs) => update({ autoscaling: { ...node.autoscaling, periodMs } })}
                    />
                    <NumberField
                      label="Cooldown (ms)"
                      value={node.autoscaling.cooldownMs}
                      min={0}
                      max={60_000}
                      set={(cooldownMs) => update({ autoscaling: { ...node.autoscaling, cooldownMs } })}
                    />
                  </>
                )}
              </>
            )}
            {node?.type === 'database' && (
              <>
                <NumberField
                  label="Read time (ms)"
                  value={node.readMs}
                  min={1}
                  max={60_000}
                  set={(readMs) => update({ readMs })}
                />
                <NumberField
                  label="Write time (ms)"
                  value={node.writeMs}
                  min={1}
                  max={60_000}
                  set={(writeMs) => update({ writeMs })}
                />
                <NumberField
                  label="Max starts/s (0 = unlimited)"
                  value={node.maxRps}
                  min={0}
                  max={10_000}
                  set={(maxRps) => update({ maxRps })}
                />
              </>
            )}
            {node?.type === 'replica' && (
              <>
                <label className="field">
                  <span>Primary database</span>
                  <select value={node.primary} onChange={(event) => update({ primary: event.target.value })}>
                    {!scenario.nodes.some((item) => item.id === node.primary && item.type === 'database') && (
                      <option value={node.primary}>Choose a primary</option>
                    )}
                    {scenario.nodes
                      .filter((item) => item.type === 'database')
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                </label>
                <NumberField
                  label="Read time (ms)"
                  value={node.readMs}
                  min={1}
                  max={60_000}
                  set={(readMs) => update({ readMs })}
                />
                <NumberField
                  label="Replication delay (ms)"
                  value={node.lagMs}
                  min={0}
                  max={60_000}
                  set={(lagMs) => update({ lagMs })}
                />
              </>
            )}
            {(node?.type === 'cache' || node?.type === 'cdn') && (
              <>
                <NumberField
                  label="Maximum keys"
                  value={node.entries}
                  min={1}
                  max={10_000}
                  set={(entries) => update({ entries })}
                />
                <NumberField
                  label="TTL (ms)"
                  value={node.ttlMs}
                  min={1}
                  max={300_000}
                  set={(ttlMs) => update({ ttlMs })}
                />
                <NumberField
                  label="Lookup (ms)"
                  value={node.lookupMs}
                  min={1}
                  max={60_000}
                  set={(lookupMs) => update({ lookupMs })}
                />
              </>
            )}
            {node?.type === 'cdn' && (
              <NumberField
                label="Maximum cached payload (bytes)"
                value={node.maxObjectBytes}
                min={1}
                max={1_000_000}
                set={(maxObjectBytes) => update({ maxObjectBytes })}
              />
            )}
            {node?.type === 'queue' && (
              <>
                <NumberField
                  label="Outstanding job limit"
                  value={node.backlog}
                  min={1}
                  max={5000}
                  set={(backlog) => update({ backlog })}
                />
                <NumberField
                  label="Maximum retries"
                  value={node.retries}
                  min={0}
                  max={8}
                  set={(retries) => update({ retries })}
                />
                <NumberField
                  label="Retry delay (ms)"
                  value={node.retryMs}
                  min={1}
                  max={60_000}
                  set={(retryMs) => update({ retryMs })}
                />
              </>
            )}
            {node?.type === 'worker' && (
              <>
                <NumberField
                  label="Concurrent jobs"
                  value={node.capacity}
                  min={1}
                  max={256}
                  set={(capacity) => update({ capacity })}
                />
                <NumberField
                  label="Job processing (ms)"
                  value={node.serviceMs}
                  min={1}
                  max={60_000}
                  set={(serviceMs) => update({ serviceMs })}
                />
              </>
            )}
            {edge && (
              <>
                <NumberField
                  label="Latency (ms)"
                  value={edge.latencyMs}
                  min={0}
                  max={60_000}
                  set={(latencyMs) => update({ latencyMs })}
                />
                <NumberField
                  label="Jitter (ms)"
                  value={edge.jitterMs}
                  min={0}
                  max={60_000}
                  set={(jitterMs) => update({ jitterMs })}
                />
                <NumberField
                  label="Packet loss"
                  value={edge.loss}
                  min={0}
                  max={1}
                  step={0.01}
                  set={(loss) => update({ loss })}
                />
                <NumberField
                  label="Bandwidth (kbps, 0 = unlimited)"
                  value={edge.bandwidthKbps ?? 0}
                  min={0}
                  max={10_000_000}
                  set={(bandwidthKbps) => update({ bandwidthKbps })}
                />
                {linkMetric && (
                  <dl className="details" key={linkMetric.id}>
                    <div>
                      <dt>Link state</dt>
                      <dd>{linkMetric.partitioned ? 'Partitioned' : 'Connected'}</dd>
                    </div>
                    <div>
                      <dt>Active transfers</dt>
                      <dd>
                        <AnimatedNumber value={linkMetric.active} format={count} />
                      </dd>
                    </div>
                    <div>
                      <dt>Transfers started</dt>
                      <dd>
                        <AnimatedNumber value={linkMetric.transferred} format={count} />
                      </dd>
                    </div>
                    <div>
                      <dt>Link drops</dt>
                      <dd>
                        <AnimatedNumber value={linkMetric.dropped} format={count} />
                      </dd>
                    </div>
                    <div>
                      <dt>Configured now</dt>
                      <dd>
                        {linkMetric.latencyMs} ms / {percent(linkMetric.loss)} loss
                      </dd>
                    </div>
                  </dl>
                )}
              </>
            )}
            {metric && (
              <>
                <h3>
                  <Activity size={13} /> Component telemetry
                </h3>
                <dl className="details" key={metric.id}>
                  <div>
                    <dt>Status</dt>
                    <dd>{metric.status}</dd>
                  </div>
                  <div>
                    <dt>Active / queued</dt>
                    <dd>
                      <AnimatedNumber value={metric.active} format={count} /> /{' '}
                      <AnimatedNumber value={metric.queue} format={count} />
                    </dd>
                  </div>
                  <div>
                    <dt>Peak queue</dt>
                    <dd>
                      <AnimatedNumber value={metric.peakQueue} format={count} />
                    </dd>
                  </div>
                  <div>
                    <dt>Average utilization</dt>
                    <dd>
                      <AnimatedNumber value={metric.utilization} format={percent} />
                    </dd>
                  </div>
                  <div>
                    <dt>{node?.type === 'gateway' ? 'Rate-limit rejections' : 'Queue rejections'}</dt>
                    <dd>
                      <AnimatedNumber value={metric.rejected} format={count} />
                    </dd>
                  </div>
                  {(node?.type === 'cache' || node?.type === 'cdn') && (
                    <div>
                      <dt>Cache hits / misses</dt>
                      <dd>
                        <AnimatedNumber value={metric.hits} format={count} /> /{' '}
                        <AnimatedNumber value={metric.misses} format={count} />
                      </dd>
                    </div>
                  )}
                  {node?.type === 'replica' && (
                    <>
                      <div>
                        <dt>Stale reads / reads</dt>
                        <dd>
                          <AnimatedNumber value={metric.staleReads} format={count} /> /{' '}
                          <AnimatedNumber value={metric.replicaReads} format={count} />
                        </dd>
                      </div>
                      <div>
                        <dt>Observed lag</dt>
                        <dd>
                          <AnimatedNumber value={metric.replicationLagMs} format={count} /> ms
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </>
            )}
            <div className="inspector-actions">
              {node?.type === 'app' && <Button onClick={scale}>Schedule scaling</Button>}
              {node?.type === 'database' && <Button onClick={cache}>Insert catalog cache</Button>}
              <Button onClick={fault}>
                <Zap size={14} /> {node?.type === 'traffic' ? 'Schedule traffic change' : 'Schedule fault'}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="project-inspector">
          <div className="scenario-description">
            <strong>{scenario.name}</strong>
            <p>
              {scenario.description ?? 'Select a component or network link to inspect its configuration.'}
            </p>
          </div>
          {scenario.experiments?.length ? (
            <>
              <h3>Suggested experiments</h3>
              <ul>
                {scenario.experiments.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      )}
    </aside>
  )
}
