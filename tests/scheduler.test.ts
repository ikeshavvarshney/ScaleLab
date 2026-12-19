import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { Scheduler, randomUnit } from '@scalelab/engine'

describe('scheduler', () => {
  it('matches a reference scheduler using a sorted array', () => {
    fc.assert(fc.property(
      fc.array(fc.tuple(fc.integer({ min: 0, max: 32 }), fc.integer({ min: 0, max: 3 }))),
      entries => {
        const heap = new Scheduler<number>()
        const reference = entries.map(([time, priority], order) => {
          heap.schedule(time, priority, order)
          return { time, priority, order, payload: order }
        }).sort((a, b) => a.time - b.time || a.priority - b.priority || a.order - b.order)
        for (const event of reference) {
          expect(heap.peek()).toEqual(event)
          expect(heap.pop()).toEqual(event)
        }
        expect(heap.size).toBe(0)
        expect(heap.pop()).toBeUndefined()
      },
    ))
  })

  it('returns reproducible coordinates in the half-open unit interval', () => {
    fc.assert(fc.property(fc.integer(), fc.integer(), (seed, request) => {
      const sample = randomUnit(seed, request, 1)
      expect(sample).toBeGreaterThanOrEqual(0)
      expect(sample).toBeLessThan(1)
      expect(sample).toBe(randomUnit(seed, request, 1))
    }))
  })
})
