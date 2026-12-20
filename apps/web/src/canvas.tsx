import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useReactFlow,
  useNodesInitialized,
  useNodesState,
} from '@xyflow/react'
import type { Connection, Edge, EdgeChange, Node, NodeChange, NodeProps } from '@xyflow/react'
import {
  Activity,
  ArrowRightLeft,
  Database,
  DatabaseBackup,
  Layers2,
  Server,
  ShieldCheck,
  Workflow,
  Zap,
} from 'lucide-react'
import type { ComponentMetrics, LinkMetrics } from '@scalelab/engine'
import type { ArchitectureNode, Link, Scenario } from '@scalelab/schema'
import { percent } from './ui'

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
} satisfies Record<ArchitectureNode['type'], { label: string; icon: typeof Activity; color: string }>

type CanvasNode = Node<{ spec: ArchitectureNode; metric?: ComponentMetrics; emphasized: boolean }, 'infra'>

function ArchitectureCard({ data, selected }: NodeProps<CanvasNode>) {
  const { spec, metric, emphasized } = data
  const item = componentLibrary[spec.type]
  const Icon = item.icon
  const label = metric?.status ?? 'healthy'
  const value =
    spec.type === 'traffic'
      ? `${spec.rate} req/s`
      : spec.type === 'app'
        ? `${metric?.instances ?? spec.instances} instance${(metric?.instances ?? spec.instances) === 1 ? '' : 's'}`
        : spec.type === 'database'
          ? `${spec.capacity} connections`
          : spec.type === 'replica'
            ? `${spec.lagMs} ms replication`
            : spec.type === 'gateway'
              ? `${spec.rate} req/s limit`
              : spec.type === 'cache'
                ? `${spec.entries} keys`
                : spec.type === 'queue'
                  ? `${spec.backlog} job slots`
                  : spec.type === 'worker'
                    ? `${spec.capacity} work slots`
                    : spec.strategy.replaceAll('-', ' ')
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
        {Boolean(metric?.capacity) && <span>{percent(metric!.utilization)}</span>}
      </div>
      {spec.type !== 'database' && spec.type !== 'replica' && spec.type !== 'worker' && (
        <Handle type="source" position={Position.Right} />
      )}
    </article>
  )
}

const nodeTypes = { infra: ArchitectureCard }

interface CanvasProps {
  scenario: Scenario
  metrics: ComponentMetrics[]
  selected?: string
  playing: boolean
  highlighted: string[]
  links: LinkMetrics[]
  traffic: string[]
  structuralKey: number
  select: Dispatch<SetStateAction<string | undefined>>
  move: (id: string, x: number, y: number) => void
  add: (type: ArchitectureNode['type'], position: { x: number; y: number }) => void
  connect: (source: string, target: string) => void
  remove: (ids: string[]) => void
  theme: 'dark' | 'light'
}

export function Canvas(props: CanvasProps) {
  const {
    scenario,
    metrics,
    selected,
    playing,
    highlighted,
    links,
    traffic,
    structuralKey,
    select,
    move,
    add,
    connect,
    remove,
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
          data: { spec, metric: byId.get(spec.id), emphasized: highlighted.includes(spec.id) },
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

  const makeEdge = useCallback(
    (edge: Link): Edge => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      selected: selected === edge.id,
      animated: playing && traffic.includes(edge.id),
      className: [
        links.find((link) => link.id === edge.id)?.partitioned ? 'partition-link' : '',
        highlighted.some((id) => id === edge.source || id === edge.target || id === edge.id)
          ? 'highlight-link'
          : '',
      ].join(' '),
    }),
    [highlighted, links, playing, selected, traffic],
  )
  const edges = useMemo(() => scenario.edges.map(makeEdge), [scenario.edges, makeEdge])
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
      onDelete={({ nodes, edges }) => remove([...nodes, ...edges].map((item) => item.id))}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        event.preventDefault()
        const type = event.dataTransfer.getData('application/scalelab-component')
        if (Object.hasOwn(componentLibrary, type)) {
          add(
            type as ArchitectureNode['type'],
            flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          )
        }
      }}
      defaultEdgeOptions={{ type: 'smoothstep' }}
      deleteKeyCode={['Delete', 'Backspace']}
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
