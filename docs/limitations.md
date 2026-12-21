# Limitations

- ScaleLab models configurable behavior in virtual time. Its simulation charts cannot establish real hardware capacity, service-level objectives, or production failure odds.
- A scenario uses a directed acyclic architecture. The client path advances downstream without a return link or a response body. Links model fixed-size payload serialization, propagation, jitter, and independent packet loss. They omit TCP congestion control and retransmission.
- Replication models per-key versions with a configured delay. It omits consensus, elections, network topology for the replication channel, and distributed transactions. Workers finish modeled jobs without application-level side effects.
- Tracks retained by the UI are bounded. A checkpoint restores by replaying a deterministic prefix, so later seeks are more expensive than early seeks. The preserved fault schedule and retained failure samples help navigate long runs.
- A simulation ends at the configured time, at 100,000 client arrivals, or at the configured event budget. There is no approximate throughput mode.
- Each CDN component represents one edge cache. Object storage models configured operation time and slot bandwidth. Serverless models warm-slot reuse and cold-start delay. Provider-specific placement, pricing, and database sharding are outside the current feature set.
- The static browser suite targets desktop Chromium and Firefox. The macOS jobs also run it in Playwright WebKit.
