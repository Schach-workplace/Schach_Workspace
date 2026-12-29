import { randomUUID } from 'node:crypto';
import { bootstrap, company, enter, expect, secondary, signIn, test } from './fixtures/workspace';

for (const view of ['calendar', 'my-work', 'tasks']) {
  test(`E03 keeps a task draft focused through a real refresh from ${view}`, async ({ page }) => {
    await enter(page, 'founder', view);
    await page
      .getByRole('button', { name: /^(New task|Create task)$/i })
      .first()
      .click();
    const input = page.getByPlaceholder('What needs to get done?');
    await input.fill('Fictional QA draft title');
    await input.evaluate((node) => (node as HTMLInputElement).setSelectionRange(4, 10));
    const original = await input.elementHandle();
    expect(original).not.toBeNull();
    await page.waitForResponse(
      (response) => response.url().endsWith(`${company}/bootstrap`) && response.ok(),
      {
        timeout: 43_000,
      },
    );
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Fictional QA draft title');
    expect(
      await original!.evaluate((node) => {
        const field = node as HTMLInputElement;
        return [field.isConnected, field.selectionStart, field.selectionEnd];
      }),
    ).toEqual([true, 4, 10]);
  });
}

test('E03 retries a committed task once after its save response is lost', async ({ page }) => {
  const tasks = company + '/tasks';
  const title = 'QA interrupted task ' + randomUUID();
  const submissions: { id: string; retryKey: string; status: number }[] = [];
  await enter(page, 'founder', 'tasks');
  await page.route('**' + tasks, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    const { id } = await response.json();
    const { retryKey } = route.request().postDataJSON();
    submissions.push({ id, retryKey, status: response.status() });
    if (submissions.length === 1) {
      // Commit with Go before dropping the response to the browser.
      return route.abort('connectionreset');
    }
    return route.fulfill({ response });
  });

  await page.getByRole('button', { name: /^(New task|Create task)$/i }).first().click();
  const editor = page.getByRole('dialog');
  const titleField = editor.getByPlaceholder('What needs to get done?');
  await titleField.fill(title);
  const deadline = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await editor.getByLabel(/^Deadline\s*\*?$/).fill(deadline);
  await editor.getByRole('button', { name: 'Create task', exact: true }).click();
  const retry = editor.getByRole('button', { name: 'Retry same submission' });
  await expect(retry).toBeVisible();
  await expect(titleField).toHaveValue(title);
  await retry.click();
  await expect(editor).toHaveCount(0);

  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({
    id: expect.any(String),
    retryKey: expect.any(String),
    status: 200,
  });
  expect(submissions[0].retryKey).not.toBe('');
  expect(submissions[1]).toEqual(submissions[0]);

  const matching: string[] = [];
  let cursor = '';
  do {
    const params = new URLSearchParams({ limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const response = await page.request.get(tasks + '?' + params);
    expect(response.status()).toBe(200);
    const list = (await response.json()) as {
      tasks: { id: string; title: string }[];
      cursor: string;
      hasMore: boolean;
    };
    matching.push(...list.tasks.filter((task) => task.title === title).map((task) => task.id));
    cursor = list.hasMore ? list.cursor : '';
  } while (cursor);
  expect(matching).toEqual([submissions[0].id]);
});

test('E06 a second session sees task changes and a different tenant cannot read them', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await enter(page, 'founder', 'tasks');
  expect((await bootstrap(page.request)).people.filter((person) => person.active)).toHaveLength(
    200,
  );
  const creator = await browser.newContext({ baseURL });
  const otherTenant = await browser.newContext({ baseURL });
  try {
    await signIn(creator.request, 'founder');
    await signIn(otherTenant.request, 'outsider');
    const title = `QA shared task ${randomUUID()}`;
    const listSearch = page.getByLabel('Search tasks', { exact: true });
    await listSearch.fill(title);
    const created = await creator.request.post(`${company}/tasks`, {
      data: {
        title,
        ownerId: 'u-member',
        departmentId: 'd-eng',
        status: 'todo',
        priority: 'medium',
      },
    });
    expect(created.status()).toBe(200);
    const { id } = await created.json();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 40_000 });
    const endpoint = `${company}/tasks/${id}`;
    const detail = await creator.request.get(endpoint);
    expect(detail.status()).toBe(200);
    const { task } = await detail.json();
    const updated = await creator.request.patch(endpoint, {
      data: { version: task.version, title: title + ' updated' },
    });
    expect(updated.status()).toBe(200);
    await expect(page.getByText(title + ' updated', { exact: true }).first()).toBeVisible({
      timeout: 40_000,
    });
    expect((await otherTenant.request.get(endpoint)).status()).toBe(403);
    expect((await otherTenant.request.get(`${secondary}/tasks/${id}`)).status()).toBe(404);
  } finally {
    await creator.close();
    await otherTenant.close();
  }
});
