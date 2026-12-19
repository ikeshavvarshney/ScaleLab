import { describe, expect, it } from 'vitest'
import { importScenario, limits, parseScenario } from '@scalelab/schema'
import { example } from '../scenarios/catalog'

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
