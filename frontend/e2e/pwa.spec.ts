import { expect, test } from './fixtures/workspace';

test('deployment serves the public PWA manifest and JavaScript worker', async ({ request }) => {
  const [manifest, worker] = await Promise.all([
    request.get('/manifest.json', { maxRedirects: 0 }),
    request.get('/sw.js', { maxRedirects: 0 }),
  ]);
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({ start_url: './', scope: './' });
  expect(worker.status()).toBe(200);
  expect(worker.headers()['content-type']).toMatch(/javascript/);
  expect(await worker.text()).toContain('addEventListener');
});

test('E10 new worker removes old Workspace cache and serves only generic HTML offline', async ({ page, context, request }) => {
  const worker = await request.get('/sw.js');
  test.skip(process.env.QA_BASELINE === '1', 'The Vite baseline retains its original worker.');
  expect(await worker.text()).toContain('workspace-offline');

  await page.goto('/offline.html');
  await page.evaluate(async () => {
    await (await caches.open('workspace-shell-v1')).put('/index.html', new Response('Legacy fixture HTML'));
    await (await caches.open('other-application')).put('/marker', new Response('Unrelated cache'));
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const names = await page.evaluate(() => caches.keys());
  expect(names).toContain('workspace-shell-v2');
  expect(names).toContain('other-application');
  expect(names).not.toContain('workspace-shell-v1');

  await page.evaluate(async () => { await fetch('/api/health'); });
  const paths = await page.evaluate(async () => (await (await caches.open('workspace-shell-v2')).keys())
    .map(item => new URL(item.url).pathname));
  expect(paths).toContain('/offline.html');
  expect(paths.some(path => path.startsWith('/api/') || path === '/' || path === '/index.html')).toBe(false);
  await context.setOffline(true);
  await page.goto('/w/c-schach/overview');
  await expect(page.getByRole('heading', { name: 'Workspace is offline' })).toBeVisible();
});
