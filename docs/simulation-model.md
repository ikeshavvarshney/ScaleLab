# Simulation model

Time is integer milliseconds. Every request has a generator ID and a sequence number. Its end-to-end path is directed. The engine counts client requests separately from background jobs.

## Workload

A generator accumulates `round(rate) × tick span` units in 10 ms buckets. Each 1,000 units creates a request at the start of that bucket. Fractional carry survives between buckets. Constant traffic uses the configured rate. Burst traffic uses four times the rate from 30% inclusive to 55% exclusive of the run. Ramp traffic grows linearly from 0.25 to 1.75 times the configured rate. Read/write and key selection use seeded samples. A request carries a configurable payload, defaulting to 1,024 bytes.

## Links and routing

Link propagation uses the configured latency plus an integer uniform jitter centered at zero, clamped at zero. Loss is drawn before admission to the link. When bandwidth is set, a directed link serializes payloads FIFO. Serialization uses `ceil(payloadBytes × 8 / bandwidthKbps)` milliseconds and reserves the sender for that interval. Propagation can overlap transmission of subsequent messages. Timeout releases a request without retracting bandwidth reservations already admitted. Partitions fail current transfers and reset the transmission schedule. Latency and loss changes affect new transfers. The model covers the forward path only.

The load balancer supports round robin, least connections, and seeded random. Health-aware routing removes failed destinations and partitioned links. Least connections counts destination processing, queued work, and transfers in flight on that candidate link. Ties use outgoing edge order. Balancers route writes away from read replicas. The gateway implements a token bucket with an initially full burst capacity. Each request spends one token and tokens refill by virtual elapsed time.

## Service and data

Application and database queues are FIFO, with distinct concurrency and queue limits. Database processing uses the configured operation latency. A nonzero database start-rate limit enforces a minimum gap of `ceil(1000 / maxRps)` ms between starts. At high configured rates this millisecond gap caps realized starts at 1,000 per second.

Application capacity is slots per instance multiplied by current instances. Each autoscale check uses time-averaged utilization over its previous sampling interval. At or above target it adds one instance, below half target it removes one, and it applies the configured bounds and cooldown. Downscaling lets running requests finish and blocks new starts until there is capacity. Faults can also set the instance count explicitly.

Cache reads check TTL at lookup completion. Hits refresh LRU order without extending lifespan. Successful downstream reads populate on a miss and capacity evicts the least recently used key. Successful synchronous writes invalidate the key in all caches and invalidate outstanding fills from earlier misses. A stale replica read also skips fills. A cache crash clears its entries. The model tracks keys and versions instead of application values.

Primary writes increment a per-key version and schedule asynchronous propagation. Replicas keep versions monotonic. A replica read is stale when its version is behind its primary at read completion. An outage invalidates pre-outage deliveries and retains the latest outstanding update per key. Recovery schedules those updates after the full configured delay. Published lag is the greatest age of a currently outstanding latest update across replicas. Zero means all caught up or pending writes just issued at the current time.

A message queue acknowledges an admitted client request and creates a separate job linked to its request ID. Its bounded backlog includes in-flight jobs and delayed retries. One worker destination admits jobs up to its configured concurrency. Full workers, partitions, packet loss, and outages retry after a fixed delay until the broker retry budget runs out. A worker crash interrupts active jobs. The broker keeps accepted jobs while offline, and attempts made during an outage count against the retry budget. Worker outcomes never retroactively change the enqueue acknowledgment.

The **CDN edge cache** uses TTL and LRU and bypasses reads above its payload limit. **Object storage** ends a request after a base read or write delay plus the payload size divided by configured per-slot byte throughput, rounded up to a millisecond. A **serverless function** reuses completed slots within their warm window. An expired slot or a recovered outage incurs the configured cold-start delay. A **payload compressor** spends CPU time before reducing the request size used by downstream links. A **traffic shaper** releases queued requests in FIFO order, spacing start times by the configured interval rounded up to a millisecond. Its bounded queue rejects overflow.

## Metrics

| Metric                    | Definition                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Incoming RPS              | Cumulative arrivals divided by elapsed virtual seconds                                                                                      |
| Throughput                | Cumulative successful client completions divided by elapsed virtual seconds                                                                 |
| Success, failure, pending | Mutually exclusive client states. Their sum equals arrivals                                                                                 |
| Error rate                | Failed divided by successful plus failed                                                                                                    |
| Average, P50, P95, P99    | Successful client latency in ms from ingress through completion. Percentiles use nearest rank on a histogram                                |
| Dropped                   | Client partition, packet loss, queue-full, and rate-limit failures                                                                          |
| Timeouts                  | Client requests that reach their deadline before completion, including same-time ties                                                       |
| Queue length and peak     | Current and maximum waiting count. A broker reports outstanding job backlog                                                                 |
| Utilization               | Time integral of busy slots divided by available capacity at each point, divided by elapsed time. Zero-capacity component types report zero |
| Cache hit ratio           | Hits over hits plus misses. Writes and interrupted lookups are excluded                                                                     |
| Jobs                      | Accepted equals completed plus failed plus pending                                                                                          |
| Replication               | Total completed replica reads, stale subset, and maximum outstanding lag                                                                    |

Ratios with no denominator display zero. Comparison uses a blank percentage delta when a nonzero change starts from a zero baseline. Outstanding work at cutoff remains pending. A resource-budget cutoff marks results as partial.
