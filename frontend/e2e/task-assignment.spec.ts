import { randomUUID } from 'node:crypto';
import { bootstrap, company, enter, expect, test } from './fixtures/workspace';

for (const width of [1366, 390]) {
  test(`E04 task assignment and planning round-trip at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await enter(page, 'founder', 'tasks');
    const fixture = await bootstrap(page.request);
    const sales = fixture.people.find((person) => person.email === 'sameer@schach.demo')!;
    const engineering = fixture.people.find((person) => person.email === 'member@schach.demo')!;
    expect(fixture.people.filter((person) => person.active)).toHaveLength(200);

    await page
      .getByRole('button', { name: /^(New task|Create task)$/i })
      .first()
      .click();
    const editor = page.getByRole('dialog');
    const title = `QA assignment ${randomUUID()}`;
    await editor.getByPlaceholder('What needs to get done?').fill(title);
    const owner = editor.getByRole('button', { name: 'Accountable owner', exact: true });
    const department = editor.getByRole('button', { name: 'Department', exact: true });
    await owner.click();
    await page.getByPlaceholder('Search people', { exact: true }).fill(sales.name);
    await page.getByRole('option', { name: sales.name, exact: true }).click();
    await expect(department).toContainText('Sales');
    await department.click();
    await page.getByPlaceholder('Search departments').fill('Engineering');
    await page.getByRole('option', { name: 'Engineering', exact: true }).click();
    await owner.click();
    await expect(page.getByRole('option', { name: sales.name, exact: true })).toHaveCount(0);
    await page.getByPlaceholder('Search people', { exact: true }).fill(engineering.name);
    await page.getByRole('option', { name: engineering.name, exact: true }).click();

    await editor.getByRole('button', { name: /^Who will help the owner/ }).click();
    await page.getByPlaceholder('Search by name or department').fill(sales.name);
    await page.getByRole('option', { name: new RegExp(sales.name) }).click();
    await editor.getByRole('button', { name: 'Depends on', exact: true }).click();
    await page.getByPlaceholder('Search by task name or ID').fill('blocked prerequisite');
    await page.getByRole('option', { name: /blocked prerequisite/ }).click();
    await editor.getByLabel(/^Estimated effort/).fill('5');
    await editor.getByLabel(new RegExp(`^${sales.name} .*hours`)).fill('2');
    await editor.getByRole('switch', { name: 'Repeat this task' }).click();
    const deadline = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await editor.getByLabel('First deadline').fill(deadline);
    const approval = editor.getByRole('checkbox', {
      name: 'Require independent approval before completion',
    });
    await expect(approval).not.toBeChecked();

    const posted = page.waitForResponse(
      (response) =>
        response.url().endsWith(`${company}/tasks`) && response.request().method() === 'POST',
    );
    await editor.getByRole('button', { name: 'Create task', exact: true }).click();
    const response = await posted;
    expect(response.status()).toBe(200);
    const { id } = await response.json();
    const read = await page.request.get(`${company}/tasks/${id}`);
    expect(read.status()).toBe(200);
    const { task } = await read.json();
    expect(task).toMatchObject({
      title,
      ownerId: engineering.id,
      departmentId: 'd-eng',
      collaborators: [sales.id],
      dependencies: [expect.any(String)],
      recurrence: 'weekly',
      estimatedHours: 5,
      collaboratorHours: { [sales.id]: 2 },
      requiresApproval: false,
      dueDate: deadline,
    });

    const range = new URLSearchParams({ from: task.startDate || deadline, to: deadline });
    const summary = await page.request.get(`${company}/planning/summary?${range}`);
    expect(summary.ok()).toBe(true);
    const { projectionBasis } = await summary.json();
    for (const [person, hours] of [[engineering, 3], [sales, 2]] as const) {
      const query = new URLSearchParams(range);
      query.set('projectionBasis', projectionBasis);
      query.set('personId', person.id);
      query.set('category', 'scheduled');
      query.set('limit', '100');
      const drill = await page.request.get(`${company}/planning/tasks?${query}`);
      expect(drill.ok()).toBe(true);
      const { tasks } = await drill.json();
      expect(tasks).toContainEqual(expect.objectContaining({ id, remainingHours: hours }));
    }
  });
}
