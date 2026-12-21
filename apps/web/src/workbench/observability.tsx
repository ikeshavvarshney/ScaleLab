import { lazy, memo, Suspense, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  ListTree,
  Radio,
  Terminal,
  Timer,
  Zap,
} from 'lucide-react'
import { findings, measuredMetric } from '@scalelab/engine'
import type { EngineView, Trace } from '@scalelab/engine'
import type { Scenario } from '@scalelab/schema'
import type { Sample } from './charts'
import type { GraphHighlight } from './canvas'
import { AnimatedNumber } from './animated-number'
import { Button, IconButton, integer, milliseconds, number, percent, seconds } from './ui'

const Charts = lazy(() => import('./charts'))

export const MetricsBar = memo(function MetricsBar({ view }: { view?: EngineView }) {
  const metrics = view?.metrics
  const cards = [
    {
      title: 'Incoming traffic',
      value: metrics?.incomingRps,
      unit: 'req/s',
      icon: Radio,
      tone: 'cyan',
    },
    {
      title: 'Throughput',
      value: metrics?.throughput,
      unit: 'req/s',
      icon: Activity,
      tone: 'green',
    },
    {
      title: 'P95 latency',
      value: measuredMetric(metrics, 'p95Ms') ?? undefined,
      unit: 'ms',
      icon: Timer,
      tone: 'violet',
    },
    {
      title: 'Error rate',
      value: metrics?.errorRate,
      unit: '',
      format: percent,
      icon: AlertTriangle,
      tone: 'amber',
    },
  ]
  return (
    <section className="metrics-bar" aria-label="Simulation metrics">
      {cards.map((card) => (
        <div key={card.title} className="metric">
          <div>
            <card.icon size={14} className={card.tone} /> {card.title}
          </div>
          <strong>
            <AnimatedNumber value={card.value} format={card.format ?? number.format} />
          </strong>{' '}
          <span>{card.value !== undefined ? card.unit : ''}</span>
        </div>
      ))}
    </section>
  )
})

interface ObservationProps {
  scenario: Scenario
  view?: EngineView
  trace?: Trace
  getTrace: (id: string) => void
  reduceTrace?: (trace: Trace) => void
  seek: (time: number) => void
  highlight: (ids: string[], kind?: GraphHighlight['kind']) => void
  openIncident?: () => void
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  samples: Sample[]
  light: boolean
}

export const Observability = memo(function Observability({
  scenario,
  view,
  trace,
  getTrace,
  reduceTrace,
  seek,
  highlight,
  openIncident,
  expanded,
  onExpandedChange,
  samples,
  light,
}: ObservationProps) {
  const [tab, setTab] = useState('Timeline')
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const events = view?.timeline.slice().reverse() ?? []
  const reports = view && tab === 'Bottlenecks' ? findings(view) : []
  const failures = tab === 'Failures' ? (view?.failureTimeline.slice().reverse() ?? []) : []
  const timelineEntries =
    tab === 'Failures'
      ? [
          ...failures.filter((event) => event.stage === 'fault'),
          ...failures.filter((event) => event.stage === 'failed'),
        ]
      : events
  const pageSize = 50
  const pageCount = Math.ceil(timelineEntries.length / pageSize)
  const currentPage = Math.min(page, Math.max(0, pageCount - 1))
  const visibleEntries = timelineEntries.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  return (
    <section className="observability" aria-label="Simulation observability">
      <div className="observation-header">
        <div className="observation-tabs" role="tablist" aria-label="Telemetry views">
          {[
            { label: 'Timeline', icon: Activity },
            { label: 'Traces', icon: ListTree },
            { label: 'Charts', icon: BarChart3 },
            { label: 'Failures', icon: Zap },
            { label: 'Bottlenecks', icon: AlertTriangle },
            { label: 'Diagnostics', icon: Terminal },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              role="tab"
              aria-selected={tab === item.label}
              onClick={() => {
                setTab(item.label)
                setPage(0)
                onExpandedChange(true)
              }}
            >
              <item.icon size={14} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="observation-actions">
          <span className="event-count">{integer.format(view?.processed ?? 0)} events</span>
          <IconButton
            label={expanded ? 'Collapse telemetry' : 'Expand telemetry'}
            aria-expanded={expanded}
            aria-controls="workbench-telemetry"
            onClick={() => onExpandedChange(!expanded)}
          >
            {expanded ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </IconButton>
        </div>
      </div>
      <div
        className="observation-body"
        id="workbench-telemetry"
        role="tabpanel"
        aria-label={tab}
        hidden={!expanded}
      >
        {tab === 'Failures' && openIncident && (
          <div className="event-pages">
            <Button onClick={openIncident}>Incident report</Button>
          </div>
        )}
        {(tab === 'Timeline' || tab === 'Failures') &&
          (timelineEntries.length ? (
            <>
              {pageCount > 1 && (
                <nav className="event-pages" aria-label="Event pages">
                  <Button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
                    Newer
                  </Button>
                  <span>
                    {currentPage + 1} / {pageCount}
                  </span>
                  <Button disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)}>
                    Older
                  </Button>
                </nav>
              )}
              <table className="telemetry-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Component</th>
                    <th>Request</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleEntries.map((event, index) => (
                    <tr key={index}>
                      <td>
                        <button className="text-button mono" onClick={() => seek(event.time)}>
                          {seconds(event.time)}
                        </button>
                      </td>
                      <td className={event.stage === 'failed' ? 'error' : ''}>{event.stage}</td>
                      <td>
                        <button className="text-button" onClick={() => highlight([event.component])}>
                          {event.component}
                        </button>
                      </td>
                      <td>
                        {event.request && (
                          <button
                            className="text-button mono"
                            onClick={() => {
                              getTrace(event.request!)
                              setTab('Traces')
                            }}
                          >
                            {event.request}
                          </button>
                        )}
                      </td>
                      <td>{event.detail ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <div className="empty">
              <Activity size={22} />
              <strong>{tab === 'Failures' ? 'No recent failures' : 'Waiting for simulation events'}</strong>
              <span>
                {tab === 'Failures' && scenario.faults.length
                  ? `${scenario.faults.length} scheduled fault(s)`
                  : 'Run or step the simulation to see what happens.'}
              </span>
            </div>
          ))}
        {tab === 'Traces' && (
          <div className="trace-layout">
            <div className="trace-list">
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  if (query.trim()) getTrace(query.trim())
                }}
              >
                <input
                  aria-label="Request ID"
                  placeholder="Request ID"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <button className="text-button" type="submit">
                  Find
                </button>
              </form>
              {view?.traces
                .slice()
                .reverse()
                .slice(0, 100)
                .map((request) => (
                  <button
                    type="button"
                    key={request.id}
                    className={request.id === trace?.id ? 'active' : ''}
                    onClick={() => getTrace(request.id)}
                  >
                    <span className="mono">{request.id}</span>
                    <small>{request.outcome}</small>
                  </button>
                ))}
            </div>
            {trace ? (
              <div className="trace-detail">
                <div className="trace-heading">
                  <strong>{trace.id}</strong>{' '}
                  <span>
                    {trace.kind} · key {trace.key} · {trace.outcome}
                  </span>
                  {trace.parent && (
                    <button className="text-button" onClick={() => getTrace(trace.parent!)}>
                      Parent request
                    </button>
                  )}
                  {trace.finished !== undefined && (
                    <span>{milliseconds(trace.finished - trace.started)}</span>
                  )}
                  <Button
                    onClick={() =>
                      highlight(
                        trace.events.map((event) => event.component),
                        'trace',
                      )
                    }
                  >
                    Highlight path
                  </Button>
                  {reduceTrace &&
                    !trace.parent &&
                    trace.outcome !== 'success' &&
                    trace.outcome !== 'pending' && (
                      <Button onClick={() => reduceTrace(trace)}>Reduce this failure</Button>
                    )}
                </div>
                <ol>
                  {trace.events.map((event, index) => (
                    <li key={index}>
                      <button className="text-button mono" onClick={() => seek(event.time)}>
                        {milliseconds(event.time - trace.started)}
                      </button>
                      <strong>{event.stage}</strong>
                      <span>
                        {event.component} {event.detail}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <div className="empty">
                <ListTree size={22} />
                <strong>Select a retained request</strong>
                <span>Inspect its path, waiting time, and outcome.</span>
              </div>
            )}
          </div>
        )}
        {tab === 'Charts' &&
          (samples.length ? (
            <Suspense fallback={<div className="empty">Loading chart</div>}>
              <Charts samples={samples} light={light} />
            </Suspense>
          ) : (
            <div className="empty">
              <BarChart3 size={24} />
              <strong>No samples yet</strong>
              <span>Run the simulation to collect performance data.</span>
            </div>
          ))}
        {tab === 'Bottlenecks' &&
          (reports.length ? (
            <div className="findings">
              {reports.map((report) => (
                <article key={report.id}>
                  <div>
                    <AlertTriangle size={16} className={report.severity === 'critical' ? 'error' : 'amber'} />
                    <button className="text-button" onClick={() => highlight([report.id])}>
                      {scenario.nodes.find((node) => node.id === report.id)?.name ?? report.id}
                    </button>
                  </div>
                  <p className="mono">{report.evidence}</p>
                  <p>{report.recommendation}</p>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty">
              <AlertTriangle size={22} />
              <strong>{view?.processed ? 'No bottlenecks detected' : 'No component measurements yet'}</strong>
              <span>Queue pressure and utilization appear as the system runs.</span>
            </div>
          ))}
        {tab === 'Diagnostics' && (
          <div className="diagnostics">
            {[
              ['Arrived', view?.metrics.arrived],
              ['Succeeded', view?.metrics.succeeded],
              ['Failed', view?.metrics.failed],
              ['Pending', view?.metrics.pending],
              ['Dropped', view?.metrics.dropped],
              ['Timed out', view?.metrics.timeouts],
              ['Average latency', view?.metrics.succeeded ? milliseconds(view.metrics.averageMs) : undefined],
              ['P50 latency', view?.metrics.succeeded ? milliseconds(view.metrics.p50Ms) : undefined],
              ['P99 latency', view?.metrics.succeeded ? milliseconds(view.metrics.p99Ms) : undefined],
              ['Cache hit ratio', view && percent(view.metrics.cacheHitRatio)],
              ['Jobs accepted', view?.metrics.jobsAccepted],
              ['Jobs completed', view?.metrics.jobsCompleted],
              ['Jobs failed', view?.metrics.jobsFailed],
              ['Jobs pending', view?.metrics.jobsPending],
              ['Replica reads', view?.metrics.replicaReads],
              ['Stale reads', view?.metrics.staleReads],
              ['Replication lag', view && milliseconds(view.metrics.replicationLagMs)],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{typeof value === 'number' ? integer.format(value) : (value ?? '—')}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
})
