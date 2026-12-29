import { randomUUID } from 'node:crypto';
import { bootstrap, company, enter, expect, signIn, test } from './fixtures/workspace';

test('E05 workload batches and searches the entire authorized capacity matrix', async ({
  page,
}) => {
  const summaryResponse = page.waitForResponse(
    (response) => response.url().includes('/planning/summary?') && response.status() === 200,
  );
  await enter(page, 'founder', 'workload');
  expect((await bootstrap(page.request)).people.filter((person) => person.active)).toHaveLength(
    200,
  );
  const { weeks } = (await (await summaryResponse).json()) as {
    weeks: { people: { id: string; name: string }[] }[];
  };
  const expected = new Map(
    weeks.flatMap((week) => week.people.map((person) => [person.id, person.name])),
  );
  expect(expected.size).toBeGreaterThanOrEqual(182);

  const matrix = page.locator('.planning-matrix');
  const rows = matrix.getByRole('rowheader');
  await expect(rows).toHaveCount(25);
  const search = page.getByRole('searchbox', { name: 'Search workload' });
  await search.fill('ZZ QA Final Capacity Engineering');
  await expect(rows).toHaveText(['ZZ QA Final Capacity']);
  await page.getByRole('combobox', { name: 'Weekly utilization' }).click();
  await page.getByRole('option', { name: 'Over 100%', exact: true }).click();
  await expect(rows).toHaveText(['ZZ QA Final Capacity']);
  await matrix
    .getByRole('button', { name: /Inspect work for ZZ QA Final Capacity.*8.*1 h/ })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toContainText('QA baseline primary sentinel');
  await page.keyboard.press('Escape');

  await search.fill('missing fictional worker');
  await expect(matrix.getByText('No people match these filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear list filters' }).click();
  for (let size = 25; size < expected.size; size += 25) {
    const next = Math.min(25, expected.size - size);
    await page.getByRole('button', { name: `Show ${next} more`, exact: true }).click();
    await expect(rows).toHaveCount(size + next);
  }
  expect((await rows.allTextContents()).sort()).toEqual([...expected.values()].sort());
  expect((await page.request.get(`${company}/bootstrap`)).ok()).toBeTruthy();
});

test('E15 founder metrics drill into a task updated from another session at 390 px', async ({
  page,
  request,
}) => {
  test.setTimeout(100_000);
  const suffix = randomUUID();
  const title = 'QA late delivery ' + suffix;
  const updatedTitle = 'QA updated late delivery ' + suffix;
  const dueDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await signIn(request, 'founder');
  const created = await request.post(`${company}/tasks`, {
    data: { title, dueDate, ownerId: 'u-member', departmentId: 'd-eng', status: 'todo' },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();

  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page, 'founder', 'overview');
  const metrics = page.getByRole('region', { name: 'Founder priorities' });
  for (const name of ['Delivery & deadlines', 'Workload & reviews', 'Blockers & changes']) {
    const group = metrics.getByRole('region', { name });
    await expect(group.getByRole('heading', { name })).toBeVisible();
    await expect(group.getByRole('button')).toHaveCount(5);
  }

  await metrics.getByRole('button', { name: /Inspect late tasks/ }).click();
  const details = metrics.getByRole('region', { name: 'Metric details' });
  const search = details.getByRole('searchbox', { name: 'Search metric details' });
  await search.fill(suffix);
  await expect(details.getByRole('button', { name: new RegExp(title) })).toBeVisible();
  const taskPath = `${company}/tasks/${id}`;
  const read = await request.get(taskPath);
  expect(read.ok()).toBe(true);
  const { task } = await read.json();
  const updated = await request.patch(taskPath, { data: { version: task.version, title: updatedTitle } });
  expect(updated.ok()).toBe(true);
  const row = details.getByRole('button', { name: new RegExp(updatedTitle) });
  await expect(row).toBeVisible({ timeout: 45_000 });
  await expect(search).toHaveValue(suffix);
  await row.click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName(updatedTitle);
});
