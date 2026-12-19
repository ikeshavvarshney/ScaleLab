export class Ring<T> {
  private entries: T[] = []
  private offset = 0

  constructor(private readonly capacity: number) {}

  push(entry: T) {
    if (this.entries.length < this.capacity) {
      this.entries.push(entry)
      return
    }
    this.entries[this.offset] = entry
    this.offset = (this.offset + 1) % this.capacity
  }

  last(count: number): T[] {
    const size = this.entries.length
    const length = Math.min(count, size)
    return Array.from({ length }, (_, i) =>
      this.entries[(this.offset + size - length + i) % size])
  }
}
