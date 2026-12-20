# Platform verification

The verification uses native Windows, Ubuntu and macOS environments. The [GitHub Actions matrix](../.github/workflows/ci.yml) covers Windows Server 2022 x64, Ubuntu 24.04 x64, macOS 15 on Apple Silicon and macOS 15 on Intel. Hosted jobs use Node.js 22 and the pnpm 10.28.2 workspace lockfile.

## Results

On 20 December 2026, all four hosted jobs passed on application commit `fd69f20`. Each job passed frozen dependency installation, linting and TypeScript checking. [Native matrix run](https://github.com/ikeshavvarshney/ScaleLab/actions/runs/50597088952)

| Hosted environment             | Node.js |    Vitest |  Chromium | Playwright WebKit |
| ------------------------------ | ------- | --------: | --------: | ----------------: |
| Windows Server 2022 x64        | 22.24.0 | 59 passed | 21 passed |                 — |
| Ubuntu 24.04 x64               | 22.23.5 | 59 passed | 21 passed |                 — |
| macOS 15 ARM64 (Apple Silicon) | 22.24.0 | 59 passed | 21 passed |         21 passed |
| macOS 15 x64 (Intel)           | 22.24.0 | 59 passed | 21 passed |         21 passed |

A separate clean checkout in a directory containing spaces on Windows 10 x64 (build 19045, Node.js 22.16.0) passed frozen installation, all 59 Vitest checks and all 21 Chromium workflows at commit `200423c`. The hosted matrix verified the later graph and chart fixes on `fd69f20`.

## Precision checks

- Every hosted job performs a frozen install, linting, TypeScript checking and `pnpm test`. The browser suite builds the static site and starts it locally before testing the bundled simulation worker.
- The 59 Vitest checks cover the simulation model, CLI, schema and editor. The [platform reference test](../tests/platform-parity.test.ts) requires all eight examples to reproduce fixed request counts and P95 latencies. It also checks completed jobs and stale reads in the relevant scenarios.
- Each Chromium run exercises 21 browser workflows, including graph editing, simulation playback, charts, replay and comparison, file exchange, and storage failure. macOS runs the same suite again in Playwright WebKit.
- The CLI checks process exit codes and reads a scenario whose filename contains spaces and Unicode and whose UTF-8 data begins with a byte-order mark.

## Reproduce the checks

```sh
pnpm install --frozen-lockfile
pnpm test
```

On a Linux machine that lacks the Chromium system libraries, run `pnpm exec playwright install-deps chromium` after installation. [Playwright CI documentation](https://playwright.dev/docs/ci)

Results apply to the listed operating system versions, CPU architectures, Node.js versions and desktop browser engines. The deployed app uses browser Web Workers and a static bundle. Node.js and pnpm are prerequisites for building, running the CLI and executing the test suite.
