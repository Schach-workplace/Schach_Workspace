import { randomUUID } from 'node:crypto';
import { makeOverview, type OverviewRead } from '../../shared/planning/overview';
import { expect, signIn, test } from './fixtures/workspace';

const url = '/w/c-schach/overview';

test.describe('Isolated authenticated Overview pilot', () => {
  test.skip(process.env.QA_SSR_PILOT !== '1', 'Requires the fresh SSR pilot origin and page-session API.');

  test('E14 E16 SSR sends a small founder summary to a page-authenticated request', async ({ request, baseURL }) => {
    await signIn(request, 'founder');
    const session = (await request.storageState()).cookies.find(cookie => cookie.name === 'schach_page_session');
    expect(session).toMatchObject({ path: '/', httpOnly: true, secure: baseURL!.startsWith('https:') });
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

  test('E14 legacy cookies retain CSR and cannot override the page identity', async ({
    playwright, browser, baseURL, ignoreHTTPSErrors,
  }) => {
    const founder = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors });
    const member = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors });
    try {
      await signIn(founder, 'founder');
      await signIn(member, 'member');
      const pageToken = (await founder.storageState()).cookies.find(c => c.name === 'schach_page_session');
      const memberToken = (await member.storageState()).cookies.find(c => c.name === 'schach_page_session');
      expect(pageToken).toBeDefined();
      expect(memberToken).toBeDefined();
      const legacy = 'schach_session=' + memberToken!.value;
      const page = 'schach_page_session=' + pageToken!.value;
      const authSession = '/api/auth/session';

      const legacyApi = await founder.get(authSession, { headers: { Cookie: legacy } });
      expect(legacyApi.status()).toBe(200);
      expect((await legacyApi.json()).user.id).toBe('u-member');
      const legacyPage = await founder.get(url, { headers: { Cookie: legacy } });
      expect(legacyPage.status()).toBe(200);
      const html = await legacyPage.text();
      expect(html).toContain('Workspace');
      expect(html).not.toContain('data-overview-snapshot');
      const legacyBrowser = await browser.newContext({
        baseURL, ignoreHTTPSErrors,
        storageState: { cookies: [{ ...memberToken!, name: 'schach_session', path: '/api' }], origins: [] },
      });
      try {
        const tab = await legacyBrowser.newPage();
        await tab.goto(url);
        await expect(tab.getByRole('heading', { name: 'My work', exact: true }).first()).toBeVisible();
      } finally {
        await legacyBrowser.close();
      }

      const bothApi = await founder.get(authSession, { headers: { Cookie: legacy + '; ' + page } });
      expect(bothApi.status()).toBe(200);
      expect((await bothApi.json()).user.id).toBe('u-founder');

      const invalid = legacy + '; schach_page_session=' + '0'.repeat(64);
      expect((await founder.get(authSession, { headers: { Cookie: invalid } })).status()).toBe(401);
      const invalidPage = await founder.get(url, { headers: { Cookie: invalid } });
      expect(invalidPage.status()).toBe(200);
      const invalidHtml = await invalidPage.text();
      expect(invalidHtml).toContain('Workspace');
      expect(invalidHtml).not.toContain('data-overview-snapshot');

      const logout = await founder.post('/api/auth/logout');
      const cleared = logout.headersArray()
        .filter(header => header.name.toLowerCase() === 'set-cookie')
        .map(header => header.value);
      expect(logout.status()).toBe(200);
      expect(cleared).toEqual(expect.arrayContaining([
        expect.stringMatching(/^schach_session=; Path=\/api;/),
        expect.stringMatching(/^schach_page_session=; Path=\/;/),
      ]));
    } finally {
      await Promise.all([founder.dispose(), member.dispose()]);
    }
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

  test('E17 same path is private across isolated actors', async ({ browser, baseURL, ignoreHTTPSErrors }) => {
    const authorized = await browser.newContext({ baseURL, ignoreHTTPSErrors });
    const outsider = await browser.newContext({ baseURL, ignoreHTTPSErrors });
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
