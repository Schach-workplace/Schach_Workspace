const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const sample = require('../frontend/src/data/sample.json');

// Run Vite in API mode on port 5194. Only local fixture data is used.
async function run(browser, view, width, edit = false) {
  const page = await browser.newPage({ viewport: { width, height: 780 } });
  const data = structuredClone(sample.workspaces[0]);
  data.readBasis = 'initial';
  const task = data.tasks[0];
  if (edit) {
    task.ownerId = data.me.id;
    task.createdBy = data.me.id;
    task.status = 'todo';
  }
  const session = { user: data.me, companies: [data.company] };
  let polls = 0,
    calls = 0,
    details = 0;
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const enabled = view === 'my-work';
  let upgrades = 0;
  let stream;
  await page.routeWebSocket(/connect\/v2\/stream/, (ws) => {
    upgrades++;
    stream = ws;
    if (!enabled) return ws.close();
    ws.send(JSON.stringify({ v: 2, type: 'hello', heartbeatMs: 25000 }));
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let value = {
      nodes: [],
      edges: [],
      templates: [],
      weeks: [],
      meetings: [],
      items: [],
      notifications: [],
    };
    if (path.endsWith('/auth/session')) value = session;
    if (path.endsWith('/bootstrap')) {
      polls++;
      value = { ...data, tasks: [], expenses: [], financeEvents: [] };
    }
    if (path.endsWith('/tasks')) value = { tasks: [task], hasMore: false };
    if (path.endsWith('/tasks/' + task.id)) {
      details++;
      value = { task, people: [] };
    }
    if (path.endsWith('/expenses')) value = { expenses: [], hasMore: false };
    if (path.endsWith('/finance/events')) value = { financeEvents: [] };
    if (path.endsWith('/calls/incoming')) {
      calls++;
      value = { calls: [] };
    }
    if (path.endsWith('/capabilities')) value = { release: { enabled } };
    if (path.endsWith('/stream')) return route.fulfill({ status: 404 });
    await new Promise((resolve) => setTimeout(resolve, 65));
    await route.fulfill({ json: value });
  });
  await page.addInitScript(() => {
    const interval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) =>
      interval(fn, ms === 30000 ? 2500 : ms === 3000 ? 250 : ms, ...args);
  });
  await page.goto((process.env.QA_BASE_URL || 'http://127.0.0.1:5194/') + '#' + view);
  page.setDefaultTimeout(20000);
  await page.locator('main').waitFor();
  const open = page.getByRole('button', { name: /^(New task|Create task)$/i }).first();
  if (edit) await page.locator('.task-open').first().click();
  else await open.click();
  const input = page.locator('.task-title-input');
  const checklist = page.getByLabel('New checklist item');
  const deadline = page.locator('.task-sheet input[type=date]').last();
  if (!edit) {
    await checklist.fill('Confirm quantity');
    await deadline.fill('2030-11-20');
  }
  await input.fill('Draft title');
  await input.evaluate((el) => {
    el.setSelectionRange(2, 5);
    window.original = el;
    window.blurs = 0;
    el.addEventListener('blur', () => window.blurs++);
  });
  const before = { polls, calls, details };
  const sheet = page.locator('.sheet-scroll');
  const scroll = await sheet.evaluate((el) => ((el.scrollTop = 50), el.scrollTop));
  assert.ok(scroll > 0);
  const check = async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(
      await input.evaluate((el) => [
        el === window.original,
        document.activeElement === el,
        el.selectionStart,
        el.selectionEnd,
        el.value,
        window.blurs,
        document.querySelector('.sheet-scroll').scrollTop,
      ]),
      [true, true, 2, 5, 'Draft title', 0, scroll],
    );
  };
  await check();
  data.people[1].title += ' II';
  data.people[1].membershipVersion++;
  // The Go bootstrap test verifies this profile edit keeps the same readBasis.
  await page.waitForTimeout(5600);
  await check();
  assert.ok(polls >= before.polls + 2);
  if (enabled) {
    assert.equal(upgrades, 1);
    const incoming = page.waitForRequest(/calls\/incoming/);
    stream.send(JSON.stringify({
      v: 2, type: 'hint', eventKind: 'call_started', conversationId: 'qa',
      eventId: 'qa-hint', eventSequence: 1,
    }));
    await incoming;
    await stream.close({ code: 1012, reason: 'Test drain' });
    const timeout = Date.now() + 10000;
    while (upgrades === 1 && Date.now() < timeout) await page.waitForTimeout(100);
    await page.waitForTimeout(300);
    await check();
  } else {
    assert.ok(calls >= before.calls + 3);
  }
  if (!edit) {
    assert.equal(await checklist.inputValue(), 'Confirm quantity');
    assert.equal(await deadline.inputValue(), '2030-11-20');
    if (view === 'calendar' && width > 600) {
      const status = page.getByRole('combobox', { name: /^Status/ });
      await status.click();
      const option = page.getByRole('option').first();
      await option.waitFor();
      await page.waitForTimeout(2800);
      assert.ok(await option.isVisible());
      await page.keyboard.press('Escape');
      await input.focus();
    }
  }
  assert.equal(upgrades, enabled ? 2 : 0);
  if (edit) {
    const button = page.locator('.task-sheet button').first();
    await button.focus();
    const n = details;
    await page.waitForTimeout(2800);
    assert.ok(details > n);
    assert.ok(await input.evaluate((el) => el === window.original));
    await page.waitForTimeout(300);
    assert.ok(await input.evaluate((el) => el === window.original && el.value === 'Draft title'));
  }
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')));
  if (view === 'calendar') {
    await page.goBack();
    await input.waitFor({ state: 'detached' });
    await page.goForward();
    assert.equal(await input.count(), 0);
  } else {
    data.readBasis = 'revoked-access';
    data.me.role = 'viewer';
    data.me.memberAccessEpoch++;
    await page.waitForFunction(() => !window.original.isConnected);
    assert.equal(await page.locator('input[value="Draft title"]').count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log(view, width, edit ? 'edit' : 'create', { polls, calls, details, upgrades });
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.QA_CHANNEL || 'msedge' });
  try {
    await run(browser, 'calendar', 1366);
    await run(browser, 'tasks', 1366, true);
    await Promise.all([
      run(browser, 'tasks', 1366),
      run(browser, 'my-work', 1366),
      run(browser, 'calendar', 390),
    ]);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
