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
