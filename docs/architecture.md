# Architecture

```mermaid
flowchart LR
  UI["React workbench"]
  Store["Zustand editor history"]
  DB["IndexedDB project storage"]
  Worker["Simulation Web Worker"]
  Engine["TypeScript engine"]
  Schema["Versioned Zod scenario schema"]
  CLI["Node.js CLI"]
  Tests["Vitest / Playwright"]

  UI --> Store
  Store --> DB
  UI --> Worker
  Worker --> Engine
  CLI --> Engine
  Engine --> Schema
  Tests --> Engine
  Tests --> UI
```

- `packages/schema` owns the JSON contract, bounds, and graph validation. The browser and CLI reject invalid inputs before constructing a simulation.
- `packages/engine` uses virtual time and keeps simulation state independent of rendering and storage. Its public inputs are scenarios, event positions, and virtual timestamps.
- The simulation loop dispatches events and coordinates completed work. The network module reserves, completes, and interrupts transfers for both client requests and jobs. Service stations handle admission and completion. Separate modules handle background job retries, cache operations, replica delivery, and event and trace retention.
- `packages/scenarios` provides the default examples and component builders through `@scalelab/scenarios`. The browser, CLI, tests, and benchmarks use the same catalog.
- `apps/web` builds the architecture editor with React Flow. Zustand keeps the current scenario and undo history. Dexie saves drafts and explicit copies in IndexedDB. LocalStorage holds the theme preference.
- `apps/web/src/home` holds the landing page and its preview image. `apps/web/src/workbench` holds the graph editor, inspector, dialogs, project storage, and telemetry. `apps/web/src/simulation` holds the worker and its message protocol. The worker advances in bounded batches and sends immutable summaries. ECharts plots a downsampled series from those summaries, and the workbench fetches trace details on demand.
- The workbench's simulation session validates the scenario and owns the revision boundary. A model edit replaces the playback worker and clears checkpoints and analysis results. A name or layout edit preserves the recording. Playback and analysis hooks own their respective workers and draft persistence lives outside the session.
- `apps/cli` runs the engine and returns JSON. Regression invariants travel with exported scenarios. Comparison experiments replay their recorded paired results, and exported failure evidence checks the recorded request, route, outcome, location and virtual timestamp on the reduced scenario.
- `tests/browser` holds Playwright workflows, `tests/fixtures` holds shared test inputs, and `benchmarks` holds performance workloads. Vitest checks live directly under `tests`.

Node and link arrays define deterministic topology order. Within an array, IDs identify objects and remain stable when comparing two architectures.
