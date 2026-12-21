# ScaleLab

**Design it. Scale it. Break it. Understand it.**

ScaleLab is a browser-based workbench for distributed systems experiments. Draw an architecture, drive it with reproducible traffic, and follow requests through queues, links, servers, caches, and databases. Change one architectural decision, then compare both versions on the same workload.

**Code Olympics Winter Championship 2026 · Precision**

![ScaleLab workbench running the e-commerce flash sale example](apps/web/src/home/workbench.png)

## Quick start

Requires Node.js 22.16 or newer and pnpm 10.28.2.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by Vite and choose **Open workbench**. A fresh workspace starts with the **E-commerce flash sale** architecture. No account, API key, or external service is required.

See the [ScaleLab user guide](docs/user-guide.md) for a tour of the controls, component settings, and telemetry.

## Try the flash sale

1. Load **E-commerce flash sale** and run at **8×** until **Run complete** appears. Open **Bottlenecks**. The two checkout servers reject 417 requests between them, and the database rejects zero. Select a finding to highlight its component.
2. Open **Compare** and choose **Pin current as baseline**. Set **Instances** to **2** on both **Checkout API A** and **Checkout API B**. Run the comparison. **Failed requests** drops from 417 to 296. Run the edited architecture and check **Bottlenecks** again. The database now accounts for the queue rejections.
3. Select **Postgres primary** on the canvas and choose **Insert catalog cache**. In **Simulation settings**, add the regression assertion `succeeded >= 2000`. Run again. The cached design completes 2,096 requests with zero failures and about an 86% cache hit ratio. The new assertion shows **Pass**.
4. Choose **Export scenario**. Use the downloaded file path in the command below. The CLI should exit `0` and report `"pass": true` with `result.metrics.succeeded` equal to `2096`.

```sh
pnpm cli run ./e-commerce-flash-sale.json
```

In **Compare**, check **Compare five seeds** to see whether the change holds over several paired workloads. The component table shows rejection counts before and after scaling. Use **Compare request** to replay the same request on both architectures and inspect where their paths or outcomes diverge.

When a fault's original component or link is missing from the candidate, choose a compatible replacement in **Map baseline fault targets**. The baseline still uses its original schedule. Choose **Export comparison** to save both architectures, the mappings, the seed list, and the recorded results. Replay the downloaded file with the CLI.

```sh
pnpm cli compare ./scalelab-comparison.json
```

A replay exits `0` when every pair completes and reproduces the recorded results, `1` when any pair is partial or differs, and `2` for an invalid file or configuration.

To investigate an outage, select its timestamp in **Failures** or open **Incident report**. In **Traces**, choose a failed client request and select **Reduce this failure** to find a shorter schedule that preserves its failure location, request ID, and route. The canvas loops after a completed run while the recorded telemetry stays fixed.

The examples library includes focused scenarios for client/server latency, crash recovery, asynchronous jobs, and replication lag. Three larger examples exercise multiple layers and scheduled changes in one run.

After reducing a failure, choose **Export failure evidence** to package the reduced scenario and the observed request ID, route, outcome, failure location and virtual finish time. Anyone with ScaleLab can replay the artifact and compare those fields to the recorded evidence, even if the request falls outside the workbench's recent trace list.

```sh
pnpm cli verify-failure ./scalelab-failure.json
```

Verification exits `0` for an exact reproduction on a completed run, `1` for a mismatch or partial run, and `2` for invalid input. Run the CLI commands from the repository root with paths relative to that directory, or use absolute paths.

The **Build** palette includes 14 component types. Use CDN edge caches to test cache limits, object storage to model payload-dependent latency, serverless functions to see cold starts, payload compressors to change downstream serialization, and traffic shapers to pace a burst.

| Example                   | Components / links | What to investigate                                                             |
| ------------------------- | -----------------: | ------------------------------------------------------------------------------- |
| Multi-region API failover |            17 / 20 | Health-aware routing, two regional caches, partition recovery, and stale reads  |
| Media processing pipeline |            20 / 19 | Overlapping worker outages, bounded queues, and retries during an import        |
| Marketplace peak traffic  |            23 / 22 | Checkout autoscaling, independent databases, cache latency, and background jobs |

[Watch the recorded flash sale walkthrough](docs/demo.webm).

![Measured differences between two architectures on the same workload](docs/screenshots/comparison.png)

## Investigate overlapping faults

1. Open **All examples** and load **Overlapping faults — secondary first**. In **Compare**, pin it as the baseline, then load **Overlapping faults — reserve first**. Enable **Compare five seeds** and run the comparison. Both designs finish with **two failures and 10 ms P95**.
2. Enter `traffic:4` under **Compare a request**. The first difference is at **390 ms**. The baseline sends the request through `route-secondary` and it times out. The candidate sends it through `route-reserve` and it succeeds. With `traffic:6`, the outcomes reverse.
3. Load **Overlapping faults — secondary first** again, run it, and select `traffic:4` in **Traces**. Choose **Reduce this failure**, then **Reduce schedule**. The two retained changes are the primary route partition and the latency increase on `secondary-db`, both at **350 ms**.
4. Choose **Export failure evidence** and run `pnpm cli verify-failure ./scalelab-failure.json` using the downloaded file path. The CLI reproduces the same request, route, and timeout at **470 ms**. Removing either retained change breaks that reproduction.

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
A P95 assertion requires at least one successful request. With no latency samples, the workbench shows why the assertion failed and the CLI reports `actual: null`.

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
