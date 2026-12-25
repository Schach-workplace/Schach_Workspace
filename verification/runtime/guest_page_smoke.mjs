// The web guest page in a phone browser against the local test server (M9-T17.7, M9-T18.5; E2E-GUEST-07, -08, -09, -10).
//   node verification/runtime/guest_page_smoke.mjs --allow-demo-mutations [answers|join|call]
// Environment: SCHACH_SMOKE_URL (only this computer), PLAYWRIGHT_MODULE, SCHACH_CHROMIUM or SCHACH_CHANNEL,
// SCHACH_SMOKE_PASSWORD (password of the test people), GUEST_PICTURES (a folder, optional). It makes meetings named "Guest check …" in
// the test data. The server allows 30 requests to join in 15 minutes from one address, one run uses about 12.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const base = process.env.SCHACH_SMOKE_URL;
assert(base && ['127.0.0.1', 'localhost'].includes(new URL(base).hostname) && new URL(base).port !== '8080', 'Only a test server on this computer.');
assert(process.argv.includes('--allow-demo-mutations'));
const parts = process.argv.slice(2).filter((word) => !word.startsWith('--'));
const wanted = (part) => !parts.length || parts.includes(part);
const pictures = process.env.GUEST_PICTURES;
if (pictures) mkdirSync(pictures, { recursive: true });
const password = process.env.SCHACH_SMOKE_PASSWORD;
assert(password, 'SCHACH_SMOKE_PASSWORD is missing.');

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.SCHACH_CHROMIUM || undefined,
  channel: process.env.SCHACH_CHANNEL || undefined,
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const timeout = { timeout: 20000 };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', reducedMotion: 'reduce', permissions: ['microphone', 'camera'] };
const pass = (text) => console.log(`PASS ${text}`);

const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', permissions: ['microphone', 'camera'] });
async function api(path, method = 'GET', data) {
  const answer = await hostContext.request.fetch(`${base}/api${path}`, { method, data, headers: { Origin: base } });
  assert(answer.ok(), `${method} ${path} failed (${answer.status()}) ${(await answer.text()).slice(0, 200)}`);
  return answer.json();
}

const founder = await api('/auth/login', 'POST', { email: 'founder@schach.demo', password });
const root = `/companies/${founder.companies[0].id}`;
let group = '';
let turn = 0;
/** A meeting with one guest link. `minutes` from now: 5 is open for guests, 1500 is tomorrow. */
async function meeting(name, minutes = 5, uses = 10) {
  group ||= (await api(`${root}/conversations`, 'POST', { kind: 'group', title: `Guest check ${Date.now()}`, participantIds: ['u-head'] })).id;
  const title = `Guest check ${name} ${Date.now()}`;
  const start = new Date(Math.ceil((Date.now() + minutes * 60000) / 60000) * 60000).toISOString().slice(0, 16);
  const made = await api(`${root}/meetings`, 'POST', {
    conversationId: group, retryKey: `guest-check-${Date.now()}-${++turn}`, title, kind: 'one_time', timeZone: 'UTC',
    localStart: start, durationMinutes: 60, inviteeIds: ['u-head'], callKind: 'video',
  });
  const path = `${root}/meetings/${made.id}`, occurrenceId = made.occurrences[0].id;
  const link = await api(`${path}/guest-links`, 'POST', { occurrenceId, maxUses: uses, label: name });
  return { title, path, occurrenceId, link: link.link.id, hash: `/${link.url.slice(link.url.indexOf('#'))}` };
}
const guestsOf = async (one) => (await api(`${one.path}/guests?occurrenceId=${one.occurrenceId}`)).guests;
/** The host decides about the guest who asks. "remove" also says no to somebody who still waits. */
async function decide(one, name, what) {
  for (let i = 0; i < 30; i++) {
    const guest = (await guestsOf(one)).find((g) => g.displayName === name && ['waiting', 'admitted'].includes(g.state));
    if (guest) return api(`${one.path}/guests/${guest.id}/${what}`, 'POST', { expectedVersion: guest.version });
    await new Promise((done) => setTimeout(done, 300));
  }
  throw new Error(`${name} does not ask to join`);
}

const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true });
async function guestPage(hash, before) {
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  page.faults = [];
  page.on('pageerror', (error) => page.faults.push(error.message));
  await before?.(page);
  await page.goto(base + hash);
  return page;
}
async function ask(page, name, company = '') {
  await page.getByLabel('Your name').fill(name);
  if (company) await page.getByLabel('Your company').fill(company);
  await page.getByRole('button', { name: 'Ask to join' }).click();
}
/** Nothing is cut off sideways, every button is 44 high, and the code is not in the address. */
async function sound(page, name) {
  const found = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth - innerWidth,
    small: [...document.querySelectorAll('main button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map((b) => b.getAttribute('aria-label') || b.textContent),
    address: location.href,
  }));
  assert(found.wide <= 0, `${name}: the page is ${found.wide} px too wide`);
  assert.deepEqual(found.small, [], `${name}: small buttons`);
  assert(!/cmg_|invite=/.test(found.address), `${name}: the code is still in the address bar`);
  assert.deepEqual(page.faults, [], name);
  if (pictures) await page.screenshot({ path: `${pictures}/${name}.png` });
}
const done = (page) => page.context().close();

async function joinPart() {
  const one = await meeting('join');
  const page = await guestPage(one.hash);
  await heading(page, one.title).waitFor(timeout);
  await page.getByText('Host: Rohan Mehta', { exact: false }).waitFor(timeout);
  assert.equal((await guestsOf(one)).length, 0, 'the meeting is shown before a name is sent');
  await sound(page, 'GuestJoin');
  await page.getByRole('button', { name: 'Ask to join' }).click();
  const field = page.getByLabel('Your name');
  await page.locator('#guest-name-problem').waitFor(timeout);
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert(await field.evaluate((input) => input === document.activeElement), 'the field with the problem has the focus');
  await sound(page, 'GuestJoin-missing-name');
  await ask(page, 'Sanjay Kulkarni', 'Crane company');
  await heading(page, 'Waiting for Rohan to let you in').waitFor(timeout);
  await sound(page, 'GuestWaiting');
  pass('E2E-GUEST-07 the meeting comes first, a missing name is said at the field, the host is asked');

  await page.context().setOffline(true);
  await page.getByText('No connection. You keep your place', { exact: false }).waitFor(timeout);
  await sound(page, 'GuestWaiting-offline');
  await page.context().setOffline(false);
  await page.getByText('No connection. You keep your place', { exact: false }).waitFor({ state: 'hidden', ...timeout });
  await heading(page, 'Waiting for Rohan to let you in').waitFor(timeout);
  pass('E2E-GUEST-09 internet gone while waiting: the guest keeps the place and the page goes on by itself');

  await decide(one, 'Sanjay Kulkarni', 'admit');
  await heading(page, 'You are in. Waiting for the host to start').waitFor(timeout);
  await sound(page, 'GuestWaiting-let-in');
  await decide(one, 'Sanjay Kulkarni', 'remove');
  await heading(page, 'You were removed from the meeting').waitFor(timeout);
  await sound(page, 'GuestAnswer-removed');
  pass('E2E-GUEST-07 let in, and removed later');
  await done(page);

  const twice = await meeting('refused');
  const second = await guestPage(twice.hash);
  await ask(second, 'Vikram Shetty');
  await decide(twice, 'Vikram Shetty', 'remove');
  await heading(second, 'The host did not let you in').waitFor(timeout);
  await sound(second, 'GuestAnswer-rejected');
  await second.getByRole('button', { name: 'Ask again' }).click();
  await heading(second, 'Waiting for Rohan to let you in').waitFor(timeout);
  await decide(twice, 'Vikram Shetty', 'remove');
  await heading(second, 'You cannot join this meeting').waitFor(timeout);
  assert.equal(await second.getByRole('button', { name: 'Ask again' }).count(), 0);
  await sound(second, 'GuestAnswer-blocked');
  pass('E2E-GUEST-08 refused once: ask again. Refused twice: no more');
  await done(second);
}

async function answersPart() {
  const GONE = 'This link no longer works';
  const texts = [];
  const read = async (name, hash, title, action) => {
    const page = await guestPage(hash);
    await action?.(page);
    await heading(page, title).waitFor(timeout);
    await sound(page, name);
    const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    await done(page);
    return text;
  };
  const stopped = await meeting('stopped');
  await api(`${stopped.path}/guest-links/${stopped.link}/revoke`, 'POST', {});
  texts.push(await read('GuestAnswer-stopped', stopped.hash, GONE));
  const wrong = stopped.hash.slice(0, -6) + (stopped.hash.endsWith('aaaaaa') ? 'bbbbbb' : 'aaaaaa'); // well formed, but nobody has it
  texts.push(await read('GuestAnswer-wrong', wrong, GONE));
  const once = await meeting('once', 5, 1);
  const first = await guestPage(once.hash);
  await ask(first, 'Asha Nair');
  await heading(first, 'Waiting for Rohan to let you in').waitFor(timeout);
  texts.push(await read('GuestAnswer-used', once.hash, GONE));
  await done(first);
  assert.equal(new Set(texts).size, 1, 'stopped, wrong and used links must show the same text');
  await read('GuestAnswer-damaged', stopped.hash.slice(0, -6), 'Open your meeting link again');
  pass('E2E-GUEST-08 a stopped, a wrong and a used link show the same page, a cut off link asks for the invitation');

  const tomorrow = await meeting('tomorrow', 1500);
  await read('GuestAnswer-early', tomorrow.hash, 'The meeting has not started');
  const locked = await meeting('locked');
  await api(`${locked.path}/lobby/lock`, 'POST', { occurrenceId: locked.occurrenceId, locked: true });
  await read('GuestAnswer-locked', locked.hash, 'The meeting is locked', async (page) => {
    if (await page.getByLabel('Your name').waitFor({ timeout: 4000 }).then(() => true, () => false)) await ask(page, 'Farah Khan');
  });
  pass('E2E-GUEST-08 too early and locked');

  // These answers would need a full meeting, a broken service or another rule of the company, so the browser gives them.
  const open = await meeting('answers');
  for (const [status, code, title] of [
    [409, 'lobby_full', 'This meeting is full'], [429, 'too_many_attempts', 'Too many tries'],
    [503, 'call_provider_unavailable', 'The call service is not answering'], [503, 'calls_unconfigured', 'Calls are not available'],
    [403, 'guests_off', GONE], [409, 'meeting_cancelled', 'The meeting was cancelled'],
  ]) {
    const page = await guestPage(open.hash, (p) => p.route('**/api/meeting-guest/redeem', (route) =>
      route.fulfill({ status, json: { error: { code, message: 'Text of the server.' } } })));
    await ask(page, 'Farah Khan');
    await heading(page, title).waitFor(timeout);
    await sound(page, `GuestAnswer-${code}`);
    await done(page);
  }
  // An answer that nobody planned keeps the form with the typed name, and says what to do.
  const page = await guestPage(open.hash, (p) => p.route('**/api/meeting-guest/redeem', (route) => route.fulfill({ status: 500, body: 'broken' }), { times: 1 }));
  await ask(page, 'Farah Khan');
  const said = page.getByRole('alert');
  await said.waitFor(timeout);
  assert.match(await said.innerText(), /try again/i);
  assert.equal(await page.getByLabel('Your name').inputValue(), 'Farah Khan');
  await sound(page, 'GuestJoin-failed');
  await page.getByRole('button', { name: 'Ask to join' }).click();
  await heading(page, 'Waiting for Rohan to let you in').waitFor(timeout);
  await done(page);
  pass('E2E-GUEST-08 full, too many tries, service down, no calls, guests off, cancelled. An unknown answer keeps the form');
}

async function callPart() {
  const one = await meeting('call');
  const page = await guestPage(one.hash);
  await heading(page, one.title).waitFor(timeout);
  await ask(page, 'Sanjay Kulkarni');
  await decide(one, 'Sanjay Kulkarni', 'admit');
  await heading(page, 'You are in. Waiting for the host to start').waitFor(timeout);
  const host = await hostContext.newPage();
  await host.goto(`${base}/#calendar`);
  await host.locator('.meeting-row').filter({ hasText: one.title }).getByRole('button', { name: /^(Start|Join).*meeting$/i }).click();
  const ready = host.locator('.meeting-prejoin').getByRole('button', { name: 'Join now' });
  await ready.waitFor(timeout);
  await host.waitForFunction(() => ![...document.querySelectorAll('.meeting-prejoin button')].find((b) => b.textContent.trim() === 'Join now')?.disabled, undefined, timeout);
  await ready.click();
  await host.locator('.connect-call-screen').waitFor(timeout);
  await page.getByText('You joined as a guest', { exact: true }).waitFor({ timeout: 40000 });
  const dock = page.getByRole('contentinfo', { name: 'Call controls' }).or(page.locator('.guest-call-dock')).first();
  await dock.getByText('Mic off', { exact: true }).waitFor(timeout);
  await dock.getByText('Video off', { exact: true }).waitFor(timeout);
  await page.waitForTimeout(6000);
  await sound(page, 'GuestIn');
  pass('E2E-GUEST-10 the guest comes in by itself, with microphone and camera off');
  await dock.getByRole('button', { name: /^Mic off/ }).click();
  await dock.getByText('Mic on', { exact: true }).waitFor(timeout);
  await dock.getByRole('button', { name: 'Raise hand' }).click();
  await dock.getByText('Lower hand', { exact: true }).waitFor(timeout);
  await sound(page, 'GuestIn-hand');
  await dock.getByRole('button', { name: 'More' }).click();
  await page.waitForTimeout(800);
  await sound(page, 'GuestIn-more');
  pass('E2E-GUEST-10 microphone, hand and More');
  await page.getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.context().setOffline(true);
  await page.getByText('No connection. Trying again…', { exact: true }).waitFor({ timeout: 40000 });
  await page.context().setOffline(false);
  await page.getByText('You joined as a guest', { exact: true }).waitFor({ timeout: 40000 });
  pass('E2E-GUEST-09 internet gone in the meeting: the guest comes back by itself');
  await dock.getByRole('button', { name: 'Leave meeting' }).click();
  await heading(page, 'You left the meeting').waitFor(timeout);
  await sound(page, 'GuestAnswer-left');
  pass('E2E-GUEST-10 after Leave the page says so');
  await done(page);
  await host.close();
}

let failed = 0;
for (const [name, run] of [['join', joinPart], ['answers', answersPart], ['call', callPart]]) {
  if (!wanted(name)) continue;
  try {
    await run();
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${String(error?.message ?? error).slice(0, 600)}`);
    if (pictures) for (const [i, context] of browser.contexts().entries()) for (const page of context.pages()) await page.screenshot({ path: `${pictures}/fail-${name}-${i}.png` }).catch(() => {});
  }
}
await browser.close();
process.exitCode = failed ? 1 : 0;
