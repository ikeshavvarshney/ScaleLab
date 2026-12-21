import { describe, expect, it } from 'vitest'
import {
  comparisonByteLimit,
  failureReproductionByteLimit,
  importComparison,
  importFailureReproduction,
  importScenario,
  limits,
  parseScenario,
} from '@scalelab/schema'
import { example } from '@scalelab/scenarios'

describe('scenario validation', () => {
  it.each([
    ['empty', (value: ReturnType<typeof example>) => ({ ...value, nodes: [] }), /nodes/],
    [
      'unknown type',
      (value: ReturnType<typeof example>) => ({ ...value, nodes: [{ ...value.nodes[0], type: 'fake' }] }),
      /nodes.0.type/,
    ],
    [
      'disconnected',
      (value: ReturnType<typeof example>) => ({ ...value, edges: value.edges.slice(1) }),
      /disconnected/,
    ],
    [
      'invalid target',
      (value: ReturnType<typeof example>) => ({
        ...value,
        edges: [{ ...value.edges[0], target: 'unknown' }],
      }),
      /endpoints/,
    ],
    [
      'duplicate nodes',
      (value: ReturnType<typeof example>) => ({ ...value, nodes: [...value.nodes, value.nodes[0]] }),
      /unique/,
    ],
    [
      'duplicate edges',
      (value: ReturnType<typeof example>) => ({ ...value, edges: [...value.edges, value.edges[0]] }),
      /unique/,
    ],
    [
      'cycle',
      (value: ReturnType<typeof example>) => ({
        ...value,
        edges: [
          { ...value.edges[0], target: 'gateway' },
          ...value.edges.slice(1, 3),
          { ...value.edges[3], target: 'gateway' },
          value.edges[4],
        ],
      }),
      /cycle/,
    ],
    [
      'extreme traffic',
      (value: ReturnType<typeof example>) => ({ ...value, nodes: [{ ...value.nodes[0], rate: 100_000 }] }),
      /rate/,
    ],
    [
      'negative capacity',
      (value: ReturnType<typeof example>) => ({ ...value, nodes: [{ ...value.nodes[2], capacity: -5 }] }),
      /capacity/,
    ],
    [
      'zero capacity',
      (value: ReturnType<typeof example>) => ({ ...value, nodes: [{ ...value.nodes[2], capacity: 0 }] }),
      /capacity/,
    ],
    [
      'fault after cutoff',
      (value: ReturnType<typeof example>) => ({
        ...value,
        faults: [{ atMs: 20_000, kind: 'down', target: 'checkout-a' }],
      }),
      /after/,
    ],
    [
      'fault without target',
      (value: ReturnType<typeof example>) => ({
        ...value,
        faults: [{ atMs: 100, kind: 'loss', target: 'checkout-a', value: 1 }],
      }),
      /supports/,
    ],
  ])('rejects %s', (_name, mutate, pattern) => {
    expect(() => parseScenario(mutate(example()))).toThrow(pattern)
  })

  it('rejects malformed or oversized documents and round-trips valid input', () => {
    expect(() => importScenario('{oops')).toThrow(/valid JSON/)
    expect(() => importScenario(' '.repeat(limits.bytes + 1))).toThrow(/exceeds/)
    expect(() => importScenario('💡'.repeat(limits.bytes / 3))).toThrow(/exceeds/)
    expect(importScenario(JSON.stringify(example()))).toEqual(example())
  })
})

it('validates the failure evidence version, request identifier and JSON limits', () => {
  const artifact = {
    kind: 'scalelab-failure',
    version: 1,
    scenario: example(),
    expected: {
      requestId: 'traffic:1',
      outcome: 'offline',
      target: 'checkout-a',
      path: ['link-traffic-gateway'],
      finishedMs: 42,
    },
  }
  expect(importFailureReproduction(`\uFEFF${JSON.stringify(artifact)}`)).toEqual(artifact)
  expect(() => importFailureReproduction(JSON.stringify({ ...artifact, version: 2 }))).toThrow(/version/)
  expect(() =>
    importFailureReproduction(
      JSON.stringify({ ...artifact, expected: { ...artifact.expected, requestId: 't:0' } }),
    ),
  ).toThrow(/requestId/)
  expect(() => importFailureReproduction(' '.repeat(failureReproductionByteLimit + 1))).toThrow(/exceeds/)
})

describe('comparison experiment import', () => {
  const baseline = example()
  const metrics = { state: 'finished', failed: 0, throughput: 30, p95Ms: 20 }
  const artifact = {
    kind: 'scalelab-comparison',
    version: 1,
    baseline,
    candidate: baseline,
    seeds: [baseline.seed],
    faultTargets: [],
    results: [{ seed: baseline.seed, baseline: metrics, variant: metrics }],
  }

  it('accepts BOM-prefixed exports and bounds malformed or oversized input', () => {
    expect(importComparison(`\uFEFF${JSON.stringify(artifact)}`)).toEqual(artifact)
    expect(() => importComparison('{broken')).toThrow(/not valid JSON/)
    expect(() => importComparison(' '.repeat(comparisonByteLimit + 1))).toThrow(/exceeds/)
    expect(() => importComparison('💡'.repeat(Math.ceil(comparisonByteLimit / 3)))).toThrow(/exceeds/)
  })

  it('rejects unsupported versions, duplicate seeds, and out-of-order results', () => {
    expect(() => importComparison(JSON.stringify({ ...artifact, version: 2 }))).toThrow(/version/)
    expect(() =>
      importComparison(JSON.stringify({ ...artifact, seeds: [baseline.seed, baseline.seed] })),
    ).toThrow(/Seeds must be distinct/)
    const results = [{ ...artifact.results[0], seed: baseline.seed + 1 }]
    expect(() => importComparison(JSON.stringify({ ...artifact, results }))).toThrow(
      /follow the experiment seed list/,
    )
  })
})
