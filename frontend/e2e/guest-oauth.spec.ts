import { company, expect, signIn, test } from './fixtures/workspace';

test.use({ serviceWorkers: 'block' });

for (const [view, endpoint, prefix] of [
  ['meet', '/api/meeting-guest/preview', 'cmg_'],
  ['external', '/api/external/invitation', 'xgi_'],
] as const) {
  test(`E08 ${view} opens without member discovery and keeps the invite out of the document request`, async ({
    page,
  }) => {
    const token = prefix + 'a'.repeat(64);
    await page.route('**' + endpoint, (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: 'invite_unavailable', message: 'Fictional invitation expired.' } },
      }),
    );
    const memberRequests: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path === '/api/auth/session' || path.startsWith('/api/companies/'))
        memberRequests.push(path);
    });
    const preview = page.waitForResponse(
      (response) => new URL(response.url()).pathname === endpoint,
    );
    const route = process.env.QA_CANONICAL_PATHS === '1' ? '/' + view : '/';
    const document = await page.goto(`${route}#/${view}?invite=${token}`);
    expect(document?.url()).not.toContain(token);
    expect((await preview).request().postDataJSON()).toEqual({ token });
    await expect(page).toHaveURL(new RegExp(`#/${view}$`));
    expect(memberRequests).toEqual([]);
  });
}

for (const cancelled of [false, true]) {
  test(`E08 calendar OAuth returns to the initiating company (${cancelled ? 'cancelled' : 'approved'})`, async ({
    page,
  }) => {
    await signIn(page.request, 'founder');
    await page.addInitScript(() => {
      sessionStorage.setItem('schach-calendar-pending', 'c-schach');
      localStorage.setItem('schach.workspace.api.company', 'c-meridian');
    });
    await page.route('**/connect/v2/features', (route) =>
      route.fulfill({
        json: { features: { workflowAutomation: false, calendarConnector: true } },
      }),
    );
    await page.route('**/connect/v2/calendar', (route) =>
      route.fulfill({
        json: { provider: 'mock', connection: null },
      }),
    );
    const callbacks: { path: string; body: unknown }[] = [];
    await page.route('**/connect/v2/calendar/callback', (route) => {
      callbacks.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      });
      return route.fulfill({ json: {} });
    });

    const query = cancelled
      ? 'state=fixture-state&error=access_denied&error_description=Fictional+provider+text'
      : 'state=fixture-state&code=fixture-code&scope=calendar';
    await page.goto('/?' + query);
    await expect(page.getByRole('button', { name: 'Connect calendar' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Switch company' })).toContainText('Schach');
    if (process.env.QA_CANONICAL_PATHS === '1')
      await expect(page).toHaveURL(/\/w\/c-schach\/settings$/);
    else await expect(page).toHaveURL(/\/#settings$/);
    expect(new URL(page.url()).search).toBe('');
    expect(callbacks).toEqual(
      cancelled
        ? []
        : [
            {
              path: company + '/connect/v2/calendar/callback',
              body: { code: 'fixture-code', state: 'fixture-state' },
            },
          ],
    );
    if (cancelled) {
      await expect(
        page.getByText('The calendar sign-in was cancelled. Nothing was connected.'),
      ).toBeVisible();
      await expect(page.getByText('Fictional provider text')).toHaveCount(0);
    }
  });
}
