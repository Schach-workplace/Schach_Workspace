import { bootstrap, company, enter, expect, test } from './fixtures/workspace';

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
