export interface Scheduled<T> {
  time: number
  priority: number
  order: number
  payload: T
}

export function precedes<T>(a: Scheduled<T>, b: Scheduled<T>): boolean {
  return a.time < b.time || (a.time === b.time &&
    (a.priority < b.priority || (a.priority === b.priority && a.order < b.order)))
}

export class Scheduler<T> {
  private heap: Scheduled<T>[] = []
  private order = 0

  get size() { return this.heap.length }
  peek() { return this.heap[0] }

  schedule(time: number, priority: number, payload: T) {
    const event = { time, priority, payload, order: this.order++ }
    let index = this.heap.length
    this.heap.push(event)
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!precedes(event, this.heap[parent])) break
      this.heap[index] = this.heap[parent]
      index = parent
    }
    this.heap[index] = event
  }

  pop(): Scheduled<T> | undefined {
    const root = this.heap[0]
    const last = this.heap.pop()
    if (!last || !this.heap.length) return root
    let index = 0
    for (;;) {
      const left = index * 2 + 1
      const right = left + 1
      if (left >= this.heap.length) break
      const child = right < this.heap.length && precedes(this.heap[right], this.heap[left])
        ? right : left
      if (!precedes(this.heap[child], last)) break
      this.heap[index] = this.heap[child]
      index = child
    }
    this.heap[index] = last
    return root
  }
}

export function randomUnit(seed: number, ...coordinates: number[]): number {
  let result = seed >>> 0
  for (const coordinate of coordinates) {
    result = Math.imul(result ^ coordinate, 0x9e3779b1)
    result ^= result >>> 16
    result = Math.imul(result, 0x85ebca6b)
    result ^= result >>> 13
  }
  return (result >>> 0) / 0x1_0000_0000
}

export function stableId(id: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193)
  return hash >>> 0
}
