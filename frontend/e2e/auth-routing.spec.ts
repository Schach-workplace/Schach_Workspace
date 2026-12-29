import {
  accounts,
  bootstrap,
  company,
  destination,
  expect,
  secondary,
  signIn,
  test,
} from './fixtures/workspace';

for (const [actor, heading] of [
  ['founder', 'Founder priorities'],
  ['ceo', 'Executive priorities'],
  ['head', 'Department priorities'],
  ['member', 'My work'],
] as const) {
  test(`E01 ${actor} signs in, reloads and signs out`, async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email address or employee ID').fill(accounts[actor]);
    await page.locator('#sign-in-password').fill('SchachDemo!2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    expect((await bootstrap(page.request)).me.role).toBe(actor);
    await page.reload();
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).first().click();
    await page
      .getByRole('alertdialog', { name: 'Sign out of Workspace?' })
      .getByRole('button', { name: 'Sign out' })
      .click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    expect((await page.request.get(`${company}/bootstrap`)).status()).toBe(401);
  });
}

test('E01 company membership authorizes each role and denies the other company', async ({
  browser,
  baseURL,
}) => {
  for (const actor of ['founder', 'finance', 'viewer', 'outsider'] as const) {
    const context = await browser.newContext({ baseURL });
    try {
      await signIn(context.request, actor);
      if (actor === 'outsider') {
        expect((await context.request.get(`${company}/bootstrap`)).status()).toBe(403);
        expect((await bootstrap(context.request, secondary)).me.role).toBe('head');
      } else {
        expect((await bootstrap(context.request)).me.role).toBe(actor);
        expect((await context.request.get(`${secondary}/bootstrap`)).status()).toBe(
          actor === 'founder' ? 200 : 403,
        );
      }
    } finally {
      await context.close();
    }
  }
});

test('E01 member opening Overview lands on My Work', async ({ page }) => {
  await signIn(page.request, 'member');
  await page.goto(destination('overview'));
  await expect(page.getByRole('heading', { name: 'My work', exact: true }).first()).toBeVisible();
});
