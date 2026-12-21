export class LatencyHistogram {
  private readonly buckets: Uint32Array
  private total = 0
  private revision = -1
  private percentiles = [0, 0, 0]

  constructor(maximumMs: number) {
    this.buckets = new Uint32Array(maximumMs + 1)
  }

  record(durationMs: number) {
    this.buckets[durationMs]++
    this.total += durationMs
  }

  metrics(samples: number) {
    if (this.revision !== samples) {
      this.revision = samples
      const ranks = [0.5, 0.95, 0.99].map((percent) => Math.ceil(percent * samples))
      this.percentiles = [0, 0, 0]
      let cumulative = 0
      let rank = 0
      for (let ms = 0; rank < ranks.length && ms < this.buckets.length; ms++) {
        cumulative += this.buckets[ms]
        while (rank < ranks.length && cumulative >= ranks[rank]) this.percentiles[rank++] = ms
      }
    }
    return {
      averageMs: samples ? this.total / samples : 0,
      p50Ms: this.percentiles[0],
      p95Ms: this.percentiles[1],
      p99Ms: this.percentiles[2],
    }
  }
}
