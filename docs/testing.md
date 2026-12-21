# Testing

`pnpm test` runs the Vitest suite and Playwright tests against a freshly built static preview. Playwright installs the matching Chromium release on first execution. Linux CI installs Chromium’s system packages with `pnpm exec playwright install-deps chromium`.

- The heap is compared with an independently sorted reference schedule on generated event sets. The scenario behavior is independently checked with hand-calculated FIFO, queue drops, deadlines, bandwidth, and cache examples.
- Property tests vary traffic, service time, queue capacity, and work batching. They assert request conservation, capacity bounds, deterministic snapshots, monotonic time, and finite metrics.
- Scenario tests exercise outages, recovery, partitioning, gateway rate limits, autoscaling, replicas, and asynchronous retries. Replica tests check the exact recovery-delay boundary after a short outage. CLI and browser tests confirm a p95 guard fails without successful samples and the documented CLI accepts repo-relative file paths.
- A one-request fixture needs three events. The CLI, browser playback, and browser comparison report a partial run with a budget of two and a complete run with budgets of three or four. The engine test also checks checkpoint restoration after an exact-size batch.
- Analysis tests cover paired seed wraparound, compatible fault-target mappings, replay outside the trace retention window, and the reduction attempt limit. Browser workflows reduce an observed client failure and verify the downloaded evidence through the CLI. CLI tests distinguish exact reproductions from altered timing, partial runs and malformed evidence. Comparison tests also cover oversized files, invalid seed lists, altered results and partial pairs.
- React Testing Library tests inspector input. Playwright exercises the production worker and all eight examples. The browser suite covers graph dragging, connections and keyboard edits, playback and replay, rendered charts, tracing and bottlenecks, fault scheduling and reduction, comparison, regression assertions, theme switching, project storage, and JSON import/export. It also checks that editing and export work without IndexedDB.
- `pnpm test:coverage` emits line and branch coverage for the engine and schema. `pnpm test:mutation` mutates the scheduler and event retention logic. The mutation scope is intentionally small enough to run on a laptop.

The suite contains 83 Vitest checks and 34 Playwright workflows. Browser tests also cover home-to-workbench navigation, draft continuity, forward request motion, and smooth progress. One workflow checks playback with the system reduced-motion preference enabled. The loop test checks that the canvas replays link activity while the first pass's timeline, event count, and seek position stay fixed. A layout check covers telemetry collapse and narrow-screen reading order. The editor drag test uses native pointer events and covers the plain-text transfer fallback required by Playwright WebKit on Windows. The five specialized components have hand-calculated timing tests and a combined browser workflow.

V8 measured 97.44% engine line coverage and 91.00% engine branch coverage.

To run the browser suite in Firefox or WebKit, install the browser with `pnpm exec playwright install firefox` or `pnpm exec playwright install webkit`. Set `SCALELAB_BROWSER` to the corresponding browser name before running `pnpm exec playwright test`.

See [platform verification](platform-verification.md) for the tested operating systems, architectures, and CI evidence.

Add regression assertions in Simulation settings or in the `invariants` array in the JSON editor. Supported metrics include `succeeded`, `failed`, `pending`, `timeouts`, `p95Ms`, and `errorRate`. For example, `{"metric":"failed","operator":"==","value":0}` requires a completed run with no failed client requests. The CLI exits 0 on success, 1 on a failed invariant or resource limit, and 2 on invalid input or usage.
