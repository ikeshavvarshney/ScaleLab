import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { Ring } from '../packages/engine/src/ring'
import { Scheduler, precedes, randomUnit, stableId } from '../packages/engine/src/scheduler'

describe('scheduler', () => {
  it('matches a reference scheduler using a sorted array', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 32 }), fc.integer({ min: 0, max: 3 }))),
        (entries) => {
          const heap = new Scheduler<number>()
          const reference = entries
            .map(([time, priority], order) => {
              heap.schedule(time, priority, order)
              return { time, priority, order, payload: order }
            })
            .sort((a, b) => a.time - b.time || a.priority - b.priority || a.order - b.order)
          for (const event of reference) {
            expect(heap.peek()).toEqual(event)
            expect(heap.pop()).toEqual(event)
          }
          expect(heap.size).toBe(0)
          expect(heap.pop()).toBeUndefined()
        },
      ),
    )
  })

  it('returns reproducible coordinates in the half-open unit interval', () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer(), (seed, request) => {
        const sample = randomUnit(seed, request, 1)
        expect(sample).toBeGreaterThanOrEqual(0)
        expect(sample).toBeLessThan(1)
        expect(sample).toBe(randomUnit(seed, request, 1))
      }),
    )
  })

  it('preserves known coordinate draws and stable text hashes', () => {
    expect(stableId('')).toBe(0x811c9dc5)
    expect(stableId('hello')).toBe(0x4f9f2cab)
    expect(randomUnit(0xffff_ffff)).toBe(1 - 2 ** -32)
    expect(randomUnit(0x80000000, 0x7ffffff0, 27) * 2 ** 32).toBe(1911808624)
    expect(randomUnit(19, 255, 17, 431) * 2 ** 32).toBe(3012707062)
    expect(new Set([randomUnit(15, 1, 5), randomUnit(15, 5, 1), randomUnit(16, 1, 5)]).size).toBe(3)
  })

  it('compares simultaneous events using a strict order', () => {
    const event = { time: 10, priority: 2, order: 5, payload: '' }
    expect(precedes(event, event)).toBe(false)
    expect(precedes(event, { ...event, order: 6 })).toBe(true)
  })
})

describe('bounded history', () => {
  it('matches the tail of an append-only reference after each overwrite', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 12 }), fc.array(fc.integer()), (size, values) => {
        const ring = new Ring<number>(size)
        expect(ring.last(15)).toEqual([])
        values.forEach((value, i) => {
          ring.push(value)
          for (let count = 0; count <= size + 1; count++) {
            const length = Math.min(count, size, i + 1)
            expect(ring.last(count)).toEqual(values.slice(i + 1 - length, i + 1))
          }
        })
      }),
    )
  })
})
