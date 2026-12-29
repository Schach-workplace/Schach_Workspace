import { company, expect, secondary, signIn, test } from './fixtures/workspace';

test.use({ launchOptions: { args: ['--mute-audio'] }, serviceWorkers: 'block' });

test('E09 keeps the ringing host across same-company history and clears it on scope change', async ({
  page,
}) => {
  test.skip(
    process.env.QA_CANONICAL_PATHS !== '1',
    'Requires the canonical Next workspace router.',
  );
  await signIn(page.request, 'founder');
  const session = await page.request.get('/api/auth/session');
  expect(session.status()).toBe(200);
  const { user } = (await session.json()) as { user: { id: string } };
  const invitation = {
    id: 'qa-local-call',
    conversationId: 'qa-local-room',
    kind: 'audio',
    state: 'active',
    version: 1,
    createdBy: 'qa-caller',
    createdAt: new Date().toISOString(),
    callerName: 'QA Fixture Caller',
  };
  let ringing = false;
  const callWrites: string[] = [];
  await page.route('**/calls/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') {
      callWrites.push(path);
      return route.abort();
    }
    if (path === company + '/calls/incoming' || path === secondary + '/calls/incoming') {
      return route.fulfill({
        json: { calls: path.startsWith(company + '/') && ringing ? [invitation] : [] },
      });
    }
    return route.continue();
  });

  await page.goto('/w/c-meridian/overview');
  const switcher = page.getByRole('combobox', { name: 'Switch company' });
  await switcher.click();
  await page.getByRole('option', { name: /Schach/ }).click();
  await expect(page).toHaveURL(/\/w\/c-schach\/overview$/);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: 'Calendar', exact: true }).click();
  await nav.getByRole('button', { name: 'All tasks', exact: true }).click();
  await expect(page).toHaveURL(/\/w\/c-schach\/tasks$/);

  ringing = true;
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent('schach-work-event', {
          detail: { company: 'c-schach', user: id, kind: 'call_started' },
        }),
      ),
    user.id,
  );
  const prompt = page.getByRole('alertdialog', { name: 'Incoming voice call' });
  await expect(prompt).toContainText('QA Fixture Caller', { timeout: 20_000 });
  const original = await prompt.elementHandle();

  for (const view of ['calendar', 'overview']) {
    await page.goBack();
    await expect(page).toHaveURL(new RegExp('/w/c-schach/' + view + '$'));
    await expect(prompt).toBeVisible();
    expect(await original!.evaluate((node) => node.isConnected)).toBe(true);
  }

  const secondaryPoll = page.waitForResponse(
    (response) => new URL(response.url()).pathname === secondary + '/calls/incoming',
  );
  await page.goBack();
  await expect(page).toHaveURL(/\/w\/c-meridian\/overview$/);
  expect((await secondaryPoll).ok()).toBe(true);
  await expect(prompt).toHaveCount(0);
  expect(await original!.evaluate((node) => node.isConnected)).toBe(false);
  expect(callWrites).toEqual([]);
});
