# Testing

`pnpm test` runs the Vitest suite and Playwright tests against a freshly built static preview. Playwright installs the matching Chromium release on first execution. Linux CI installs Chromium’s system packages with `pnpm exec playwright install-deps chromium`.

- The heap is compared with an independently sorted reference schedule on generated event sets. The scenario behavior is independently checked with hand-calculated FIFO, queue drops, deadlines, bandwidth, and cache examples.
- Property tests vary traffic, service time, queue capacity, and work batching. They assert request conservation, capacity bounds, deterministic snapshots, monotonic time, and finite metrics.
- Scenario tests exercise outages, recovery, partitioning, gateway rate limits, autoscaling, replicas, and asynchronous retries. CLI tests distinguish invalid files from failed regressions.
- React Testing Library tests inspector number input. Playwright exercises the real bundled worker, keyboard simulation controls, persistence, tracing, comparison, fault seeking, theme switching, and JSON import/export.
- `pnpm test:coverage` emits line and branch coverage for the engine and schema. `pnpm test:mutation` mutates the scheduler and event retention logic. The mutation scope is intentionally small enough to run on a laptop.

The verified suite contains 47 Vitest checks and four Chromium workflows. V8 reported 96.01% engine line coverage and 85.51% engine branch coverage. For the scheduler and bounded history, Stryker killed 85 of 90 mutations, five timed out, and none survived.

Add regression assertions in Simulation settings or in the `invariants` array in the JSON editor. Supported metrics include `succeeded`, `failed`, `pending`, `timeouts`, `p95Ms`, and `errorRate`. For example, `{"metric":"failed","operator":"==","value":0}` requires a completed run with no failed client requests. The CLI exits 0 on success, 1 on a failed invariant or resource limit, and 2 on invalid input or usage.
