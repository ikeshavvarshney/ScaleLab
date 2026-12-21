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
- The engine keeps comparison and fault reduction in separate modules. Service stations handle admission, FIFO draining, and service completion. The simulation loop owns event priority and routes completed work. Topology state, trace retention, and latency percentiles also live outside the event loop's main class.
- `packages/scenarios` provides the default examples and component builders through `@scalelab/scenarios`. The browser, CLI, tests, and benchmarks use the same catalog.
- `apps/web` builds the architecture editor with React Flow. Zustand keeps the current scenario and undo history. Dexie saves drafts and explicit copies in IndexedDB. LocalStorage holds the theme preference.
- `apps/web/src/home` holds the landing page and its preview image. `apps/web/src/workbench` holds the graph editor, inspector, dialogs, project storage, and telemetry. `apps/web/src/simulation` holds the worker and its message protocol. The worker advances in bounded batches and sends immutable summaries. ECharts plots a downsampled series from those summaries, and the workbench fetches trace details on demand.
- The workbench's `usePlayback` hook owns the simulation worker and live telemetry. Its `useAnalysis` hook owns comparison, incident, and reduction jobs and cancels obsolete work when a scenario changes or a dialog closes.
- `apps/cli` runs the engine and returns JSON. Regression invariants travel with exported scenarios. Exported comparison experiments also replay through the same engine and check the recorded paired results.
- `tests/browser` holds Playwright workflows, `tests/fixtures` holds shared test inputs, and `benchmarks` holds performance workloads. Vitest checks live directly under `tests`.

Node and link arrays define deterministic topology order. Within an array, IDs identify objects and remain stable when comparing two architectures.
