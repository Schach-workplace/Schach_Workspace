import { randomBytes } from 'node:crypto';
import { accounts, company, expect, passwords, test } from './fixtures/workspace';

// Use a fresh, disposable --demo database for each run. Before starting the test:
// UPDATE users SET password_change_required=1 WHERE email='member@schach.demo';
// Set QA_INITIAL_PASSWORD=1, QA_BASE_URL and matching QA_DISPOSABLE_ORIGIN, then run
// playwright test e2e/temporary-password.spec.ts. The member's password changes.
test('E01 member sets a personal password and invalidates prior credentials', async ({
  baseURL,
  page,
  request,
}) => {
  test.skip(process.env.QA_INITIAL_PASSWORD !== '1', 'Requires a freshly seeded one-use member.');
  expect(process.env.QA_DISPOSABLE_ORIGIN).toBe(new URL(baseURL!).origin);
  const personal = 'Fixture-' + randomBytes(16).toString('hex') + '!';
  const login = (platform: string, password: string) =>
    request.post('/api/auth/mobile-login', {
      headers: { 'X-Schach-Client': platform + '/1.0.0 cap=1' },
      data: { email: accounts.member, password },
    });
  const initial = await login('ios', passwords.demo);
  expect(initial.status()).toBe(200);
  const { token, session } = await initial.json();
  expect(session.passwordChangeRequired).toBe(true);
  const headers = { Authorization: 'Bearer ' + token };
  expect((await request.get(company + '/bootstrap', { headers })).status()).toBe(403);

  await page.goto('/');
  await page.getByPlaceholder('Email or employee ID').fill(accounts.member);
  await page.getByPlaceholder('Enter your password').fill(passwords.demo);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Temporary password', { exact: true }).fill(passwords.demo);
  await dialog.getByLabel('New password', { exact: true }).fill(personal);
  await dialog.getByLabel('Repeat new password', { exact: true }).fill(personal);
  const changed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/password' && r.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Set password and continue' }).click();
  expect((await changed).status()).toBe(200);
  await expect(dialog).toBeHidden();
  const member = await page.request.get(company + '/bootstrap');
  expect(member.status()).toBe(200);
  expect((await member.json()).me.email).toBe(accounts.member);
  expect((await request.get('/api/auth/session', { headers })).status()).toBe(401);
  expect((await login('android', passwords.demo)).status()).toBe(401);
  const renewed = await login('android', personal);
  expect(renewed.status()).toBe(200);
  expect((await renewed.json()).session.passwordChangeRequired).toBeFalsy();
});
