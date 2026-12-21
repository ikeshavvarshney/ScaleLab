# ScaleLab user guide

ScaleLab is an interactive distributed systems simulator. Build an architecture, send a reproducible workload through it, and inspect how queues, capacity, network delays, and scheduled faults affect individual requests. The measurements describe the configured model in virtual time. They can help explain a design trade-off or reproduce a simulated failure. Production capacity and reliability require measurements from the real system.

## Run the website

Install Node.js 22.16 or newer and pnpm 10.28.2. Use these commands in a terminal at the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the **Local** URL printed by Vite, usually [localhost:5173](http://127.0.0.1:5173/), and choose **Open workbench**. You can also open [the workbench directly](http://127.0.0.1:5173/#workbench). A fresh workspace opens **E-commerce flash sale**. If a draft exists in the same browser profile and on the same site address, ScaleLab restores it. The app runs in your browser and needs no account, API key, or backend service. Keep the terminal open while you use it. Press **Ctrl+C** there to stop the server.

To test the production build locally, run these commands from the repository root. Open the URL printed by the preview server.

```sh
pnpm build
pnpm preview
```

Vite writes the static site to `apps/web/dist`. For hosting instructions, see [Deployment](deployment.md).

## Your first experiment

1. Open **Workspace → Examples** or **All examples** and select **E-commerce flash sale**. Set **Simulation speed** to **8×**, choose **Run**, and wait for **Run complete**.
2. Open **Bottlenecks**. The two checkout APIs reject **417** requests between them. Click a finding to highlight its component and inspect its queue.
3. Open **Compare** and select **Pin current as baseline**. Select **Checkout API A**, set **Instances** to **2**, and do the same for **Checkout API B**. Open **Compare** again and choose **Run comparison**. Failures fall from **417 to 296**. Running the edited design shows that Postgres now accounts for the queue rejections.
4. Select **Postgres primary** in the graph and choose **Insert catalog cache**. Run the edited scenario. Expect **2,096 successful requests**, **zero failures**, and an **86.35% cache hit ratio**. You can enforce this result in **Simulation settings → Regression assertions** with `succeeded >= 2000`.

## Controls and buttons

### Project toolbar

| Control                        | What it does                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ScaleLab home**              | Returns to the landing page.                                                                                                                                              |
| **Project name**               | Renames the active scenario. The save status shows when the valid draft has been written locally.                                                                         |
| **Undo / Redo**                | Reverses or reapplies editor changes. Use **Ctrl/Cmd+Z** or **Ctrl/Cmd+Shift+Z**.                                                                                         |
| **Import scenario**            | Opens a scenario JSON file and validates it before loading. Export your current scenario first if you need a portable copy.                                               |
| **Export scenario**            | Downloads the current diagram, configuration, seed, fault schedule, and assertions as JSON. Use the separate analysis exports for comparison results or failure evidence. |
| **Scenario JSON → Apply JSON** | Opens the scenario editor. Apply valid JSON as an undoable edit. **Cancel** closes the editor.                                                                            |
| **Switch to light/dark theme** | Changes the color theme for the workspace.                                                                                                                                |
| **Help**                       | Opens a short guide and lists keyboard shortcuts.                                                                                                                         |

### Workspace, canvas, and Inspector

| Control                                                         | What it does                                                                                                                                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Build**                                                       | Opens the component palette. Search with **Find a component**, click a component to add it, or drag it onto the canvas.                                                                    |
| **Examples / All examples**                                     | Opens the built-in library. Selecting an example loads it as the active scenario. The **Scenario guide** gives experiments for that example.                                               |
| **Saved → Save project copy**                                   | Saves a named snapshot in the same browser profile. Select a saved project to open it. Use its delete button to remove that saved copy.                                                    |
| **Canvas components and links**                                 | Click a component or link to inspect it. Drag a component to move it. Drag an output handle to an input handle to connect two components. Connections follow the direction of the handles. |
| **Zoom in / out, Fit View, Hide map / Show map**                | Changes the view. Fit View frames the architecture. The minimap helps you navigate large graphs.                                                                                           |
| **Inspector → Configuration**                                   | Edits the selected component or link. **Delete selection** removes it. The **Delete** key also removes the selection when focus is outside an input.                                       |
| **Insert catalog cache**                                        | Adds a cache to an eligible path into the selected database.                                                                                                                               |
| **Schedule fault / Schedule traffic change / Schedule scaling** | Opens the scheduler for the selected component or link. **Schedule scaling** targets an application server's instance count.                                                               |
| **Clear highlight**                                             | Removes the emphasis added by a trace or a telemetry finding.                                                                                                                              |

If **Architecture needs attention** appears, expand it to see validation errors. A runnable graph starts at a traffic generator and has directed paths through its components. A load balancer can branch, a message queue connects to a background worker, and a read replica needs a primary database. Resolve invalid connections or disconnected components to re-enable **Run**.

### Simulation and replay

| Control                              | What it does                                                                                                                                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Run / Pause / Resume / Run again** | Starts the simulation, pauses it at the current position, continues it, or starts a fresh run after completion, stopping, or a resource limit. **Space** toggles playback when focus is outside a control.                    |
| **Step one event**                   | Processes the next scheduled event. Multiple events can share the same timestamp.                                                                                                                                             |
| **Stop simulation**                  | Stops playback and leaves the current measurements available to inspect. The next run starts over.                                                                                                                            |
| **Reset simulation**                 | Returns playback to virtual time zero for the current architecture.                                                                                                                                                           |
| **Simulation speed**                 | Changes how fast virtual time advances on screen from **0.25×** to **8×**. The same scenario and seed yield the same simulated results at every playback speed.                                                               |
| **Seek virtual time**                | Replays the scenario to the chosen time. You can also seek by clicking a timestamp in telemetry.                                                                                                                              |
| **Save / Restore replay checkpoint** | Bookmarks the recorded run position and restores that exact event position. A change to the simulation model clears the checkpoint.                                                                                           |
| **Play / Pause canvas loop**         | Replays visual activity after a run. The recorded timeline, progress, and metrics stay fixed. With system reduced motion enabled, replay starts only when you choose it and uses link highlights instead of moving particles. |
| **Faults**                           | Opens the schedule. Choose an action, eligible target, virtual time, and any required value, then choose **Add to schedule**. **Remove** deletes a scheduled entry.                                                           |
| **Compare**                          | Opens paired architecture experiments and individual request comparison.                                                                                                                                                      |
| **Simulation settings**              | Sets **Duration**, **Seed**, and **Event budget**. Add regression assertions or open **Minimize failure scenario** here.                                                                                                      |

**Duration** is the amount of simulated time in milliseconds. **Seed** controls reproducible draws such as read/write selection, keys, random routing, and link loss. **Event budget** limits processed simulation events. A request can produce multiple events. **Resource limit reached** means the measurements are partial. A completed run can still have pending requests when its configured duration ends.

## Telemetry and what the values mean

| Tab             | What to look for                                                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Timeline**    | Recent events for the run. **Older / Newer** page through retained records. Click a time to seek, a component to highlight it, or a request ID to open its trace. The event counter includes events outside the retained list.                                             |
| **Traces**      | One request or job at a time, from arrival through transfers, queueing, processing, and its outcome. Select an entry or use **Request ID → Find**. **Highlight path** emphasizes the recorded route. **Parent request** links a job to the client request that created it. |
| **Charts**      | Sampled cumulative ingress and successful throughput in requests per second, plus P95 latency in milliseconds. The time axis shows virtual seconds.                                                                                                                        |
| **Failures**    | Recorded failures and fault changes with links to their timestamps. **Incident report** compares the same scenario with and without its scheduled changes.                                                                                                                 |
| **Bottlenecks** | Components flagged by queue pressure, rejections, or high utilization. Select a finding to see its position in the architecture.                                                                                                                                           |
| **Diagnostics** | Detailed request totals, latency percentiles, cache hits, background job outcomes, and replica measurements.                                                                                                                                                               |

**Collapse telemetry** expands the canvas. Choose a telemetry tab or **Expand telemetry** to reopen the panel.

| Value                                             | What it depicts                                                                                                                                                                                                                                                         |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Incoming traffic / Ingress**                    | Total arrivals divided by elapsed virtual seconds. This is the measured average so far. The generator's configured rate describes its workload setting.                                                                                                                 |
| **Throughput / Goodput**                          | Successfully completed client requests divided by elapsed virtual seconds.                                                                                                                                                                                              |
| **Arrived, Succeeded, Failed, Pending**           | Every arrival belongs to exactly one of the last three states. For example, 100 arrivals can mean 80 successes, 10 failures, and 10 still pending.                                                                                                                      |
| **Error rate**                                    | Failed ÷ (succeeded + failed). With 80 successes and 10 failures, the error rate is 11.1%. Pending requests are outside this calculation.                                                                                                                               |
| **Average latency, P50, P95, P99**                | Latency from arrival through successful completion. P50 is the median. A P95 of 40 ms means at least 95% of successful requests finished in 40 ms or less. The workbench displays an em dash when there are no successful latency samples. A measured 0 ms is valid.    |
| **Dropped / Timed out**                           | Drops include partition, packet loss, queue-full, and rate-limit failures. A timeout means the request reached its deadline before it could complete, including a tie at the deadline. Other failures, such as an offline service, can appear in the failure breakdown. |
| **Active / queued / peak queue**                  | Work currently in service, currently waiting, and the maximum observed backlog. For a broker, backlog includes accepted jobs still outstanding, including those in flight or waiting for retries.                                                                       |
| **Average utilization / rejections**              | Time-weighted share of occupied service capacity, and the count of requests rejected by a queue or configured limiter. A short traffic spike can fill a queue even when average utilization is modest.                                                                  |
| **Link active / transferred / dropped**           | Current in-flight transfers, total transfers admitted to the link, and link-specific drops. Moving arrows illustrate sampled activity. Use a trace for exact timing and route.                                                                                          |
| **Cache hit ratio**                               | Hits ÷ (hits + misses) across caches. Writes and interrupted lookups are excluded. A hit serves that read without sending it farther downstream.                                                                                                                        |
| **Jobs accepted / completed / failed / pending**  | Counts for asynchronous work. A client request can succeed when the broker accepts its job, even if the job later fails.                                                                                                                                                |
| **Replica reads / stale reads / replication lag** | Completed replica reads, how many read an older version than the primary, and the age of the oldest outstanding latest update. A lag of zero can also mean an update was issued at the current timestamp.                                                               |

## Component settings

| Component                             | Settings that drive the model                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Traffic generator**                 | Requests per second, waveform, read ratio, deadline, key space, and payload bytes. **Constant** holds a rate, **Burst** uses four times that rate from 30% to 55% of the run, and **Ramp** grows from 0.25× toward 1.75×. A read ratio of 0.8 means an 80% read probability; key space controls how many keys requests can revisit. |
| **Load balancer**                     | Round robin rotates destinations. Least connections favors the destination with the least active, queued, and in-flight work, using link order for ties. Random routing uses the seed. Health-aware routing skips offline destinations and partitioned links.                                                                       |
| **API gateway**                       | Refill per second and burst capacity control how quickly request tokens return and how many can accumulate. Requests without a token are rate-limited.                                                                                                                                                                              |
| **Application server**                | Slots per instance × instances sets concurrent capacity. Queue capacity sets the waiting limit. Processing time sets service latency. Autoscaling adds or removes instances based on sampled utilization, configured bounds, and cooldown.                                                                                          |
| **Database / Read replica**           | Databases model read/write time, capacity, waiting room, and an optional cap on starts per second. A read replica models read time and the delay in receiving updates from a selected primary.                                                                                                                                      |
| **Cache / CDN edge cache**            | Maximum keys, time to live in milliseconds, and lookup time. A CDN also has a payload limit for cached reads.                                                                                                                                                                                                                       |
| **Message queue / Background worker** | Queue backlog, retry count, and retry delay control whether accepted jobs can survive interruptions. Worker concurrency and processing time control how fast jobs finish.                                                                                                                                                           |
| **Object storage**                    | Read or write base time plus a payload-dependent delay based on bytes per millisecond per slot.                                                                                                                                                                                                                                     |
| **Serverless function**               | Processing time, cold-start delay, and how long a used slot stays warm.                                                                                                                                                                                                                                                             |
| **Payload compressor**                | Processing time and output size ratio. An output ratio of 0.5 halves the payload size used by downstream links, rounded to bytes.                                                                                                                                                                                                   |
| **Traffic shaper**                    | Release rate and queue capacity. Work waits in arrival order until it can be released.                                                                                                                                                                                                                                              |
| **Link**                              | Latency is the base propagation delay. Jitter varies that delay. Packet loss is a probability from 0 to 1, so 0.05 represents 5%. Bandwidth is in kilobits per second, with 0 meaning unlimited serialization bandwidth.                                                                                                            |

For exact timing rules and model boundaries, see [Simulation model](simulation-model.md) and [Limitations](limitations.md).

## Compare, investigate, and share

1. **Compare architectures.** Pin the original design, edit or load a candidate, then select **Run comparison**. ScaleLab uses the baseline traffic generators, seed, duration, event budget, and fault schedule for both designs. Generator IDs must match. If a baseline fault target is missing or incompatible in the candidate, choose a compatible replacement before running.
2. **Read the comparison.** The headline table shows baseline, candidate, absolute difference, and relative difference. A percentage delta is unavailable when a nonzero change starts from zero. Enable **Compare five seeds** to see matched pairs across five workloads. Use **Compare request** with an ID and a seed to show the first differing event and both recorded traces for that request.
3. **Measure an incident.** Schedule a component outage, link partition, delay or loss change, scaling change, or traffic-rate change under **Faults**. Run the scenario, then choose **Failures → Incident report → Generate report**. Compare metrics and failure reasons with and without the schedule. Use a **Replay** button to jump to a specific change, or **Export report** to save its results.
4. **Reduce one failure.** In **Traces**, select a failed client request and choose **Reduce this failure → Reduce schedule**. Inspect the retained faults and matching trace. You can apply the reduced schedule, export it as a scenario, or export evidence containing the request's ID, outcome, route, failure location, and finish time. If the search reaches its attempt limit, additional faults may still be removable.
5. **Add regression assertions.** Under **Simulation settings**, choose a metric, operator, and expected value, then select **Add assertion**. An error-rate threshold of 1% uses the value `0.01`. Run to completion and reopen settings to see each assertion's result.

The [overlapping-fault walkthrough](../README.md#investigate-overlapping-faults) shows why this matters. Two designs report the same failure count and P95, but individual request traces reveal that different users time out.

Run these commands from the repository root and substitute each downloaded file's actual path.

```sh
pnpm cli run ./my-scenario.json
pnpm cli compare ./scalelab-comparison.json
pnpm cli verify-failure ./scalelab-failure.json
```

Exit code `0` means the selected check passed. Code `1` indicates a failed assertion, incomplete run, or replay mismatch. Code `2` indicates invalid input or usage. Scenario files can be reopened with **Import scenario**. Comparison and failure evidence files use their corresponding CLI commands.
