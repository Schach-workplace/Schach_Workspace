// Calendar recovery, scheduling drafts and organizer identity in a disposable real workspace.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080');
assert(process.argv.includes('--allow-demo-mutations'));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.SCHACH_CHROMIUM || undefined, headless: true });

async function api(context, path, method = 'GET', data) {
  const response = await context.request.fetch(base + '/api' + path, { method, data, headers: { Origin: base } });
  assert(response.ok(), `${method} ${path.split('/').at(-1)} failed (${response.status()})`);
  return response.json();
}

async function identity(email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC', serviceWorkers: 'block' });
  return { context, session: await api(context, '/auth/login', 'POST', { email, password: 'SchachDemo!2026' }) };
}

async function meetingRow(page, title) {
  const row = page.locator('.meeting-row').filter({ hasText: title });
  if (!await row.count()) {
    await page.getByTitle(title, { exact: true }).first().click();
  }
  await row.waitFor();
  return row;
}

async function openOptions(row) {
  const button = row.getByRole('button', { name: 'Meeting options' });
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
}

async function checkFocus(page, trigger, dialog, ready) {
  await trigger.focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await ready();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction((element) => document.activeElement === element, await trigger.elementHandle());
}

try {
  const host = await identity('founder@schach.demo');
  const member = await identity('member@schach.demo');
  const successor = await identity('head@schach.demo');
  const company = host.session.companies[0].id;
  assert(member.session.companies.some((entry) => entry.id === company));
  assert(successor.session.companies.some((entry) => entry.id === company));
  const root = `/companies/${company}`;
  const title = `Calendar recovery ${Date.now()}`;
  const room = await api(host.context, `${root}/conversations`, 'POST', {
    kind: 'group', title, participantIds: [member.session.user.id, successor.session.user.id],
  });
  const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const meeting = await api(host.context, `${root}/meetings`, 'POST', {
    conversationId: room.id, retryKey: `calendar-${Date.now()}`, title, kind: 'one_time',
    timeZone: 'UTC', localStart: `${date}T23:30`, durationMinutes: 90, reminderMinutes: 10,
    inviteeIds: [member.session.user.id], callKind: 'audio',
  });
  const page = await host.context.newPage();
  await page.goto(base + '/#calendar');
  const schedule = page.getByRole('button', { name: 'Schedule meeting', exact: true });
  await schedule.click();
  const scheduleDialog = page.getByRole('dialog', { name: 'Schedule meeting' });
  const defaultDate = await scheduleDialog.getByLabel('Date', { exact: true }).inputValue();
  const defaultTime = await scheduleDialog.getByLabel('Time', { exact: true }).inputValue();
  assert(Date.parse(`${defaultDate}T${defaultTime}Z`) > Date.now(), 'Default scheduled start must be in the future');
  await scheduleDialog.getByLabel('Title', { exact: true }).fill('Unsent scheduling draft');
  await page.keyboard.press('Escape');
  await scheduleDialog.waitFor({ state: 'hidden' });
  await schedule.click();
  assert.equal(await scheduleDialog.getByLabel('Title', { exact: true }).inputValue(), 'Unsent scheduling draft');
  await scheduleDialog.getByRole('button', { name: 'Discard draft' }).click();
  assert.equal(await scheduleDialog.getByLabel('Title', { exact: true }).inputValue(), '');
  await scheduleDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  console.log('PASS scheduling draft survives Escape and can be discarded');

  const row = await meetingRow(page, title);
  const label = await row.locator('time').textContent();
  assert.match(label, /23:30–.+01:00/);
  console.log('PASS calendar shows the second date for overnight meeting');
  await openOptions(row);
  // Same-name fixture uses the real authorized room roster and distinct IDs.
  await page.route(base + '/api' + root + '/conversations/' + room.id, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.members = body.members.map((person) => person.userId === host.session.user.id ? person : { ...person, displayName: 'Duplicate name' });
    await route.fulfill({ response, json: body });
  });
  const rosterTrigger = row.getByRole('button', { name: 'Manage invitees' });
  const roster = page.getByRole('dialog', { name: 'Manage invitees' });
  await checkFocus(page, rosterTrigger, roster, async () => {
    const labels = await roster.locator('label.check-field').allTextContents();
    const duplicates = labels.filter((label) => label.includes('Duplicate name'));
    if (duplicates.length !== 2) {
      await roster.getByText(/Duplicate name · /).first().waitFor();
    }
    const current = (await roster.locator('label.check-field').allTextContents()).filter((label) => label.includes('Duplicate name'));
    assert.equal(current.length, 2);
    assert.notEqual(current[0], current[1]);
  });
  const transferTrigger = row.getByRole('button', { name: 'Transfer organizer' });
  await checkFocus(page, transferTrigger, page.getByRole('dialog', { name: 'Transfer organizer' }), async () => {
    await page.getByRole('combobox', { name: 'New organizer' }).waitFor();
  });
  console.log('PASS duplicate roster names are distinguishable and dialog focus is restored');

  await api(host.context, `${root}/conversations/${room.id}/leave`, 'POST', { transferTo: successor.session.user.id });
  const memberDetail = await api(member.context, `${root}/meetings/${meeting.id}`);
  assert.equal(!!memberDetail.canTakeOver, false);
  const recoveryPage = await successor.context.newPage();
  await recoveryPage.goto(base + '/#calendar');
  const orphan = await meetingRow(recoveryPage, title);
  await orphan.getByText('Organizer recovery available').waitFor();
  await openOptions(orphan);
  await orphan.getByRole('button', { name: 'Take over meeting' }).click();
  const takeover = recoveryPage.getByRole('dialog', { name: 'Take over meeting' });
  await takeover.getByRole('button', { name: 'Confirm takeover' }).click();
  await takeover.waitFor({ state: 'hidden' });
  await recoveryPage.waitForFunction(() => {
    const active = document.activeElement;
    return active?.tagName === 'H4' || active?.classList.contains('meeting-agenda');
  });
  const recovered = await api(successor.context, `${root}/meetings/${meeting.id}`);
  assert.equal(recovered.organizerId, successor.session.user.id);
  assert.equal(recovered.canManage, true);
  console.log('PASS authorized room owner discovers and recovers orphaned meeting; ordinary member cannot take over');
} finally {
  await browser.close();
}
