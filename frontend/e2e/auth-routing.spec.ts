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
import { randomUUID } from 'node:crypto';
import { totp } from '../../scripts/mobile-e2e/seed/totp.mjs';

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
  ignoreHTTPSErrors,
}) => {
  for (const actor of ['founder', 'finance', 'viewer', 'outsider'] as const) {
    const context = await browser.newContext({ baseURL, ignoreHTTPSErrors });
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

test('E01 prompts for MFA and accepts a recovery code only once', async ({ page, request }) => {
  test.skip(process.env.QA_MFA !== '1', 'Requires a disposable API configured with its own MFA key.');
  await signIn(request, 'founder');
  const people = `${company}/people`;
  const email = `mfa-${randomUUID()}@workspace-qa.invalid`;
  const password = 'FictionalRecoveryQA!26';
  const created = await request.post(people, {
    data: { email, password, name: 'QA Recovery Account', role: 'member', departmentId: 'd-eng' },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  try {
    const login = await page.request.post('/api/auth/login', { data: { email, password } });
    expect(login.ok()).toBe(true);
    const setup = await page.request.post('/api/auth/mfa/setup', { data: { password } });
    expect(setup.ok()).toBe(true);
    const { secret } = await setup.json();
    const confirmed = await page.request.post('/api/auth/mfa/confirm', { data: { code: totp(secret) } });
    expect(confirmed.ok()).toBe(true);
    const { recoveryCodes } = await confirmed.json();
    expect((await page.request.post('/api/auth/logout')).ok()).toBe(true);

    for (const used of [false, true]) {
      await page.goto('/');
      await page.getByLabel('Email address or employee ID').fill(email);
      await page.locator('#sign-in-password').fill(password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Verify your sign-in' })).toBeVisible();
      expect((await page.request.get('/api/auth/session')).status()).toBe(401);
      await page.getByRole('button', { name: 'Use a recovery code' }).click();
      await page.getByLabel('Recovery code').fill(recoveryCodes[0]);
      await page.getByRole('button', { name: 'Verify and sign in' }).click();
      if (used) {
        await expect(page.getByText(/invalid or already used/i)).toBeVisible();
        expect((await page.request.get('/api/auth/session')).status()).toBe(401);
      } else {
        await expect(page.getByRole('heading', { name: 'My work', exact: true }).first()).toBeVisible();
        expect((await bootstrap(page.request)).me.email).toBe(email);
        expect((await page.request.post('/api/auth/logout')).ok()).toBe(true);
      }
    }
  } finally {
    expect((await request.patch(`${people}/${id}`, { data: { active: false } })).ok()).toBe(true);
  }
});

test('E02 legacy recovery links keep their secrets out of document and query URLs', async ({ page }) => {
  const token = (randomUUID() + randomUUID()).replaceAll('-', '');
  const leaked: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if ((url.pathname + url.search).includes(token)) leaked.push(url.pathname);
  });
  const preview = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/invitations/preview',
  );
  await page.goto('/#/invitation?token=' + token);
  const invite = await preview;
  expect(invite.status()).toBe(400);
  expect(invite.request().postDataJSON()).toEqual({ token });
  await expect(page.getByRole('heading', { name: 'This invitation is not available' })).toBeVisible();

  await page.goto('/#/reset-password?token=' + token);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  const password = 'FictionalExpiredReset!26';
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Repeat new password', { exact: true }).fill(password);
  const confirmation = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/auth/password-reset/confirm',
  );
  await page.getByRole('button', { name: 'Change password' }).click();
  const result = await confirmation;
  expect(result.status()).toBe(400);
  expect(result.request().postDataJSON()).toEqual({ token, password });
  await expect(page.getByRole('alert').filter({ hasText: /expired or was already used/i })).toBeVisible();
  expect(leaked).toEqual([]);
});
