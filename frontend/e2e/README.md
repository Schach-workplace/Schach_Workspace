# T00 baseline

Run from the repository root with Node, Docker and PowerShell 7 available. Build Vite on the revision under test using `npm --prefix frontend run build`. Use `-- --outDir <fresh-directory>` when preserving an existing distribution. Install frontend dependencies with the repository lockfile and use `npx playwright install chromium` in the frontend if the Playwright browser is needed.

```powershell
docker build --target api -t schach-next-baseline-api:local .
pwsh -File frontend/e2e/fixtures/start-baseline.ps1 -WebDist frontend/dist -ApiImage schach-next-baseline-api:local
$env:QA_BASE_URL = 'http://127.0.0.1:18110'
$env:QA_BASELINE = '1'
# After /api/health returns HTTP 200:
node frontend/e2e/fixtures/seed-baseline.mjs
node frontend/node_modules/@playwright/test/cli.js test -c frontend/playwright.config.ts
docker stop schach-next-baseline-18110
```

On Unix, use `export QA_BASE_URL=http://127.0.0.1:18110`. Set `QA_CHANNEL=msedge` only to use an installed Edge browser. Set `QA_CANONICAL_PATHS=1` to exercise canonical routes when they are available. Set `QA_METRIC_SAMPLES=5` to collect the optional KPI samples and screenshots. The locally launched fixture uses a loopback-only bind, new tmpfs database and fictional demo data. Run this suite only against your disposable QA target.

The roster has 200 active primary-company members. The demo founder is in both tenants and the Meridian head is an outsider to the primary tenant. The embedded demo includes reviewed expenses and task history. The augmenting seed adds a primary and secondary sentinel, scheduled capacity rows, zero and overloaded capacity, a blocked prerequisite and a timed deadline. It derives scheduling dates from the company-local current date. Run comparisons on a fresh target seeded on the same date and before the write cases. The workload projection displays people with scheduled work, so its row count can differ from the active roster.

The Playwright suite uses the Go API and separate browser contexts. Run the existing intercepted task replay separately with `node scripts/qa-task-refresh.cjs` and a Vite preview URL. The KPI test uses a clean browser context per cold/warm pair, blocks service workers, and applies 40 ms latency and 10 Mbps upload/download with CDP and native CPU speed. Timing starts at document navigation and ends when a numeric KPI and the planning-data timestamp are visible. Resource Timing counts completed API requests and transferred resource bytes by that point. The first in-context load is cold and the second reuses HTTP cache. Use the JSON reporter to preserve the attached run metadata and individual samples.
