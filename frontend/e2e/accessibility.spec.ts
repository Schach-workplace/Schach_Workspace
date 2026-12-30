import { enter, expect, test } from './fixtures/workspace';

test('E19 task editor and owner search work by keyboard at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page, 'founder', 'tasks');
  const create = page.getByRole('button', { name: /^(New task|Create task)$/i }).first();
  await create.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog');
  await expect(editor).toBeVisible();

  const owner = editor.getByRole('button', { name: 'Accountable owner', exact: true });
  await owner.focus();
  await page.keyboard.press('Enter');
  const search = page.getByPlaceholder('Search people', { exact: true });
  await expect(search).toBeFocused();
  await page.keyboard.type('Sameer');
  await expect(page.getByRole('option', { name: /Sameer/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(owner).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(create).toBeFocused();
});

test('E19 the CSV template is reachable by keyboard at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page, 'founder', 'tasks');
  const importTasks = page.getByRole('button', { name: 'Import CSV', exact: true });
  await importTasks.focus({ timeout: 8000 });
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Import tasks from CSV' });
  await expect(dialog).toBeVisible();
  const template = dialog.getByRole('button', { name: 'Download CSV template' });
  await template.focus();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await download).suggestedFilename()).toBe('schach-task-template.csv');
});
