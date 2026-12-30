import type { APIRequestContext } from '@playwright/test';
import { company, expect, signIn, test } from './fixtures/workspace';

const taskTitle = 'QA baseline primary sentinel';

async function findSentinelTask(request: APIRequestContext) {
  let cursor = '';
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const response = await request.get(company + '/tasks?' + query.toString());
    expect(response.status()).toBe(200);
    const page = (await response.json()) as {
      tasks: { id: string; title: string }[];
      hasMore: boolean;
      cursor: string;
    };
    const match = page.tasks.find(({ title }) => title.includes(taskTitle));
    if (match) return match.id;
    cursor = page.hasMore ? page.cursor : '';
  } while (cursor);
  throw new Error('The seeded primary task is missing');
}

test('E02 opens an explicit legacy workspace task over the remembered tenant', async ({ page }) => {
  await signIn(page.request, 'founder');
  await page.addInitScript(() =>
    localStorage.setItem('schach.workspace.api.company', 'c-meridian'),
  );
  const taskId = await findSentinelTask(page.request);
  const path = '/w/c-schach/tasks/' + taskId;
  await page.goto('/#tasks?company=c-schach&task=' + taskId);
  await expect(page.getByRole('dialog')).toContainText(taskTitle);
  if (process.env.QA_CANONICAL_PATHS === '1') {
    await expect(page).toHaveURL(new RegExp(path + '$'));
    await page.reload();
    await expect(page.getByRole('dialog')).toContainText(taskTitle);
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/w\/c-schach\/tasks$/);

    await page.getByRole('textbox', { name: 'Search tasks', exact: true }).fill(taskTitle);
    await page.locator('.task-open').filter({ hasText: taskTitle }).click();
    await expect(page).toHaveURL(new RegExp(path + '$'));
    await expect(page.getByRole('dialog')).toContainText(taskTitle);
    await page.goBack();
    await expect(page).toHaveURL(/\/w\/c-schach\/tasks$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goForward();
    await expect(page.getByRole('dialog')).toContainText(taskTitle);
  }
});

test('E20 a built Vite fallback opens a canonical task bookmark', async ({ page }) => {
  test.skip(process.env.QA_VITE_ROLLBACK !== '1', 'Requires a built Vite rollback gateway.');
  await signIn(page.request, 'founder');
  const taskId = await findSentinelTask(page.request);
  await page.goto('/w/c-schach/tasks/' + taskId);
  await expect(page.getByRole('dialog')).toContainText(taskTitle);
  await expect(page).toHaveURL(/\/#tasks\?/);
});

test('E02 denies a link to an inaccessible workspace and offers an authorized destination', async ({
  page,
}) => {
  await signIn(page.request, 'outsider');
  const primaryRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith(company + '/')) {
      primaryRequests.push(request.url());
    }
  });
  const denial = page.getByRole('heading', { name: "You don't have access to this workspace." });
  await page.goto(
    process.env.QA_CANONICAL_PATHS === '1'
      ? '/w/c-schach/tasks/missing-id'
      : '/#tasks?company=c-schach&task=missing-id',
  );
  await expect(denial).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /Open.*Meridian/ }).click();
  await expect(page.getByRole('heading', { name: 'Department priorities' }).first()).toBeVisible();
  if (process.env.QA_CANONICAL_PATHS === '1') {
    await expect(page).toHaveURL(/\/w\/c-meridian\/overview$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/w\/c-schach\/tasks\/missing-id$/);
    await expect(denial).toBeVisible();
  }
  expect(primaryRequests).toEqual([]);
});

test('E02 keeps the workspace shell mounted across scoped menu navigation and Back', async ({
  page,
}) => {
  test.skip(process.env.QA_CANONICAL_PATHS !== '1', 'Canonical browser navigation requires Next.');
  await signIn(page.request, 'founder');
  await page.goto('/w/c-schach/tasks');
  const shell = page.locator('.app-shell');
  await expect(shell).toBeVisible();
  const original = await shell.elementHandle();
  const pageRequests: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() || new URL(request.url()).searchParams.has('_rsc')) {
      pageRequests.push(request.url());
    }
  });
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: 'Calendar', exact: true }).click();
  await expect(page).toHaveURL(/\/w\/c-schach\/calendar$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/w\/c-schach\/tasks$/);
  expect(await original!.evaluate((node) => node.isConnected)).toBe(true);
  expect(pageRequests).toEqual([]);
});

test('E02 legacy work links resolve to the correct company and view', async ({ page }) => {
  test.skip(process.env.QA_CANONICAL_PATHS !== '1', 'Requires the Next legacy URL bridge.');
  await signIn(page.request, 'founder');
  for (const [legacy, view, label] of [
    ['overview', 'overview', 'Overview'],
    ['/connect', 'connect', 'Connect'],
    ['inbox', 'inbox', 'Inbox'],
    ['report', 'reports', 'Reports'],
    ['finance', 'finance', 'Finance'],
  ] as const) {
    await page.goto('/#' + legacy + '?company=c-schach');
    await expect(page).toHaveURL(new RegExp('/w/c-schach/' + view + '$'));
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav.locator(`button[title="${label}"]`)).toHaveAttribute('aria-current', 'page');
  }
});
