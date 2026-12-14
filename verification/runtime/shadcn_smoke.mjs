// Run only against a disposable local demo server. This test creates a work request.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const base = new URL(process.env.SCHACH_SMOKE_URL);
assert.equal(base.hostname, '127.0.0.1');
assert.ok(process.argv.includes('--allow-demo-mutations'));
const playwright = await import(
  process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright'
);
const engine = process.env.SCHACH_BROWSER_ENGINE ?? 'chromium';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const browser = await playwright[engine].launch(executablePath ? { executablePath } : {});

const pages = new Map([
  ['overview', 'Your business, in focus.'],
  ['my-work', 'My work'],
  ['tasks', 'All tasks'],
  ['projects', 'Projects'],
  ['requests', 'Work requests'],
  ['calendar', 'Calendar'],
  ['workload', 'Workload'],
  ['goals', 'Goals'],
  ['finance', 'Budgets & expenses'],
  ['reports', 'Delivery reports'],
  ['people', 'People & organisation'],
  ['inbox', 'Inbox'],
  ['settings', 'Workspace settings'],
  ['connect', 'Connect'],
]);

const outcomes = [];
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(12000);
    try {
      const navigate = async (route) => {
        await page.goto(new URL(`/#${route}`, base).href, { waitUntil: 'domcontentloaded' });
        await page
          .getByRole('heading', { level: 1, name: pages.get(route), exact: true })
          .waitFor();
      };
      const button = (name) => page.getByRole('button', { name, exact: true });

      await page.goto(base.href, { waitUntil: 'domcontentloaded' });
      const email = page.getByLabel('Email address', { exact: true });
      assert.equal(await email.getAttribute('data-slot'), 'input');
      await email.fill('founder@schach.demo');
      await page.getByLabel('Password', { exact: true }).fill('SchachDemo!2026');
      await button('Sign in').click();
      await navigate('overview');
      if (viewport.width < 700) {
        await button('Open navigation').click();
        await page.getByRole('dialog', { name: 'Workspace navigation' }).waitFor();
        await button('Close navigation').click();
        await page
          .getByRole('dialog', { name: 'Workspace navigation' })
          .waitFor({ state: 'hidden' });
      }
      for (const route of pages.keys()) {
        await navigate(route);
        if (route === 'overview' || route === 'reports') {
          const chart = page.locator('[data-slot="chart"]').first();
          await chart.locator('.recharts-area').first().waitFor({ state: 'attached' });
          const bounds = await chart.boundingBox();
          assert.ok(bounds.width > 100 && bounds.height > 50, `${route} chart size`);
        }
        if (route === 'tasks') await page.locator('table[data-slot="table"]').first().waitFor();
      }

      await navigate('my-work');
      await button('Create task').click();
      const taskDialog = page.getByRole('dialog').last();
      await taskDialog.getByLabel('Task title', { exact: true }).fill('Browser task draft');
      const advanced = taskDialog.getByRole('button', {
        name: 'Dependencies, collaborators & recurring work',
      });
      assert.equal(await advanced.getAttribute('aria-expanded'), 'false');
      await advanced.click();
      assert.equal(await advanced.getAttribute('aria-expanded'), 'true');
      await taskDialog.getByLabel(/Depends on/).waitFor();
      await advanced.click();
      await taskDialog.getByLabel(/Depends on/).waitFor({ state: 'hidden' });
      await page.keyboard.press('Escape');
      await taskDialog.waitFor({ state: 'hidden' });

      await navigate('requests');
      await button('Request work').click();
      const dialog = page.getByRole('dialog', { name: 'Request work from another team' });
      const receivingTeam = dialog.getByLabel('Team that should do it');
      assert.equal(await receivingTeam.getAttribute('data-slot'), 'native-select');
      const neededBy = dialog.getByLabel(/Needed by/);
      const teamBounds = await receivingTeam.boundingBox();
      const dateBounds = await neededBy.boundingBox();
      assert.ok(Math.abs(teamBounds.width - dateBounds.width) <= 1, 'Date field fills its row');
      const option = receivingTeam.locator('option').last();
      await receivingTeam.selectOption(await option.getAttribute('value'));
      const submit = dialog.getByRole('button', { name: 'Send request' });
      assert.ok(await submit.isDisabled());
      const title = `shadcn browser work request ${Date.now()}`;
      await dialog.getByLabel('What do you need?').fill(title);
      const details = dialog.getByLabel('Details (optional)');
      assert.ok((await details.boundingBox()).height >= 75, 'Details shows multiple rows');
      await details.fill('Verify a request in the disposable demo.');
      assert.ok(await submit.isEnabled());
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (viewport.width > 700) {
        const saved = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith('/work-requests') &&
            response.request().method() === 'POST',
        );
        await submit.click();
        assert.ok((await saved).ok());
        await dialog.waitFor({ state: 'hidden' });
        await page
          .getByRole('article')
          .filter({ hasText: 'To ' })
          .getByRole('heading', { name: title, exact: true })
          .waitFor();
      } else {
        await dialog.getByRole('button', { name: 'Close dialog' }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
      if (viewport.width < 700) await button('Open navigation').click();
      await button('Sign out').click();
      const signOut = page.getByRole('alertdialog', { name: 'Sign out of Workspace?' });
      await signOut.getByRole('button', { name: 'Sign out', exact: true }).click();
      await button('Sign in').waitFor();
      assert.deepEqual(errors, []);
      outcomes.push({ engine, viewport: viewport.width, pages: pages.size, passed: true });
    } finally {
      await context.close();
    }
  }
  console.log(JSON.stringify(outcomes, null, 2));
} finally {
  await browser.close();
}
