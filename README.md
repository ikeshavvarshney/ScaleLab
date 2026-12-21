# ScaleLab

**Design it. Scale it. Break it. Understand it.**

ScaleLab is a browser-based workbench for distributed systems experiments. Draw an architecture, drive it with reproducible traffic, and follow requests through queues, links, servers, caches, and databases. Change one architectural decision, then compare both versions on the same workload.

**Code Olympics Winter Championship 2026 · Precision**

![ScaleLab workbench running the e-commerce flash sale example](docs/screenshots/workbench.png)

## Quick start

Requires Node.js 22.16 or newer and pnpm 10.28.2.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by Vite and choose **Open workbench**. A fresh workspace starts with the **E-commerce flash sale** architecture. No account, API key, or external service is required.

## Try the flash sale

1. Run at 8× speed and follow the forward arrows along active links. The canvas loops after the first pass while recorded telemetry stays fixed. Open **Bottlenecks** and select a reported component to highlight it.
2. In **Compare**, pin the current architecture. Add instances to both checkout servers, then run the comparison. Saturation shifts to the database.
3. Select the database and insert the catalog cache. Run again to inspect the hit ratio and database load.
4. Schedule an application outage, run it, then select its timestamp in **Failures**. Use **Traces** to inspect the route and outcome of one request.
5. Open **Incident report** in **Failures** to compare the run with and without the schedule. Export the report or replay a recorded change.

The examples library includes focused scenarios for client/server latency, crash recovery, asynchronous jobs, and replication lag. Three larger examples exercise multiple layers and scheduled changes in one run.

The **Build** palette includes 14 component types. Use CDN edge caches to test cache limits, object storage to model payload-dependent latency, serverless functions to see cold starts, payload compressors to change downstream serialization, and traffic shapers to pace a burst.

| Example                   | Components / links | What to investigate                                                             |
| ------------------------- | -----------------: | ------------------------------------------------------------------------------- |
| Multi-region API failover |            17 / 20 | Health-aware routing, two regional caches, partition recovery, and stale reads  |
| Media processing pipeline |            20 / 19 | Overlapping worker outages, bounded queues, and retries during an import        |
| Marketplace peak traffic  |            23 / 22 | Checkout autoscaling, independent databases, cache latency, and background jobs |

[Watch the recorded flash sale walkthrough](docs/demo.webm).

![Measured differences between two architectures on the same workload](docs/screenshots/comparison.png)

## Verify it

```sh
pnpm test
```

The command runs Vitest and Playwright against a production build. The first run downloads Chromium. Linux systems without browser prerequisites can install them with `pnpm exec playwright install-deps chromium`.

| Command                                     | Purpose                                                    |
| ------------------------------------------- | ---------------------------------------------------------- |
| `pnpm dev`                                  | Start the editor in development mode                       |
| `pnpm build`                                | Build the static site into `apps/web/dist`                 |
| `pnpm preview`                              | Serve the production build locally                         |
| `pnpm lint` / `pnpm typecheck`              | Check source and TypeScript constraints                    |
| `pnpm test:unit` / `pnpm test:e2e`          | Run either part of the test suite                          |
| `pnpm test:coverage` / `pnpm test:mutation` | Measure engine coverage and mutate scheduler/history logic |
| `pnpm benchmark`                            | Measure the engine on the current machine                  |

The CLI and browser use the same engine. Export a scenario from the toolbar to replay it anywhere with Node and pnpm.

```sh
pnpm cli examples
pnpm cli run example:0
pnpm cli run ./my-scenario.json
```

Scenario invariants travel with the JSON. The CLI returns a machine-readable result and a nonzero exit code for an invalid input, failed invariant, or incomplete run.

## How it works

```mermaid
flowchart LR
    Browser["Architecture editor"] --> Worker["Simulation Web Worker"]
    Browser --> Storage["Local IndexedDB"]
    Worker --> Engine["Deterministic TypeScript engine"]
    CLI["CLI and regression tests"] --> Engine
    Engine --> Schema["Validated versioned scenario"]
```

A stable priority heap advances an integer virtual clock. Traffic and link randomness derive from the seed and request coordinates, so batching or display speed cannot change a run. Checkpoints restore an exact event prefix. Request traces and timeline retention are bounded, and comparison runs share a baseline seed, workload, and fault schedule.

The engine enforces request conservation, explicit resource limits, timeouts, and single terminal outcomes. It rejects malformed imports and invalid graphs. The tests check these properties alongside hand-calculated timing, queue examples, and an independently sorted scheduler.

- [Architecture](docs/architecture.md), [simulation and metric definitions](docs/simulation-model.md), and [algorithms](docs/algorithms.md)
- [Testing](docs/testing.md), [edge cases](docs/edge-cases.md), and [limitations](docs/limitations.md)
- [Measured benchmarks](docs/performance.md) and [Cloudflare Pages deployment](docs/deployment.md)

On an Intel Core i5-6300U, the 42,000-request workload processed 145,148 events in 242.1 ms median engine time across seven runs.

Treat the results as measurements of the configured model.

## Deploy

Set the Cloudflare Pages project root to the repository root, build with `pnpm --filter @scalelab/web build`, and publish `apps/web/dist`. The static build includes its worker and local fonts.

## AI disclosure

OpenAI Codex assisted with product architecture, implementation, automated tests, debugging, and documentation. The simulation generates measurements from the configured event model. The test and benchmark commands operate on the submitted code and can be rerun independently.

MIT licensed. See [LICENSE](LICENSE).
