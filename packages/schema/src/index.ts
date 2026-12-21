import { z } from 'zod'

export const limits = {
  bytes: 512_000,
  nodes: 60,
  edges: 180,
  faults: 120,
  events: 500_000,
  durationMs: 300_000,
  rate: 10_000,
  history: 2_000,
  traces: 1_000,
  requests: 100_000,
} as const

const integer = (min: number, max: number) => z.number().int().min(min).max(max)
const probability = z.number().min(0).max(1)
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/)
const base = z.object({
  id: identifier,
  name: z.string().trim().min(1).max(64),
  x: z.number().min(-50_000).max(50_000),
  y: z.number().min(-50_000).max(50_000),
})
const service = {
  capacity: integer(1, 256),
  queue: integer(0, 5_000),
}
const autoscaling = z
  .object({
    minimum: integer(1, 32),
    maximum: integer(1, 32),
    target: z.number().min(0.1).max(1),
    periodMs: integer(25, 60_000),
    cooldownMs: integer(0, 60_000),
  })
  .strict()
export const nodeSchema = z.discriminatedUnion('type', [
  base
    .extend({
      type: z.literal('traffic'),
      rate: integer(1, limits.rate),
      pattern: z.enum(['constant', 'burst', 'ramp']),
      readRatio: probability,
      timeoutMs: integer(1, 60_000),
      keySpace: integer(1, 10_000),
      payloadBytes: integer(1, 1_000_000).optional(),
    })
    .strict(),
  base
    .extend({
      type: z.literal('balancer'),
      strategy: z.enum(['round-robin', 'least-connections', 'random']),
      healthAware: z.boolean(),
    })
    .strict(),
  base
    .extend({ type: z.literal('gateway'), rate: integer(1, limits.rate), burst: integer(1, limits.rate) })
    .strict(),
  base
    .extend({
      type: z.literal('app'),
      ...service,
      serviceMs: integer(1, 60_000),
      instances: integer(1, 32),
      autoscaling: autoscaling.optional(),
    })
    .strict(),
  base
    .extend({
      type: z.literal('database'),
      ...service,
      readMs: integer(1, 60_000),
      writeMs: integer(1, 60_000),
      maxRps: integer(0, limits.rate),
    })
    .strict(),
  base
    .extend({
      type: z.literal('replica'),
      ...service,
      primary: identifier,
      readMs: integer(1, 60_000),
      lagMs: integer(0, 60_000),
    })
    .strict(),
  base
    .extend({
      type: z.literal('cache'),
      entries: integer(1, 10_000),
      ttlMs: integer(1, limits.durationMs),
      lookupMs: integer(1, 60_000),
    })
    .strict(),
  base
    .extend({
      type: z.literal('queue'),
      backlog: integer(1, 5_000),
      retries: integer(0, 8),
      retryMs: integer(1, 60_000),
    })
    .strict(),
  base
    .extend({ type: z.literal('worker'), capacity: integer(1, 256), serviceMs: integer(1, 60_000) })
    .strict(),
  base
    .extend({
      type: z.literal('cdn'),
      entries: integer(1, 10_000),
      ttlMs: integer(1, limits.durationMs),
      lookupMs: integer(1, 60_000),
      maxObjectBytes: integer(1, 1_000_000),
    })
    .strict(),
  base
    .extend({
      type: z.literal('object-store'),
      ...service,
      readMs: integer(1, 60_000),
      writeMs: integer(1, 60_000),
      bytesPerMs: integer(1, 1_000_000),
    })
    .strict(),
  base
    .extend({
      type: z.literal('serverless'),
      ...service,
      serviceMs: integer(1, 60_000),
      coldStartMs: integer(0, 60_000),
      idleMs: integer(1, limits.durationMs),
    })
    .strict(),
  base
    .extend({
      type: z.literal('compressor'),
      ...service,
      serviceMs: integer(1, 60_000),
      outputRatio: z.number().min(0.01).max(1),
    })
    .strict(),
  base
    .extend({
      type: z.literal('shaper'),
      queue: service.queue,
      rate: integer(1, 1000),
    })
    .strict(),
])
export type ArchitectureNode = z.infer<typeof nodeSchema>

export function isTerminal(type: ArchitectureNode['type']) {
  return type === 'database' || type === 'replica' || type === 'worker' || type === 'object-store'
}

export const edgeSchema = z
  .object({
    id: identifier,
    source: identifier,
    target: identifier,
    latencyMs: integer(0, 60_000),
    jitterMs: integer(0, 60_000),
    loss: probability,
    bandwidthKbps: integer(0, 10_000_000).optional(),
  })
  .strict()
export type Link = z.infer<typeof edgeSchema>

const faultBase = z.object({ atMs: integer(0, limits.durationMs), target: identifier })
const faultSchema = z.discriminatedUnion('kind', [
  faultBase.extend({ kind: z.enum(['down', 'up', 'partition', 'restore']) }).strict(),
  faultBase.extend({ kind: z.literal('latency'), value: integer(0, 60_000) }).strict(),
  faultBase.extend({ kind: z.literal('loss'), value: probability }).strict(),
  faultBase.extend({ kind: z.literal('scale'), value: integer(1, 32) }).strict(),
  faultBase.extend({ kind: z.literal('traffic'), value: integer(1, limits.rate) }).strict(),
])
export type Fault = z.infer<typeof faultSchema>

export function supportsFaultTarget(
  kind: Fault['kind'],
  nodeType: ArchitectureNode['type'] | undefined,
  link: boolean,
) {
  if (kind === 'scale') return nodeType === 'app'
  if (kind === 'traffic') return nodeType === 'traffic'
  if (kind === 'up' || kind === 'down') return nodeType !== undefined && nodeType !== 'traffic'
  return link
}

export const invariantSchema = z
  .object({
    metric: z.enum(['succeeded', 'failed', 'pending', 'timeouts', 'p95Ms', 'errorRate']),
    operator: z.enum(['>=', '<=', '==']),
    value: z.number().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .strict()

export const scenarioSchema = z
  .object({
    version: z.literal(1),
    name: z.string().trim().min(1).max(96),
    description: z.string().max(1_000).optional(),
    experiments: z.array(z.string().max(240)).max(12).optional(),
    seed: integer(0, 0xffff_ffff),
    durationMs: integer(1, limits.durationMs),
    eventBudget: integer(1, limits.events),
    nodes: z.array(nodeSchema).min(2).max(limits.nodes),
    edges: z.array(edgeSchema).min(1).max(limits.edges),
    faults: z.array(faultSchema).max(limits.faults),
    invariants: z.array(invariantSchema).max(30).optional(),
  })
  .strict()
  .superRefine((scenario, context) => {
    const issue = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message })
    const nodes = new Map(scenario.nodes.map((node) => [node.id, node]))
    const edges = new Map(scenario.edges.map((edge) => [edge.id, edge]))
    if (nodes.size !== scenario.nodes.length) issue(['nodes'], 'Component IDs must be unique')
    if (edges.size !== scenario.edges.length) issue(['edges'], 'Link IDs must be unique')
    if (scenario.edges.some((edge) => nodes.has(edge.id)))
      issue(['edges'], 'Link and component IDs must be distinct')
    const connections = new Map<string, string[]>()
    const traffic = scenario.nodes.filter((node) => node.type === 'traffic')
    if (!traffic.length) issue(['nodes'], 'Add a traffic generator')

    scenario.edges.forEach((edge, index) => {
      const source = nodes.get(edge.source)
      const target = nodes.get(edge.target)
      if (!source || !target) return issue(['edges', index], 'Link endpoints must exist')
      if (isTerminal(source.type) || target.type === 'traffic') {
        issue(['edges', index], 'Storage and workers terminate paths and traffic generators start them')
      }
      if ((source.type === 'queue') !== (target.type === 'worker')) {
        issue(
          ['edges', index],
          'Message queues connect directly to a background worker, and only queues feed workers',
        )
      }
      const targets = connections.get(edge.source) ?? []
      if (targets.includes(edge.target))
        issue(['edges', index], 'A connection already exists between these components')
      targets.push(edge.target)
      connections.set(edge.source, targets)
    })

    const active = new Set<string>()
    const visited = new Set<string>()
    function visit(id: string) {
      if (active.has(id)) return issue(['edges'], 'Architecture contains a cycle')
      if (visited.has(id)) return
      active.add(id)
      connections.get(id)?.forEach(visit)
      active.delete(id)
      visited.add(id)
    }

    traffic.forEach((node) => visit(node.id))
    for (const node of scenario.nodes) {
      if (!visited.has(node.id)) issue(['nodes'], `${node.name} is disconnected from traffic`)
      const outgoing = connections.get(node.id)?.length ?? 0
      if (
        ['traffic', 'balancer', 'cache', 'gateway', 'queue', 'cdn', 'compressor', 'shaper'].includes(
          node.type,
        ) &&
        outgoing === 0
      ) {
        issue(['edges'], `${node.name} needs a downstream connection`)
      }
      if (outgoing > 1 && !['balancer'].includes(node.type)) {
        issue(
          ['edges'],
          `${node.name} can have only one downstream connection. Add a load balancer to branch`,
        )
      }
      if (
        node.type === 'app' &&
        node.autoscaling &&
        (node.autoscaling.minimum > node.instances || node.autoscaling.maximum < node.instances)
      ) {
        issue(
          ['nodes', scenario.nodes.indexOf(node), 'autoscaling'],
          'Initial instances must lie within the autoscaling bounds',
        )
      }
      if (node.type === 'replica' && nodes.get(node.primary)?.type !== 'database') {
        issue(
          ['nodes', scenario.nodes.indexOf(node), 'primary'],
          'A replica needs an existing primary database',
        )
      }
    }
    scenario.faults.forEach((fault, index) => {
      const valid = supportsFaultTarget(fault.kind, nodes.get(fault.target)?.type, edges.has(fault.target))
      if (!valid) issue(['faults', index, 'target'], 'Select a target that supports this fault')
      if (fault.atMs > scenario.durationMs)
        issue(['faults', index, 'atMs'], 'Fault lies after the simulation ends')
    })
  })
export type Scenario = z.infer<typeof scenarioSchema>

export function parseScenario(input: unknown): Scenario {
  const parsed = scenarioSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'scenario'}: ${issue.message}`)
        .join('\n'),
    )
  }
  return parsed.data
}

function readJson(json: string, byteLimit: number, label: string): unknown {
  if (json.length > byteLimit || new TextEncoder().encode(json).byteLength > byteLimit) {
    throw new Error(`${label} exceeds ${byteLimit} bytes`)
  }
  try {
    return JSON.parse(json.startsWith('\uFEFF') ? json.slice(1) : json)
  } catch {
    throw new Error(`${label} is not valid JSON`)
  }
}

export function importScenario(json: string): Scenario {
  return parseScenario(readJson(json, limits.bytes, 'Scenario'))
}

const faultTargetMappingSchema = z.object({ from: identifier, to: identifier }).strict()
export type FaultTargetMapping = z.infer<typeof faultTargetMappingSchema>

const comparisonSeed = integer(0, 0xffff_ffff)
const comparisonMetrics = z
  .object({
    state: z.enum(['running', 'finished', 'budget']),
    failed: integer(0, limits.requests),
    throughput: z.number().nonnegative(),
    p95Ms: integer(0, 60_000).nullable(),
  })
  .strict()

const comparisonInputs = z
  .object({
    kind: z.literal('scalelab-comparison'),
    version: z.literal(1),
    baseline: scenarioSchema,
    candidate: scenarioSchema,
    seeds: z.array(comparisonSeed).min(1).max(5),
    faultTargets: z.array(faultTargetMappingSchema).max(limits.faults),
  })
  .strict()

function validComparisonSeeds({ baseline, seeds }: { baseline: Scenario; seeds: number[] }) {
  return seeds[0] === baseline.seed && new Set(seeds).size === seeds.length
}

export const comparisonPlanSchema = comparisonInputs.refine(validComparisonSeeds, {
  path: ['seeds'],
  message: 'Seeds must be distinct and start with the baseline seed',
})
export type ComparisonPlan = z.infer<typeof comparisonPlanSchema>

export const comparisonExperimentSchema = comparisonInputs
  .extend({
    results: z
      .array(
        z.object({ seed: comparisonSeed, baseline: comparisonMetrics, variant: comparisonMetrics }).strict(),
      )
      .min(1)
      .max(5),
  })
  .refine(validComparisonSeeds, {
    path: ['seeds'],
    message: 'Seeds must be distinct and start with the baseline seed',
  })
  .refine(
    ({ seeds, results }) =>
      results.length === seeds.length && results.every((row, index) => row.seed === seeds[index]),
    {
      path: ['results'],
      message: 'Results must follow the experiment seed list',
    },
  )
export type ComparisonExperiment = z.infer<typeof comparisonExperimentSchema>
export const comparisonByteLimit = 3 * limits.bytes

export function importComparison(json: string): ComparisonExperiment {
  return comparisonExperimentSchema.parse(readJson(json, comparisonByteLimit, 'Comparison'))
}

export const failureOutcome = z.enum([
  'timeout',
  'offline',
  'unroutable',
  'partition',
  'packet-loss',
  'queue-full',
  'rate-limit',
  'read-only',
])
export type Failure = z.infer<typeof failureOutcome>

export const failureReproductionSchema = z
  .object({
    kind: z.literal('scalelab-failure'),
    version: z.literal(1),
    scenario: scenarioSchema,
    expected: z
      .object({
        requestId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}:[1-9]\d{0,5}$/),
        outcome: failureOutcome,
        target: identifier,
        path: z.array(identifier).max(limits.edges),
        finishedMs: integer(0, limits.durationMs),
      })
      .strict(),
  })
  .strict()
export type FailureReproduction = z.infer<typeof failureReproductionSchema>
export const failureReproductionByteLimit = 2 * limits.bytes

export function importFailureReproduction(json: string): FailureReproduction {
  return failureReproductionSchema.parse(readJson(json, failureReproductionByteLimit, 'Failure reproduction'))
}
