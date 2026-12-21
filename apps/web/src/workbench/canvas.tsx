import { useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  getSmoothStepPath,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useReactFlow,
  useNodesInitialized,
  useNodesState,
} from '@xyflow/react'
import type { Connection, Edge, EdgeChange, EdgeProps, Node, NodeChange, NodeProps } from '@xyflow/react'
import {
  Activity,
  Archive,
  ArrowRightLeft,
  Boxes,
  Clock3,
  Cloud,
  Database,
  DatabaseBackup,
  Layers2,
  PackageMinus,
  Server,
  ShieldCheck,
  Workflow,
  Zap,
} from 'lucide-react'
import type { ComponentMetrics, LinkMetrics } from '@scalelab/engine'
import type { ArchitectureNode, Scenario } from '@scalelab/schema'
import { isTerminal } from '@scalelab/schema'
import { percent } from './ui'
import { AnimatedNumber } from './animated-number'

export const componentLibrary = {
  traffic: { label: 'Traffic generator', icon: Activity, color: 'cyan' },
  balancer: { label: 'Load balancer', icon: ArrowRightLeft, color: 'violet' },
  gateway: { label: 'API gateway', icon: ShieldCheck, color: 'violet' },
  app: { label: 'Application server', icon: Server, color: 'blue' },
  database: { label: 'Database', icon: Database, color: 'amber' },
  replica: { label: 'Read replica', icon: DatabaseBackup, color: 'amber' },
  cache: { label: 'Cache', icon: Zap, color: 'green' },
  queue: { label: 'Message queue', icon: Layers2, color: 'amber' },
  worker: { label: 'Background worker', icon: Workflow, color: 'blue' },
  cdn: { label: 'CDN edge cache', icon: Cloud, color: 'green' },
  'object-store': { label: 'Object storage', icon: Archive, color: 'amber' },
  serverless: { label: 'Serverless function', icon: Boxes, color: 'blue' },
  compressor: { label: 'Payload compressor', icon: PackageMinus, color: 'violet' },
  shaper: { label: 'Traffic shaper', icon: Clock3, color: 'cyan' },
} satisfies Record<ArchitectureNode['type'], { label: string; icon: typeof Activity; color: string }>

export const componentDragType = 'application/scalelab-component'
export const componentDragPrefix = 'scalelab-component:'

type CanvasNode = Node<{ spec: ArchitectureNode; metric?: ComponentMetrics; emphasized: boolean }, 'infra'>

function ArchitectureCard({ data, selected }: NodeProps<CanvasNode>) {
  const { spec, metric, emphasized } = data
  const item = componentLibrary[spec.type]
  const Icon = item.icon
  const label = metric?.status ?? 'healthy'
  let value: string
  switch (spec.type) {
    case 'traffic':
      value = `${spec.rate} req/s`
      break
    case 'app': {
      const instances = metric?.instances ?? spec.instances
      value = `${instances} instance${instances === 1 ? '' : 's'}`
      break
    }
    case 'database':
      value = `${spec.capacity} connections`
      break
    case 'replica':
      value = `${spec.lagMs} ms replication`
      break
    case 'gateway':
      value = `${spec.rate} req/s limit`
      break
    case 'cache':
    case 'cdn':
      value = `${spec.entries} keys`
      break
    case 'queue':
      value = `${spec.backlog} job slots`
      break
    case 'worker':
      value = `${spec.capacity} work slots`
      break
    case 'balancer':
      value = spec.strategy.replaceAll('-', ' ')
      break
    case 'object-store':
      value = `${spec.bytesPerMs} bytes/ms`
      break
    case 'serverless':
      value = `${spec.coldStartMs} ms cold start`
      break
    case 'compressor':
      value = `${percent(spec.outputRatio)} of original`
      break
    case 'shaper':
      value = `${spec.rate} req/s paced`
      break
  }
  return (
    <article className={`architecture-card ${selected ? 'selected' : ''} ${emphasized ? 'emphasized' : ''}`}>
      {spec.type !== 'traffic' && <Handle type="target" position={Position.Left} />}
      <div className="node-top">
        <span className={`component-icon ${item.color}`}>
          <Icon size={16} />
        </span>
        <span title={label} className={`status-dot ${label}`} />
      </div>
      <strong>{spec.name}</strong>
      <div className="node-meta">
        <span>{value}</span>
        {Boolean(metric?.capacity) && <AnimatedNumber value={metric!.utilization} format={percent} />}
      </div>
      {!isTerminal(spec.type) && <Handle type="source" position={Position.Right} />}
    </article>
  )
}

const nodeTypes = { infra: ArchitectureCard }

type CanvasLink = Edge<{ particles: number; duration: number }, 'traffic'>
const particleBudget = 48

function TrafficLink({
  data,
  id,
  interactionWidth,
  markerEnd,
  sourcePosition,
  sourceX,
  sourceY,
  targetPosition,
  targetX,
  targetY,
}: EdgeProps<CanvasLink>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={interactionWidth} />
      {data && data.particles > 0 && (
        <g className="traffic-particles" aria-hidden="true">
          {Array.from({ length: data.particles }, (_, index) => (
            <g key={index} className="traffic-particle">
              <path d="M-8 -3.5 0 0 -8 3.5 -5.4 0Z" />
              <animateMotion
                path={path}
                rotate="auto"
                dur={`${data.duration}ms`}
                begin={`${-(index * data.duration) / data.particles}ms`}
                repeatCount="indefinite"
              />
            </g>
          ))}
        </g>
      )}
    </>
  )
}

const edgeTypes = { traffic: TrafficLink }

export interface GraphHighlight {
  ids: ReadonlySet<string>
  kind: 'context' | 'trace'
}

interface CanvasProps {
  scenario: Scenario
  metrics: ComponentMetrics[]
  selected?: string
  playing: boolean
  reducedMotion: boolean
  highlighted?: GraphHighlight
  links: LinkMetrics[]
  traffic: ReadonlyMap<string, number>
  structuralKey: number
  select: Dispatch<SetStateAction<string | undefined>>
  move: (id: string, x: number, y: number) => void
  add: (type: ArchitectureNode['type'], position: { x: number; y: number }) => void
  connect: (source: string, target: string) => void
  theme: 'dark' | 'light'
}

export function Canvas(props: CanvasProps) {
  const {
    scenario,
    metrics,
    selected,
    playing,
    reducedMotion,
    highlighted,
    links,
    traffic,
    structuralKey,
    select,
    move,
    add,
    connect,
    theme,
  } = props
  const flow = useReactFlow<CanvasNode, Edge>()
  const nodesInitialized = useNodesInitialized()
  const fittedKey = useRef<number | undefined>(undefined)
  const [minimap, setMinimap] = useState(true)
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([])
  useEffect(() => {
    const byId = new Map(metrics.map((metric) => [metric.id, metric]))
    setNodes((previous) => {
      const previousById = new Map(previous.map((node) => [node.id, node]))
      return scenario.nodes.map((spec) => {
        const existing = previousById.get(spec.id)
        return {
          id: spec.id,
          type: 'infra',
          measured: existing?.measured,
          position: existing?.dragging ? existing.position : { x: spec.x, y: spec.y },
          dragging: existing?.dragging ?? false,
          selected: spec.id === selected,
          data: { spec, metric: byId.get(spec.id), emphasized: highlighted?.ids.has(spec.id) ?? false },
        }
      })
    })
  }, [scenario.nodes, metrics, selected, highlighted, setNodes])
  useEffect(() => {
    if (!nodesInitialized || fittedKey.current === structuralKey) return
    const frame = requestAnimationFrame(() => {
      fittedKey.current = structuralKey
      void flow.fitView({ padding: 0.14, maxZoom: 1.17 })
    })
    return () => cancelAnimationFrame(frame)
  }, [flow, nodesInitialized, structuralKey])

  const edges = useMemo(() => {
    const linkMetrics = new Map(links.map((link) => [link.id, link]))
    const particles = new Map<string, number>()
    if (playing && !reducedMotion && traffic.size) {
      const busiest = [...traffic.entries()].sort(([, left], [, right]) => right - left)
      const perLink = Math.max(1, Math.floor(particleBudget / busiest.length))
      for (const [id, count] of busiest.slice(0, particleBudget)) {
        particles.set(id, Math.min(perLink, count >= 4 ? 2 : 1))
      }
    }
    return scenario.edges.map((edge): CanvasLink => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'traffic',
      selected: selected === edge.id,
      markerEnd:
        playing && traffic.has(edge.id)
          ? { type: MarkerType.ArrowClosed, color: 'var(--accent)' }
          : undefined,
      data: {
        particles: particles.get(edge.id) ?? 0,
        // The display speed is illustrative. Inspect a request trace for measured link timing.
        duration: Math.min(1800, 740 + Math.round((linkMetrics.get(edge.id)?.latencyMs ?? 0) / 20) * 40),
      },
      className: [
        linkMetrics.get(edge.id)?.partitioned ? 'partition-link' : '',
        playing && traffic.has(edge.id) ? 'active-link' : '',
        highlighted?.ids.has(edge.id) ||
        (highlighted?.kind === 'context' &&
          (highlighted.ids.has(edge.source) || highlighted.ids.has(edge.target)))
          ? 'highlight-link'
          : '',
      ].join(' '),
    }))
  }, [highlighted, links, playing, reducedMotion, scenario.edges, selected, traffic])
  const onConnect = (connection: Connection) => connect(connection.source, connection.target)
  const changeSelection = (id: string, selected: boolean) => {
    select((current) => (selected ? id : current === id ? undefined : current))
  }
  const changeNodes = (changes: NodeChange<CanvasNode>[]) => {
    onNodesChange(changes)
    for (const change of changes) {
      if (change.type === 'select') changeSelection(change.id, change.selected)
      if (change.type === 'position' && change.position && !change.dragging) {
        move(change.id, change.position.x, change.position.y)
      }
    }
  }
  const changeEdges = (changes: EdgeChange<Edge>[]) => {
    for (const change of changes) {
      if (change.type === 'select') changeSelection(change.id, change.selected)
    }
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      colorMode={theme}
      minZoom={0.2}
      maxZoom={2.4}
      onNodesChange={changeNodes}
      onEdgesChange={changeEdges}
      onConnect={onConnect}
      onNodeClick={(_, node) => select(node.id)}
      onEdgeClick={(_, edge) => select(edge.id)}
      onPaneClick={() => select(undefined)}
      panActivationKeyCode={null}
      multiSelectionKeyCode={null}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        event.preventDefault()
        const text = event.dataTransfer.getData('text/plain')
        const type =
          event.dataTransfer.getData(componentDragType) ||
          (text.startsWith(componentDragPrefix) ? text.slice(componentDragPrefix.length) : '')
        if (Object.hasOwn(componentLibrary, type)) {
          add(
            type as ArchitectureNode['type'],
            flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          )
        }
      }}
      deleteKeyCode={null}
    >
      <Background gap={21} size={1} variant={BackgroundVariant.Dots} />
      <Controls position="bottom-left" showInteractive={false} />
      <button
        className="minimap-toggle"
        aria-label={minimap ? 'Hide minimap' : 'Show minimap'}
        onClick={() => setMinimap((value) => !value)}
      >
        {minimap ? 'Hide map' : 'Show map'}
      </button>
      {minimap && (
        <MiniMap
          pannable
          zoomable
          position="bottom-right"
          nodeColor={(node) => {
            const color = componentLibrary[(node as CanvasNode).data.spec.type].color
            return (
              { cyan: '#319eaa', violet: '#8062be', blue: '#4c76b7', amber: '#a98045', green: '#459075' }[
                color
              ] ?? '#617893'
            )
          }}
        />
      )}
    </ReactFlow>
  )
}
