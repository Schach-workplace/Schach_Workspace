import { randomUUID } from 'node:crypto';
import { makeOverview, type OverviewRead } from '../../shared/planning/overview';
import { expect, signIn, test } from './fixtures/workspace';

const url = '/w/c-schach/overview';

test.describe('Isolated authenticated Overview pilot', () => {
  test.skip(process.env.QA_SSR_PILOT !== '1', 'Requires the fresh SSR pilot origin and page-session API.');

  test('E14 E16 SSR sends a small founder summary to a page-authenticated request', async ({ request }) => {
    await signIn(request, 'founder');
    const session = (await request.storageState()).cookies.find(cookie => cookie.name === 'schach_page_session');
    expect(session).toMatchObject({ path: '/', httpOnly: true });
    const response = await request.get(url);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    const html = await response.text();
    expect(html).toContain('data-overview-snapshot');
    for (const label of ['Goals below target', 'Original commitments met', 'Budgets at risk', 'Waiting on you']) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('QA baseline primary sentinel');
    const credential = `schach_page_session=${session!.value}`;
    const duplicate = await request.get(url, { headers: { Cookie: `${credential}; ${credential}` } });
    expect(await duplicate.text()).not.toContain('data-overview-snapshot');
    const prefetch = await request.get(url, { headers: { Purpose: 'prefetch' } });
    expect(await prefetch.text()).not.toContain('data-overview-snapshot');
    const routerPrefetch = await request.get(url + '?_rsc=qa', {
      headers: { RSC: '1', 'Next-Router-Prefetch': '1' },
    });
    expect(routerPrefetch.headers()['cache-control']).toContain('no-store');
    expect(await routerPrefetch.text()).not.toContain('Goals below target');

    const logout = await request.post('/api/auth/logout');
    expect(logout.ok()).toBe(true);
    expect(await (await request.get(url)).text()).not.toContain('data-overview-snapshot');
  });

  for (const actor of ['founder', 'ceo', 'head', 'member'] as const) {
    test(`E15 compact projection matches complete Overview calculations for ${actor}`, async ({ request }) => {
      await signIn(request, actor);
      const base = '/api/companies/c-schach';
      const [lite, full, extra] = await Promise.all(['/planning/overview-summary', '/workspace', '/planning/overview']
        .map(path => request.get(base + path)));
      for (const response of [lite, full, extra]) expect(response.status()).toBe(200);
      const { workspace, extra: compact, generatedAt } = await lite.json();
      const now = new Date(generatedAt);
      const metricValues = (inputs: Parameters<typeof makeOverview>[0], read: OverviewRead) => {
        const result = makeOverview(inputs, read, now);
        return [...result.cards, ...result.more].map(({ label, value, hint }) => ({ label, value, hint }));
      };
      expect(metricValues(workspace, compact)).toEqual(metricValues(await full.json(), await extra.json()));
    });
  }

  test('E17 same path is private across isolated actors', async ({ browser, baseURL }) => {
    const authorized = await browser.newContext({ baseURL });
    const outsider = await browser.newContext({ baseURL });
    try {
      await Promise.all([signIn(authorized.request, 'founder'), signIn(outsider.request, 'outsider')]);
      const [yes, no] = await Promise.all([authorized.request.get(url), outsider.request.get(url)]);
      expect(await yes.text()).toContain('data-overview-snapshot');
      expect(await no.text()).not.toContain('data-overview-snapshot');
      const [allowedFlight, deniedFlight] = await Promise.all([authorized, outsider].map(context =>
        context.request.get(url + '?_rsc=qa', { headers: { RSC: '1' } }),
      ));
      for (const flight of [allowedFlight, deniedFlight]) {
        expect(flight.headers()['content-type']).toContain('text/x-component');
        expect(flight.headers()['cache-control']).toContain('no-store');
      }
      expect(await allowedFlight.text()).toContain('Goals below target');
      expect(await deniedFlight.text()).not.toContain('Goals below target');
      expect((await outsider.request.get('/api/companies/c-schach/planning/overview-summary')).status()).toBe(403);
    } finally {
      await Promise.all([authorized.close(), outsider.close()]);
    }
  });
  test('E17 Back clears Overview after a department head loses access', async ({ page, request }) => {
    const people = '/api/companies/c-schach/people';
    await signIn(request, 'founder');
    const email = 'overview-revocation-' + randomUUID() + '@workspace-qa.invalid';
    const password = 'FictionalOverviewQA!26';
    const created = await request.post(people, {
      data: { email, password, name: 'QA Overview Revocation', role: 'head', departmentId: 'd-eng' },
    });
    expect(created.ok()).toBe(true);
    const { id } = await created.json();
    try {
      const login = await page.request.post('/api/auth/login', { data: { email, password } });
      expect(login.ok()).toBe(true);
      expect(await (await page.request.get(url)).text()).toContain('data-overview-snapshot');
      await page.goto(url);
      await expect(page.getByRole('heading', { name: 'Department priorities' }).first()).toBeVisible();
      await page.goto('/w/c-schach/my-work');
      await expect(page.getByRole('heading', { name: 'My work', exact: true })).toBeVisible();

      const demoted = await request.patch(people + '/' + id, { data: { role: 'member' } });
      expect(demoted.ok()).toBe(true);
      await page.goBack();
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      await expect(page.locator('[data-overview-snapshot]')).toHaveCount(0);
      expect(await (await page.request.get(url)).text()).not.toContain('data-overview-snapshot');
    } finally {
      const disabled = await request.patch(people + '/' + id, { data: { active: false } });
      expect(disabled.ok()).toBe(true);
    }
  });

});
