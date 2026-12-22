// Real browser acceptance for the meeting invitation, guest lobby and history.
// Run only against a disposable fictional loopback server with LiveKit enabled.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080');
assert(process.argv.includes('--allow-demo-mutations'));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const captures = process.env.SCHACH_MEETING_CAPTURE_DIR;
const browser = await chromium.launch({
  executablePath: process.env.SCHACH_CHROMIUM || undefined,
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const narrow = { width: 320, height: 640 };

async function api(context, path, method = 'GET', data) {
  const result = await context.request.fetch(base + '/api' + path, { method, data, headers: { Origin: base } });
  assert(result.ok(), `${method} ${path.split('/').at(-1)} failed (${result.status()})`);
  return result.json();
}

async function login(context, email) {
  return api(context, '/auth/login', 'POST', { email, password: 'SchachDemo!2026' });
}

async function capture(page, locator, name) {
  await locator.waitFor({ state: 'visible' });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (captures) {
    await mkdir(captures, { recursive: true });
    await page.screenshot({ path: join(captures, `${name}.png`) });
  }
  const geometry = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      width: innerWidth, height: innerHeight, scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth, documentWidth: document.documentElement.scrollWidth,
    };
  });
  assert(geometry.left >= -1 && geometry.right <= geometry.width + 1 && geometry.top >= -1,
    `${name} overflows viewport: ${JSON.stringify(geometry)}`);
  if (await locator.getAttribute('role') === 'dialog') {
    assert(geometry.bottom <= geometry.height + 1, `${name} extends below the dialog viewport`);
  }
  if (geometry.documentWidth > geometry.width + 1) {
    console.log('Overflow candidates', await page.evaluate(() => [...document.querySelectorAll('body *')].filter((element) => element.getBoundingClientRect().right > innerWidth + 1).slice(0, 12).map((element) => ({ tag: element.tagName, className: element.getAttribute('class'), right: Math.round(element.getBoundingClientRect().right) }))));
  }
  assert(geometry.scrollWidth <= geometry.clientWidth + 1 && geometry.documentWidth <= geometry.width + 1,
    `${name} has horizontal scrolling: ${JSON.stringify(geometry)}`);
  console.log(`PASS ${name} (${geometry.width}×${geometry.height})`);
}

async function responsive(page, locator, name) {
  const viewports = [['desktop', desktop], ['mobile', mobile], ['narrow', narrow]];
  if (name === 'guest-lobby') {
    viewports.push(['small', { width: 360, height: 640 }], ['landscape', { width: 844, height: 390 }], ['small-landscape', { width: 667, height: 375 }]);
  }
  for (const [label, viewport] of viewports) {
    await page.setViewportSize(viewport);
    await capture(page, locator, `${name}-${label}`);
    if (name === 'guest-lobby' && label !== 'desktop') {
      const layout = await locator.evaluate((element) => {
        const leave = element.querySelector('.guest-meeting-actions button');
        const actions = element.querySelector('.guest-meeting-actions');
        const status = element.querySelector('[role="status"]');
        const button = leave.getBoundingClientRect();
        return { top: status.getBoundingClientRect().top, bottom: button.bottom, height: button.height, width: button.width, availableWidth: actions.getBoundingClientRect().width, viewportHeight: innerHeight };
      });
      assert(layout.top < layout.viewportHeight * 0.6, `${label}: guest waiting status sits too low`);
      assert(layout.bottom <= layout.viewportHeight + 1 && layout.height >= 44 && Math.abs(layout.width - layout.availableWidth) <= 2,
        `${label}: Leave button must fit on screen at full width: ${JSON.stringify(layout)}`);
    }
  }
  await page.setViewportSize(desktop);
}

try {
  const hostContext = await browser.newContext({ viewport: desktop, permissions: ['clipboard-read', 'clipboard-write'], serviceWorkers: 'block' });
  const memberContext = await browser.newContext();
  const host = await login(hostContext, 'founder@schach.demo');
  const member = await login(memberContext, 'member@schach.demo');
  const company = host.companies[0].id;
  assert(member.companies.some((entry) => entry.id === company));
  const root = `/companies/${company}`;
  const title = `Meeting dialogs ${Date.now()}`;
  const room = await api(hostContext, `${root}/conversations`, 'POST', {
    kind: 'group', title, participantIds: [member.user.id],
  });
  const meeting = await api(hostContext, `${root}/meetings`, 'POST', {
    conversationId: room.id, retryKey: `dialogs-${Date.now()}`, title, kind: 'instant',
    timeZone: 'UTC', durationMinutes: 30, inviteeIds: [], callKind: 'video',
  });
  assert(meeting.callId && meeting.occurrences[0]?.id);
  const meetingPath = `${root}/meetings/${meeting.id}`;

  const page = await hostContext.newPage();
  // Capture the Web Share payload without invoking external OS applications.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (payload) => { window.__meetingQAShare = payload; } });
  });
  await page.goto(`${base}/#calendar`);
  const meetingRow = page.locator('.meeting-row').filter({ hasText: title });
  await meetingRow.getByRole('button', { name: /^(Start|Join) meeting$/ }).click();
  await page.locator('.meeting-prejoin').getByRole('button', { name: /^(Join now|Join meeting)$/ }).click();
  await page.locator('.connect-call-screen').waitFor();
  await page.getByRole('button', { name: 'Invite people', exact: true }).click();
  const invite = page.getByRole('dialog', { name: 'Invite people' });
  const person = invite.getByRole('button', { name: member.user.name, exact: true });
  await person.waitFor();
  await responsive(page, invite, 'invite-members');
  await invite.getByRole('searchbox', { name: 'Find a person' }).fill(member.user.name);
  await person.click();
  assert.equal(await person.getAttribute('aria-pressed'), 'true');
  assert.equal(await invite.getByRole('button', { name: 'Invite', exact: true }).getAttribute('data-variant'), 'default');
  await capture(page, invite, 'invite-selected-desktop');
  await invite.getByRole('button', { name: 'Invite', exact: true }).click();
  await invite.waitFor({ state: 'hidden' });
  const invited = await api(hostContext, meetingPath);
  assert(invited.invitees.some((entry) => entry.userId === member.user.id));
  console.log('PASS selected conversation member invited through the real occurrence UI');

  await page.setViewportSize(mobile);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  console.log('Meeting room baseline mobile width', await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth })));
  await page.setViewportSize(desktop);

  await page.getByRole('button', { name: 'Invite people', exact: true }).click();
  await invite.getByRole('button', { name: 'Guest link', exact: true }).click();
  await page.setViewportSize(narrow);
  await capture(page, invite, 'invite-guest-form-narrow');
  await invite.getByRole('button', { name: 'Create guest link' }).click();
  const linkInput = invite.getByRole('textbox', { name: 'Guest link', exact: true });
  await linkInput.waitFor();
  const guestLink = await linkInput.inputValue();
  assert.equal(new URL(guestLink).origin, base);
  assert(guestLink.includes('/#/meet?invite='));
  await capture(page, invite, 'invite-guest-created-narrow');
  await invite.getByRole('button', { name: 'Copy link' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), guestLink);
  assert.equal(await invite.getByRole('button', { name: 'Share link' }).getAttribute('data-variant'), 'default');
  await invite.getByRole('button', { name: 'Share link' }).click();
  assert.equal(await page.evaluate(() => window.__meetingQAShare.url), guestLink);
  await invite.getByRole('button', { name: 'Members', exact: true }).click();
  await invite.getByRole('button', { name: 'Guest link', exact: true }).click();
  assert.equal(await linkInput.inputValue(), guestLink);
  await responsive(page, invite, 'invite-guests');
  await invite.getByRole('button', { name: 'Done' }).click();
  console.log('PASS issued occurrence link copied, shared and retained across invitation tabs');

  const guestContext = await browser.newContext({ viewport: mobile, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const guest = await guestContext.newPage();
  const cdp = await guestContext.newCDPSession(guest);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] });
  await guest.goto(guestLink);
  const guestEntry = guest.locator('.guest-meeting-join');
  await guestEntry.waitFor();
  const standalone = await guest.evaluate(() => matchMedia('(display-mode: standalone)').matches);
  console.log(standalone ? 'PWA standalone display-mode emulated' : 'Chromium does not emulate standalone display-mode; testing touch and app viewport geometry');
  await responsive(guest, guestEntry, 'guest-entry');
  await guest.setViewportSize(mobile);
  await guest.getByLabel('Your name').fill('Meeting QA visitor');
  await guest.getByRole('button', { name: 'Continue to the lobby' }).click();
  const lobby = guest.locator('.guest-meeting-lobby');
  await lobby.waitFor();
  assert.equal(await guest.locator('#guest-meeting-title').textContent(), title);
  assert((await lobby.textContent()).includes('Meeting QA visitor'));
  assert.equal((await api(guestContext, '/meeting-guest/session')).guest.state, 'waiting');
  await responsive(guest, lobby, 'guest-lobby');
  await guest.setViewportSize(mobile);
  const admission = page.getByRole('region', { name: 'Meeting admission' });
  await admission.getByRole('button', { name: 'Admit', exact: true }).click();
  await guest.locator('.guest-connection-state[data-connected=true]').waitFor({ timeout: 60_000 });
  assert.equal(await guest.locator('.guest-meeting-lobby').count(), 0);
  console.log('PASS real guest redeemed a link and automatically joined after host admission');
  await page.getByRole('button', { name: 'End meeting for everyone' }).click();
  await page.getByRole('button', { name: 'End for everyone' }).click();
  await page.locator('.connect-call-screen').waitFor({ state: 'hidden' });
  await page.goto(`${base}/#calendar`);
  const row = page.locator('.meeting-row').filter({ hasText: title });
  await row.getByRole('button', { name: 'Meeting options' }).click();
  await row.getByRole('button', { name: 'Meeting chat', exact: true }).click();
  const chat = page.getByRole('dialog', { name: `Meeting chat · ${title}` });
  await chat.getByText('No messages yet.').waitFor();
  await responsive(page, chat, 'meeting-chat');
  await chat.getByRole('button', { name: 'Close dialog' }).click();
  await row.getByRole('button', { name: 'Meeting recap', exact: true }).click();
  const recap = page.getByRole('dialog', { name: 'Meeting recap' });
  await recap.getByText('No recap of this call yet.').waitFor();
  await responsive(page, recap, 'meeting-recap');
  console.log('PASS calendar meeting history and recap render real ended-meeting state');
} finally {
  await browser.close();
}
