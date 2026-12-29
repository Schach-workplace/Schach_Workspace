import { test, expect, signIn, destination } from './fixtures/workspace';

const samples = Number(process.env.QA_METRIC_SAMPLES ?? '0');
const pilot = process.env.QA_SSR_PILOT === '1';

test('Overview cold/warm KPI baseline at desktop and 390px', async ({
  browser,
  browserName,
  baseURL,
  ignoreHTTPSErrors,
}, info) => {
  test.skip(samples < 1, 'Set QA_METRIC_SAMPLES to collect measurements and screenshots.');
  test.setTimeout(120_000 + samples * 60_000);
  const profile = { latency: 40, throughput: 10_000_000 / 8 };
  const output = [];
  for (const width of [1366, 390]) {
    for (let index = 0; index < samples; index++) {
      const context = await browser.newContext({
        baseURL,
        ignoreHTTPSErrors,
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      });
      try {
        await signIn(context.request, 'founder');
        const page = await context.newPage();
        const session = await context.newCDPSession(page);
        await session.send('Network.enable');
        await session.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: profile.latency,
          downloadThroughput: profile.throughput,
          uploadThroughput: profile.throughput,
        });
        for (const cache of ['cold', 'warm']) {
          if (cache === 'cold') await session.send('Network.clearBrowserCache');
          await page.goto(pilot ? '/w/c-schach/overview' : destination('overview'), { waitUntil: 'commit' });
          const priorities = page.getByRole('region', { name: 'Founder priorities' });
          if (pilot) {
            const snapshot = page.getByRole('region', { name: 'Overview summary' });
            await expect(snapshot.locator('strong').first()).toHaveText(/\d/);
          } else {
            await expect(priorities.getByText(/^Updated /)).toBeVisible();
            await expect(priorities.locator('.sig-card strong').first()).toHaveText(/\d/);
            await expect(priorities.getByRole('heading', { name: 'Weekly capacity' })).toBeVisible();
          }
          output.push(
            await page.evaluate(
              ({ width, cache }) => {
                const entries = performance.getEntriesByType(
                  'resource',
                ) as PerformanceResourceTiming[];
                const navigation = performance.getEntriesByType(
                  'navigation',
                )[0] as PerformanceNavigationTiming;
                return {
                  width,
                  cache,
                  usableMs: Math.round(performance.now()),
                  apiRequests: entries.filter((entry) =>
                    new URL(entry.name).pathname.startsWith('/api/'),
                  ).length,
                  wireBytes: entries.reduce(
                    (bytes, entry) => bytes + entry.transferSize,
                    navigation.transferSize,
                  ),
                };
              },
              { width, cache },
            ),
          );
          await page.screenshot({ path: info.outputPath(`overview-${width}.png`) });
          await page.goto('about:blank');
        }
      } finally {
        await context.close();
      }
    }
  }
  const percentile = (values: number[], p: number) =>
    [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
  const groups = [1366, 390].flatMap((width) =>
    ['cold', 'warm'].map((cache) => {
      const rows = output.filter((row) => row.width === width && row.cache === cache);
      return {
        width,
        cache,
        n: rows.length,
        p50Ms: percentile(
          rows.map((row) => row.usableMs),
          0.5,
        ),
        p95Ms: percentile(
          rows.map((row) => row.usableMs),
          0.95,
        ),
        p50ApiRequests: percentile(
          rows.map((row) => row.apiRequests),
          0.5,
        ),
        p50WireBytes: percentile(
          rows.map((row) => row.wireBytes),
          0.5,
        ),
      };
    }),
  );
  await info.attach('overview-baseline', {
    contentType: 'application/json',
    body: JSON.stringify(
      { mode: pilot ? 'first SSR KPI' : 'hydrated Overview', browserName, browserVersion: browser.version(), profile, groups, samples: output },
      null,
      2,
    ),
  });
  console.table(groups);
});
