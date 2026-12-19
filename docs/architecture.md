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
- `apps/web` builds the architecture editor with React Flow. Zustand keeps the current scenario and undo history. Dexie saves drafts and explicit copies in IndexedDB. LocalStorage holds the theme preference.
- The worker owns a mutable simulation. It advances in bounded batches and sends immutable summaries. ECharts plots a downsampled series from those summaries. Trace details are fetched on demand.
- `apps/cli` runs the engine once and returns JSON. Regression invariants live in the scenario and can travel with exported projects.
- `scenarios/catalog.ts` is the shared scenario catalog for the web, CLI, tests, and benchmarks.

Node and link arrays define deterministic topology order. Within an array, IDs identify objects and remain stable when comparing two architectures.
