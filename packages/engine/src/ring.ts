export class Ring<T> {
  private entries: T[] = []
  private next = 0

  constructor(private readonly capacity: number) {}

  push(entry: T) {
    this.entries[this.next] = entry
    this.next = (this.next + 1) % this.capacity
  }

  last(count: number): T[] {
    const length = Math.min(count, this.entries.length)
    return Array.from(
      { length },
      (_, i) => this.entries[(this.next + this.capacity - length + i) % this.capacity],
    )
  }
}
