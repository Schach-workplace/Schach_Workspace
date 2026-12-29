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

On Unix, use `export QA_BASE_URL=http://127.0.0.1:18110`. Set `QA_CHANNEL=msedge` to use an installed Edge browser. Chromium is the default. Set `QA_BROWSER=firefox` or `QA_BROWSER=webkit` for targeted browser parity cases. The locally launched fixture uses a loopback-only bind, new tmpfs database and fictional demo data.

## Next release checks

Run the cases against a disposable deployment of the built images. The `web-next` CI job gives the complete order and starts separate fixtures for the standard website and the private Overview pilot.

| Target | Flags and cases |
|---|---|
| Next standard website | Set `QA_CANONICAL_PATHS=1`, `QA_MFA=1` for an MFA-enabled disposable API, and `QA_UNCONFIGURED_MEDIA=1` if calling and media scanning are disabled. With an HTTPS proxy, start the API fixture with `-SecureCookies`. Run the full suite. The local Chromium-only push simulation can be enabled with `QA_BROWSER_PUSH_SIMULATION=1`. |
| Next private Overview pilot | Start a fresh Go fixture with `-PageSessions -NativeAssociations` and its own HTTPS origin. Configure `WORKSPACE_SSR_PILOT_ORIGIN` and `WORKSPACE_INTERNAL_API_ORIGIN` on the pilot web container. Set `QA_SSR_PILOT=1`, `QA_CANONICAL_PATHS=1`, and `QA_NATIVE_CONTRACT=1`. Run `overview-ssr.spec.ts native-contract.spec.ts`. |
| Built Vite fallback | Set `QA_VITE_ROLLBACK=1` and run `canonical-routing.spec.ts --grep 'E20 a built Vite fallback'` against Go serving the built Vite site. |
| KPI timing | Start with freshly seeded fixtures. With Chromium, set `QA_METRIC_SAMPLES=5` and run `overview-measure.spec.ts` on each target. |

For an isolated loopback Caddy fixture with a short-lived local CA, set `QA_DISPOSABLE_ORIGIN` to the exact HTTPS origin and `QA_HTTPS_INSECURE=1` only for that Playwright run. For Chromium service-worker tests also pass the leaf certificate's base64 SHA-256 public-key pin as `QA_CHROMIUM_TLS_SPKI`. Use a trusted certificate on hosted QA. Record provider delivery and device acceptance separately from the Chromium push, browser call-host and HTTP-native contract cases.

The roster has 200 active primary-company members. The demo founder is in both tenants and the Meridian head is an outsider to the primary tenant. The embedded demo includes reviewed expenses and task history. The augmenting seed adds a primary and secondary sentinel, scheduled capacity rows, zero and overloaded capacity, a blocked prerequisite and a timed deadline. It derives scheduling dates from the company-local current date. Run comparisons on a fresh target seeded on the same date and before the write cases. The workload projection displays people with scheduled work, so its row count can differ from the active roster.

The Playwright suite uses the Go API and separate browser contexts. Run the existing intercepted task replay separately with `node scripts/qa-task-refresh.cjs` and a Vite preview URL. The KPI test uses a clean browser context per cold/warm pair, blocks service workers, and applies 40 ms latency and 10 Mbps upload/download with CDP and native CPU speed. Timing starts at document navigation and ends when a numeric KPI and the planning-data timestamp are visible. Resource Timing counts completed API requests and transferred resource bytes by that point. The first in-context load is cold and the second reuses HTTP cache. Use the JSON reporter to preserve the attached run metadata and individual samples.
