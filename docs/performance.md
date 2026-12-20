# Performance

Run `pnpm benchmark` to measure the synchronous engine. Each workload warms up once and then runs seven times. The report includes median wall-clock execution time, range, actual virtual events, and actual arrivals.

Measured on 19 Dec 2026 using Node.js 22.16.0 on Windows 10 (build 19045), Intel Core i5-6300U at 2.40 GHz, with 7.9 GiB RAM.

| Workload              | Virtual duration | Requests | Scheduled events processed | Median wall time |          Range |
| --------------------- | ---------------: | -------: | -------------------------: | ---------------: | -------------: |
| E-commerce flash sale |             15 s |    2,100 |                     12,764 |          17.3 ms |   12.5–64.2 ms |
| Flash sale stress run |             30 s |   42,000 |                    145,148 |         242.1 ms | 221.4–394.5 ms |

Both workloads finished within their event budgets. These are engine execution measurements. Browser rendering and deployment infrastructure are outside this benchmark.

The worker advances in bounded 6,000-event batches and publishes four updates per wall-clock second during playback. The canvas animates recently used links instead of rendering every request. The main view keeps up to 120 chart samples, 300 recent events, a separate bounded fault/failure feed, and 1,000 completed traces plus samples of pending work. Event tables render 50 rows per page. Scheduled faults and autoscaling events appear first in the Failures tab for quick replay.

The scenario format caps file size at 512,000 bytes, components at 60, links at 180, faults at 120, simulated runtime at 300,000 ms, event budget at 500,000, and arrivals at 100,000. The application surfaces an explicit partial result on resource exhaustion.
